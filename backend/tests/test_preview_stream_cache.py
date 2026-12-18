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
