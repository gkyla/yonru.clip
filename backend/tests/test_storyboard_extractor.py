import io
import os
import sys
import threading

from PIL import Image
import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.storyboard_extractor import StoryboardExtractor


def _encode_grid_sheet(tile_w: int, tile_h: int, cols: int, rows: int, colors_by_cell: dict) -> bytes:
    canvas = Image.new("RGB", (tile_w * cols, tile_h * rows), (0, 0, 0))
    for (r, c), rgb in colors_by_cell.items():
        tile = Image.new("RGB", (tile_w, tile_h), rgb)
        canvas.paste(tile, (c * tile_w, r * tile_h))
    buf = io.BytesIO()
    canvas.save(buf, format="JPEG", quality=95)
    return buf.getvalue()


def test_storyboard_extractor_slices_multiple_hooks_and_deduplicates_sheet_downloads(tmp_path):
    tile_w, tile_h, cols, rows = 80, 45, 2, 2
    sheet0 = _encode_grid_sheet(
        tile_w,
        tile_h,
        cols,
        rows,
        {
            (0, 0): (220, 20, 20),   # t in [0, 5) red
            (0, 1): (20, 220, 20),   # t in [5, 10) green
            (1, 0): (20, 20, 220),   # t in [10, 15) blue
            (1, 1): (220, 220, 20),  # t in [15, 20) yellow
        },
    )
    # Partial second sheet (only 1 row of 2 columns)
    sheet1 = _encode_grid_sheet(
        tile_w,
        tile_h,
        cols,
        1,
        {
            (0, 0): (220, 20, 220),  # t in [20, 25) magenta
            (0, 1): (20, 220, 220),  # t in [25, 30) cyan
        },
    )

    storyboards = [
        {
            "format_id": "sb1",
            "width": 40,
            "height": 22,
            "rows": 2,
            "columns": 2,
            "fps": 0.2,
            "fragments": [{"url": "https://sb.invalid/low_0.jpg", "duration": 30.0}],
        },
        {
            "format_id": "sb0",
            "width": tile_w,
            "height": tile_h,
            "rows": rows,
            "columns": cols,
            "fps": 0.2,
            "fragments": [
                {"url": "https://sb.invalid/hi_0.jpg", "duration": 20.0},
                {"url": "https://sb.invalid/hi_1.jpg", "duration": 10.0},
            ],
        },
    ]

    fetch_calls = []

    def fake_fetch(url: str) -> bytes:
        fetch_calls.append(url)
        if url.endswith("hi_0.jpg"):
            return sheet0
        if url.endswith("hi_1.jpg"):
            return sheet1
        raise RuntimeError(f"Unexpected URL: {url}")

    extractor = StoryboardExtractor(fetch_bytes=fake_fetch)
    progress_events = []
    out_a = str(tmp_path / "thumb_6.jpg")
    out_b = str(tmp_path / "thumb_16.jpg")
    out_c = str(tmp_path / "thumb_26.jpg")

    results = extractor.extract_frames(
        storyboards,
        [(6.0, out_a), (16.0, out_b), (26.0, out_c)],
        on_frame_complete=lambda done, total: progress_events.append((done, total)),
    )

    assert results == {out_a: True, out_b: True, out_c: True}
    assert sorted(fetch_calls) == ["https://sb.invalid/hi_0.jpg", "https://sb.invalid/hi_1.jpg"]
    assert progress_events[-1] == (3, 3)

    with Image.open(out_a) as img_a, Image.open(out_b) as img_b, Image.open(out_c) as img_c:
        assert img_a.size == (tile_w, tile_h)
        assert img_b.size == (tile_w, tile_h)
        assert img_c.size == (tile_w, tile_h)
        px_a = img_a.getpixel((40, 22))
        px_b = img_b.getpixel((40, 22))
        px_c = img_c.getpixel((40, 22))
        assert isinstance(px_a, tuple) and isinstance(px_b, tuple) and isinstance(px_c, tuple)
        # Center pixel RGB checks (JPEG tolerant)
        assert px_a[1] > 180 and px_a[0] < 60
        assert px_b[0] > 180 and px_b[1] > 180
        assert px_c[1] > 180 and px_c[2] > 180


def test_storyboard_extractor_prefetch_uses_cache_and_handles_missing_boards(tmp_path):
    tile_w, tile_h = 64, 36
    sheet0 = _encode_grid_sheet(tile_w, tile_h, 2, 2, {(0, 0): (10, 200, 10)})
    fetch_count = 0

    def fake_fetch(_url: str) -> bytes:
        nonlocal fetch_count
        fetch_count += 1
        return sheet0

    extractor = StoryboardExtractor(fetch_bytes=fake_fetch)
    storyboards = [
        {
            "format_id": "sb0",
            "width": tile_w,
            "height": tile_h,
            "rows": 2,
            "columns": 2,
            "fps": 0.5,
            "fragments": [{"url": "https://sb.invalid/only_0.jpg", "duration": 8.0}],
        }
    ]

    prefetched = extractor.prefetch_sheets(storyboards[0], cancel_event=threading.Event())
    assert fetch_count == 1

    out_path = str(tmp_path / "thumb_1.jpg")
    res = extractor.extract_frames(storyboards, [(1.0, out_path)], prefetched_sheets=prefetched)
    assert res == {out_path: True}
    assert fetch_count == 1  # Zero extra HTTP fetches

    # Empty or unreachable boards return False cleanly without crashing
    bad_extractor = StoryboardExtractor(fetch_bytes=lambda _u: (_ for _ in ()).throw(RuntimeError("404")))
    out_fail = str(tmp_path / "missing.jpg")
    assert bad_extractor.extract_frames([], [(1.0, out_fail)]) == {out_fail: False}
    assert bad_extractor.extract_frames(storyboards, [(1.0, out_fail)]) == {out_fail: False}


def test_default_fetch_bytes_blocks_non_https_ip_and_disallowed_hosts(monkeypatch):
    import httpx
    from core import storyboard_extractor as sb_mod

    seen = []

    def fake_send(self, request, **kwargs):
        seen.append(str(request.url))
        if "redirect-bad" in str(request.url):
            return httpx.Response(302, headers={"location": "http://127.0.0.1/secret"}, request=request)
        if "redirect-good" in str(request.url):
            return httpx.Response(302, headers={"location": "https://i9.ytimg.com/sb/ok.jpg"}, request=request)
        return httpx.Response(200, content=b"jpeg-ok", request=request)

    monkeypatch.setattr(httpx.Client, "send", fake_send)

    for bad_url in (
        "http://i.ytimg.com/sb/s0.jpg",
        "https://127.0.0.1/sb/s0.jpg",
        "https://169.254.169.254/latest/meta-data/",
        "https://evil.example.com/sb/s0.jpg",
        "https://i.ytimg.com/redirect-bad",
    ):
        with pytest.raises(ValueError):
            sb_mod._default_fetch_bytes(bad_url)

    assert seen == ["https://i.ytimg.com/redirect-bad"]
    assert sb_mod._default_fetch_bytes("https://i.ytimg.com/redirect-good") == b"jpeg-ok"
    assert seen[-2:] == ["https://i.ytimg.com/redirect-good", "https://i9.ytimg.com/sb/ok.jpg"]


def test_write_jpeg_atomically_blocks_path_escape_outside_base_dir(tmp_path):
    base_dir = tmp_path / "source"
    base_dir.mkdir()
    outside = tmp_path / "escape.jpg"
    crop = Image.new("RGB", (16, 16), (100, 100, 100))

    ok = StoryboardExtractor._write_jpeg_atomically(crop, str(outside), base_dir=str(base_dir))
    assert ok is False
    assert not outside.exists()

    inside = base_dir / "thumb_1.jpg"
    assert StoryboardExtractor._write_jpeg_atomically(crop, str(inside), base_dir=str(base_dir)) is True
    assert inside.exists()


def test_download_sheets_reuses_single_pooled_httpx_client_per_batch(monkeypatch, tmp_path):
    import httpx

    init_lock = threading.Lock()
    init_count = 0
    seen_urls = []
    real_client = httpx.Client
    sheet_jpeg_0 = _encode_grid_sheet(64, 36, 2, 1, {(0, 0): (220, 20, 20), (0, 1): (20, 220, 20)})
    sheet_jpeg_1 = _encode_grid_sheet(64, 36, 2, 1, {(0, 0): (20, 20, 220), (0, 1): (220, 220, 20)})

    class CountingClient(real_client):
        def __init__(self, *args, **kwargs):
            nonlocal init_count
            with init_lock:
                init_count += 1
            super().__init__(*args, **kwargs)

    def fake_send(self, request, **kwargs):
        target = str(request.url)
        seen_urls.append(target)
        if target.endswith("/s0.jpg"):
            return httpx.Response(200, content=b"sheet0", request=request)
        if target.endswith("/s1.jpg"):
            return httpx.Response(302, headers={"location": "https://i9.ytimg.com/sb/s1_real.jpg"}, request=request)
        if target.endswith("/s1_real.jpg"):
            return httpx.Response(200, content=b"sheet1", request=request)
        if target.endswith("/s2.jpg"):
            return httpx.Response(302, headers={"location": "http://127.0.0.1/secret"}, request=request)
        if target.endswith("/s3.jpg"):
            return httpx.Response(200, content=b"sheet3", request=request)
        if target.endswith("/e0.jpg"):
            return httpx.Response(200, content=sheet_jpeg_0, request=request)
        if target.endswith("/e1.jpg"):
            return httpx.Response(200, content=sheet_jpeg_1, request=request)
        return httpx.Response(404, request=request)

    monkeypatch.setattr(httpx, "Client", CountingClient)
    monkeypatch.setattr(CountingClient, "send", fake_send)

    spec = {
        "fragments": [
            {"url": "https://i.ytimg.com/sb/s0.jpg", "duration": 10.0},
            {"url": "https://i.ytimg.com/sb/s1.jpg", "duration": 10.0},
            {"url": "https://i.ytimg.com/sb/s2.jpg", "duration": 10.0},
            {"url": "https://i.ytimg.com/sb/s3.jpg", "duration": 10.0},
        ]
    }
    sheets = StoryboardExtractor().prefetch_sheets(spec)
    assert init_count == 1
    assert sheets == {
        "https://i.ytimg.com/sb/s0.jpg": b"sheet0",
        "https://i.ytimg.com/sb/s1.jpg": b"sheet1",
        "https://i.ytimg.com/sb/s3.jpg": b"sheet3",
    }
    assert "https://i9.ytimg.com/sb/s1_real.jpg" in seen_urls
    assert "http://127.0.0.1/secret" not in seen_urls

    init_count = 0
    extract_boards = [
        {
            "format_id": "sb0",
            "width": 64,
            "height": 36,
            "rows": 1,
            "columns": 2,
            "fps": 0.5,
            "fragments": [
                {"url": "https://i.ytimg.com/sb/e0.jpg", "duration": 4.0},
                {"url": "https://i.ytimg.com/sb/e1.jpg", "duration": 4.0},
            ],
        }
    ]
    out_0 = str(tmp_path / "e0.jpg")
    out_1 = str(tmp_path / "e1.jpg")
    extract_res = StoryboardExtractor().extract_frames(extract_boards, [(1.0, out_0), (5.0, out_1)])
    assert init_count == 1
    assert extract_res == {out_0: True, out_1: True}
    assert os.path.exists(out_0) and os.path.exists(out_1)

    init_count = 0
    custom_sheets = StoryboardExtractor(fetch_bytes=lambda _u: b"custom").prefetch_sheets(spec)
    assert init_count == 0
    assert len(custom_sheets) == 4


def test_storyboard_extractor_handles_corrupt_bytes_and_rgba_png_sheets(tmp_path):
    tile_w, tile_h = 64, 36
    rgba_buf = io.BytesIO()
    Image.new("RGBA", (tile_w * 2, tile_h * 2), (20, 180, 220, 128)).save(rgba_buf, format="PNG")
    rgba_png = rgba_buf.getvalue()

    storyboards = [
        {
            "format_id": "sb0",
            "width": tile_w,
            "height": tile_h,
            "rows": 2,
            "columns": 2,
            "fps": 0.5,
            "fragments": [{"url": "https://sb.invalid/sheet.png", "duration": 8.0}],
        }
    ]

    bad_out = str(tmp_path / "bad.jpg")
    bad_extractor = StoryboardExtractor(fetch_bytes=lambda _u: b"not-an-image")
    assert bad_extractor.extract_frames(storyboards, [(1.0, bad_out)]) == {bad_out: False}
    assert not os.path.exists(bad_out)

    rgba_out = str(tmp_path / "rgba.jpg")
    rgba_extractor = StoryboardExtractor(fetch_bytes=lambda _u: rgba_png)
    assert rgba_extractor.extract_frames(storyboards, [(1.0, rgba_out)]) == {rgba_out: True}
    with Image.open(rgba_out) as img:
        assert img.mode == "RGB"
        assert img.size == (tile_w, tile_h)


def test_storyboard_extractor_extract_frame_bytes_crops_dedupes_and_handles_failures(tmp_path):
    tile_w, tile_h = 80, 45
    sheet0 = _encode_grid_sheet(
        tile_w,
        tile_h,
        2,
        2,
        {
            (0, 0): (220, 20, 20),   # [0, 5) red
            (0, 1): (20, 220, 20),   # [5, 10) green
            (1, 0): (20, 20, 220),   # [10, 15) blue
            (1, 1): (220, 220, 20),  # [15, 20) yellow
        },
    )
    storyboards = [
        {
            "format_id": "sb0",
            "width": tile_w,
            "height": tile_h,
            "rows": 2,
            "columns": 2,
            "fps": 0.2,
            "fragments": [
                {"url": "https://sb.invalid/bytes_0.jpg", "duration": 20.0},
                {"url": "https://sb.invalid/bytes_fail.jpg", "duration": 20.0},
            ],
        }
    ]
    fetch_calls = []

    def fake_fetch(url: str) -> bytes:
        fetch_calls.append(url)
        if url.endswith("bytes_0.jpg"):
            return sheet0
        raise RuntimeError("CDN 404")

    extractor = StoryboardExtractor(fetch_bytes=fake_fetch)
    frames = extractor.extract_frame_bytes(storyboards, [1.0, 6.0, 1.0, 25.0])
    assert list(frames.keys()) == [1.0, 6.0]
    assert fetch_calls.count("https://sb.invalid/bytes_0.jpg") == 1
    assert frames[1.0] != frames[6.0]

    with Image.open(io.BytesIO(frames[1.0])) as img0, Image.open(io.BytesIO(frames[6.0])) as img1:
        assert img0.size == (tile_w, tile_h)
        assert img1.size == (tile_w, tile_h)
        px0 = img0.getpixel((40, 22))
        px1 = img1.getpixel((40, 22))
        assert isinstance(px0, tuple) and isinstance(px1, tuple)
        assert px0[0] > 180 and px0[1] < 60
        assert px1[1] > 180 and px1[0] < 60

    # Prefetched sheets trigger zero extra fetches
    fetch_calls.clear()
    prefetched_frames = extractor.extract_frame_bytes(
        storyboards,
        [11.0],
        prefetched_sheets={"https://sb.invalid/bytes_0.jpg": sheet0},
    )
    assert fetch_calls == []
    assert 11.0 in prefetched_frames

    # Tiny byte budget skips oversized frames gracefully without raising
    assert (
        extractor.extract_frame_bytes(
            storyboards,
            [1.0],
            prefetched_sheets={"https://sb.invalid/bytes_0.jpg": sheet0},
            max_bytes_per_frame=10,
        )
        == {}
    )

    # update_prefetched defaults to False; when True, newly fetched sheets are saved for reuse
    cache = {}
    fetch_calls.clear()
    extractor.extract_frame_bytes(storyboards, [1.0], prefetched_sheets=cache)
    assert cache == {}

    extractor.extract_frame_bytes(
        storyboards,
        [1.0],
        prefetched_sheets=cache,
        update_prefetched=True,
    )
    assert "https://sb.invalid/bytes_0.jpg" in cache

    fetch_calls.clear()
    out_thumb = str(tmp_path / "reused_sheet.jpg")
    assert extractor.extract_frames(
        storyboards,
        [(6.0, out_thumb)],
        prefetched_sheets=cache,
    ) == {out_thumb: True}
    assert fetch_calls == []
