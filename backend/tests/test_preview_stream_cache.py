import os
import sys
import threading
import time

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.preview_stream_cache import (
    PreviewStreamCache,
    StreamIdentity,
    compute_prefetch_ranges,
)


def test_cache_persists_chunk_ranges_and_coalesces_concurrent_fetches(tmp_path):
    clock = [1000.0]
    cache = PreviewStreamCache(
        cache_dir=str(tmp_path / "stream_cache"),
        video_chunk_bytes=16,
        audio_chunk_bytes=8,
        clock=lambda: clock[0],
    )
    identity = StreamIdentity(
        video_id="dQw4w9WgXcQ",
        track="video",
        format_id="137",
        filesize=40,
    )
    payload = bytes(range(40))
    fetch_calls = []
    fetch_lock = threading.Lock()

    def fetch_chunk(start: int, end: int) -> bytes:
        with fetch_lock:
            fetch_calls.append((start, end))
        time.sleep(0.05)
        return payload[start : end + 1]

    # Single-flight: 4 threads requesting overlapping bytes trigger only 1 fetch per chunk
    results = []
    errors = []

    def worker() -> None:
        try:
            data = cache.read_range(identity, 4, 23, fetch_chunk=fetch_chunk)
            results.append(data)
        except Exception as exc:
            errors.append(exc)

    threads = [threading.Thread(target=worker) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=5.0)

    assert not errors
    assert results == [payload[4:24]] * 4
    # Chunk 0 (0-15) and Chunk 1 (16-31) fetched exactly once each
    assert sorted(fetch_calls) == [(0, 15), (16, 31)]

    # Subsequent read inside cached range performs zero upstream fetches
    cached = cache.read_range(identity, 0, 31, fetch_chunk=lambda s, e: pytest.fail("unexpected fetch"))
    assert cached == payload[0:32]
    assert cache.are_ranges_cached(identity, [(0, 15), (16, 31)]) is True
    assert cache.are_ranges_cached(identity, [(0, 39)]) is False


def test_cache_invalidates_on_identity_mismatch_and_skips_unidentifiable_streams(tmp_path):
    cache = PreviewStreamCache(
        cache_dir=str(tmp_path / "stream_cache"),
        video_chunk_bytes=16,
    )
    v1 = StreamIdentity(video_id="dQw4w9WgXcQ", track="video", format_id="137", filesize=32)
    v2_new_fmt = StreamIdentity(video_id="dQw4w9WgXcQ", track="video", format_id="248", filesize=32)
    v3_new_size = StreamIdentity(video_id="dQw4w9WgXcQ", track="video", format_id="248", filesize=48)

    cache.read_range(v1, 0, 15, fetch_chunk=lambda s, e: b"A" * (e - s + 1))
    assert cache.are_ranges_cached(v1, [(0, 15)]) is True

    # Different format_id invalidates v1 and never mixes bytes
    assert cache.ensure_identity(v2_new_fmt) is True
    assert cache.are_ranges_cached(v1, [(0, 15)]) is False
    out = cache.read_range(v2_new_fmt, 0, 15, fetch_chunk=lambda s, e: b"B" * (e - s + 1))
    assert out == b"B" * 16

    # Different filesize invalidates v2
    assert cache.ensure_identity(v3_new_size) is True
    assert cache.are_ranges_cached(v2_new_fmt, [(0, 15)]) is False

    # Missing format_id or filesize is never cacheable
    no_fmt = StreamIdentity(video_id="dQw4w9WgXcQ", track="video", format_id=None, filesize=32)
    no_size = StreamIdentity(video_id="dQw4w9WgXcQ", track="video", format_id="137", filesize=None)
    assert no_fmt.is_cacheable is False
    assert no_size.is_cacheable is False
    assert cache.are_ranges_cached(no_fmt, [(0, 15)]) is False


def test_cache_lru_eviction_delete_video_and_startup_orphan_pruning(tmp_path):
    clock = [100.0]
    cache_dir = tmp_path / "stream_cache"
    cache = PreviewStreamCache(
        cache_dir=str(cache_dir),
        video_chunk_bytes=1024,
        max_bytes=2500,
        max_age_seconds=500,
        clock=lambda: clock[0],
    )
    vid_a = StreamIdentity(video_id="aaaaaaaaaaa", track="video", format_id="137", filesize=2048)
    vid_b = StreamIdentity(video_id="bbbbbbbbbbb", track="video", format_id="137", filesize=2048)
    vid_c = StreamIdentity(video_id="ccccccccccc", track="video", format_id="137", filesize=2048)

    cache.read_range(vid_a, 0, 1023, fetch_chunk=lambda s, e: b"a" * 1024)
    clock[0] = 200.0
    cache.read_range(vid_b, 0, 1023, fetch_chunk=lambda s, e: b"b" * 1024)
    clock[0] = 300.0
    # Touch vid_a so vid_b becomes LRU
    cache.read_range(vid_a, 0, 1023, fetch_chunk=lambda s, e: pytest.fail("should hit"))
    clock[0] = 400.0
    # Adding vid_c pushes total over 2500 bytes and evicts vid_b
    cache.read_range(vid_c, 0, 1023, fetch_chunk=lambda s, e: b"c" * 1024)

    assert cache.are_ranges_cached(vid_a, [(0, 1023)]) is True
    assert cache.are_ranges_cached(vid_c, [(0, 1023)]) is True
    assert cache.are_ranges_cached(vid_b, [(0, 1023)]) is False

    # Orphan .tmp file and unknown video removed on startup prune
    orphan_tmp = cache_dir / "aaaaaaaaaaa" / "video" / "stale.tmp"
    orphan_tmp.write_bytes(b"partial")
    stats = cache.prune_stale_and_orphans(valid_video_ids={"aaaaaaaaaaa"})
    assert not orphan_tmp.exists()
    assert cache.are_ranges_cached(vid_a, [(0, 1023)]) is True
    assert cache.are_ranges_cached(vid_c, [(0, 1023)]) is False
    assert stats["deleted_bytes"] >= 1024

    # Delete-with-source removes remaining video directory
    assert cache.delete_video("aaaaaaaaaaa") >= 1024
    assert cache.are_ranges_cached(vid_a, [(0, 1023)]) is False


def test_compute_prefetch_ranges_includes_header_padding_and_caps_window():
    # Normal window includes chunk 0 header plus padded [start-4, end+2]
    ranges = compute_prefetch_ranges(
        start_time=60.0,
        end_time=90.0,
        duration=300.0,
        filesize=100_000_000,
        chunk_bytes=1_000_000,
        max_window_bytes=64_000_000,
    )
    assert ranges[0] == (0, 999_999)
    assert min(s for s, _ in ranges[1:]) <= 18_666_666
    assert max(e for _, e in ranges[1:]) >= 30_666_666

    # Very large window is capped at max_window_bytes
    capped = compute_prefetch_ranges(
        start_time=0.0,
        end_time=600.0,
        duration=600.0,
        filesize=500_000_000,
        chunk_bytes=1_000_000,
        max_window_bytes=10_000_000,
    )
    total_capped = sum(e - s + 1 for s, e in capped)
    assert total_capped <= 10_000_000


def test_cache_orphan_prune_skips_pinned_video_and_touch_meta_skips_deleted_dir(tmp_path):
    cache_dir = tmp_path / "stream_cache"
    cache = PreviewStreamCache(
        cache_dir=str(cache_dir),
        video_chunk_bytes=16,
    )
    vid = StreamIdentity(video_id="ddddddddddd", track="video", format_id="137", filesize=32)
    cache.read_range(vid, 0, 15, fetch_chunk=lambda s, e: b"D" * 16)

    # Active pin blocks orphan directory pruning
    it = cache.iter_range(vid, 0, 15, fetch_chunk=lambda s, e: pytest.fail("should hit"))
    first_chunk = next(it)
    assert first_chunk == b"D" * 16
    cache.prune_stale_and_orphans(valid_video_ids=set())
    assert cache.are_ranges_cached(vid, [(0, 15)]) is True
    list(it)

    # Simulate delete_video racing right after _read_chunk_bytes succeeds before _touch_meta runs
    orig_read = cache._read_chunk_bytes

    def racing_read(identity, chunk_idx):
        data = orig_read(identity, chunk_idx)
        if data is not None:
            cache.delete_video(identity.video_id)
        return data

    cache._read_chunk_bytes = racing_read  # type: ignore[method-assign]
    out = cache.read_range(vid, 0, 15, fetch_chunk=lambda s, e: pytest.fail("should hit"))
    assert out == b"D" * 16
    assert not (cache_dir / "ddddddddddd").exists()


def test_cache_writes_are_o1_without_disk_walk_under_cap_and_reconcile_on_prune(tmp_path, monkeypatch):
    import shutil

    walk_calls = []
    scandir_calls = []
    in_rmtree = [0]
    orig_walk = os.walk
    orig_scandir = os.scandir
    orig_rmtree = shutil.rmtree

    def spy_rmtree(*args, **kwargs):
        in_rmtree[0] += 1
        try:
            return orig_rmtree(*args, **kwargs)
        finally:
            in_rmtree[0] -= 1

    def spy_walk(top, *args, **kwargs):
        if not in_rmtree[0]:
            walk_calls.append(os.fspath(top))
        return orig_walk(top, *args, **kwargs)

    def spy_scandir(path="."):
        if not isinstance(path, int) and not in_rmtree[0]:
            scandir_calls.append(os.fspath(path))
        return orig_scandir(path)

    monkeypatch.setattr(shutil, "rmtree", spy_rmtree)
    monkeypatch.setattr(os, "walk", spy_walk)
    monkeypatch.setattr(os, "scandir", spy_scandir)

    clock = [100.0]
    cache_dir = tmp_path / "stream_cache"
    cache = PreviewStreamCache(
        cache_dir=str(cache_dir),
        video_chunk_bytes=1024,
        max_bytes=3000,
        max_age_seconds=500,
        clock=lambda: clock[0],
    )
    # Lazy init performs zero disk walks or directory scans
    assert walk_calls == []
    assert scandir_calls == []

    vid_a = StreamIdentity(video_id="aaaaaaaaaaa", track="video", format_id="137", filesize=4096)
    vid_b = StreamIdentity(video_id="bbbbbbbbbbb", track="video", format_id="137", filesize=4096)
    # First write populates the lazy index once
    cache.read_range(vid_a, 0, 1023, fetch_chunk=lambda s, e: b"a" * 1024)

    walk_calls.clear()
    scandir_calls.clear()

    # Subsequent chunk write under cap performs zero full walks or scandirs
    clock[0] = 105.0
    cache.read_range(vid_a, 1024, 2047, fetch_chunk=lambda s, e: b"A" * 1024)
    assert walk_calls == []
    assert scandir_calls == []

    # Writing vid_b triggers LRU eviction over max_bytes=3000 without walking or scanning disk
    clock[0] = 110.0
    cache.read_range(vid_b, 0, 1023, fetch_chunk=lambda s, e: b"b" * 1024)
    assert walk_calls == []
    assert scandir_calls == []
    assert cache.are_ranges_cached(vid_a, [(0, 1023)]) is False
    assert cache.are_ranges_cached(vid_b, [(0, 1023)]) is True

    # External disk addition is reconciled by prune_stale_and_orphans()
    ext_dir = cache_dir / "ccccccccccc" / "video" / "0000000000000000"
    ext_dir.mkdir(parents=True)
    (ext_dir / "chunk_0.bin").write_bytes(b"x" * 1024)
    stats = cache.prune_stale_and_orphans(valid_video_ids={"bbbbbbbbbbb", "ccccccccccc"})
    assert stats["deleted_entries"] == 1
    assert stats["deleted_bytes"] >= 1024
    assert not ext_dir.exists()
    assert cache.are_ranges_cached(vid_b, [(0, 1023)]) is True

    # Cold restart stays lazy on __init__, loads once on first call, then short-circuits
    walk_calls.clear()
    scandir_calls.clear()
    restarted = PreviewStreamCache(
        cache_dir=str(cache_dir),
        video_chunk_bytes=1024,
        max_bytes=3000,
        max_age_seconds=500,
        clock=lambda: clock[0],
    )
    assert walk_calls == []
    assert scandir_calls == []
    assert restarted.ensure_identity(vid_b) is False
    assert scandir_calls
    walk_calls.clear()
    scandir_calls.clear()
    assert restarted.ensure_identity(vid_b) is False
    assert walk_calls == []
    assert scandir_calls == []


def test_cache_hot_read_hits_skip_meta_rewrite_until_stale_and_preserve_lru(tmp_path, monkeypatch):
    meta_writes = []
    orig_replace = os.replace

    def spy_replace(src, dst):
        dst_str = os.fspath(dst)
        if dst_str.endswith("meta.json"):
            meta_writes.append(dst_str)
        return orig_replace(src, dst)

    monkeypatch.setattr(os, "replace", spy_replace)

    clock = [100.0]
    cache = PreviewStreamCache(
        cache_dir=str(tmp_path / "stream_cache"),
        video_chunk_bytes=1024,
        max_bytes=2600,
        max_age_seconds=500,
        clock=lambda: clock[0],
    )
    vid_a = StreamIdentity(video_id="aaaaaaaaaaa", track="video", format_id="137", filesize=2048)
    vid_b = StreamIdentity(video_id="bbbbbbbbbbb", track="video", format_id="137", filesize=2048)
    vid_c = StreamIdentity(video_id="ccccccccccc", track="video", format_id="137", filesize=2048)

    cache.read_range(vid_a, 0, 1023, fetch_chunk=lambda s, e: b"a" * 1024)
    clock[0] = 105.0
    cache.read_range(vid_b, 0, 1023, fetch_chunk=lambda s, e: b"b" * 1024)
    assert len(meta_writes) == 2

    meta_writes.clear()
    # Hot read hits within < 30s perform zero meta.json rewrites
    clock[0] = 115.0
    assert cache.read_range(vid_a, 0, 1023, fetch_chunk=lambda s, e: pytest.fail("should hit")) == b"a" * 1024
    clock[0] = 129.0
    assert cache.read_range(vid_a, 0, 1023, fetch_chunk=lambda s, e: pytest.fail("should hit")) == b"a" * 1024
    assert meta_writes == []

    # In-memory last_accessed (129.0 for vid_a > 105.0 for vid_b) still governs LRU eviction
    clock[0] = 129.5
    cache.read_range(vid_c, 0, 1023, fetch_chunk=lambda s, e: b"c" * 1024)
    assert cache.are_ranges_cached(vid_a, [(0, 1023)]) is True
    assert cache.are_ranges_cached(vid_c, [(0, 1023)]) is True
    assert cache.are_ranges_cached(vid_b, [(0, 1023)]) is False

    # Reading vid_a once >= 30s have elapsed flushes meta.json once and resets the 30s window
    meta_writes.clear()
    clock[0] = 130.0
    assert cache.read_range(vid_a, 0, 1023, fetch_chunk=lambda s, e: pytest.fail("should hit")) == b"a" * 1024
    assert len(meta_writes) == 1
    clock[0] = 159.0
    assert cache.read_range(vid_a, 0, 1023, fetch_chunk=lambda s, e: pytest.fail("should hit")) == b"a" * 1024
    assert len(meta_writes) == 1


def test_cache_ensure_identity_short_circuits_without_disk_scan_in_steady_state(tmp_path, monkeypatch):
    import builtins

    cache = PreviewStreamCache(
        cache_dir=str(tmp_path / "stream_cache"),
        video_chunk_bytes=16,
    )
    v1 = StreamIdentity(video_id="dQw4w9WgXcQ", track="video", format_id="137", filesize=32)
    v2 = StreamIdentity(video_id="dQw4w9WgXcQ", track="video", format_id="248", filesize=32)

    cache.read_range(v1, 0, 15, fetch_chunk=lambda s, e: b"A" * 16)

    import shutil

    scandir_calls = []
    meta_reads = []
    in_rmtree = [0]
    orig_scandir = os.scandir
    orig_open = builtins.open
    orig_rmtree = shutil.rmtree

    def spy_rmtree(*args, **kwargs):
        in_rmtree[0] += 1
        try:
            return orig_rmtree(*args, **kwargs)
        finally:
            in_rmtree[0] -= 1

    def spy_scandir(path="."):
        if not isinstance(path, int) and not in_rmtree[0]:
            scandir_calls.append(os.fspath(path))
        return orig_scandir(path)

    def spy_open(file, *args, **kwargs):
        if not isinstance(file, int) and os.fspath(file).endswith("meta.json"):
            meta_reads.append(os.fspath(file))
        return orig_open(file, *args, **kwargs)

    monkeypatch.setattr(shutil, "rmtree", spy_rmtree)
    monkeypatch.setattr(os, "scandir", spy_scandir)
    monkeypatch.setattr(builtins, "open", spy_open)

    # Steady-state match returns False in O(1) without scanning disk or reading meta.json
    assert cache.ensure_identity(v1) is False
    assert scandir_calls == []
    assert meta_reads == []

    # Switching identity invalidates v1 and returns True without scanning disk
    assert cache.ensure_identity(v2) is True
    assert scandir_calls == []
    assert meta_reads == []
    assert cache.are_ranges_cached(v1, [(0, 15)]) is False

    cache.read_range(v2, 0, 15, fetch_chunk=lambda s, e: b"B" * 16)
    scandir_calls.clear()
    meta_reads.clear()
    assert cache.ensure_identity(v2) is False
    assert scandir_calls == []
    assert meta_reads == []


def test_cache_delete_gen_blocks_stale_meta_flush_and_inflight_store_after_delete(tmp_path):
    clock = [100.0]
    cache_dir = tmp_path / "stream_cache"
    cache = PreviewStreamCache(
        cache_dir=str(cache_dir),
        video_chunk_bytes=512,
        max_bytes=1500,
        clock=lambda: clock[0],
    )
    vid_a = StreamIdentity(video_id="eeeeeeeeeee", track="video", format_id="137", filesize=1024)
    cache.read_range(vid_a, 0, 511, fetch_chunk=lambda s, e: b"E" * 512)

    # (a) Racing delete_video() after _read_chunk_bytes when >= 30s elapsed blocks stale meta flush
    clock[0] = 200.0
    orig_read = cache._read_chunk_bytes

    def racing_read(identity, chunk_idx):
        data = orig_read(identity, chunk_idx)
        if data is not None:
            cache.delete_video(identity.video_id)
        return data

    cache._read_chunk_bytes = racing_read  # type: ignore[method-assign]
    assert cache.read_range(vid_a, 0, 511, fetch_chunk=lambda s, e: pytest.fail("should hit")) == b"E" * 512
    assert not (cache_dir / "eeeeeeeeeee").exists()
    cache._read_chunk_bytes = orig_read  # type: ignore[method-assign]

    # (b) Racing delete_video() during fetch_chunk() discards the in-flight chunk store
    vid_b = StreamIdentity(video_id="fffffffffff", track="video", format_id="137", filesize=1024)

    def racing_fetch(start: int, end: int) -> bytes:
        cache.delete_video(vid_b.video_id)
        return b"F" * (end - start + 1)

    clock[0] = 210.0
    assert cache.read_range(vid_b, 0, 511, fetch_chunk=racing_fetch) == b"F" * 512
    assert not (cache_dir / "fffffffffff").exists()
    assert cache.are_ranges_cached(vid_b, [(0, 511)]) is False
    assert cache.ensure_identity(vid_b) is False

    # Two fresh entries (~640B each) fit under max_bytes=1500 with no premature eviction from deleted bytes
    keeper_1 = StreamIdentity(video_id="11111111111", track="video", format_id="137", filesize=1024)
    keeper_2 = StreamIdentity(video_id="22222222222", track="video", format_id="137", filesize=1024)
    clock[0] = 220.0
    cache.read_range(keeper_1, 0, 511, fetch_chunk=lambda s, e: b"1" * 512)
    clock[0] = 230.0
    cache.read_range(keeper_2, 0, 511, fetch_chunk=lambda s, e: b"2" * 512)
    assert cache.are_ranges_cached(keeper_1, [(0, 511)]) is True
    assert cache.are_ranges_cached(keeper_2, [(0, 511)]) is True


def test_analysis_audio_storage_isolated_from_preview_audio_with_lru_and_prune(tmp_path):
    clock = [100.0]
    cache_dir = tmp_path / "stream_cache"
    cache = PreviewStreamCache(
        cache_dir=str(cache_dir),
        video_chunk_bytes=512,
        audio_chunk_bytes=256,
        max_bytes=2400,
        max_age_seconds=500,
        clock=lambda: clock[0],
    )
    src_a = tmp_path / "src_a.m4a"
    src_a.write_bytes(b"A" * 600)

    # Store analysis_audio and preview audio on the same video_id
    stored_a = cache.store_analysis_audio_file(
        "gam11111111", str(src_a), format_id="139", ext="m4a"
    )
    assert os.path.isfile(stored_a)
    assert open(stored_a, "rb").read() == b"A" * 600
    assert cache.get_analysis_audio_path("gam11111111") == stored_a
    assert cache.get_analysis_audio_path("gam11111111", format_id="139") == stored_a
    assert cache.get_analysis_audio_path("gam11111111", format_id="249") is None

    preview_audio = StreamIdentity(
        video_id="gam11111111", track="audio", format_id="140", filesize=256
    )
    cache.read_range(preview_audio, 0, 255, fetch_chunk=lambda s, e: b"P" * 256)
    # Invalidating preview audio MUST NOT wipe analysis_audio
    cache.invalidate_track("gam11111111", "audio")
    assert cache.get_analysis_audio_path("gam11111111") == stored_a

    # Store a second video's analysis_audio via get_or_populate_analysis_audio (miss populates, hit skips fetcher)
    clock[0] = 200.0
    fetch_calls = []

    def _fetch_b(staging_dir: str):
        fetch_calls.append(staging_dir)
        out = os.path.join(staging_dir, "dl_b.webm")
        with open(out, "wb") as f:
            f.write(b"B" * 600)
        return {"file_path": out, "format_id": "249", "ext": "webm"}

    stored_b = cache.get_or_populate_analysis_audio("gam22222222", _fetch_b)
    assert stored_b is not None and os.path.isfile(stored_b)
    assert len(fetch_calls) == 1
    assert cache.get_or_populate_analysis_audio(
        "gam22222222", lambda _dir: pytest.fail("cache hit must not invoke fetcher")
    ) == stored_b

    # Touch gam11111111 so gam22222222 becomes LRU
    clock[0] = 250.0
    assert cache.get_analysis_audio_path("gam11111111") == stored_a

    # Adding gam33333333 pushes total over max_bytes=2400 and evicts gam22222222
    clock[0] = 300.0
    src_c = tmp_path / "src_c.m4a"
    src_c.write_bytes(b"C" * 700)
    stored_c = cache.store_analysis_audio_file(
        "gam33333333", str(src_c), format_id="139", ext="m4a"
    )
    assert cache.get_analysis_audio_path("gam11111111") == stored_a
    assert cache.get_analysis_audio_path("gam33333333") == stored_c
    assert cache.get_analysis_audio_path("gam22222222") is None

    # Corrupt file size causes prune_stale_and_orphans to drop gam33333333 while keeping gam11111111
    with open(stored_c, "wb") as f:
        f.write(b"corrupt")
    cold_cache = PreviewStreamCache(
        cache_dir=str(cache_dir),
        max_bytes=2400,
        max_age_seconds=500,
        clock=lambda: 350.0,
    )
    stats = cold_cache.prune_stale_and_orphans(valid_video_ids={"gam11111111", "gam33333333"})
    assert stats["deleted_entries"] >= 1
    assert cold_cache.get_analysis_audio_path("gam11111111") == stored_a
    assert cold_cache.get_analysis_audio_path("gam33333333") is None

    # delete_video removes analysis_audio too
    assert cold_cache.delete_video("gam11111111") >= 600
    assert cold_cache.get_analysis_audio_path("gam11111111") is None

    # Invalid video_id rejected by store and skipped by get_or_populate
    src_bad = tmp_path / "src_bad.m4a"
    src_bad.write_bytes(b"xyz")
    with pytest.raises(ValueError):
        cold_cache.store_analysis_audio_file("../bad", str(src_bad))
    assert cold_cache.get_or_populate_analysis_audio(
        "../bad", lambda _dir: pytest.fail("invalid id must not invoke fetcher")
    ) is None
