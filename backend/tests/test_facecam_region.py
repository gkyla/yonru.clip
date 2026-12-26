import json
import math
import os
import sys
import pytest
from fastapi.testclient import TestClient

backend_path = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if backend_path not in sys.path:
    sys.path.insert(0, backend_path)

import main
from main import app
from core.asset_repository import AssetRepository
from core.clip_session_store import ClipSessionStore
from core.face_tracker import MockFaceTracker


def _create_source_folder(sources_dir: str, folder_name: str, metadata: dict | None = None) -> str:
    folder_path = os.path.join(sources_dir, folder_name)
    os.makedirs(folder_path, exist_ok=True)
    meta = {
        "video_id": folder_name[-11:] if len(folder_name) >= 11 else "testvid1234",
        "title": "Test Gaming Stream",
        "channel": "Streamer",
        "added_at": 1700000000.0,
        "content_mode": "gaming",
        "heatmap": [{"start_time": 0.0, "end_time": 10.0, "value": 0.8}],
        **(metadata or {}),
    }
    with open(os.path.join(folder_path, "metadata.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f)
    return folder_path


@pytest.fixture
def env_with_temp_storage(tmp_path, monkeypatch):
    clips_dir = tmp_path / "temp_assets" / "clips"
    sources_dir = tmp_path / "temp_assets" / "sources"
    output_dir = tmp_path / "temp_assets"
    clips_dir.mkdir(parents=True, exist_ok=True)
    sources_dir.mkdir(parents=True, exist_ok=True)

    mock_tracker = MockFaceTracker(mock_result=[{"time": 0.0, "x": 960}])
    test_repo = AssetRepository(output_dir=str(output_dir))
    test_store = ClipSessionStore(
        clips_dir=str(clips_dir),
        output_dir=str(output_dir),
        face_tracker=mock_tracker,
    )

    monkeypatch.setattr(main, "asset_repository", test_repo)
    monkeypatch.setattr(main, "clip_session_store", test_store)
    if hasattr(main, "workflow_coordinator"):
        monkeypatch.setattr(main.workflow_coordinator, "asset_repository", test_repo)
        monkeypatch.setattr(main.workflow_coordinator, "clip_session_store", test_store)
    if hasattr(main, "render_engine"):
        monkeypatch.setattr(main.render_engine, "clip_session_store", test_store)
        monkeypatch.setattr(main.render_engine, "asset_repository", test_repo, raising=False)

    return TestClient(app), test_repo, test_store, str(sources_dir), str(clips_dir), str(output_dir)


def test_asset_repository_source_facecam_box_persistence_and_validation(env_with_temp_storage):
    _, repo, _, sources_dir, _, _ = env_with_temp_storage
    folder_name = "Gaming_VOD_abc12345678"
    folder_path = _create_source_folder(sources_dir, folder_name)

    # Initially None
    assert repo.get_source_facecam_box(folder_name) is None
    info_before = repo.get_cached_video_by_folder(folder_name)
    assert info_before is not None
    assert info_before["facecam_box"] is None

    # Save valid box
    box = {"x": 0.02, "y": 0.04, "w": 0.25, "h": 0.25}
    saved = repo.set_source_facecam_box(folder_name, box)
    assert saved == box
    assert repo.get_source_facecam_box(folder_name) == box

    # Metadata preserves existing keys
    with open(os.path.join(folder_path, "metadata.json"), "r", encoding="utf-8") as f:
        disk_meta = json.load(f)
    assert disk_meta["title"] == "Test Gaming Stream"
    assert disk_meta["content_mode"] == "gaming"
    assert disk_meta["heatmap"] == [{"start_time": 0.0, "end_time": 10.0, "value": 0.8}]
    assert disk_meta["facecam_box"] == box

    # Catalog cache invalidated so read endpoints return updated box
    info_after = repo.get_cached_video_by_folder(folder_name)
    assert info_after is not None
    assert info_after["facecam_box"] == box
    listed = repo.list_cached_videos()
    assert listed[0]["facecam_box"] == box

    # Clear with None
    assert repo.set_source_facecam_box(folder_name, None) is None
    assert repo.get_source_facecam_box(folder_name) is None

    # Missing folder raises FileNotFoundError
    with pytest.raises(FileNotFoundError):
        repo.get_source_facecam_box("missing_folder_12345678901")
    with pytest.raises(FileNotFoundError):
        repo.set_source_facecam_box("missing_folder_12345678901", box)

    # Traversal / reserved names raise ValueError
    for bad_folder in ("folder..", "../evil", "nul", "CON", "aux"):
        with pytest.raises(ValueError):
            repo.get_source_facecam_box(bad_folder)
        with pytest.raises(ValueError):
            repo.set_source_facecam_box(bad_folder, box)

    # Invalid boxes raise ValueError
    for bad_box in (
        {"x": -0.1, "y": 0.0, "w": 0.2, "h": 0.2},
        {"x": 0.0, "y": 0.0, "w": 0.0, "h": 0.2},
        {"x": 0.8, "y": 0.0, "w": 0.3, "h": 0.2},
        {"x": 0.0, "y": 0.9, "w": 0.2, "h": 0.2},
        {"x": True, "y": 0.0, "w": 0.2, "h": 0.2},
        {"x": math.nan, "y": 0.0, "w": 0.2, "h": 0.2},
        {"x": 0.1, "y": 0.1, "w": 0.2},
    ):
        with pytest.raises(ValueError):
            repo.set_source_facecam_box(folder_name, bad_box)


def test_source_facecam_box_http_endpoints(env_with_temp_storage):
    client, _, _, sources_dir, _, _ = env_with_temp_storage
    folder_name = "Stream_Clip_xyz98765432"
    _create_source_folder(sources_dir, folder_name)

    # GET initially returns None
    res_get = client.get(f"/api/cached/{folder_name}/facecam-box")
    assert res_get.status_code == 200
    assert res_get.json() == {
        "status": "ok",
        "folder_name": folder_name,
        "facecam_box": None,
    }

    # PUT saves valid box
    box = {"x": 0.72, "y": 0.03, "w": 0.25, "h": 0.25}
    res_put = client.put(
        f"/api/cached/{folder_name}/facecam-box",
        json={"facecam_box": box},
    )
    assert res_put.status_code == 200
    assert res_put.json() == {
        "status": "ok",
        "folder_name": folder_name,
        "facecam_box": box,
    }

    # GET reflects persisted box
    res_get2 = client.get(f"/api/cached/{folder_name}/facecam-box")
    assert res_get2.status_code == 200
    assert res_get2.json()["facecam_box"] == box

    # PUT null clears box
    res_clear = client.put(
        f"/api/cached/{folder_name}/facecam-box",
        json={"facecam_box": None},
    )
    assert res_clear.status_code == 200
    assert res_clear.json()["facecam_box"] is None

    # Missing key -> 400
    res_missing = client.put(f"/api/cached/{folder_name}/facecam-box", json={})
    assert res_missing.status_code == 400

    # Invalid box -> 400
    res_invalid = client.put(
        f"/api/cached/{folder_name}/facecam-box",
        json={"facecam_box": {"x": 0.9, "y": 0.0, "w": 0.3, "h": 0.2}},
    )
    assert res_invalid.status_code == 400

    # Nonexistent folder -> 404
    assert client.get("/api/cached/missing_vid_12345678901/facecam-box").status_code == 404
    assert (
        client.put(
            "/api/cached/missing_vid_12345678901/facecam-box",
            json={"facecam_box": box},
        ).status_code
        == 404
    )

    # Path traversal / reserved names -> 400
    for bad_folder in ("folder..", "nul", "con"):
        assert client.get(f"/api/cached/{bad_folder}/facecam-box").status_code == 400
        assert (
            client.put(
                f"/api/cached/{bad_folder}/facecam-box",
                json={"facecam_box": box},
            ).status_code
            == 400
        )


def test_clip_session_roundtrips_gaming_split_and_default_style_strips_facecam_box(
    env_with_temp_storage,
):
    client, _, store, _, clips_dir, _ = env_with_temp_storage
    folder_name = "Gaming_Session_abc12345678"
    clip_id = "0_15_clutch"
    clip_dir = os.path.join(clips_dir, folder_name, clip_id)
    os.makedirs(clip_dir, exist_ok=True)
    with open(os.path.join(clip_dir, "video.mp4"), "w", encoding="utf-8") as f:
        f.write("dummy")

    box = {"x": 0.05, "y": 0.06, "w": 0.24, "h": 0.24}
    res_put = client.put(
        f"/api/clip-session/{folder_name}/{clip_id}",
        json={
            "style_settings": {
                "videoLayout": "gaming_split",
                "gamingSplitRatio": 0.8,
                "gameplayMode": "fit",
                "gameplayPanX": 140,
                "facecamBox": box,
            }
        },
    )
    assert res_put.status_code == 200

    res_get = client.get(f"/api/clip-session/{folder_name}/{clip_id}")
    assert res_get.status_code == 200
    styles = res_get.json()["session"]["style_settings"]
    assert styles["videoLayout"] == "gaming_split"
    assert styles["gamingSplitRatio"] == 0.5
    assert styles["gameplayMode"] == "fit"
    assert styles["gameplayPanX"] == 100.0
    assert styles["facecamBox"] == box

    # Malformed facecamBox normalizes to None without rejecting the whole session
    res_put_bad = client.put(
        f"/api/clip-session/{folder_name}/{clip_id}",
        json={"style_settings": {"facecamBox": {"x": 0.9, "y": 0.0, "w": 0.5, "h": 0.2}}},
    )
    assert res_put_bad.status_code == 200
    assert (
        client.get(f"/api/clip-session/{folder_name}/{clip_id}").json()["session"][
            "style_settings"
        ]["facecamBox"]
        is None
    )

    # Default global style settings strip source-specific facecamBox
    assert store.save_default_style_settings(
        {
            "videoLayout": "gaming_split",
            "gamingSplitRatio": 0.4,
            "gameplayMode": "fit",
            "gameplayPanX": 30,
            "facecamBox": box,
        }
    )
    defaults = store.get_default_style_settings()
    assert "facecamBox" not in defaults
    assert defaults["videoLayout"] == "gaming_split"
    assert defaults["gamingSplitRatio"] == 0.4
    assert defaults["gameplayMode"] == "fit"
    assert defaults["gameplayPanX"] == 30.0


def test_render_engine_gaming_split_skips_face_tracker_and_serializes_props(tmp_path):
    from types import SimpleNamespace
    from core.asset_repository import MockAssetStore
    from core.render_engine import RemotionRenderEngine, StagedRenderContext

    video_path = tmp_path / "clip.mp4"
    video_path.write_bytes(b"mp4")
    source_box = {"x": 0.03, "y": 0.04, "w": 0.25, "h": 0.25}

    class ExplodingTracker:
        def analyze_video(self, *args, **kwargs):
            raise AssertionError("FaceTracker must be skipped in gaming_split mode")

    mock_assets = MockAssetStore()
    mock_assets.cached_videos.append(
        {"folder_name": "Gaming_VOD_12345678901", "facecam_box": source_box}
    )

    engine = RemotionRenderEngine(
        output_dir=str(tmp_path / "out"),
        face_tracker=ExplodingTracker(),
        asset_repository=mock_assets,
    )

    job = {
        "job_id": "job-1",
        "clip_path": str(video_path),
        "clip_duration": 10.0,
        "video_info": {
            "folder_name": "Gaming_VOD_12345678901",
            "file_path": str(video_path),
        },
        "clip": {"transcript": []},
        "fps": 30.0,
    }

    req = SimpleNamespace(
        job_id="job-1",
        hook_index=0,
        video_layout="gaming_split",
        gaming_split_ratio=0.42,
        gameplay_mode="fit",
        gameplay_pan_x=20.0,
        facecam_box=None,
        landscape_background="blur",
        landscape_blur_radius=20,
        landscape_darkness=40,
        subtitle_position="bottom",
        subtitle_offset=50,
        auto_adaptive_subtitles=True,
        font="Montserrat",
        font_size=50,
        face_tracking=True,
        crop_percent_x=50.0,
        subtitle_sync_offset=0.0,
        subtitle_mode="word",
        timeline_tracks=[],
        subtitle_animation="pop",
        subtitle_highlight_mode="color",
        subtitle_highlight_color="#CFFF50",
        subtitle_text_color="#FFFFFF",
        subtitle_stroke_color="#000000",
        subtitle_stroke_width=0.0,
        subtitle_font_weight=900,
        subtitle_text_transform="uppercase",
        subtitle_background="none",
        subtitle_background_opacity=0.7,
        subtitle_word_spacing=0,
        subtitles_enabled=True,
        volume=1.0,
        fps=30.0,
        transcript=[],
        output_name="gaming_test",
        thumbnail_enabled=False,
        audio_bleep_enabled=False,
    )

    comp = engine.compile_composition(job, req, asset_repository=mock_assets)
    assert comp.video_layout == "gaming_split"
    assert comp.gaming_split_ratio == 0.42
    assert comp.gameplay_mode == "fit"
    assert comp.gameplay_pan_x == 20.0
    assert comp.facecam_box == source_box

    public_dir = tmp_path / "public"
    output_dir = tmp_path / "out"
    public_dir.mkdir(parents=True, exist_ok=True)
    output_dir.mkdir(parents=True, exist_ok=True)

    with StagedRenderContext(comp, "gaming_test", str(output_dir), str(public_dir)) as ctx:
        assert ctx.props_path is not None
        with open(ctx.props_path, "r", encoding="utf-8") as f:
            props = json.load(f)
        assert props["videoLayout"] == "gaming_split"
        assert props["gamingSplitRatio"] == 0.42
        assert props["gameplayMode"] == "fit"
        assert props["gameplayPanX"] == 20.0
        assert props["facecamBox"] == source_box


def test_get_clip_session_strips_stale_facecam_box_from_default_style_settings(
    env_with_temp_storage,
):
    _, _, store, _, clips_dir, output_dir = env_with_temp_storage
    default_style_path = os.path.join(output_dir, "default_style_settings.json")
    stale_box = {"x": 0.72, "y": 0.03, "w": 0.25, "h": 0.25}
    with open(default_style_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "font": "Montserrat",
                "gamingSplitRatio": 0.4,
                "volume": 0.8,
                "facecamBox": stale_box,
            },
            f,
        )

    folder_name = "Fresh_Gaming_abc12345678"
    clip_id = "0_12_intro"
    os.makedirs(os.path.join(clips_dir, folder_name, clip_id), exist_ok=True)

    session = store.get_clip_session(folder_name, clip_id, ensure_crop_map=False)
    assert session["style_settings"].get("facecamBox") is None
    assert session["style_settings"]["gamingSplitRatio"] == 0.4

    with open(default_style_path, "r", encoding="utf-8") as f:
        healed_defaults = json.load(f)
    assert "facecamBox" not in healed_defaults
    assert "volume" not in healed_defaults
    assert healed_defaults["gamingSplitRatio"] == 0.4

    clip_style_path = os.path.join(clips_dir, folder_name, clip_id, "style_settings.json")
    with open(clip_style_path, "r", encoding="utf-8") as f:
        created_clip_style = json.load(f)
    assert "facecamBox" not in created_clip_style
    assert created_clip_style["gamingSplitRatio"] == 0.4

