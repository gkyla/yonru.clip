import io
import os
import struct
import sys
import threading
import time
import pytest

backend_path = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if backend_path not in sys.path:
    sys.path.insert(0, backend_path)


def _make_minimal_png(width: int, height: int) -> bytes:
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    ihdr_chunk = struct.pack(">I", len(ihdr)) + b"IHDR" + ihdr + struct.pack(">I", 0)
    idat_chunk = struct.pack(">I", 0) + b"IDAT" + struct.pack(">I", 0)
    iend_chunk = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", 0)
    return b"\x89PNG\r\n\x1a\n" + ihdr_chunk + idat_chunk + iend_chunk


def _make_minimal_jpeg(
    width: int,
    height: int,
    *,
    sof_marker: int = 0xC0,
    exif_orientation: int | None = None,
    endian: str = "<",
) -> bytes:
    parts = [b"\xff\xd8"]
    if exif_orientation is not None:
        byte_order = b"II" if endian == "<" else b"MM"
        tiff_header = byte_order + struct.pack(f"{endian}HI", 42, 8)
        ifd_count = struct.pack(f"{endian}H", 1)
        # Orientation tag 0x0112, type SHORT (3), count 1, value in 4-byte slot
        if endian == "<":
            value_slot = struct.pack("<HH", exif_orientation, 0)
        else:
            value_slot = struct.pack(">HH", exif_orientation, 0)
        ifd_entry = struct.pack(f"{endian}HHI", 0x0112, 3, 1) + value_slot
        next_ifd = struct.pack(f"{endian}I", 0)
        exif_payload = b"Exif\x00\x00" + tiff_header + ifd_count + ifd_entry + next_ifd
        parts.append(b"\xff\xe1" + struct.pack(">H", len(exif_payload) + 2) + exif_payload)

    sof_body = struct.pack(">BHHB", 8, height, width, 3) + b"\x01\x11\x00\x02\x11\x01\x03\x11\x01"
    parts.append(bytes([0xFF, sof_marker]) + struct.pack(">H", len(sof_body) + 2) + sof_body)
    # SOS + EOI
    parts.append(b"\xff\xda\x00\x08\x03\x01\x00\x02\x11\x03\x11\x00\x3f\x00\xff\xd9")
    return b"".join(parts)


def _make_lossy_webp(width: int, height: int) -> bytes:
    # VP8 keyframe frame tag (3 bytes, bit0=0) + start code 9d 01 2a + 14-bit w/h LE
    vp8_payload = b"\x00\x00\x00\x9d\x01\x2a" + struct.pack("<HH", width & 0x3FFF, height & 0x3FFF) + b"\x00\x00"
    chunk = b"VP8 " + struct.pack("<I", len(vp8_payload)) + vp8_payload
    body = b"WEBP" + chunk
    return b"RIFF" + struct.pack("<I", len(body)) + body


def _make_lossless_webp(width: int, height: int) -> bytes:
    bits = ((width - 1) & 0x3FFF) | (((height - 1) & 0x3FFF) << 14)
    vp8l_payload = b"\x2f" + struct.pack("<I", bits)
    padding = b"\x00" if len(vp8l_payload) % 2 == 1 else b""
    chunk = b"VP8L" + struct.pack("<I", len(vp8l_payload)) + vp8l_payload + padding
    body = b"WEBP" + chunk
    return b"RIFF" + struct.pack("<I", len(body)) + body


def _make_vp8x_webp(width: int, height: int, *, flags: int = 0x10, trailing_anim: bool = False) -> bytes:
    w_m1 = (width - 1).to_bytes(3, "little")
    h_m1 = (height - 1).to_bytes(3, "little")
    vp8x_payload = struct.pack("<B", flags) + b"\x00\x00\x00" + w_m1 + h_m1
    body = b"WEBP" + b"VP8X" + struct.pack("<I", len(vp8x_payload)) + vp8x_payload
    if trailing_anim:
        body += b"ANIM" + struct.pack("<I", 6) + b"\x00" * 6
    return b"RIFF" + struct.pack("<I", len(body)) + body


def test_probe_static_image_bytes_and_file_formats_exif_and_animated_webp(tmp_path):
    from core.media_library import (
        MAX_IMAGE_FILE_BYTES,
        probe_static_image_bytes,
        probe_static_image_file,
    )

    assert probe_static_image_bytes(_make_minimal_png(1920, 1080), ".png") == (1920, 1080, "image/png")
    assert probe_static_image_bytes(_make_minimal_jpeg(800, 600), ".jpg") == (800, 600, "image/jpeg")
    assert probe_static_image_bytes(_make_minimal_jpeg(800, 600, sof_marker=0xC2), ".jpeg") == (800, 600, "image/jpeg")

    # EXIF Orientations 5..8 swap natural width and height in both LE and BE TIFF headers
    assert probe_static_image_bytes(_make_minimal_jpeg(800, 600, exif_orientation=1, endian="<"), ".jpg") == (800, 600, "image/jpeg")
    assert probe_static_image_bytes(_make_minimal_jpeg(800, 600, exif_orientation=6, endian="<"), ".jpg") == (600, 800, "image/jpeg")
    assert probe_static_image_bytes(_make_minimal_jpeg(800, 600, exif_orientation=8, endian=">"), ".jpg") == (600, 800, "image/jpeg")

    # Static WebP variants
    assert probe_static_image_bytes(_make_lossy_webp(320, 240), ".webp") == (320, 240, "image/webp")
    assert probe_static_image_bytes(_make_lossless_webp(128, 64), ".webp") == (128, 64, "image/webp")
    assert probe_static_image_bytes(_make_vp8x_webp(400, 200), ".webp") == (400, 200, "image/webp")

    # File-based probing matches byte probing
    webp_path = tmp_path / "static.webp"
    webp_path.write_bytes(_make_vp8x_webp(512, 256))
    assert probe_static_image_file(str(webp_path)) == (512, 256, "image/webp")

    # Animated WebP rejection (VP8X flag bit 0x02 or trailing ANIM/ANMF chunks)
    with pytest.raises(ValueError, match="Animated WebP"):
        probe_static_image_bytes(_make_vp8x_webp(100, 100, flags=0x02), ".webp")
    with pytest.raises(ValueError, match="Animated WebP"):
        probe_static_image_bytes(_make_vp8x_webp(100, 100, flags=0x00, trailing_anim=True), ".webp")

    # Format / boundary errors
    with pytest.raises(ValueError, match="Unsupported image format"):
        probe_static_image_bytes(b"GIF89a", ".gif")
    with pytest.raises(ValueError, match="empty"):
        probe_static_image_bytes(b"", ".png")
    with pytest.raises(ValueError, match="20 MB"):
        probe_static_image_bytes(b"\x89PNG\r\n\x1a\n" + b"\x00" * MAX_IMAGE_FILE_BYTES, ".png")
    with pytest.raises(ValueError):
        probe_static_image_bytes(b"not_png_bytes", ".png")
    with pytest.raises(ValueError):
        probe_static_image_bytes(b"\xff\xd8\xff\xd9", ".jpg")


def test_workspace_media_library_stat_cached_list_and_save_modes(tmp_path, monkeypatch):
    import json
    from core.media_library import WorkspaceMediaLibrary

    lib = WorkspaceMediaLibrary(output_dir=str(tmp_path / "temp_assets"))

    png_small = _make_minimal_png(40, 20)
    png_large = _make_minimal_png(120, 60)

    res_create = lib.save_item("image", "Logo Badge!.png", png_small, on_duplicate="prompt")
    assert res_create["status"] == "created"
    item = res_create["item"]
    assert item["width"] == 40
    assert item["height"] == 20
    assert item["mime_type"] == "image/png"
    assert item["url"] == f"/assets/image_library/{item['filename']}"

    # Warm stat-cached list_items avoids re-reading JSON
    import builtins

    real_open = builtins.open
    open_calls = 0

    def spy_open(file, *args, **kwargs):
        nonlocal open_calls
        if str(file).endswith("image_library.json"):
            open_calls += 1
        return real_open(file, *args, **kwargs)

    monkeypatch.setattr(builtins, "open", spy_open)
    assert len(lib.list_items("image")) == 1
    assert len(lib.list_items("image")) == 1
    assert open_calls == 0

    # External disk edit changes size/mtime -> cache invalidates automatically
    catalog_path = os.path.join(lib.image_dir, "image_library.json")
    with real_open(catalog_path, "r", encoding="utf-8") as f:
        existing_catalog = json.load(f)
    existing_catalog[0]["name"] = "ExternallyUpdated.png"
    with real_open(catalog_path, "w", encoding="utf-8") as f:
        json.dump(existing_catalog, f, indent=2)
    items_after_edit = lib.list_items("image")
    assert items_after_edit[0]["name"] == "ExternallyUpdated.png"
    assert open_calls == 1
    monkeypatch.undo()

    # Duplicate handling: prompt, use_existing, replace updates image dimensions
    dup = lib.save_item("image", "Logo Badge!.png", png_large, on_duplicate="prompt")
    assert dup["status"] == "duplicate"
    existing = lib.save_item("image", "Logo Badge!.png", png_large, on_duplicate="use_existing")
    assert existing["status"] == "existing"
    assert existing["item"]["width"] == 40

    replaced = lib.save_item("image", "Logo Badge!.png", png_large, on_duplicate="replace")
    assert replaced["status"] == "replaced"
    assert replaced["item"]["width"] == 120
    assert replaced["item"]["height"] == 60


def test_workspace_media_library_unlocked_delete_concurrency_and_disambiguation(tmp_path):
    from core.media_library import WorkspaceMediaLibrary

    lib = WorkspaceMediaLibrary(output_dir=str(tmp_path / "temp_assets"))
    first = lib.save_item("audio", "sfx.mp3", b"OLD_AUDIO", duration=1.0)["item"]

    entered_ref_check = threading.Event()
    release_ref_check = threading.Event()
    delete_result: dict = {}

    def slow_ref_check(kind, filename, url):
        entered_ref_check.set()
        assert release_ref_check.wait(timeout=3.0)
        return False

    def run_delete():
        delete_result["value"] = lib.delete_item("audio", first["id"], is_referenced=slow_ref_check)

    t = threading.Thread(target=run_delete)
    t.start()
    assert entered_ref_check.wait(timeout=2.0)

    # Concurrent save while delete_item waits in slow_ref_check must NOT block or overwrite old file
    t0 = time.monotonic()
    second = lib.save_item("audio", "sfx.mp3", b"NEW_AUDIO", duration=2.0, on_duplicate="prompt")
    elapsed = time.monotonic() - t0
    assert elapsed < 1.0
    assert second["status"] == "created"
    assert second["item"]["filename"] != first["filename"]

    release_ref_check.set()
    t.join(timeout=3.0)

    assert delete_result["value"]["status"] == "deleted"
    assert delete_result["value"]["file_retained"] is False
    assert not os.path.exists(os.path.join(lib.audio_dir, first["filename"]))
    new_disk_path = os.path.join(lib.audio_dir, second["item"]["filename"])
    assert os.path.isfile(new_disk_path)
    with open(new_disk_path, "rb") as f:
        assert f.read() == b"NEW_AUDIO"


def test_workspace_media_library_resolve_asset_confinement_dim_cache_and_reconcile(tmp_path, monkeypatch):
    import core.media_library as ml
    from core.media_library import WorkspaceMediaLibrary, reconcile_image_layer

    static_audio_dir = tmp_path / "static_audio"
    static_audio_dir.mkdir(parents=True, exist_ok=True)
    preset_file = static_audio_dir / "bleep.wav"
    preset_file.write_bytes(b"BLEEP_WAV")

    outside_file = tmp_path / "secret.mp3"
    outside_file.write_bytes(b"SECRET")

    lib = WorkspaceMediaLibrary(
        output_dir=str(tmp_path / "temp_assets"),
        static_audio_dir=str(static_audio_dir),
    )

    # Symlink escape inside audio_library & static_audio is rejected
    os.symlink(str(outside_file), os.path.join(lib.audio_dir, "escape.mp3"))
    assert lib.resolve_asset("audio", "/assets/audio_library/escape.mp3") is None
    assert lib.resolve_asset("audio", "/assets/audio_library/../../secret.mp3") is None

    # Nested audio path rejected
    nested_dir = os.path.join(lib.audio_dir, "nested")
    os.makedirs(nested_dir, exist_ok=True)
    with open(os.path.join(nested_dir, "bad.mp3"), "wb") as f:
        f.write(b"NESTED")
    assert lib.resolve_asset("audio", "/assets/audio_library/nested/bad.mp3") is None

    # Preset path requires allow_static_presets=True
    assert lib.resolve_asset("audio", "/audio/bleep.wav?v=1", allow_static_presets=False) is None
    preset_asset = lib.resolve_asset("audio", "/audio/bleep.wav?v=1", allow_static_presets=True)
    assert preset_asset is not None
    assert preset_asset.source == "static_preset"
    assert preset_asset.local_path == os.path.realpath(str(preset_file))

    # Image dim probing is stat-cached across repeated resolves
    saved_img = lib.save_item("image", "badge.png", _make_minimal_png(100, 50))["item"]
    probe_calls = 0
    orig_probe_file = ml.probe_static_image_file

    def spy_probe_file(file_path, ext=None):
        nonlocal probe_calls
        probe_calls += 1
        return orig_probe_file(file_path, ext=ext)

    monkeypatch.setattr(ml, "probe_static_image_file", spy_probe_file)
    a1 = lib.resolve_asset("image", f"http://localhost:8000{saved_img['url']}?t=1")
    a2 = lib.resolve_asset("image", f"{saved_img['url']}#frag")
    assert a1 is not None and a2 is not None
    assert a1.width == 100 and a1.height == 50
    assert probe_calls == 1

    # reconcile_image_layer updates height & natural dims using crop ratio
    reconciled = reconcile_image_layer(
        {
            "id": "img-1",
            "src": saved_img["url"],
            "width": 400,
            "height": 400,
            "naturalWidth": 100,
            "naturalHeight": 100,
            "crop": {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0},
        },
        a1,
    )
    assert reconciled["naturalWidth"] == 100
    assert reconciled["naturalHeight"] == 50
    assert reconciled["height"] == 200
