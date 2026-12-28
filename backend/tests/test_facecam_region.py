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
                "facecamPosition": "bottom",
                "facecamMode": "fit",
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
    assert styles["facecamPosition"] == "bottom"
    assert styles["facecamMode"] == "fit"
    assert styles["gameplayMode"] == "fit"
    assert styles["gameplayPanX"] == 100.0
    assert styles["facecamBox"] == box

    # Malformed facecamBox normalizes to None, malformed facecamMode to fill, and malformed facecamPosition to top without rejecting the whole session
    res_put_bad = client.put(
        f"/api/clip-session/{folder_name}/{clip_id}",
        json={
            "style_settings": {
                "facecamBox": {"x": 0.9, "y": 0.0, "w": 0.5, "h": 0.2},
                "facecamMode": "zoom-invalid",
                "facecamPosition": "left",
            }
        },
    )
    assert res_put_bad.status_code == 200
    bad_styles = client.get(f"/api/clip-session/{folder_name}/{clip_id}").json()["session"][
        "style_settings"
    ]
    assert bad_styles["facecamBox"] is None
    assert bad_styles["facecamMode"] == "fill"
    assert bad_styles["facecamPosition"] == "top"

    # Default global style settings strip source-specific facecamBox and preserve facecamPosition and facecamMode
    assert store.save_default_style_settings(
        {
            "videoLayout": "gaming_split",
            "gamingSplitRatio": 0.4,
            "facecamPosition": "bottom",
            "facecamMode": "fit",
            "gameplayMode": "fit",
            "gameplayPanX": 30,
            "facecamBox": box,
        }
    )
    defaults = store.get_default_style_settings()
    assert "facecamBox" not in defaults
    assert defaults["videoLayout"] == "gaming_split"
    assert defaults["gamingSplitRatio"] == 0.4
    assert defaults["facecamPosition"] == "bottom"
    assert defaults["facecamMode"] == "fit"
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
        facecam_position="bottom",
        facecam_mode="fit",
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
    assert comp.facecam_position == "bottom"
    assert comp.facecam_mode == "fit"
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
        assert props["facecamPosition"] == "bottom"
        assert props["facecamMode"] == "fit"
        assert props["gameplayMode"] == "fit"
        assert props["gameplayPanX"] == 20.0
        assert props["facecamVerticalY"] is None
        assert props["gameplayVerticalY"] is None
        assert props["facecamBox"] == source_box

    # Omitting facecam_mode defaults to fill and omitting facecam_position defaults to top
    req_default = SimpleNamespace(
        **{
            k: v
            for k, v in vars(req).items()
            if k not in ("facecam_mode", "facecam_position")
        }
    )
    comp_default = engine.compile_composition(job, req_default, asset_repository=mock_assets)
    assert comp_default.facecam_mode == "fill"
    assert comp_default.facecam_position == "top"
    with StagedRenderContext(comp_default, "gaming_default", str(output_dir), str(public_dir)) as ctx:
        assert ctx.props_path is not None
        with open(ctx.props_path, "r", encoding="utf-8") as f:
            default_props = json.load(f)
        assert default_props["facecamMode"] == "fill"
        assert default_props["facecamPosition"] == "top"
        assert default_props["facecamVerticalY"] is None
        assert default_props["gameplayVerticalY"] is None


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


def test_source_facecam_redetect_endpoint_persists_positive_and_negative_results(
    env_with_temp_storage, monkeypatch
):
    from core.facecam_detector import MockFacecamDetector

    client, repo, _, sources_dir, clips_dir, _ = env_with_temp_storage
    folder_name = "Redetect_VOD_abc12345678"
    folder_path = _create_source_folder(sources_dir, folder_name)
    full_path = os.path.join(folder_path, "full.mp4")
    with open(full_path, "wb") as f:
        f.write(b"fake-video")

    detected_box = {"x": 0.03, "y": 0.04, "w": 0.24, "h": 0.24}
    mock_detector = MockFacecamDetector(results=[detected_box, None])
    monkeypatch.setattr(main.workflow_coordinator, "facecam_detector", mock_detector)

    # Initially unchecked and None
    assert repo.get_source_facecam_state(folder_name) == (False, None)

    # First POST detects and persists positive box
    res_pos = client.post(f"/api/cached/{folder_name}/facecam-box/redetect")
    assert res_pos.status_code == 200
    assert res_pos.json() == {
        "status": "ok",
        "folder_name": folder_name,
        "facecam_box": detected_box,
        "detected": True,
    }
    assert mock_detector.calls == [full_path]
    assert repo.get_source_facecam_state(folder_name) == (True, detected_box)
    assert client.get(f"/api/cached/{folder_name}/facecam-box").json()["facecam_box"] == detected_box

    # Second POST returns None -> clears saved box and keeps facecam_box_checked=True
    res_neg = client.post(f"/api/cached/{folder_name}/facecam-box/redetect", json={})
    assert res_neg.status_code == 200
    assert res_neg.json() == {
        "status": "ok",
        "folder_name": folder_name,
        "facecam_box": None,
        "detected": False,
    }
    assert repo.get_source_facecam_state(folder_name) == (True, None)
    assert client.get(f"/api/cached/{folder_name}/facecam-box").json()["facecam_box"] is None

    # Metadata preserves existing keys and records facecam_box_checked
    with open(os.path.join(folder_path, "metadata.json"), "r", encoding="utf-8") as f:
        disk_meta = json.load(f)
    assert disk_meta["title"] == "Test Gaming Stream"
    assert disk_meta["facecam_box_checked"] is True
    assert "facecam_box" not in disk_meta

    # Stream-backed source (no full.mp4) falls back to existing Ready Clip video.mp4
    os.remove(full_path)
    clip_id = "0_12_clutch"
    clip_dir = os.path.join(clips_dir, folder_name, clip_id)
    os.makedirs(clip_dir, exist_ok=True)
    clip_video = os.path.join(clip_dir, "video.mp4")
    with open(clip_video, "wb") as f:
        f.write(b"clip-video")
    mock_detector_clip = MockFacecamDetector(result=detected_box)
    monkeypatch.setattr(main.workflow_coordinator, "facecam_detector", mock_detector_clip)

    res_clip = client.post(
        f"/api/cached/{folder_name}/facecam-box/redetect",
        json={"clip_id": clip_id},
    )
    assert res_clip.status_code == 200
    assert res_clip.json()["detected"] is True
    assert res_clip.json()["facecam_box"] == detected_box
    assert mock_detector_clip.calls == [clip_video]

    # Auto fallback without explicit clip_id when full.mp4 is absent
    res_auto_clip = client.post(f"/api/cached/{folder_name}/facecam-box/redetect")
    assert res_auto_clip.status_code == 200
    assert mock_detector_clip.calls[-1] == clip_video


def test_source_facecam_redetect_path_safety_and_missing_video(
    env_with_temp_storage, monkeypatch
):
    from core.facecam_detector import MockFacecamDetector

    client, _, _, sources_dir, _, _ = env_with_temp_storage
    monkeypatch.setattr(
        main.workflow_coordinator,
        "facecam_detector",
        MockFacecamDetector(result=None),
    )

    # Traversal / reserved folder names -> 400
    for bad_folder in ("folder..", "nul", "con"):
        assert client.post(f"/api/cached/{bad_folder}/facecam-box/redetect").status_code == 400

    # Missing source folder -> 404
    assert (
        client.post("/api/cached/missing_vid_12345678901/facecam-box/redetect").status_code
        == 404
    )

    # Existing source folder with no full.mp4 and no clip video.mp4 -> 404
    folder_name = "Empty_VOD_xyz12345678"
    _create_source_folder(sources_dir, folder_name)
    assert client.post(f"/api/cached/{folder_name}/facecam-box/redetect").status_code == 404

    # Traversal clip_id -> 400
    res_bad_clip = client.post(
        f"/api/cached/{folder_name}/facecam-box/redetect",
        json={"clip_id": "../evil"},
    )
    assert res_bad_clip.status_code == 400


def test_layout_uses_face_tracking_helper():
    from core.facecam_region import layout_uses_face_tracking

    assert layout_uses_face_tracking("vertical") is True
    assert layout_uses_face_tracking(None) is True
    assert layout_uses_face_tracking("gaming_split") is False
    assert layout_uses_face_tracking("landscape") is False
    assert layout_uses_face_tracking("  GAMING_SPLIT ") is False
    assert layout_uses_face_tracking(" Landscape ") is False


def test_normalize_facecam_mode_and_render_request_default():
    from core.facecam_region import normalize_facecam_mode

    assert normalize_facecam_mode("fit") == "fit"
    assert normalize_facecam_mode(" FIT ") == "fit"
    assert normalize_facecam_mode("fill") == "fill"
    assert normalize_facecam_mode(None) == "fill"
    assert normalize_facecam_mode("invalid") == "fill"
    assert normalize_facecam_mode(123) == "fill"

    req_default = main.RenderRequest(job_id="job-default")
    assert req_default.facecam_mode is None
    assert normalize_facecam_mode(req_default.facecam_mode) == "fill"

    req_fit = main.RenderRequest(job_id="job-fit", facecam_mode="fit")
    assert req_fit.facecam_mode == "fit"


def test_normalize_facecam_position_and_render_request_default():
    from core.facecam_region import normalize_facecam_position

    assert normalize_facecam_position("bottom") == "bottom"
    assert normalize_facecam_position(" BOTTOM ") == "bottom"
    assert normalize_facecam_position("top") == "top"
    assert normalize_facecam_position(None) == "top"
    assert normalize_facecam_position("invalid") == "top"
    assert normalize_facecam_position(123) == "top"

    req_default = main.RenderRequest(job_id="job-default")
    assert req_default.facecam_position is None
    assert normalize_facecam_position(req_default.facecam_position) == "top"

    req_bottom = main.RenderRequest(job_id="job-bottom", facecam_position="bottom")
    assert req_bottom.facecam_position == "bottom"


def test_clip_session_and_render_engine_skip_face_tracker_for_landscape_and_zero_speech(
    env_with_temp_storage, tmp_path
):
    from types import SimpleNamespace
    from core.render_engine import RemotionRenderEngine

    client, _, store, _, clips_dir, _ = env_with_temp_storage

    class ExplodingTracker:
        def analyze_video(self, *args, **kwargs):
            raise AssertionError("FaceTracker must be skipped in gaming_split and landscape modes")

    store.face_tracker = ExplodingTracker()
    folder_name = "Landscape_NoCam_12345678901"
    clip_id = "0_10_silent"
    clip_dir = os.path.join(clips_dir, folder_name, clip_id)
    os.makedirs(clip_dir, exist_ok=True)
    video_path = os.path.join(clip_dir, "video.mp4")
    with open(video_path, "wb") as f:
        f.write(b"mp4")
    with open(os.path.join(clip_dir, "style_settings.json"), "w", encoding="utf-8") as f:
        json.dump({"videoLayout": "landscape"}, f)
    # Disk transcript has stale words, while req.transcript=[] explicitly overrides to zero speech
    with open(os.path.join(clip_dir, "transcript.json"), "w", encoding="utf-8") as f:
        json.dump([{"start": 0.0, "duration": 1.0, "text": "Stale"}], f)

    res_get = client.get(f"/api/clip-session/{folder_name}/{clip_id}")
    assert res_get.status_code == 200
    assert res_get.json()["session"]["style_settings"]["videoLayout"] == "landscape"

    engine = RemotionRenderEngine(
        output_dir=str(tmp_path / "out"),
        face_tracker=ExplodingTracker(),
        clip_session_store=store,
    )
    job = {
        "job_id": "landscape-job",
        "clip_path": video_path,
        "clip_duration": 10.0,
        "video_info": {"folder_name": folder_name, "file_path": video_path},
        "clip": {"transcript": []},
        "fps": 30.0,
    }
    req = SimpleNamespace(
        job_id="landscape-job",
        hook_index=0,
        video_layout="landscape",
        gaming_split_ratio=0.35,
        gameplay_mode="fill",
        gameplay_pan_x=50.0,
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
        output_name="landscape_zero_speech",
        thumbnail_enabled=False,
        audio_bleep_enabled=False,
    )
    comp = engine.compile_composition(job, req)
    assert comp.video_layout == "landscape"
    assert comp.words_data == []


def test_initialize_gaming_clip_layout_forces_black_background_when_no_facecam(
    env_with_temp_storage,
):
    _, _, store, _, _, output_dir = env_with_temp_storage
    default_style_path = os.path.join(output_dir, "default_style_settings.json")
    with open(default_style_path, "w", encoding="utf-8") as f:
        json.dump({"landscapeBackground": "blur"}, f)

    styles = store.initialize_gaming_clip_layout(
        "NoCam_Game_12345678901",
        "0_15_nocam",
        facecam_box=None,
    )
    assert styles["videoLayout"] == "landscape"
    assert styles["landscapeBackground"] == "black"
    assert styles["facecamBox"] is None


def test_gaming_vertical_y_normalizer_store_roundtrip_and_render_composition(
    env_with_temp_storage, tmp_path
):
    from types import SimpleNamespace
    from core.facecam_region import normalize_gaming_vertical_y
    from core.render_engine import RenderComposition, RemotionRenderEngine

    # Normalizer edge cases
    assert normalize_gaming_vertical_y(None) is None
    assert normalize_gaming_vertical_y(True) is None
    assert normalize_gaming_vertical_y(False) is None
    assert normalize_gaming_vertical_y(float("nan")) is None
    assert normalize_gaming_vertical_y(float("inf")) is None
    assert normalize_gaming_vertical_y("50") is None
    assert normalize_gaming_vertical_y(-10) == 0.0
    assert normalize_gaming_vertical_y(135.5) == 100.0
    assert normalize_gaming_vertical_y(33.337) == 33.34

    # RenderRequest defaults & explicit values
    req_default = main.RenderRequest(job_id="job-default")
    assert req_default.facecam_vertical_y is None
    assert req_default.gameplay_vertical_y is None

    req_custom = main.RenderRequest(
        job_id="job-custom",
        facecam_vertical_y=18.5,
        gameplay_vertical_y=84.25,
    )
    assert req_custom.facecam_vertical_y == 18.5
    assert req_custom.gameplay_vertical_y == 84.25

    # Store initialize_gaming_clip_layout sets None defaults + sanitizes roundtrip
    _, _, store, _, clips_dir, _ = env_with_temp_storage
    folder_name = "FitVertical_Game_12345678901"
    clip_id = "0_15_fit"
    clip_dir = os.path.join(clips_dir, folder_name, clip_id)
    os.makedirs(clip_dir, exist_ok=True)
    video_path = os.path.join(clip_dir, "clip.mp4")
    with open(video_path, "wb") as f:
        f.write(b"fake-video")

    init_styles = store.initialize_gaming_clip_layout(
        folder_name,
        clip_id,
        facecam_box={"x": 0.02, "y": 0.03, "w": 0.25, "h": 0.25},
    )
    assert init_styles["facecamVerticalY"] is None
    assert init_styles["gameplayVerticalY"] is None

    store.save_clip_session(
        folder_name,
        clip_id,
        {
            "style_settings": {
                **init_styles,
                "gameplayMode": "fit",
                "facecamVerticalY": 120,
                "gameplayVerticalY": -5,
            }
        },
    )
    loaded = store.get_clip_session(folder_name, clip_id)
    assert loaded["style_settings"]["facecamVerticalY"] == 100.0
    assert loaded["style_settings"]["gameplayVerticalY"] == 0.0

    # RenderComposition fallback to subtitle_style camelCase and engine compile_composition forwarding
    comp_from_style = RenderComposition(
        original_video=video_path,
        crop_center_x=960,
        video_layout="gaming_split",
        gameplay_mode="fit",
        subtitle_style={"facecamVerticalY": 22.5, "gameplayVerticalY": 77.5},
    )
    assert comp_from_style.facecam_vertical_y == 22.5
    assert comp_from_style.gameplay_vertical_y == 77.5

    engine = RemotionRenderEngine(output_dir=str(tmp_path / "out"))
    job = {
        "job_id": "job-fit-vert",
        "clip_path": video_path,
        "video_info": {"title": "Test", "content_mode": "gaming"},
        "folder_name": folder_name,
        "clip_dir": clip_dir,
        "hooks": [{"start": 0, "end": 10, "theme": "Clutch"}],
        "transcript": [],
        "crop_map": None,
    }
    compiled = engine.compile_composition(
        job,
        main.RenderRequest(
            job_id="job-fit-vert",
            video_layout="gaming_split",
            gameplay_mode="fit",
            facecam_vertical_y=12.5,
            gameplay_vertical_y=88.5,
            thumbnail_enabled=False,
            audio_bleep_enabled=False,
        ),
    )
    assert compiled.facecam_vertical_y == 12.5
    assert compiled.gameplay_vertical_y == 88.5

    from core.render_engine import StagedRenderContext

    public_dir = tmp_path / "public"
    out_dir = tmp_path / "out_stage"
    public_dir.mkdir(parents=True, exist_ok=True)
    out_dir.mkdir(parents=True, exist_ok=True)
    with StagedRenderContext(compiled, "fit_vert", str(out_dir), str(public_dir)) as ctx:
        assert ctx.props_path is not None
        with open(ctx.props_path, "r", encoding="utf-8") as f:
            staged_props = json.load(f)
        assert staged_props["facecamVerticalY"] == 12.5
        assert staged_props["gameplayVerticalY"] == 88.5


