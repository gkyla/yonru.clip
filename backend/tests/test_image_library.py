import os
import json
import struct
import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

import sys

backend_path = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if backend_path not in sys.path:
    sys.path.insert(0, backend_path)

import main
from main import app
from core.clip_session_store import ClipSessionStore


def _make_png_bytes(width: int = 32, height: int = 24, rgba: tuple[int, int, int, int] = (255, 0, 128, 128)) -> bytes:
    arr = np.zeros((height, width, 4), dtype=np.uint8)
    arr[:, :] = [rgba[2], rgba[1], rgba[0], rgba[3]]
    ok, buf = cv2.imencode(".png", arr)
    assert ok
    return buf.tobytes()


def _make_jpg_bytes(width: int = 40, height: int = 20) -> bytes:
    arr = np.zeros((height, width, 3), dtype=np.uint8)
    arr[:, :] = [40, 180, 220]
    ok, buf = cv2.imencode(".jpg", arr)
    assert ok
    return buf.tobytes()


def _make_static_webp_bytes(width: int = 28, height: int = 16) -> bytes:
    arr = np.zeros((height, width, 3), dtype=np.uint8)
    arr[:, :] = [12, 200, 90]
    ok, buf = cv2.imencode(".webp", arr)
    assert ok
    return buf.tobytes()


def _make_animated_webp_bytes() -> bytes:
    """Minimal synthetic RIFF WEBP container containing a VP8X chunk with Animation flag (0x02)."""
    vp8x_flags = struct.pack("<I", 0x02) + b"\x1f\x00\x00" + b"\x17\x00\x00"  # 10 bytes
    vp8x_chunk = b"VP8X" + struct.pack("<I", len(vp8x_flags)) + vp8x_flags
    anim_chunk = b"ANIM" + struct.pack("<I", 6) + b"\x00" * 6
    body = b"WEBP" + vp8x_chunk + anim_chunk
    return b"RIFF" + struct.pack("<I", len(body)) + body


@pytest.fixture
def image_library_client(tmp_path, monkeypatch):
    """Configures FastAPI TestClient with isolated temp_assets for WorkspaceMediaLibrary and ClipSessionStore."""
    from core.media_library import WorkspaceMediaLibrary

    output_dir = tmp_path / "temp_assets"
    clips_dir = output_dir / "clips"
    clips_dir.mkdir(parents=True, exist_ok=True)

    test_clip_store = ClipSessionStore(clips_dir=str(clips_dir), output_dir=str(output_dir))
    test_media_library = WorkspaceMediaLibrary(output_dir=str(output_dir))

    monkeypatch.setattr(main, "clip_session_store", test_clip_store)
    monkeypatch.setattr(main, "media_library", test_media_library, raising=False)

    return TestClient(app), test_media_library, str(clips_dir), str(output_dir)


def test_upload_validate_and_list_image_library_items(image_library_client):
    """Uploading valid static PNG/JPG/WebP persists exact bytes & probed dimensions; invalid formats/animated/oversized return 400."""
    client, _, _, output_dir = image_library_client

    res_empty = client.get("/api/image-library")
    assert res_empty.status_code == 200
    assert res_empty.json() == {"status": "ok", "items": []}

    png_bytes = _make_png_bytes(width=64, height=32)
    res_upload = client.post(
        "/api/image-library",
        files={"file": ("logo_badge.png", png_bytes, "image/png")},
        data={"on_duplicate": "prompt"},
    )
    assert res_upload.status_code == 200
    payload = res_upload.json()
    assert payload["status"] == "created"
    item = payload["item"]
    assert item["name"] == "logo_badge.png"
    assert item["url"].startswith("/assets/image_library/")
    assert item["width"] == 64
    assert item["height"] == 32
    assert item["mime_type"] == "image/png"
    assert item["size"] == len(png_bytes)

    rel_filename = item["url"].replace("/assets/image_library/", "")
    saved_file_path = os.path.join(output_dir, "image_library", rel_filename)
    assert os.path.exists(saved_file_path)
    with open(saved_file_path, "rb") as f:
        assert f.read() == png_bytes

    # JPG and static WebP also succeed with probed dimensions
    res_jpg = client.post(
        "/api/image-library",
        files={"file": ("photo.jpg", _make_jpg_bytes(40, 20), "image/jpeg")},
    )
    assert res_jpg.status_code == 200
    assert res_jpg.json()["item"]["width"] == 40
    assert res_jpg.json()["item"]["height"] == 20

    res_webp = client.post(
        "/api/image-library",
        files={"file": ("sticker.webp", _make_static_webp_bytes(28, 16), "image/webp")},
    )
    assert res_webp.status_code == 200
    assert res_webp.json()["item"]["width"] == 28
    assert res_webp.json()["item"]["height"] == 16

    res_list = client.get("/api/image-library")
    assert res_list.status_code == 200
    items = res_list.json()["items"]
    assert len(items) == 3

    # Rejects GIF, SVG, fake PNG bytes, animated WebP, and > 20 MB files
    assert client.post(
        "/api/image-library",
        files={"file": ("anim.gif", b"GIF89a\x01\x00\x01\x00", "image/gif")},
    ).status_code == 400

    assert client.post(
        "/api/image-library",
        files={"file": ("vector.svg", b"<svg xmlns='http://www.w3.org/2000/svg'></svg>", "image/svg+xml")},
    ).status_code == 400

    assert client.post(
        "/api/image-library",
        files={"file": ("corrupt.png", b"not_actually_a_png_file", "image/png")},
    ).status_code == 400

    assert client.post(
        "/api/image-library",
        files={"file": ("animated.webp", _make_animated_webp_bytes(), "image/webp")},
    ).status_code == 400

    oversized = b"\x89PNG\r\n\x1a\n" + b"\x00" * (20 * 1024 * 1024 + 10)
    assert client.post(
        "/api/image-library",
        files={"file": ("huge.png", oversized, "image/png")},
    ).status_code == 400


def test_image_duplicate_detection_prompt_replace_and_use_existing(image_library_client):
    """Duplicate image uploads return status='duplicate' on prompt, preserve existing on use_existing, and overwrite updating dimensions on replace."""
    client, _, _, output_dir = image_library_client

    original_bytes = _make_png_bytes(width=32, height=16, rgba=(10, 20, 30, 255))
    res1 = client.post(
        "/api/image-library",
        files={"file": ("watermark.png", original_bytes, "image/png")},
        data={"on_duplicate": "prompt"},
    )
    assert res1.status_code == 200
    orig_item = res1.json()["item"]

    # 1. Same filename with different pixels triggers duplicate status without overwriting disk file
    modified_bytes = _make_png_bytes(width=80, height=40, rgba=(240, 200, 10, 200))
    res_dup = client.post(
        "/api/image-library",
        files={"file": ("watermark.png", modified_bytes, "image/png")},
        data={"on_duplicate": "prompt"},
    )
    assert res_dup.status_code == 200
    dup_payload = res_dup.json()
    assert dup_payload["status"] == "duplicate"
    assert dup_payload["item"]["id"] == orig_item["id"]
    assert dup_payload["item"]["width"] == 32
    assert dup_payload["item"]["height"] == 16

    saved_path = os.path.join(output_dir, "image_library", orig_item["filename"])
    with open(saved_path, "rb") as f:
        assert f.read() == original_bytes

    # 2. Duplicate by SHA-256 even with a different filename
    res_sha_dup = client.post(
        "/api/image-library",
        files={"file": ("renamed_copy.png", original_bytes, "image/png")},
        data={"on_duplicate": "prompt"},
    )
    assert res_sha_dup.status_code == 200
    assert res_sha_dup.json()["status"] == "duplicate"
    assert res_sha_dup.json()["item"]["id"] == orig_item["id"]

    # 3. Choosing use_existing returns existing untouched
    res_existing = client.post(
        "/api/image-library",
        files={"file": ("watermark.png", modified_bytes, "image/png")},
        data={"on_duplicate": "use_existing"},
    )
    assert res_existing.status_code == 200
    assert res_existing.json()["status"] == "existing"
    assert res_existing.json()["item"]["width"] == 32

    # 4. Choosing replace overwrites file and updates width/height/size/sha256 without creating a second entry
    res_replace = client.post(
        "/api/image-library",
        files={"file": ("watermark.png", modified_bytes, "image/png")},
        data={"on_duplicate": "replace"},
    )
    assert res_replace.status_code == 200
    rep_payload = res_replace.json()
    assert rep_payload["status"] == "replaced"
    assert rep_payload["item"]["id"] == orig_item["id"]
    assert rep_payload["item"]["width"] == 80
    assert rep_payload["item"]["height"] == 40
    assert rep_payload["item"]["size"] == len(modified_bytes)

    with open(saved_path, "rb") as f:
        assert f.read() == modified_bytes

    items = client.get("/api/image-library").json()["items"]
    assert len(items) == 1


def test_delete_image_library_item_with_safe_reference_cleanup(image_library_client):
    """Deleting an unreferenced image deletes disk file; referenced image removes catalog entry only and disambiguates later uploads."""
    client, _, clips_dir, output_dir = image_library_client

    unref_bytes = _make_png_bytes(width=20, height=20, rgba=(255, 0, 0, 255))
    res_unref = client.post(
        "/api/image-library",
        files={"file": ("unreferenced_sticker.png", unref_bytes, "image/png")},
    )
    unref_item = res_unref.json()["item"]

    ref_bytes = _make_png_bytes(width=48, height=24, rgba=(0, 255, 0, 255))
    res_ref = client.post(
        "/api/image-library",
        files={"file": ("referenced_logo.png", ref_bytes, "image/png")},
    )
    ref_item = res_ref.json()["item"]

    # Seed a saved clip session whose Image Track references referenced_logo.png
    clip_dir = os.path.join(clips_dir, "sample_source", "clip_10_25")
    os.makedirs(clip_dir, exist_ok=True)
    with open(os.path.join(clip_dir, "timeline.json"), "w", encoding="utf-8") as f:
        json.dump(
            [
                {
                    "id": "image",
                    "name": "Image 1",
                    "type": "image",
                    "items": [
                        {
                            "id": "img-1",
                            "type": "image",
                            "name": "referenced_logo.png",
                            "src": f"http://localhost:8000{ref_item['url']}",
                            "start": 0.0,
                            "duration": 5.0,
                        }
                    ],
                }
            ],
            f,
        )

    # 1. Delete unreferenced -> removed from catalog AND disk file removed
    del_unref = client.delete(f"/api/image-library/{unref_item['id']}")
    assert del_unref.status_code == 200
    assert del_unref.json()["status"] == "deleted"
    assert del_unref.json()["file_retained"] is False
    assert not os.path.exists(os.path.join(output_dir, "image_library", unref_item["filename"]))

    # 2. Delete referenced -> removed from catalog, disk file retained
    del_ref = client.delete(f"/api/image-library/{ref_item['id']}")
    assert del_ref.status_code == 200
    assert del_ref.json()["status"] == "deleted"
    assert del_ref.json()["file_retained"] is True
    assert os.path.exists(os.path.join(output_dir, "image_library", ref_item["filename"]))

    # 3. Missing ID returns 404
    assert client.delete("/api/image-library/nonexistent").status_code == 404

    # Catalog is empty
    assert client.get("/api/image-library").json()["items"] == []

    # 4. Re-uploading same filename disambiguates without clobbering retained file
    new_bytes = _make_png_bytes(width=64, height=64, rgba=(0, 0, 255, 255))
    res_new = client.post(
        "/api/image-library",
        files={"file": ("referenced_logo.png", new_bytes, "image/png")},
    )
    assert res_new.status_code == 200
    new_item = res_new.json()["item"]
    assert new_item["filename"] != ref_item["filename"]
    with open(os.path.join(output_dir, "image_library", ref_item["filename"]), "rb") as f:
        assert f.read() == ref_bytes


def test_compile_composition_and_staged_render_context_for_image_layers(tmp_path):
    """compile_composition orders visible Image Tracks bottom-to-top, and StagedRenderContext stages/reconciles/cleans image files."""
    import main as backend_main
    from core.render_engine import (
        RemotionRenderEngine,
        RenderComposition,
        StagedRenderContext,
    )

    assets_dir = tmp_path / "temp_assets"
    image_lib_dir = assets_dir / "image_library"
    image_lib_dir.mkdir(parents=True, exist_ok=True)
    logo_bytes = _make_png_bytes(width=100, height=50, rgba=(255, 255, 0, 255))
    logo_file = image_lib_dir / "logo.png"
    logo_file.write_bytes(logo_bytes)

    dummy_video = tmp_path / "source.mp4"
    dummy_video.write_bytes(b"DUMMY_VIDEO")

    output_dir = tmp_path / "output"
    remotion_public = tmp_path / "remotion_public"

    # Verify compile_composition resolves image tracks bottom-to-top & ignores hidden image tracks
    class TestableEngine(RemotionRenderEngine):
        def _render_comp(self, comp, out_filename, cancel_event=None):
            return None

    engine = TestableEngine(output_dir=str(output_dir), image_library_dir=str(image_lib_dir))
    req = backend_main.RenderRequest(
        job_id="job_img_test",
        timeline_tracks=[
            {
                "id": "image-3",
                "name": "Image 3",
                "type": "image",
                "hidden": True,
                "items": [{"id": "img-hidden", "src": "/assets/image_library/logo.png", "start": 0.0, "duration": 30.0}],
            },
            {
                "id": "image-2",
                "name": "Image 2",
                "type": "image",
                "hidden": False,
                "items": [{"id": "img-top", "src": "/assets/image_library/logo.png?t=999", "start": 1.0, "duration": 4.0, "width": 400, "height": 400, "naturalWidth": 100, "naturalHeight": 100, "crop": {"x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0}}],
            },
            {
                "id": "image",
                "name": "Image 1",
                "type": "image",
                "hidden": False,
                "items": [{"id": "img-bottom", "src": "http://localhost:8000/assets/image_library/logo.png?t=123", "start": 0.0, "duration": 5.0, "width": 400, "height": 200, "naturalWidth": 100, "naturalHeight": 50}],
            },
            {"id": "video", "name": "Main Video", "type": "video", "items": [{"id": "v1", "start": 0.0, "duration": 10.0}]},
        ],
        transcript=[],
    )
    mock_job = {
        "clip_path": str(dummy_video),
        "video_info": {"file_path": str(dummy_video), "duration": 10.0, "fps": 30.0},
        "hooks": [],
    }

    comp = engine.compile_composition(mock_job, req)
    assert [i["id"] for i in (comp.timeline_image_items or [])] == ["img-bottom", "img-top"]
    # Hidden image track (30s) must not extend clip duration past 10s
    assert comp.clip_duration == 10.0

    # Staging copies image files into public/, reconciles replaced dimensions, blocks traversal, and cleans up on exit
    bad_file = image_lib_dir / "corrupt.png"
    bad_file.write_bytes(b"NOT_A_PNG_FILE")
    comp_stage = RenderComposition(
        original_video=str(dummy_video),
        crop_center_x=960,
        timeline_image_items=[
            *(comp.timeline_image_items or []),
            {"id": "img-traversal", "src": "/assets/image_library/../../secret.png", "start": 0.0, "duration": 2.0},
            {"id": "img-external", "src": "https://example.com/external.gif", "start": 0.0, "duration": 2.0},
            {"id": "img-corrupt", "src": "/assets/image_library/corrupt.png", "start": 0.0, "duration": 2.0},
        ],
    )

    ctx = StagedRenderContext(
        comp_stage,
        out_filename="clip_img_test.mp4",
        output_dir=str(output_dir),
        public_dir=str(remotion_public),
        image_library_dir=str(image_lib_dir),
    )

    staged_src = ""
    with ctx:
        assert ctx.props_path is not None
        with open(ctx.props_path, "r", encoding="utf-8") as f:
            props = json.load(f)
        staged_images = props["timelineImageItems"]
        assert len(staged_images) == 5
        staged_src = staged_images[0]["src"]
        assert staged_src.startswith("image_clip_img_test.mp4_")
        assert staged_images[1]["src"] == staged_src
        assert len(ctx.staged_image_paths) == 1
        staged_file = remotion_public / staged_src
        assert staged_file.exists()
        assert staged_file.read_bytes() == logo_bytes

        # img-top had outdated 100x100 metadata (width 400, height 400); replaced 100x50 image reconciles height -> 200
        assert staged_images[1]["naturalWidth"] == 100
        assert staged_images[1]["naturalHeight"] == 50
        assert staged_images[1]["width"] == 400
        assert staged_images[1]["height"] == 200

        # Traversal, non-library, and corrupt items are never staged into public/
        assert staged_images[2]["src"] == ""
        assert staged_images[3]["src"] == ""
        assert staged_images[4]["src"] == ""

    assert not (remotion_public / staged_src).exists()



