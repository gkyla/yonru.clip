import os
import sys
import threading

import cv2
import numpy as np
import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.storyboard_extractor import StoryboardExtractor


def _encode_grid_sheet(tile_w: int, tile_h: int, cols: int, rows: int, colors_by_cell: dict) -> bytes:
    canvas = np.zeros((tile_h * rows, tile_w * cols, 3), dtype=np.uint8)
    for (r, c), bgr in colors_by_cell.items():
        y0, y1 = r * tile_h, (r + 1) * tile_h
        x0, x1 = c * tile_w, (c + 1) * tile_w
        canvas[y0:y1, x0:x1] = bgr
    ok, buf = cv2.imencode(".jpg", canvas, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
    assert ok
    return buf.tobytes()


def test_storyboard_extractor_slices_multiple_hooks_and_deduplicates_sheet_downloads(tmp_path):
    tile_w, tile_h, cols, rows = 80, 45, 2, 2
    sheet0 = _encode_grid_sheet(
        tile_w,
        tile_h,
        cols,
        rows,
        {
            (0, 0): (20, 20, 220),   # t in [0, 5)
            (0, 1): (20, 220, 20),   # t in [5, 10)
            (1, 0): (220, 20, 20),   # t in [10, 15)
            (1, 1): (20, 220, 220),  # t in [15, 20)
        },
    )
    # Partial second sheet (only 1 row of 2 columns)
    sheet1 = _encode_grid_sheet(
        tile_w,
        tile_h,
        cols,
        1,
        {
            (0, 0): (220, 20, 220),  # t in [20, 25)
            (0, 1): (220, 220, 20),  # t in [25, 30)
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

    img_a = cv2.imread(out_a)
    img_b = cv2.imread(out_b)
    img_c = cv2.imread(out_c)
    assert img_a is not None and img_a.shape[:2] == (tile_h, tile_w)
    assert img_b is not None and img_b.shape[:2] == (tile_h, tile_w)
    assert img_c is not None and img_c.shape[:2] == (tile_h, tile_w)
    # Center pixel BGR checks (JPEG tolerant)
    assert img_a[22, 40][1] > 180 and img_a[22, 40][2] < 60
    assert img_b[22, 40][1] > 180 and img_b[22, 40][2] > 180
    assert img_c[22, 40][0] > 180 and img_c[22, 40][1] > 180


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
    crop = np.full((16, 16, 3), 100, dtype=np.uint8)

    ok = StoryboardExtractor._write_jpeg_atomically(crop, str(outside), base_dir=str(base_dir))
    assert ok is False
    assert not outside.exists()

    inside = base_dir / "thumb_1.jpg"
    assert StoryboardExtractor._write_jpeg_atomically(crop, str(inside), base_dir=str(base_dir)) is True
    assert inside.exists()
