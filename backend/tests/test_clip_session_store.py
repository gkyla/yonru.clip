import os
import json
import tempfile
import threading
from unittest.mock import MagicMock
import pytest
from core.clip_session_store import (
    CANONICAL_DEFAULT_COVER_CONFIG,
    ClipInspection,
    ClipSessionStore,
)
from core.job_store import InMemoryJobStore
from core.media_transcoder import FakeMediaAdapter, MediaSpecs, MediaTranscoder

def test_path_traversal_detection():
    """Verify that path traversal attempts in folder_name or clip_id raise ValueError."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        os.makedirs(clips_dir, exist_ok=True)
        store = ClipSessionStore(clips_dir=clips_dir)

        malicious_cases = [
            ("../secret", "clip_1"),
            ("folder", "../clip_1"),
            ("../../etc", "passwd"),
            ("/etc", "passwd"),
            ("folder/sub", "clip_1"),
            ("folder", "clip/../../secret"),
            ("..\\windows", "clip"),
            ("folder", "nul"),
        ]

        for folder_name, clip_id in malicious_cases:
            with pytest.raises(ValueError, match="Path traversal detected"):
                store.resolve_clip_dir(folder_name, clip_id)

            with pytest.raises(ValueError, match="Path traversal detected"):
                store.get_clip_session(folder_name, clip_id)

            with pytest.raises(ValueError, match="Path traversal detected"):
                store.save_clip_session(folder_name, clip_id, {"transcript": []})


def test_get_clip_session_and_defaults_auto_healing():
    """Verify get_clip_session returns canonical keys, heals defaults, and respects ensure_crop_map flag."""
    from core.face_tracker import MockFaceTracker

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        output_dir = temp_dir
        mock_tracker = MockFaceTracker(mock_result=[{"time": 0.0, "x": 640}])
        store = ClipSessionStore(
            clips_dir=clips_dir,
            output_dir=output_dir,
            face_tracker=mock_tracker,
        )

        folder_name = "test_video_123"
        clip_id = "0.0_15.0_hook"
        clip_dir = os.path.join(clips_dir, folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)

        # Place a dummy video.mp4 and poster.jpg
        open(os.path.join(clip_dir, "video.mp4"), "w").close()
        with open(os.path.join(clip_dir, "poster.jpg"), "w") as f:
            f.write("fake poster content")

        # 1. Calling with ensure_crop_map=False skips face tracking
        session_no_crop = store.get_clip_session(folder_name, clip_id, ensure_crop_map=False)
        assert session_no_crop["crop_map"] is None
        assert len(mock_tracker.analyzed_paths) == 0

        # 2. Default ensure_crop_map=True computes and caches crop_map
        session = store.get_clip_session(folder_name, clip_id)

        expected_keys = {
            "folder_name",
            "clip_id",
            "transcript",
            "style_settings",
            "timeline",
            "history",
            "cover_config",
            "crop_map",
            "asset_url",
            "thumbnail_url",
            "cover_url",
        }
        assert set(session.keys()) == expected_keys
        assert session["folder_name"] == folder_name
        assert session["clip_id"] == clip_id
        assert session["transcript"] == []
        assert isinstance(session["style_settings"], dict)
        assert session["style_settings"]["videoLayout"] == "vertical"
        assert session["style_settings"]["subtitlePreset"] == "bold-podcast"
        assert session["timeline"] == []
        assert session["history"] == {"undo_stack": [], "redo_stack": []}
        assert isinstance(session["cover_config"], dict)
        assert session["cover_config"]["enabled"] is False
        assert session["cover_config"]["duration"] == 1.0
        assert session["crop_map"] == [{"time": 0.0, "x": 640}]
        assert len(mock_tracker.analyzed_paths) == 1
        assert session["asset_url"] == f"/assets/clips/{folder_name}/{clip_id}/video.mp4"
        assert session["thumbnail_url"] == f"/assets/clips/{folder_name}/{clip_id}/thumbnail.jpg"
        assert session["cover_url"] is None

        # Verify files were healed on disk
        assert os.path.exists(os.path.join(clip_dir, "style_settings.json"))
        assert os.path.exists(os.path.join(clip_dir, "cover_config.json"))
        assert not os.path.exists(os.path.join(clip_dir, "thumbnail_config.json"))
        assert os.path.exists(os.path.join(clip_dir, "transcript.json"))
        assert os.path.exists(os.path.join(clip_dir, "crop_map.json"))
        with open(os.path.join(clip_dir, "thumbnail.jpg"), "r") as f:
            assert f.read() == "fake poster content"


def test_get_clip_session_cascades_style_settings():
    """Verify get_clip_session cascades CANONICAL_DEFAULT_STYLE_SETTINGS <- default_style_settings.json <- clip style_settings.json."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)
        store.save_default_style_settings({"font": "Outfit", "fontSize": 60})

        folder_name = "vid_cascade"
        clip_id = "0_10"
        clip_dir = os.path.join(clips_dir, folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)
        with open(os.path.join(clip_dir, "style_settings.json"), "w", encoding="utf-8") as f:
            json.dump({"fontSize": 72}, f)

        session = store.get_clip_session(folder_name, clip_id, ensure_crop_map=False)
        assert session["style_settings"]["fontSize"] == 72
        assert session["style_settings"]["font"] == "Outfit"
        assert session["style_settings"]["subtitleSyncOffset"] == 150


def test_get_clip_session_migrates_legacy_cover_assets():
    """Verify get_clip_session migrates thumbnail_config.json -> cover_config.json and thumbnail.jpg -> cover.jpg internally."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        folder_name = "vid_legacy_cover"
        clip_id = "0_10"
        clip_dir = os.path.join(clips_dir, folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)
        with open(os.path.join(clip_dir, "thumbnail_config.json"), "w", encoding="utf-8") as f:
            json.dump({"enabled": True, "duration": 2.0, "textOverlays": [], "xOffset": 50}, f)
        with open(os.path.join(clip_dir, "thumbnail.jpg"), "w", encoding="utf-8") as f:
            f.write("legacy thumb image")

        session = store.get_clip_session(folder_name, clip_id, ensure_crop_map=False)
        assert session["cover_config"]["enabled"] is True
        assert session["cover_config"]["duration"] == 2.0
        assert session["cover_url"] == f"/assets/clips/{folder_name}/{clip_id}/cover.jpg"
        assert os.path.exists(os.path.join(clip_dir, "cover_config.json"))
        assert os.path.exists(os.path.join(clip_dir, "cover.jpg"))
        assert os.path.exists(os.path.join(clip_dir, "thumbnail.jpg"))


def test_get_clip_session_extracts_legacy_inline_audio_to_library():
    """Verify legacy data:audio/... URIs in timeline and history are extracted to WorkspaceMediaLibrary."""
    import base64
    from core.media_library import WorkspaceMediaLibrary

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        media_lib = WorkspaceMediaLibrary(output_dir=temp_dir)
        store = ClipSessionStore(
            clips_dir=clips_dir,
            output_dir=temp_dir,
            media_library=media_lib,
        )

        folder_name = "vid_legacy_audio"
        clip_id = "0_10"
        clip_dir = os.path.join(clips_dir, folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)

        raw_bytes = b"fake-mp3-audio-payload"
        data_uri = "data:audio/mp3;base64," + base64.b64encode(raw_bytes).decode("ascii")

        with open(os.path.join(clip_dir, "timeline.json"), "w", encoding="utf-8") as f:
            json.dump(
                [
                    {
                        "id": "audio",
                        "type": "audio",
                        "items": [
                            {"id": "a1", "name": "whoosh.mp3", "start": 0.0, "duration": 2.5, "src": data_uri}
                        ],
                    }
                ],
                f,
            )
        with open(os.path.join(clip_dir, "history.json"), "w", encoding="utf-8") as f:
            json.dump(
                {
                    "undo_stack": [
                        {
                            "tracks": [
                                {
                                    "id": "audio",
                                    "type": "audio",
                                    "items": [
                                        {"id": "a1", "name": "whoosh.mp3", "start": 0.0, "duration": 2.5, "src": data_uri}
                                    ],
                                }
                            ],
                            "transcript": [],
                            "selectedId": None,
                        }
                    ],
                    "redo_stack": [],
                },
                f,
            )

        session = store.get_clip_session(folder_name, clip_id, ensure_crop_map=False)

        extracted_src = session["timeline"][0]["items"][0]["src"]
        assert extracted_src.startswith("/assets/audio_library/")
        assert session["history"]["undo_stack"][0]["tracks"][0]["items"][0]["src"] == extracted_src

        # Disk manifests updated so future reads and reference checks use Audio Library URL
        with open(os.path.join(clip_dir, "timeline.json"), "r", encoding="utf-8") as f:
            assert json.load(f)[0]["items"][0]["src"] == extracted_src
        assert len(media_lib.list_items("audio")) == 1


def test_atomic_partial_and_complete_persistence():
    """Verify save_clip_session performs pure atomic partial-patch writes for canonical keys and returns compact ack."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        folder_name = "proj_xyz"
        clip_id = "clip_456"
        clip_dir = os.path.join(clips_dir, folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)

        # 1. Partial save: transcript
        sample_transcript = [{"text": "Hello world", "start": 0.0, "end": 2.0}]
        res1 = store.save_clip_session(folder_name, clip_id, {"transcript": sample_transcript})
        assert res1 == {"folder_name": folder_name, "clip_id": clip_id}
        with open(os.path.join(clip_dir, "transcript.json"), "r") as f:
            assert json.load(f) == sample_transcript

        # 2. Partial save: canonical style_settings and timeline; alias keys are ignored
        new_styles = {"font": "Outfit", "fontSize": 72, "cropMode": "manual"}
        timeline_items = [{"id": "video", "type": "video", "items": [{"id": "v1", "start": 0.0, "duration": 2.0}]}]
        res2 = store.save_clip_session(folder_name, clip_id, {
            "style_settings": new_styles,
            "timeline": timeline_items,
            "timeline_tracks": [{"ignored": True}],
            "settings": {"ignored": True},
        })
        assert res2 == {"folder_name": folder_name, "clip_id": clip_id}
        with open(os.path.join(clip_dir, "timeline.json"), "r") as f:
            assert json.load(f) == timeline_items

        # 3. Partial save: canonical history and cover_config
        res3 = store.save_clip_session(folder_name, clip_id, {
            "history": {"undo_stack": ["state1"], "redo_stack": ["state2"]},
            "cover_config": {"enabled": True, "duration": 3.0, "xOffset": 45}
        })
        assert res3 == {"folder_name": folder_name, "clip_id": clip_id}
        with open(os.path.join(clip_dir, "cover_config.json"), "r") as f:
            assert json.load(f)["duration"] == 3.0
        assert not os.path.exists(os.path.join(clip_dir, "thumbnail_config.json"))

        # 4. Partial save: crop_map
        crop_points = [{"time": 0.0, "x": 800}, {"time": 1.5, "x": 920}]
        res4 = store.save_clip_session(folder_name, clip_id, {"crop_map": crop_points})
        assert res4 == {"folder_name": folder_name, "clip_id": clip_id}

        # Verify combined state via get_clip_session
        session = store.get_clip_session(folder_name, clip_id, ensure_crop_map=False)
        assert session["transcript"] == sample_transcript
        assert session["style_settings"]["font"] == "Outfit"
        assert session["timeline"] == timeline_items
        assert session["history"] == {"undo_stack": ["state1"], "redo_stack": ["state2"]}
        assert session["cover_config"]["enabled"] is True
        assert session["crop_map"] == crop_points


def test_atomic_rollback_on_failure():
    """Verify that if saving fails midway, existing files are preserved and no .tmp files linger."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        folder_name = "proj_safe"
        clip_id = "clip_789"
        clip_dir = os.path.join(clips_dir, folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)

        # Pre-seed original transcript and styles
        orig_transcript = [{"text": "Original speech", "start": 0.0, "end": 1.0}]
        orig_style = {"font": "Montserrat", "fontSize": 50}
        store.save_clip_session(folder_name, clip_id, {
            "transcript": orig_transcript,
            "style_settings": orig_style
        })

        # Attempt to save valid transcript + INVALID (non-serializable) timeline item
        invalid_payload = {
            "transcript": [{"text": "MODIFIED speech", "start": 0.0, "end": 1.0}],
            "timeline": [{"bad_set": {1, 2, 3}}]  # sets cannot be JSON serialized
        }

        with pytest.raises((TypeError, ValueError)):
            store.save_clip_session(folder_name, clip_id, invalid_payload)

        # Verify original transcript.json is completely UNCHANGED
        with open(os.path.join(clip_dir, "transcript.json"), "r") as f:
            assert json.load(f) == orig_transcript

        # Verify NO .tmp files are left behind
        files_in_dir = os.listdir(clip_dir)
        tmp_files = [f for f in files_in_dir if ".tmp" in f]
        assert len(tmp_files) == 0


def test_crop_map_and_delete_cover():
    """Verify crop_map persistence and delete_cover preserving thumbnail.jpg."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        folder_name = "convenience_proj"
        clip_id = "clip_101"
        clip_dir = os.path.join(clips_dir, folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)

        assert store.save_crop_map(folder_name, clip_id, [{"time": 0.0, "x": 960}])
        crop_data = store.get_crop_map(folder_name, clip_id)
        assert crop_data == [{"time": 0.0, "x": 960}]

        with open(os.path.join(clip_dir, "cover.jpg"), "w") as f:
            f.write("cover data")
        with open(os.path.join(clip_dir, "thumbnail.jpg"), "w") as f:
            f.write("thumbnail data")
        assert store.delete_cover(folder_name, clip_id)
        assert not os.path.exists(os.path.join(clip_dir, "cover.jpg"))
        assert os.path.exists(os.path.join(clip_dir, "thumbnail.jpg"))


def test_global_default_style_settings_and_cover_style():
    """Verify global default style settings and cover style getters/setters."""
    with tempfile.TemporaryDirectory() as temp_dir:
        store = ClipSessionStore(clips_dir=os.path.join(temp_dir, "clips"), output_dir=temp_dir)

        # 1. Default style settings
        custom_style = {"font": "Montserrat", "fontSize": 54, "videoLayout": "vertical"}
        assert store.save_default_style_settings(custom_style)
        assert store.get_default_style_settings() == custom_style

        # 2. Default cover style
        custom_cover_style = {"thumbnailDuration": 2.5, "fontSize": 64}
        assert store.save_default_cover_style(custom_cover_style)
        assert store.get_default_cover_style() == custom_cover_style
        assert not hasattr(store, "get_default_thumbnail_style")
        assert not hasattr(store, "save_default_thumbnail_style")


def test_list_all_and_ready_clips():
    """Verify list_all_clips and list_ready_clips perform read-only scanning and active filtering."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        adapter = FakeMediaAdapter()
        transcoder = MediaTranscoder(adapter=adapter)
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=transcoder)

        # Create two ready clips in different folders
        c1_dir = os.path.join(clips_dir, "folder_a", "10_20_hook_a")
        c2_dir = os.path.join(clips_dir, "folder_b", "30_45_hook_b")
        os.makedirs(c1_dir, exist_ok=True)
        os.makedirs(c2_dir, exist_ok=True)

        v1 = os.path.join(c1_dir, "video.mp4")
        v2 = os.path.join(c2_dir, "video.mp4")
        open(v1, "w").close()
        open(v2, "w").close()

        adapter.probe_overrides[v1] = {"format": {"duration": "10.0"}, "streams": []}
        adapter.probe_overrides[v2] = {"format": {"duration": "15.0"}, "streams": []}

        all_clips = store.list_all_clips()
        assert len(all_clips) == 2
        clip_ids = {c["clip_id"] for c in all_clips}
        assert clip_ids == {"10_20_hook_a", "30_45_hook_b"}

        # Filtering active clips
        ready = store.list_ready_clips(active_clip_ids={"10_20_hook_a"})
        assert len(ready) == 1
        assert ready[0]["clip_id"] == "30_45_hook_b"
        assert ready[0]["duration"] == 15.0


def test_clip_session_store_media_delegations():
    """Verify ClipSessionStore media probing and screenshotting delegate directly to MediaTranscoder."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        mock_transcoder = MagicMock()
        mock_transcoder.probe_video.return_value = MediaSpecs(duration=18.5)
        mock_transcoder.capture_screenshot.return_value = True

        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=mock_transcoder)

        clip_dir = os.path.join(clips_dir, "f1", "c1")
        os.makedirs(clip_dir, exist_ok=True)
        clip_vid = os.path.join(clip_dir, "video.mp4")
        open(clip_vid, "w").close()

        # 1. list_all_clips falls back to probe_video for non-numeric clip_id without triggering screenshot/healing or writing media_specs.json
        clips = store.list_all_clips()
        assert len(clips) == 1
        assert clips[0]["duration"] == 18.5
        mock_transcoder.probe_video.assert_called_once_with(clip_vid)
        mock_transcoder.capture_screenshot.assert_not_called()
        assert not os.path.exists(os.path.join(clip_dir, "media_specs.json"))

        # 2. ensure_clip_defaults generates thumbnail via extract_clip_screenshot explicitly
        store.ensure_clip_defaults("f1", "c1")
        mock_transcoder.capture_screenshot.assert_called_once_with(
            clip_vid, 0.0, os.path.join(clip_dir, "thumbnail.jpg")
        )

        # 3. extract_cover_frame reuses _clip_specs_cache, seeds probe_cache, backfills media_specs.json, and clamps timestamp
        mock_transcoder.probe_video.reset_mock()
        mock_transcoder.seed_probe_cache.reset_mock()
        mock_transcoder.capture_screenshot.reset_mock()
        res = store.extract_cover_frame("f1", "c1", timestamp=12.0)
        assert res["status"] == "ok"
        assert res["timestamp"] == 12.0
        mock_transcoder.probe_video.assert_not_called()
        st = os.stat(clip_vid)
        mock_transcoder.seed_probe_cache.assert_called_once_with(
            clip_vid, MediaSpecs(duration=18.5), mtime_ns=st.st_mtime_ns, size=st.st_size
        )
        assert os.path.exists(os.path.join(clip_dir, "media_specs.json"))
        mock_transcoder.capture_screenshot.assert_called_once_with(
            clip_vid, 12.0, os.path.join(clip_dir, "cover.jpg")
        )

        # 4. extract_cover_frame on an uncached clip probes via transcoder and writes media_specs.json
        c2_dir = os.path.join(clips_dir, "f1", "c2")
        os.makedirs(c2_dir, exist_ok=True)
        c2_vid = os.path.join(c2_dir, "video.mp4")
        open(c2_vid, "w").close()
        mock_transcoder.probe_video.reset_mock()
        mock_transcoder.capture_screenshot.reset_mock()
        res2 = store.extract_cover_frame("f1", "c2", timestamp=25.0)
        assert res2["timestamp"] == 18.4
        mock_transcoder.probe_video.assert_called_once_with(c2_vid)
        assert os.path.exists(os.path.join(c2_dir, "media_specs.json"))
        mock_transcoder.capture_screenshot.assert_called_once_with(
            c2_vid, 18.4, os.path.join(c2_dir, "cover.jpg")
        )


def test_delete_clip_and_delete_with_job():
    """Verify single clip deletion and job state cleanup."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        folder_name = "test_source"
        clip_id = "0_10"
        clip_dir = os.path.join(clips_dir, folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)
        open(os.path.join(clip_dir, "video.mp4"), "w").close()

        import hashlib
        job_id = hashlib.md5(f"{folder_name}_{clip_id}".encode("utf-8")).hexdigest()[:8]
        fake_jobs = InMemoryJobStore()
        fake_jobs.create_job(job_id, {"status": "ready"})

        assert os.path.exists(clip_dir)
        success = store.delete_clip_with_job(folder_name, clip_id, job_store=fake_jobs)
        assert success is True
        assert not os.path.exists(clip_dir)
        assert job_id not in fake_jobs


def test_delete_batch():
    """Verify batch deletion across multiple clips."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        # Create 3 clips
        for cid in ["clip_1", "clip_2", "clip_3"]:
            cdir = os.path.join(clips_dir, "common_folder", cid)
            os.makedirs(cdir, exist_ok=True)
            open(os.path.join(cdir, "video.mp4"), "w").close()

        items_to_delete = [
            {"folder_name": "common_folder", "clip_id": "clip_1"},
            {"folder_name": "common_folder", "clip_id": "clip_2"},
        ]

        result = store.delete_batch(items_to_delete)
        assert len(result) == 2
        assert all(r["success"] for r in result)
        assert not os.path.exists(os.path.join(clips_dir, "common_folder", "clip_1"))
        assert not os.path.exists(os.path.join(clips_dir, "common_folder", "clip_2"))
        assert os.path.exists(os.path.join(clips_dir, "common_folder", "clip_3"))


def test_delete_source_clips_and_job_cancellation():
    """Verify delete_source_clips purges folder and cancels associated background jobs."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        folder_name = "sample_source_vid"
        source_clips_dir = os.path.join(clips_dir, folder_name)
        for cid in ["clip_a", "clip_b"]:
            cdir = os.path.join(source_clips_dir, cid)
            os.makedirs(cdir, exist_ok=True)
            open(os.path.join(cdir, "video.mp4"), "w").close()

        fake_jobs = InMemoryJobStore()
        fake_jobs.create_job("job1", {"status": "cutting", "clip": {"folder_name": folder_name, "clip_id": "clip_a"}})
        fake_jobs.create_job("job2", {"status": "transcribing", "folder_name": folder_name})
        fake_jobs.create_job("job3", {"status": "ready", "clip": {"folder_name": "other_folder", "clip_id": "clip_c"}})
        fake_jobs.create_job("job4", {"status": "transcribing", "clip_path": os.path.join(source_clips_dir, "clip_a", "video.mp4")})
        fake_jobs.create_job("job5", {"status": "cutting", "video_info": {"folder_name": folder_name}})

        assert os.path.exists(source_clips_dir)
        count = store.delete_source_clips(folder_name, job_store=fake_jobs)
        assert count == 2
        assert not os.path.exists(source_clips_dir)
        assert fake_jobs["job1"]["status"] == "cancelled"
        assert fake_jobs["job2"]["status"] == "cancelled"
        assert fake_jobs["job3"]["status"] == "ready"
        assert fake_jobs["job4"]["status"] == "cancelled"
        assert fake_jobs["job5"]["status"] == "cancelled"

        # Traversal protection
        with pytest.raises(ValueError, match="Path traversal detected"):
            store.delete_source_clips("../etc")


def test_derive_clip_id():
    """Verify derive_clip_id generates deterministic, safe clip IDs."""
    store = ClipSessionStore()
    assert store.derive_clip_id(10.0, 25.0) == "10_25"
    assert store.derive_clip_id(0.0, 15.0, theme="Funny Moment") == "0_15_Funny_Moment"
    assert store.derive_clip_id(12.5, 30.2, theme="Crazy / Epic & Wild?!") == "12_30_Crazy__Epic__Wild"


def test_create_clip_executes_ffmpeg_and_seeds_defaults():
    """Verify create_clip cuts Ready Clip and frame-0 thumbnail in one FFmpeg pass and seeds all defaults."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        adapter = FakeMediaAdapter()
        transcoder = MediaTranscoder(adapter=adapter)
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=transcoder)
        assert not hasattr(store, "_run_ffmpeg")

        # Create dummy source video
        source_dir = os.path.join(temp_dir, "sources", "my_video_123")
        os.makedirs(source_dir, exist_ok=True)
        video_path = os.path.join(source_dir, "full.mp4")
        with open(video_path, "w") as f:
            f.write("dummy source video content")

        res = store.create_clip(video_path, start_time=10.0, end_time=25.0, theme="Best Part")

        assert res["clip_id"] == "10_25_Best_Part"
        assert res["folder_name"] == "my_video_123"
        assert res["duration"] == 15.0
        assert res["start"] == 10.0
        assert res["end"] == 25.0
        assert res["theme"] == "Best Part"
        assert res["asset_url"] == "/assets/clips/my_video_123/10_25_Best_Part/video.mp4"
        assert res["thumbnail_url"] == "/assets/clips/my_video_123/10_25_Best_Part/thumbnail.jpg"

        clip_dir = store.resolve_clip_dir("my_video_123", "10_25_Best_Part")
        assert os.path.exists(os.path.join(clip_dir, "video.mp4"))
        assert os.path.exists(os.path.join(clip_dir, "thumbnail.jpg"))
        assert os.path.exists(os.path.join(clip_dir, "style_settings.json"))
        assert os.path.exists(os.path.join(clip_dir, "cover_config.json"))
        assert not os.path.exists(os.path.join(clip_dir, "thumbnail_config.json"))
        assert os.path.exists(os.path.join(clip_dir, "transcript.json"))

        # Single-pass extraction: 1 ffmpeg call, 0 ffprobe calls
        ffmpeg_calls = [args for name, args in adapter.calls if name == "run_ffmpeg"]
        ffprobe_calls = [arg for name, arg in adapter.calls if name == "ffprobe_info"]
        assert len(ffmpeg_calls) == 1
        assert len(ffprobe_calls) == 0
        cut_call = ffmpeg_calls[0]
        assert "-accurate_seek" in cut_call
        idx = cut_call.index("-avoid_negative_ts")
        assert cut_call[idx + 1] == "auto"


def test_extract_clip_audio():
    """Verify extract_clip_audio extracts 16kHz mono WAV audio into an ephemeral temp path."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        adapter = FakeMediaAdapter()
        transcoder = MediaTranscoder(adapter=adapter)
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=transcoder)

        clip_dir = os.path.join(clips_dir, "folder_1", "clip_1")
        os.makedirs(clip_dir, exist_ok=True)
        clip_path = os.path.join(clip_dir, "video.mp4")
        with open(clip_path, "w") as f:
            f.write("dummy clip video")

        created_paths = []
        try:
            audio_path = store.extract_clip_audio(clip_path)
            created_paths.append(audio_path)
            assert os.path.exists(audio_path)
            assert os.path.dirname(audio_path) != clip_dir
            assert os.path.basename(audio_path).endswith(".wav")
            assert not os.path.exists(os.path.join(clip_dir, "audio_v2.wav"))

            ffmpeg_calls = [args for name, args in adapter.calls if name == "run_ffmpeg"]
            assert len(ffmpeg_calls) == 1
            assert "-ar" in ffmpeg_calls[0]
            assert "16000" in ffmpeg_calls[0]

            audio_path_2 = store.extract_clip_audio("folder_1", "clip_1")
            created_paths.append(audio_path_2)
            assert os.path.exists(audio_path_2)
            assert audio_path_2 != audio_path
            assert not os.path.exists(os.path.join(clip_dir, "audio_v2.wav"))

            explicit_out = os.path.join(temp_dir, "explicit_temp.wav")
            res_explicit = store.extract_clip_audio("folder_1", "clip_1", output_path=explicit_out)
            created_paths.append(res_explicit)
            assert res_explicit == explicit_out
            assert os.path.exists(explicit_out)
        finally:
            for p in created_paths:
                if p and os.path.exists(p):
                    os.remove(p)


def test_extract_cover_frame():
    """Verify extract_cover_frame extracts custom frame, clamps timestamp, and leaves thumbnail intact."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        transcoder = MediaTranscoder(adapter=FakeMediaAdapter(default_duration=20.0))
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=transcoder)

        clip_dir = os.path.join(clips_dir, "folder_2", "clip_2")
        os.makedirs(clip_dir, exist_ok=True)
        clip_path = os.path.join(clip_dir, "video.mp4")
        with open(clip_path, "w") as f:
            f.write("dummy clip video")

        # Static clip thumbnail
        thumb_path = os.path.join(clip_dir, "thumbnail.jpg")
        with open(thumb_path, "w") as f:
            f.write("initial thumbnail")

        res = store.extract_cover_frame("folder_2", "clip_2", timestamp=14.5)
        assert res["status"] == "ok"
        assert res["timestamp"] == 14.5
        assert res["cover_url"] == "/assets/clips/folder_2/clip_2/cover.jpg"

        # Verify cover.jpg was created and thumbnail.jpg remained untouched
        assert os.path.exists(os.path.join(clip_dir, "cover.jpg"))
        with open(thumb_path, "r") as f:
            assert f.read() == "initial thumbnail"


def test_ensure_crop_map_cache_hit():
    """Verify ensure_crop_map returns cached keyframes without running face tracker."""
    from core.face_tracker import MockFaceTracker

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        mock_tracker = MockFaceTracker(mock_result=960)
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, face_tracker=mock_tracker)

        folder_name = "test_vid"
        clip_id = "0_15_hook"
        clip_dir = os.path.join(clips_dir, folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)

        cached_crop_map = [{"time": 0.0, "x": 720}, {"time": 2.5, "x": 840}]
        store.save_crop_map(folder_name, clip_id, cached_crop_map)

        result = store.ensure_crop_map(folder_name, clip_id)
        assert result == cached_crop_map
        assert len(mock_tracker.analyzed_paths) == 0


def test_ensure_crop_map_cache_miss_scalar_normalization():
    """Verify ensure_crop_map runs tracker on cache miss, normalizes scalar coordinates, and persists."""
    from core.face_tracker import MockFaceTracker

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        mock_tracker = MockFaceTracker(mock_result=960.8)
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, face_tracker=mock_tracker)

        folder_name = "test_source_vid"
        clip_id = "10_20_part"
        clip_dir = os.path.join(clips_dir, folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)
        video_path = os.path.join(clip_dir, "video.mp4")
        with open(video_path, "w") as f:
            f.write("dummy video content")

        result = store.ensure_crop_map(folder_name, clip_id)
        expected = [{"time": 0.0, "x": 960}]
        assert result == expected
        assert mock_tracker.analyzed_paths == [video_path]

        # Verify persisted atomically to disk
        assert store.get_crop_map(folder_name, clip_id) == expected


def test_ensure_crop_map_cache_miss_list_keyframes_and_overrides():
    """Verify ensure_crop_map with list keyframes respects tracker and video_path overrides."""
    from core.face_tracker import MockFaceTracker

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        default_tracker = MockFaceTracker(mock_result=960)
        custom_tracker = MockFaceTracker(mock_result=[{"time": 0.0, "x": 600}, {"time": 3.0, "x": 800}])
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, face_tracker=default_tracker)

        folder_name = "custom_folder"
        clip_id = "0_30"
        clip_dir = os.path.join(clips_dir, folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)

        custom_video_path = os.path.join(temp_dir, "alternative_video.mp4")
        with open(custom_video_path, "w") as f:
            f.write("custom video")

        result = store.ensure_crop_map(folder_name, clip_id, video_path=custom_video_path, tracker=custom_tracker)
        expected = [{"time": 0.0, "x": 600}, {"time": 3.0, "x": 800}]

        assert result == expected
        assert len(default_tracker.analyzed_paths) == 0
        assert custom_tracker.analyzed_paths == [custom_video_path]
        assert store.get_crop_map(folder_name, clip_id) == expected


def test_ensure_crop_map_fallback_on_empty_and_exceptions():
    """Verify ensure_crop_map safely falls back to x=960 center framing on empty results or exceptions."""
    from core.face_tracker import MockFaceTracker

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")

        # 1. Fallback on empty list
        empty_tracker = MockFaceTracker(mock_result=[])
        store_empty = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, face_tracker=empty_tracker)
        clip_dir_1 = os.path.join(clips_dir, "vid_1", "c_1")
        os.makedirs(clip_dir_1, exist_ok=True)
        with open(os.path.join(clip_dir_1, "video.mp4"), "w") as f:
            f.write("video")

        res_empty = store_empty.ensure_crop_map("vid_1", "c_1")
        assert res_empty == [{"time": 0.0, "x": 960}]
        assert store_empty.get_crop_map("vid_1", "c_1") == [{"time": 0.0, "x": 960}]

        # 2. Fallback on None return
        none_tracker = MockFaceTracker(mock_result=None)
        store_none = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, face_tracker=none_tracker)
        clip_dir_2 = os.path.join(clips_dir, "vid_2", "c_2")
        os.makedirs(clip_dir_2, exist_ok=True)
        with open(os.path.join(clip_dir_2, "video.mp4"), "w") as f:
            f.write("video")

        res_none = store_none.ensure_crop_map("vid_2", "c_2")
        assert res_none == [{"time": 0.0, "x": 960}]
        assert store_none.get_crop_map("vid_2", "c_2") == [{"time": 0.0, "x": 960}]

        # 3. Fallback on Tracker Exception
        class FailingTracker:
            def analyze_video(self, video_path, words_data=None):
                raise RuntimeError("Face detection pipeline crashed")

        store_error = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, face_tracker=FailingTracker())
        clip_dir_3 = os.path.join(clips_dir, "vid_3", "c_3")
        os.makedirs(clip_dir_3, exist_ok=True)
        with open(os.path.join(clip_dir_3, "video.mp4"), "w") as f:
            f.write("video")

        res_error = store_error.ensure_crop_map("vid_3", "c_3")
        assert res_error == [{"time": 0.0, "x": 960}]
        assert store_error.get_crop_map("vid_3", "c_3") == [{"time": 0.0, "x": 960}]


def test_ensure_crop_map_path_traversal():
    """Verify ensure_crop_map defends against path traversal in folder_name or clip_id."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        with pytest.raises(ValueError, match="Path traversal detected"):
            store.ensure_crop_map("../malicious", "clip_1")

        with pytest.raises(ValueError, match="Path traversal detected"):
            store.ensure_crop_map("folder_1", "../etc/passwd")


def test_ensure_crop_map_lazy_tracker_instantiation():
    """Verify ensure_crop_map lazily instantiates FaceTracker when none is injected."""
    from unittest.mock import patch, MagicMock

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, face_tracker=None)

        clip_dir = os.path.join(clips_dir, "vid_lazy", "c_lazy")
        os.makedirs(clip_dir, exist_ok=True)
        with open(os.path.join(clip_dir, "video.mp4"), "w") as f:
            f.write("video")

        mock_lazy_instance = MagicMock()
        mock_lazy_instance.analyze_video.return_value = [{"time": 0.0, "x": 960}]

        with patch("core.face_tracker.FaceTracker", return_value=mock_lazy_instance) as mock_ft_cls:
            result = store.ensure_crop_map("vid_lazy", "c_lazy")
            assert result == [{"time": 0.0, "x": 960}]
            mock_ft_cls.assert_called_once()
            mock_lazy_instance.analyze_video.assert_called_once_with(os.path.join(clip_dir, "video.mp4"))


def test_ensure_crop_map_reuses_lazily_cached_tracker_across_clips():
    """Verify ensure_crop_map caches lazily created FaceTracker on the store and reuses it."""
    from unittest.mock import patch, MagicMock

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, face_tracker=None)

        clip_dir_a = os.path.join(clips_dir, "vid_a", "c_1")
        clip_dir_b = os.path.join(clips_dir, "vid_b", "c_2")
        os.makedirs(clip_dir_a, exist_ok=True)
        os.makedirs(clip_dir_b, exist_ok=True)
        with open(os.path.join(clip_dir_a, "video.mp4"), "w") as f:
            f.write("video a")
        with open(os.path.join(clip_dir_b, "video.mp4"), "w") as f:
            f.write("video b")

        mock_lazy_instance = MagicMock()
        mock_lazy_instance.analyze_video.return_value = [{"time": 0.0, "x": 640}]

        with patch("core.face_tracker.FaceTracker", return_value=mock_lazy_instance) as mock_ft_cls:
            res_a = store.ensure_crop_map("vid_a", "c_1")
            res_b = store.ensure_crop_map("vid_b", "c_2")

        assert res_a == [{"time": 0.0, "x": 640}]
        assert res_b == [{"time": 0.0, "x": 640}]
        assert mock_ft_cls.call_count == 1
        assert mock_lazy_instance.analyze_video.call_count == 2
        assert store.face_tracker is mock_lazy_instance

def test_ensure_crop_map_missing_video_raises_filenotfound():
    """Verify ensure_crop_map raises FileNotFoundError when video.mp4 does not exist."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        with pytest.raises(FileNotFoundError, match="Clip video not found"):
            store.ensure_crop_map("nonexistent_folder", "nonexistent_clip")


def test_resolve_clip_artifacts_by_video_path_and_cover_precedence():
    """Verify resolve_clip_artifacts locates clip manifests and prefers cover.jpg over thumbnail.jpg."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        folder_name = "source_vid"
        clip_id = "0_15_hook"
        clip_dir = os.path.join(clips_dir, folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)

        video_path = os.path.join(clip_dir, "video.mp4")
        transcript_path = os.path.join(clip_dir, "transcript.json")
        crop_map_path = os.path.join(clip_dir, "crop_map.json")
        thumb_path = os.path.join(clip_dir, "thumbnail.jpg")
        cover_path = os.path.join(clip_dir, "cover.jpg")

        for path, content in (
            (video_path, "video"),
            (transcript_path, "[]"),
            (crop_map_path, '[{"time": 0.0, "x": 640}]'),
            (thumb_path, "thumb"),
            (cover_path, "cover"),
        ):
            with open(path, "w", encoding="utf-8") as f:
                f.write(content)

        artifacts = store.resolve_clip_artifacts(video_path)
        assert artifacts is not None
        assert artifacts.folder_name == folder_name
        assert artifacts.clip_id == clip_id
        assert artifacts.clip_dir == clip_dir
        assert artifacts.video_path == video_path
        assert artifacts.transcript_path == transcript_path
        assert artifacts.crop_map_path == crop_map_path
        assert artifacts.cover_image_path == cover_path

        os.remove(cover_path)
        artifacts_thumb = store.resolve_clip_artifacts(video_path)
        assert artifacts_thumb is not None
        assert artifacts_thumb.cover_image_path == thumb_path

        os.remove(thumb_path)
        artifacts_no_cover = store.resolve_clip_artifacts(video_path)
        assert artifacts_no_cover is not None
        assert artifacts_no_cover.cover_image_path is None


def test_resolve_clip_artifacts_non_clip_and_traversal():
    """Verify resolve_clip_artifacts returns None for source videos and rejects traversal."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        sources_dir = os.path.join(temp_dir, "sources", "vid_1")
        os.makedirs(clips_dir, exist_ok=True)
        os.makedirs(sources_dir, exist_ok=True)
        source_video = os.path.join(sources_dir, "video.mp4")
        with open(source_video, "w", encoding="utf-8") as f:
            f.write("source")

        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)
        assert store.resolve_clip_artifacts(source_video) is None
        assert store.resolve_clip_artifacts() is None

        with pytest.raises(ValueError, match="Path traversal detected"):
            store.resolve_clip_artifacts(folder_name="../malicious", clip_id="clip_1")

        # Stale folder_name/clip_id must not override an explicit Ready Clip video_path
        clip_dir = os.path.join(clips_dir, "fresh_vid", "10_20_fresh")
        os.makedirs(clip_dir, exist_ok=True)
        fresh_video = os.path.join(clip_dir, "video.mp4")
        with open(fresh_video, "w", encoding="utf-8") as f:
            f.write("fresh")
        resolved = store.resolve_clip_artifacts(fresh_video, folder_name="stale_vid", clip_id="0_5_stale")
        assert resolved is not None
        assert resolved.folder_name == "fresh_vid"
        assert resolved.clip_id == "10_20_fresh"


def test_ensure_crop_map_forwards_words_data_and_handles_scalar_cache():
    """Verify ensure_crop_map passes words_data when provided and normalizes scalar crop_map.json."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        clip_dir = os.path.join(clips_dir, "vid_words", "0_10_hook")
        os.makedirs(clip_dir, exist_ok=True)
        video_path = os.path.join(clip_dir, "video.mp4")
        with open(video_path, "w", encoding="utf-8") as f:
            f.write("video")

        captured = []

        class RecordingTracker:
            def analyze_video(self, path, words_data=None):
                captured.append((path, words_data))
                return [{"time": 0.0, "x": 540}]

        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, face_tracker=RecordingTracker())
        words = [{"word": "hello", "start": 0.0, "end": 0.5}]
        result = store.ensure_crop_map("vid_words", "0_10_hook", words_data=words)
        assert result == [{"time": 0.0, "x": 540}]
        assert captured == [(video_path, words)]
        assert store.get_crop_map("vid_words", "0_10_hook") == [{"time": 0.0, "x": 540}]

        # Legacy scalar number in crop_map.json should normalize cleanly without len() crash
        scalar_dir = os.path.join(clips_dir, "vid_scalar", "0_10_scalar")
        os.makedirs(scalar_dir, exist_ok=True)
        with open(os.path.join(scalar_dir, "crop_map.json"), "w", encoding="utf-8") as f:
            json.dump(720, f)

        scalar_result = store.ensure_crop_map("vid_scalar", "0_10_scalar")
        assert scalar_result == [{"time": 0.0, "x": 720}]


def test_style_settings_defensive_crop_map_sanitization_on_write():
    """Verify save_clip_session and save_default_style_settings strip cropMap while keeping top-level crop_map.json (ADR-0008)."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        crop_keyframes = [{"time": 0.0, "x": 640}, {"time": 1.0, "x": 720}]
        store.save_clip_session(
            "vid_clean",
            "0_10_hook",
            {
                "style_settings": {
                    "font": "Outfit",
                    "cropMode": "face_tracking",
                    "cropMap": crop_keyframes,
                    "crop_map": crop_keyframes,
                },
                "crop_map": crop_keyframes,
            },
        )

        clip_dir = store.resolve_clip_dir("vid_clean", "0_10_hook")
        with open(os.path.join(clip_dir, "style_settings.json"), "r", encoding="utf-8") as f:
            saved_style = json.load(f)
        assert saved_style == {"font": "Outfit", "cropMode": "face_tracking"}
        assert "cropMap" not in saved_style
        assert "crop_map" not in saved_style

        with open(os.path.join(clip_dir, "crop_map.json"), "r", encoding="utf-8") as f:
            assert json.load(f) == crop_keyframes

        assert store.save_default_style_settings(
            {
                "font": "Inter",
                "cropMap": crop_keyframes,
                "crop_map": crop_keyframes,
            }
        )
        with open(os.path.join(temp_dir, "default_style_settings.json"), "r", encoding="utf-8") as f:
            saved_default = json.load(f)
        assert saved_default == {"font": "Inter"}
        assert "cropMap" not in saved_default
        assert "crop_map" not in saved_default


def test_style_settings_defensive_crop_map_sanitization_on_legacy_read_and_heal():
    """Verify legacy polluted default/clip style_settings.json files strip cropMap on read without rewriting during GET or tainting new clips."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        os.makedirs(clips_dir, exist_ok=True)
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        legacy_default_path = os.path.join(temp_dir, "default_style_settings.json")
        legacy_default_raw = '{"font": "Montserrat", "cropMap": [{"time": 0, "x": 500}], "crop_map": [{"time": 0, "x": 500}]}'
        with open(legacy_default_path, "w", encoding="utf-8") as f:
            f.write(legacy_default_raw)

        legacy_clip_dir = os.path.join(clips_dir, "vid_legacy", "0_15_clip")
        os.makedirs(legacy_clip_dir, exist_ok=True)
        legacy_clip_style_path = os.path.join(legacy_clip_dir, "style_settings.json")
        legacy_clip_raw = '{"fontSize": 56, "cropMap": [{"time": 1, "x": 800}]}'
        with open(legacy_clip_style_path, "w", encoding="utf-8") as f:
            f.write(legacy_clip_raw)

        # In-memory sanitization on GET default and GET clip session without rewriting existing files
        default_styles = store.get_default_style_settings()
        assert default_styles["font"] == "Montserrat"
        assert "cropMap" not in default_styles
        assert "crop_map" not in default_styles

        session = store.get_clip_session("vid_legacy", "0_15_clip", ensure_crop_map=False)
        assert session["style_settings"]["fontSize"] == 56
        assert "cropMap" not in session["style_settings"]
        assert "crop_map" not in session["style_settings"]

        with open(legacy_default_path, "r", encoding="utf-8") as f:
            assert f.read() == legacy_default_raw
        with open(legacy_clip_style_path, "r", encoding="utf-8") as f:
            assert f.read() == legacy_clip_raw

        # ensure_clip_defaults must not copy legacy cropMap into newly healed clips
        fresh_clip_dir = os.path.join(clips_dir, "vid_fresh", "0_15_clip")
        os.makedirs(fresh_clip_dir, exist_ok=True)
        store.ensure_clip_defaults("vid_fresh", "0_15_clip")
        with open(os.path.join(fresh_clip_dir, "style_settings.json"), "r", encoding="utf-8") as f:
            fresh_style = json.load(f)
        assert fresh_style["font"] == "Montserrat"
        assert "cropMap" not in fresh_style
        assert "crop_map" not in fresh_style


def test_list_ready_clips_is_strictly_read_only_and_uses_clip_id_bounds():
    """list_ready_clips performs zero disk writes, healing, or ffprobe when clip_id has numeric bounds."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        mock_transcoder = MagicMock()
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=mock_transcoder)

        c1_dir = os.path.join(clips_dir, "folder_a", "10_25_hook_one")
        c2_dir = os.path.join(clips_dir, "folder_a", "30_50_hook_two")
        c3_dir = os.path.join(clips_dir, "folder_a", "55_70_hook_three")
        for d in (c1_dir, c2_dir, c3_dir):
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, "video.mp4"), "wb") as f:
                f.write(b"vid")

        with open(os.path.join(c2_dir, "poster.jpg"), "wb") as f:
            f.write(b"poster")
        with open(os.path.join(c3_dir, "thumbnail.jpg"), "wb") as f:
            f.write(b"thumb")
        with open(os.path.join(c3_dir, "poster.jpg"), "wb") as f:
            f.write(b"poster")
        with open(os.path.join(c3_dir, "cover.jpg"), "wb") as f:
            f.write(b"cover")

        clips = store.list_ready_clips()
        by_id = {c["clip_id"]: c for c in clips}

        mock_transcoder.probe_video.assert_not_called()
        mock_transcoder.capture_screenshot.assert_not_called()

        # Zero manifests or images written on read
        for fname in ("style_settings.json", "cover_config.json", "transcript.json", "thumbnail.jpg"):
            assert not os.path.exists(os.path.join(c1_dir, fname))
        assert not os.path.exists(os.path.join(temp_dir, "default_style_settings.json"))

        assert by_id["10_25_hook_one"]["duration"] == 15.0
        assert by_id["30_50_hook_two"]["duration"] == 20.0
        assert by_id["55_70_hook_three"]["duration"] == 15.0

        assert by_id["10_25_hook_one"]["thumbnail_url"] is None
        assert by_id["10_25_hook_one"]["poster_url"] is None
        assert by_id["10_25_hook_one"]["cover_url"] is None

        assert by_id["30_50_hook_two"]["thumbnail_url"] == "/assets/clips/folder_a/30_50_hook_two/poster.jpg"
        assert by_id["30_50_hook_two"]["poster_url"] == "/assets/clips/folder_a/30_50_hook_two/poster.jpg"
        assert by_id["30_50_hook_two"]["cover_url"] is None

        assert by_id["55_70_hook_three"]["thumbnail_url"] == "/assets/clips/folder_a/55_70_hook_three/thumbnail.jpg"
        assert by_id["55_70_hook_three"]["poster_url"] == "/assets/clips/folder_a/55_70_hook_three/thumbnail.jpg"
        assert by_id["55_70_hook_three"]["cover_url"] == "/assets/clips/folder_a/55_70_hook_three/cover.jpg"


def test_list_all_clips_caches_probes_and_titles_and_invalidates_on_writes():
    """list_all_clips caches fallback probe durations and titles across reads and reflects writes cleanly."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        source_dir = os.path.join(temp_dir, "sources", "folder_a")
        clip_dir = os.path.join(clips_dir, "folder_a", "custom_clip")
        os.makedirs(source_dir, exist_ok=True)
        os.makedirs(clip_dir, exist_ok=True)

        meta_path = os.path.join(source_dir, "metadata.json")
        with open(meta_path, "w", encoding="utf-8") as f:
            json.dump({"title": "Original Title"}, f)
        with open(os.path.join(clip_dir, "video.mp4"), "wb") as f:
            f.write(b"video-bytes")

        def fake_screenshot(_video_path, _ts, output_path):
            with open(output_path, "wb") as out_f:
                out_f.write(b"jpg")
            return True

        mock_transcoder = MagicMock()
        mock_transcoder.probe_video.return_value = MediaSpecs(duration=18.5)
        mock_transcoder.capture_screenshot.side_effect = fake_screenshot

        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=mock_transcoder)

        first = store.list_all_clips()
        assert len(first) == 1
        assert mock_transcoder.probe_video.call_count == 1
        assert first[0]["title"] == "Original Title"
        assert first[0]["duration"] == 18.5
        assert first[0]["thumbnail_url"] is None
        assert first[0]["cover_url"] is None

        # Mutate caller dict to verify cache returns isolated copies
        first[0]["title"] = "Mutated"
        second = store.list_all_clips()
        assert mock_transcoder.probe_video.call_count == 1
        assert second[0]["title"] == "Original Title"

        # Cover creation & deletion invalidate and reflect immediately
        store.extract_cover_frame("folder_a", "custom_clip", timestamp=5.0)
        after_cover = store.list_all_clips()
        assert after_cover[0]["cover_url"] == "/assets/clips/folder_a/custom_clip/cover.jpg"

        store.delete_cover("folder_a", "custom_clip")
        after_delete_cover = store.list_all_clips()
        assert after_delete_cover[0]["cover_url"] is None

        # Healing creates thumbnail.jpg and invalidates cache
        store.ensure_clip_defaults("folder_a", "custom_clip")
        after_heal = store.list_all_clips()
        assert after_heal[0]["thumbnail_url"] == "/assets/clips/folder_a/custom_clip/thumbnail.jpg"

        # Metadata update (different size/mtime) updates title cleanly
        with open(meta_path, "w", encoding="utf-8") as f:
            json.dump({"title": "Updated Title Longer"}, f)
        after_meta = store.list_all_clips()
        assert after_meta[0]["title"] == "Updated Title Longer"

        # Deleting clip invalidates cache
        assert store.delete_clip("folder_a", "custom_clip") is True
        assert store.list_all_clips() == []


def test_list_all_clips_resolves_channel_from_metadata_and_folder_fallback():
    """list_all_clips resolves source channel from metadata.json (channel/uploader), folder prefix, or None."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        sources_dir = os.path.join(temp_dir, "sources")

        # Case A: metadata.json with explicit channel
        f_channel = "folder_channel"
        os.makedirs(os.path.join(sources_dir, f_channel), exist_ok=True)
        os.makedirs(os.path.join(clips_dir, f_channel, "10_20_a"), exist_ok=True)
        meta_channel_path = os.path.join(sources_dir, f_channel, "metadata.json")
        with open(meta_channel_path, "w", encoding="utf-8") as f:
            json.dump({"title": "Original Title", "channel": "Studio Channel"}, f)
        with open(os.path.join(clips_dir, f_channel, "10_20_a", "video.mp4"), "wb") as f:
            f.write(b"vid")

        # Case B: metadata.json with uploader fallback
        f_uploader = "folder_uploader"
        os.makedirs(os.path.join(sources_dir, f_uploader), exist_ok=True)
        os.makedirs(os.path.join(clips_dir, f_uploader, "10_25_b"), exist_ok=True)
        with open(os.path.join(sources_dir, f_uploader, "metadata.json"), "w", encoding="utf-8") as f:
            json.dump({"title": "Alt Video", "uploader": "Uploader Name"}, f)
        with open(os.path.join(clips_dir, f_uploader, "10_25_b", "video.mp4"), "wb") as f:
            f.write(b"vid")

        # Case D: missing metadata.json with canonical folder name prefix
        f_prefixed = "[Creator Lab] Deep_Dive_abc123"
        os.makedirs(os.path.join(clips_dir, f_prefixed, "10_30_c"), exist_ok=True)
        with open(os.path.join(clips_dir, f_prefixed, "10_30_c", "video.mp4"), "wb") as f:
            f.write(b"vid")

        # Case E: missing metadata.json with plain folder name
        f_plain = "folder_a"
        os.makedirs(os.path.join(clips_dir, f_plain, "10_35_d"), exist_ok=True)
        with open(os.path.join(clips_dir, f_plain, "10_35_d", "video.mp4"), "wb") as f:
            f.write(b"vid")

        mock_transcoder = MagicMock()
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=mock_transcoder)

        clips = store.list_all_clips()
        by_folder = {c["folder_name"]: c for c in clips}

        assert by_folder[f_channel]["title"] == "Original Title"
        assert by_folder[f_channel]["channel"] == "Studio Channel"
        assert by_folder[f_uploader]["title"] == "Alt Video"
        assert by_folder[f_uploader]["channel"] == "Uploader Name"
        assert by_folder[f_prefixed]["title"] == "Deep Dive"
        assert by_folder[f_prefixed]["channel"] == "Creator Lab"
        assert by_folder[f_plain]["channel"] is None
        assert not os.path.exists(os.path.join(sources_dir, f_prefixed, "metadata.json"))
        assert not os.path.exists(os.path.join(sources_dir, f_plain, "metadata.json"))

        # Case C: updating channel in metadata.json invalidates fingerprint cache cleanly
        with open(meta_channel_path, "w", encoding="utf-8") as f:
            json.dump({"title": "Original Title", "channel": "Updated Studio Channel Name"}, f)

        refreshed = store.list_all_clips()
        refreshed_by_folder = {c["folder_name"]: c for c in refreshed}
        assert refreshed_by_folder[f_channel]["title"] == "Original Title"
        assert refreshed_by_folder[f_channel]["channel"] == "Updated Studio Channel Name"


def test_ensure_crop_map_single_flight_deduplicates_concurrent_same_clip_and_allows_different_clips():
    """Concurrent ensure_crop_map calls on one clip track once, while different clips run in parallel."""
    from concurrent.futures import ThreadPoolExecutor

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        for cid in ("clip_a", "clip_b", "clip_c"):
            clip_dir = os.path.join(clips_dir, "vid", cid)
            os.makedirs(clip_dir, exist_ok=True)
            with open(os.path.join(clip_dir, "video.mp4"), "wb") as f:
                f.write(b"video")

        entered = threading.Event()
        release = threading.Event()
        same_clip_calls = 0
        calls_lock = threading.Lock()

        class SameClipTracker:
            def analyze_video(self, _video_path):
                nonlocal same_clip_calls
                with calls_lock:
                    same_clip_calls += 1
                entered.set()
                release.wait(timeout=3.0)
                return [{"time": 0.0, "x": 777}]

        tracker_same = SameClipTracker()
        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(store.ensure_crop_map, "vid", "clip_a", tracker=tracker_same)
            assert entered.wait(timeout=2.0)
            f2 = pool.submit(store.ensure_crop_map, "vid", "clip_a", tracker=tracker_same)
            release.set()
            r1 = f1.result(timeout=3.0)
            r2 = f2.result(timeout=3.0)

        assert same_clip_calls == 1
        assert r1 == [{"time": 0.0, "x": 777}]
        assert r2 == [{"time": 0.0, "x": 777}]

        parallel_barrier = threading.Barrier(2, timeout=3.0)

        class ParallelTracker:
            def analyze_video(self, video_path):
                parallel_barrier.wait()
                x_val = 400 if "clip_b" in video_path else 800
                return [{"time": 0.0, "x": x_val}]

        tracker_parallel = ParallelTracker()
        with ThreadPoolExecutor(max_workers=2) as pool:
            fb = pool.submit(store.ensure_crop_map, "vid", "clip_b", tracker=tracker_parallel)
            fc = pool.submit(store.ensure_crop_map, "vid", "clip_c", tracker=tracker_parallel)
            assert fb.result(timeout=3.0) == [{"time": 0.0, "x": 400}]
            assert fc.result(timeout=3.0) == [{"time": 0.0, "x": 800}]


def test_read_session_and_noop_defaults_do_not_invalidate_ready_clip_cache():
    """Reading an already-healed clip session or deleting an absent cover must not bust ready-clip cache."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        adapter = FakeMediaAdapter(default_duration=19.0)
        transcoder = MediaTranscoder(adapter=adapter)
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=transcoder)

        folder = "folder_ro"
        clip_id = "custom_non_numeric"
        clip_dir = os.path.join(clips_dir, folder, clip_id)
        os.makedirs(clip_dir, exist_ok=True)
        with open(os.path.join(clip_dir, "video.mp4"), "wb") as f:
            f.write(b"video-bytes")
        with open(os.path.join(clip_dir, "thumbnail.jpg"), "wb") as f:
            f.write(b"thumb")
        store.ensure_clip_defaults(folder, clip_id)
        store.save_crop_map(folder, clip_id, [{"time": 0.0, "x": 960}])

        initial = store.list_all_clips()
        assert len(initial) == 1
        assert initial[0]["duration"] == 19.0
        probe_count_before = len([c for c in adapter.calls if c[0] == "ffprobe_info"])
        epoch_before = store._cache_epoch
        assert (folder, clip_id) in store._ready_clip_cache

        session = store.get_clip_session(folder, clip_id, ensure_crop_map=True)
        assert session["crop_map"] == [{"time": 0.0, "x": 960}]
        assert store.ensure_clip_defaults(folder, clip_id) is False
        assert store.delete_cover(folder, clip_id) is True

        assert store._cache_epoch == epoch_before
        assert (folder, clip_id) in store._ready_clip_cache

        refreshed = store.list_all_clips()
        assert len(refreshed) == 1
        probe_count_after = len([c for c in adapter.calls if c[0] == "ffprobe_info"])
        assert probe_count_after == probe_count_before

        # Deleting an actual cover.jpg DOES invalidate the cache epoch
        with open(os.path.join(clip_dir, "cover.jpg"), "wb") as f:
            f.write(b"cover")
        assert store.delete_cover(folder, clip_id) is True
        assert store._cache_epoch == epoch_before + 1


def test_manifest_json_serialization_compact_vs_pretty():
    """Machine manifests serialize compactly while small config files remain indented."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)
        folder = "vid"
        clip_id = "0_15_hook"
        clip_dir = store.resolve_clip_dir(folder, clip_id)
        os.makedirs(clip_dir, exist_ok=True)

        payload = {
            "history": {"undo_stack": [{"tracks": []}], "redo_stack": []},
            "transcript": [{"start": 0.0, "duration": 1.2, "text": "Hello"}],
            "crop_map": [{"time": 0.0, "x": 960}, {"time": 1.0, "x": 980}],
            "timeline": [{"id": "t1", "type": "text", "items": [{"text": "Hi"}]}],
            "style_settings": {"font": "Montserrat", "fontSize": 52},
            "cover_config": {"enabled": True, "duration": 1.5},
        }
        store.save_clip_session(folder, clip_id, payload)
        assert store.save_default_style_settings({"font": "Inter"})
        assert store.save_default_cover_style({"enabled": False, "duration": 1.0})

        compact_map = {
            "history.json": payload["history"],
            "transcript.json": payload["transcript"],
            "crop_map.json": payload["crop_map"],
            "timeline.json": payload["timeline"],
        }
        for filename, expected in compact_map.items():
            with open(os.path.join(clip_dir, filename), "r", encoding="utf-8") as f:
                raw = f.read()
            assert "\n" not in raw
            assert json.loads(raw) == expected

        pretty_paths = {
            os.path.join(clip_dir, "style_settings.json"): payload["style_settings"],
            os.path.join(clip_dir, "cover_config.json"): payload["cover_config"],
            os.path.join(temp_dir, "default_style_settings.json"): {"font": "Inter"},
            os.path.join(temp_dir, "default_cover_style.json"): {"enabled": False, "duration": 1.0},
        }
        for path, expected in pretty_paths.items():
            with open(path, "r", encoding="utf-8") as f:
                raw = f.read()
            assert "\n" in raw
            assert json.loads(raw) == expected








def test_is_library_asset_referenced_index_zero_read_and_external_edit_detection(monkeypatch):
    """Verify inverted reference index skips disk reads on warm paths and catches external in-place edits."""
    import builtins

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        store.save_clip_session(
            "folder_a",
            "clip_1",
            {
                "timeline": [
                    {
                        "id": "audio-1",
                        "type": "audio",
                        "items": [{"id": "a1", "src": "http://localhost:8000/assets/audio_library/bgm.mp3?t=1"}],
                    }
                ],
                "history": {
                    "undo_stack": [
                        {
                            "tracks": [
                                {
                                    "id": "image-1",
                                    "type": "image",
                                    "items": [{"id": "i1", "src": "/assets/image_library/logo.png"}],
                                }
                            ]
                        }
                    ],
                    "redo_stack": [],
                },
            },
        )
        store.save_clip_session("folder_b", "clip_2", {"timeline": [], "history": {"undo_stack": [], "redo_stack": []}})

        real_open = builtins.open
        opened_manifests: list[str] = []

        def spy_open(file, *args, **kwargs):
            sfile = str(file)
            if sfile.endswith(("timeline.json", "history.json")):
                opened_manifests.append(sfile)
            return real_open(file, *args, **kwargs)

        monkeypatch.setattr(builtins, "open", spy_open)

        # Warm positive hits perform zero manifest reads
        assert store.is_library_asset_referenced("audio", "bgm.mp3") is True
        assert store.is_library_asset_referenced("image", "logo.png") is True
        # Warm negative check reconciles stats only -> zero manifest reads
        assert store.is_library_asset_referenced("audio", "unused.mp3") is False
        assert opened_manifests == []

        # External in-place overwrite of timeline.json updates file mtime/size without changing parent dir mtime
        monkeypatch.undo()
        ext_timeline = os.path.join(clips_dir, "folder_b", "clip_2", "timeline.json")
        with real_open(ext_timeline, "w", encoding="utf-8") as f:
            json.dump(
                [
                    {
                        "id": "image-ext",
                        "type": "image",
                        "items": [{"id": "i-ext", "src": "/assets/image_library/external_added.png"}],
                    }
                ],
                f,
            )

        assert store.is_library_asset_referenced("image", "external_added.png") is True

        # Deleting clips releases references in the index
        assert store.delete_clip("folder_a", "clip_1") is True
        assert store.is_library_asset_referenced("audio", "bgm.mp3") is False
        assert store.is_library_asset_referenced("image", "logo.png") is False
        assert store.delete_source_clips("folder_b") > 0
        assert store.is_library_asset_referenced("image", "external_added.png") is False


def test_get_clip_media_specs_persists_sidecar_and_survives_cold_restart(monkeypatch):
    """Verify get_clip_media_specs caches in memory, persists media_specs.json, seeds probe_cache, and heals stale/corrupt sidecars."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        clip_dir = os.path.join(clips_dir, "folder_a", "10_25_hook")
        os.makedirs(clip_dir, exist_ok=True)
        video_path = os.path.join(clip_dir, "video.mp4")

        adapter = FakeMediaAdapter()
        adapter.probe_overrides[video_path] = {
            "streams": [{"codec_type": "video", "width": 1920, "height": 1080, "avg_frame_rate": "60/1"}],
            "format": {"duration": "15.25"},
        }
        transcoder = MediaTranscoder(adapter=adapter)
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=transcoder)

        with pytest.raises(FileNotFoundError):
            store.get_clip_media_specs("folder_a", "10_25_hook")
        with pytest.raises(ValueError, match="Path traversal detected"):
            store.get_clip_media_specs("../bad", "10_25_hook")

        with open(video_path, "wb") as f:
            f.write(b"clip-bytes-v1")

        # 1. First persist=True call probes once and writes media_specs.json with has_audio=False
        specs = store.get_clip_media_specs("folder_a", "10_25_hook", persist=True)
        assert specs == MediaSpecs(duration=15.25, width=1920, height=1080, fps=60.0, has_audio=False)
        assert len([c for c in adapter.calls if c[0] == "ffprobe_info"]) == 1

        specs_path = os.path.join(clip_dir, "media_specs.json")
        assert os.path.exists(specs_path)
        session = store.get_clip_session("folder_a", "10_25_hook", ensure_crop_map=False)
        assert "media_specs" not in session
        with open(specs_path, "r", encoding="utf-8") as f:
            raw = json.load(f)
        st = os.stat(video_path)
        assert raw == {
            "filename": "video.mp4",
            "mtime_ns": st.st_mtime_ns,
            "size": st.st_size,
            "duration": 15.25,
            "width": 1920,
            "height": 1080,
            "fps": 60.0,
            "has_audio": False,
        }

        # 2. Second call hits _clip_specs_cache and seeds probe_cache without ffprobe
        adapter.calls.clear()
        transcoder.invalidate_probe_cache(video_path)
        cached_specs = store.get_clip_media_specs("folder_a", "10_25_hook")
        assert cached_specs == specs
        assert transcoder.probe_video(video_path).has_audio is False
        assert adapter.calls == []

        # 3. Cold restart reads media_specs.json and seeds new transcoder probe_cache with 0 ffprobe calls
        cold_adapter = FakeMediaAdapter()
        cold_transcoder = MediaTranscoder(adapter=cold_adapter)
        cold_store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=cold_transcoder)
        cold_specs = cold_store.get_clip_media_specs("folder_a", "10_25_hook")
        assert cold_specs == specs
        assert cold_transcoder.probe_video(video_path) == specs
        assert cold_adapter.calls == []

        # 4. Legacy media_specs.json missing has_audio or corrupt JSON re-probes once and self-heals
        legacy_payload = dict(raw)
        del legacy_payload["has_audio"]
        with open(specs_path, "w", encoding="utf-8") as f:
            json.dump(legacy_payload, f)
        cold_adapter.probe_overrides[video_path] = {
            "streams": [{"codec_type": "video", "width": 1920, "height": 1080, "avg_frame_rate": "60/1"}],
            "format": {"duration": "15.25"},
        }
        healed_store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=MediaTranscoder(adapter=cold_adapter))
        healed_specs = healed_store.get_clip_media_specs("folder_a", "10_25_hook")
        assert healed_specs.has_audio is False
        assert len([c for c in cold_adapter.calls if c[0] == "ffprobe_info"]) == 1
        with open(specs_path, "r", encoding="utf-8") as f:
            assert json.load(f)["has_audio"] is False

        with open(specs_path, "w", encoding="utf-8") as f:
            f.write("{corrupt")
        cold_adapter.calls.clear()
        corrupt_store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=MediaTranscoder(adapter=cold_adapter))
        assert corrupt_store.get_clip_media_specs("folder_a", "10_25_hook") == specs
        assert len([c for c in cold_adapter.calls if c[0] == "ffprobe_info"]) == 1

        # 5. Modifying video.mp4 invalidates stale fingerprint and re-probes once
        with open(video_path, "wb") as f:
            f.write(b"clip-bytes-v2-different-size")
        cold_adapter.probe_overrides[video_path] = {
            "streams": [
                {"codec_type": "video", "width": 1280, "height": 720, "avg_frame_rate": "30/1"},
                {"codec_type": "audio"},
            ],
            "format": {"duration": "22.5"},
        }
        cold_adapter.calls.clear()
        updated = corrupt_store.get_clip_media_specs("folder_a", "10_25_hook")
        assert updated == MediaSpecs(duration=22.5, width=1280, height=720, fps=30.0, has_audio=True)
        assert len([c for c in cold_adapter.calls if c[0] == "ffprobe_info"]) == 1

        # 6. Write failure during media_specs.json persistence still returns probed specs gracefully
        os.remove(specs_path)
        fallback_store = ClipSessionStore(
            clips_dir=clips_dir,
            output_dir=temp_dir,
            media_transcoder=MediaTranscoder(adapter=cold_adapter),
        )
        monkeypatch.setattr(os, "replace", MagicMock(side_effect=OSError("disk full")))
        fallback_specs = fallback_store.get_clip_media_specs("folder_a", "10_25_hook", persist=True)
        assert fallback_specs == updated
        assert not os.path.exists(specs_path)


def test_list_all_clips_persist_false_is_readonly_and_reads_existing_media_specs():
    """list_all_clips never writes media_specs.json, yet reuses persisted sidecars with 0 ffprobe on cold boot."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        numeric_dir = os.path.join(clips_dir, "folder_a", "10_25_hook")
        custom_dir = os.path.join(clips_dir, "folder_a", "custom_clip")
        for d in (numeric_dir, custom_dir):
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, "video.mp4"), "wb") as f:
                f.write(b"video-data")

        adapter = FakeMediaAdapter(default_duration=19.25)
        transcoder = MediaTranscoder(adapter=adapter)
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=transcoder)

        clips = store.list_all_clips()
        assert {c["clip_id"]: c["duration"] for c in clips} == {
            "10_25_hook": 15.0,
            "custom_clip": 19.25,
        }
        assert len([c for c in adapter.calls if c[0] == "ffprobe_info"]) == 1
        assert not os.path.exists(os.path.join(numeric_dir, "media_specs.json"))
        assert not os.path.exists(os.path.join(custom_dir, "media_specs.json"))

        # Persist sidecar for custom_clip via get_clip_media_specs(..., persist=True)
        store.get_clip_media_specs("folder_a", "custom_clip", persist=True)
        assert os.path.exists(os.path.join(custom_dir, "media_specs.json"))

        # Cold restart list_all_clips reads media_specs.json with 0 ffprobe calls
        cold_adapter = FakeMediaAdapter(default_duration=99.0)
        cold_store = ClipSessionStore(
            clips_dir=clips_dir,
            output_dir=temp_dir,
            media_transcoder=MediaTranscoder(adapter=cold_adapter),
        )
        cold_clips = cold_store.list_all_clips()
        assert {c["clip_id"]: c["duration"] for c in cold_clips} == {
            "10_25_hook": 15.0,
            "custom_clip": 19.25,
        }
        assert cold_adapter.calls == []


def test_clip_specs_cache_invalidated_on_create_delete_and_delete_source():
    """Verify _clip_specs_cache invalidates cleanly on create_clip, delete_clip, and delete_source_clips."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        source_dir = os.path.join(temp_dir, "sources", "src_1")
        os.makedirs(source_dir, exist_ok=True)
        source_video = os.path.join(source_dir, "full.mp4")
        with open(source_video, "wb") as f:
            f.write(b"source-bytes")

        adapter = FakeMediaAdapter(default_duration=15.0)
        store = ClipSessionStore(
            clips_dir=clips_dir,
            output_dir=temp_dir,
            media_transcoder=MediaTranscoder(adapter=adapter),
        )

        # create_clip stays lazy (0 ffprobe calls, no media_specs.json)
        created = store.create_clip(source_video, 0.0, 15.0, theme="Intro")
        assert created["clip_id"] == "0_15_Intro"
        assert [c for c in adapter.calls if c[0] == "ffprobe_info"] == []
        clip_dir = store.resolve_clip_dir("src_1", "0_15_Intro")
        assert not os.path.exists(os.path.join(clip_dir, "media_specs.json"))

        # Populate cache, then delete_clip invalidates it and subsequent recreation re-probes cleanly
        first_specs = store.get_clip_media_specs("src_1", "0_15_Intro", persist=False)
        assert first_specs.duration == 15.0
        assert store.delete_clip("src_1", "0_15_Intro") is True
        with pytest.raises(FileNotFoundError):
            store.get_clip_media_specs("src_1", "0_15_Intro")

        clip_video = os.path.join(clip_dir, "video.mp4")
        adapter.probe_overrides[clip_video] = {
            "streams": [{"codec_type": "video", "width": 1280, "height": 720, "avg_frame_rate": "24/1"}],
            "format": {"duration": "16.5"},
        }
        store.create_clip(source_video, 0.0, 15.0, theme="Intro")
        with open(clip_video, "wb") as f:
            f.write(b"recreated-after-delete-clip")
        adapter.calls.clear()
        recreated_specs = store.get_clip_media_specs("src_1", "0_15_Intro", persist=False)
        assert recreated_specs == MediaSpecs(duration=16.5, width=1280, height=720, fps=24.0, has_audio=False)
        assert len([c for c in adapter.calls if c[0] == "ffprobe_info"]) == 1

        # delete_source_clips also clears cached specs so recreating probes updated stream properties
        assert store.delete_source_clips("src_1") == 1
        with pytest.raises(FileNotFoundError):
            store.get_clip_media_specs("src_1", "0_15_Intro")

        adapter.probe_overrides[clip_video] = {
            "streams": [
                {"codec_type": "video", "width": 1920, "height": 1080, "avg_frame_rate": "60/1"},
                {"codec_type": "audio"},
            ],
            "format": {"duration": "18.0"},
        }
        store.create_clip(source_video, 0.0, 15.0, theme="Intro")
        with open(clip_video, "wb") as f:
            f.write(b"recreated-after-delete-source-longer")
        adapter.calls.clear()
        recreated_after_source_delete = store.get_clip_media_specs("src_1", "0_15_Intro", persist=False)
        assert recreated_after_source_delete == MediaSpecs(duration=18.0, width=1920, height=1080, fps=60.0, has_audio=True)
        assert len([c for c in adapter.calls if c[0] == "ffprobe_info"]) == 1


def test_inspect_clip_and_discard_invalid_transcript():
    """Verify ClipInspection metadata parsing, optional transcript validation/pruning, and discard_invalid_transcript."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        with pytest.raises(ValueError, match="Path traversal detected"):
            store.inspect_clip("../bad", "0_10")

        clip_dir = os.path.join(clips_dir, "src_a", "10_25_best_hook")
        os.makedirs(clip_dir, exist_ok=True)

        # Missing video & transcript
        missing = store.inspect_clip("src_a", "10_25_best_hook")
        assert isinstance(missing, ClipInspection)
        assert missing.has_video is False
        assert missing.has_transcript is False
        assert missing.has_valid_transcript is False
        assert missing.start_time == 10.0
        assert missing.end_time == 25.0
        assert missing.theme == "best hook"
        assert missing.has_valid_bounds is True
        assert missing.asset_url is None

        # Add video + corrupt transcript -> validate_transcript=False leaves file untouched
        with open(os.path.join(clip_dir, "video.mp4"), "wb") as f:
            f.write(b"video")
        transcript_path = os.path.join(clip_dir, "transcript.json")
        with open(transcript_path, "w", encoding="utf-8") as f:
            f.write("CORRUPT{{{")

        shallow = store.inspect_clip("src_a", "10_25_best_hook", validate_transcript=False)
        assert shallow.has_video is True
        assert shallow.has_transcript is True
        assert shallow.has_valid_transcript is False
        assert os.path.exists(transcript_path)

        # prune_invalid_transcript=True removes corrupt/empty transcript
        pruned = store.inspect_clip(
            "src_a", "10_25_best_hook", validate_transcript=True, prune_invalid_transcript=True
        )
        assert pruned.has_video is True
        assert pruned.has_transcript is False
        assert pruned.has_valid_transcript is False
        assert not os.path.exists(transcript_path)

        # Valid empty zero-speech list [] is preserved; malformed/non-dict JSON is discarded
        with open(transcript_path, "w", encoding="utf-8") as f:
            json.dump([], f)
        assert store.discard_invalid_transcript("src_a", "10_25_best_hook") is False
        assert os.path.exists(transcript_path)
        empty_valid = store.inspect_clip(
            "src_a", "10_25_best_hook", validate_transcript=True, prune_invalid_transcript=True
        )
        assert empty_valid.has_transcript is True
        assert empty_valid.has_valid_transcript is True
        assert os.path.exists(transcript_path)

        for bad_payload in ({"oops": 1}, [1, 2], "not-a-list"):
            with open(transcript_path, "w", encoding="utf-8") as f:
                json.dump(bad_payload, f)
            assert store.discard_invalid_transcript("src_a", "10_25_best_hook") is True
            assert not os.path.exists(transcript_path)
        assert store.discard_invalid_transcript("src_a", "10_25_best_hook") is False

        with open(transcript_path, "w", encoding="utf-8") as f:
            json.dump([{"start": 0.0, "duration": 1.0, "text": "Hi"}], f)
        assert store.discard_invalid_transcript("src_a", "10_25_best_hook") is False
        valid = store.inspect_clip(
            "src_a", "10_25_best_hook", validate_transcript=True, prune_invalid_transcript=True
        )
        assert valid.has_transcript is True
        assert valid.has_valid_transcript is True
        assert os.path.exists(transcript_path)

        # Two-part clip IDs keep theme="" when inspected so load_ready_clip never synthesizes display themes
        no_theme_dir = os.path.join(clips_dir, "src_a", "0_10")
        os.makedirs(no_theme_dir, exist_ok=True)
        with open(os.path.join(no_theme_dir, "video.mp4"), "wb") as f:
            f.write(b"video")
        no_theme = store.inspect_clip("src_a", "0_10")
        assert no_theme.start_time == 0.0
        assert no_theme.end_time == 10.0
        assert no_theme.theme == ""
        assert no_theme.has_valid_bounds is True


def test_retire_global_volume_strips_default_and_saved_style_settings():
    """Verify global volume is retired from canonical defaults, saves, and legacy default_style_settings.json."""
    from core.clip_session_store import CANONICAL_DEFAULT_STYLE_SETTINGS

    assert "volume" not in CANONICAL_DEFAULT_STYLE_SETTINGS

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        # 1. Healing a clip writes neither default nor clip volume
        store.ensure_clip_defaults("vid_v", "0_10_hook")
        with open(os.path.join(temp_dir, "default_style_settings.json"), "r", encoding="utf-8") as f:
            healed_default = json.load(f)
        assert "volume" not in healed_default

        clip_dir = store.resolve_clip_dir("vid_v", "0_10_hook")
        with open(os.path.join(clip_dir, "style_settings.json"), "r", encoding="utf-8") as f:
            healed_clip = json.load(f)
        assert "volume" not in healed_clip

        # 2. Explicitly saving volume in default_style_settings or clip style_settings strips it
        assert store.save_default_style_settings({"font": "Inter", "volume": 0.4})
        with open(os.path.join(temp_dir, "default_style_settings.json"), "r", encoding="utf-8") as f:
            assert json.load(f) == {"font": "Inter"}

        store.save_clip_session("vid_v", "0_10_hook", {"style_settings": {"font": "Outfit", "volume": 0.25}})
        with open(os.path.join(clip_dir, "style_settings.json"), "r", encoding="utf-8") as f:
            assert json.load(f) == {"font": "Outfit"}

        # 3. Reading a polluted default_style_settings.json with volume strips and rewrites atomically
        default_path = os.path.join(temp_dir, "default_style_settings.json")
        with open(default_path, "w", encoding="utf-8") as f:
            json.dump({"font": "Poppins", "volume": 0.5}, f)

        loaded_defaults = store.get_default_style_settings()
        assert loaded_defaults == {"font": "Poppins"}
        with open(default_path, "r", encoding="utf-8") as f:
            assert json.load(f) == {"font": "Poppins"}


def test_get_clip_session_migrates_legacy_volume_to_timeline_once():
    """Verify legacy style_settings.volume stamps timeline video segments once and strips style files on disk."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        clip_dir = os.path.join(clips_dir, "vid_legacy_vol", "0_12_clip")
        os.makedirs(clip_dir, exist_ok=True)
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        default_path = os.path.join(temp_dir, "default_style_settings.json")
        with open(default_path, "w", encoding="utf-8") as f:
            json.dump({"font": "Montserrat", "volume": 0.5}, f)

        clip_style_path = os.path.join(clip_dir, "style_settings.json")
        with open(clip_style_path, "w", encoding="utf-8") as f:
            json.dump({"fontSize": 56, "volume": 0.35}, f)

        timeline_path = os.path.join(clip_dir, "timeline.json")
        with open(timeline_path, "w", encoding="utf-8") as f:
            json.dump([
                {
                    "id": "video",
                    "name": "Main Video",
                    "type": "video",
                    "items": [
                        {"id": "v1", "start": 0.0, "duration": 3.0},
                        {"id": "v2", "start": 3.0, "duration": 2.0, "volume": 0.8},
                    ],
                },
                {
                    "id": "audio",
                    "name": "Audio 1",
                    "type": "audio",
                    "items": [{"id": "a1", "start": 0.0, "duration": 2.0}],
                },
            ], f)

        session = store.get_clip_session("vid_legacy_vol", "0_12_clip", ensure_crop_map=False)

        assert "volume" not in session["style_settings"]
        assert session["style_settings"]["fontSize"] == 56

        video_items = session["timeline"][0]["items"]
        assert video_items[0]["volume"] == 0.35
        assert video_items[1]["volume"] == 0.8
        assert "volume" not in session["timeline"][1]["items"][0]

        with open(clip_style_path, "r", encoding="utf-8") as f:
            assert json.load(f) == {"fontSize": 56}
        with open(default_path, "r", encoding="utf-8") as f:
            assert json.load(f) == {"font": "Montserrat"}
        with open(timeline_path, "r", encoding="utf-8") as f:
            persisted_timeline = json.load(f)
        assert persisted_timeline[0]["items"][0]["volume"] == 0.35
        assert persisted_timeline[0]["items"][1]["volume"] == 0.8


def test_get_clip_session_empty_timeline_strips_legacy_volume_cleanly():
    """Verify legacy clips with empty timeline.json strip volume without synthesizing timeline items."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        clip_dir = os.path.join(clips_dir, "vid_unopened", "0_10_clip")
        os.makedirs(clip_dir, exist_ok=True)
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        clip_style_path = os.path.join(clip_dir, "style_settings.json")
        with open(clip_style_path, "w", encoding="utf-8") as f:
            json.dump({"fontSize": 50, "volume": 0.5}, f)

        session = store.get_clip_session("vid_unopened", "0_10_clip", ensure_crop_map=False)
        assert "volume" not in session["style_settings"]
        assert session["timeline"] == []
        with open(clip_style_path, "r", encoding="utf-8") as f:
            assert json.load(f) == {"fontSize": 50}


def test_get_clip_session_hydrates_backdrop_defaults_and_persists():
    """Verify CANONICAL_DEFAULT_COVER_CONFIG and legacy cover_config.json default backgroundDim/backgroundBlur to 0 and persist updates."""
    assert CANONICAL_DEFAULT_COVER_CONFIG["backgroundDim"] == 0
    assert CANONICAL_DEFAULT_COVER_CONFIG["backgroundBlur"] == 0

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        clip_dir = os.path.join(clips_dir, "vid_backdrop", "0_15_clip")
        os.makedirs(clip_dir, exist_ok=True)
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)

        cover_path = os.path.join(clip_dir, "cover_config.json")
        with open(cover_path, "w", encoding="utf-8") as f:
            json.dump({"enabled": True, "duration": 1.5, "xOffset": 30, "textOverlays": []}, f)

        legacy_session = store.get_clip_session("vid_backdrop", "0_15_clip", ensure_crop_map=False)
        assert legacy_session["cover_config"]["backgroundDim"] == 0
        assert legacy_session["cover_config"]["backgroundBlur"] == 0
        assert legacy_session["cover_config"]["xOffset"] == 30

        store.save_clip_session("vid_backdrop", "0_15_clip", {
            "cover_config": {
                "enabled": True,
                "duration": 2.0,
                "screenshotTime": 3.5,
                "xOffset": 42,
                "backgroundDim": 45,
                "backgroundBlur": 12,
                "textOverlays": [],
            }
        })
        updated_session = store.get_clip_session("vid_backdrop", "0_15_clip", ensure_crop_map=False)
        assert updated_session["cover_config"]["backgroundDim"] == 45
        assert updated_session["cover_config"]["backgroundBlur"] == 12

        store.save_clip_session("vid_backdrop", "0_15_clip", {
            "cover_config": {
                "enabled": True,
                "duration": 2.0,
                "backgroundDim": 120,
                "backgroundBlur": -5,
            }
        })
        clamped_session = store.get_clip_session("vid_backdrop", "0_15_clip", ensure_crop_map=False)
        assert clamped_session["cover_config"]["backgroundDim"] == 80
        assert clamped_session["cover_config"]["backgroundBlur"] == 0


def test_create_clip_from_streams_and_source_offset_override():
    """Verify stream-backed clip creation and pre-sliced temp-file offset override."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        adapter = FakeMediaAdapter()
        transcoder = MediaTranscoder(adapter=adapter)
        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir, media_transcoder=transcoder)

        with pytest.raises(ValueError):
            store.create_clip_from_streams("../escape", "https://example.com/v", 0.0, 10.0)

        pcts = []
        res = store.create_clip_from_streams(
            "Streamed_vid123",
            "https://example.com/v1080",
            start_time=20.0,
            end_time=35.0,
            theme="Hook Highlight",
            audio_url="https://example.com/a128",
            extract_audio=True,
            progress_callback=pcts.append,
        )
        assert res["clip_id"] == "20_35_Hook_Highlight"
        assert res["folder_name"] == "Streamed_vid123"
        assert res["duration"] == 15.0
        assert res["asset_url"] == "/assets/clips/Streamed_vid123/20_35_Hook_Highlight/video.mp4"
        assert res["thumbnail_url"] == "/assets/clips/Streamed_vid123/20_35_Hook_Highlight/thumbnail.jpg"
        assert os.path.exists(res["file_path"])
        assert os.path.exists(res["audio_path"])
        assert len(pcts) >= 1

        # Second call hits existing video.mp4 fast-path without invoking ffmpeg again
        calls_before = len(adapter.calls)
        cached_res = store.create_clip_from_streams(
            "Streamed_vid123",
            "https://example.com/v1080",
            start_time=20.0,
            end_time=35.0,
            theme="Hook Highlight",
        )
        assert cached_res["clip_id"] == "20_35_Hook_Highlight"
        assert len(adapter.calls) == calls_before

        # Fallback pre-sliced temp file with folder_name + source_start_offset=0.0
        temp_slice = os.path.join(temp_dir, "yt_slice_temp.mp4")
        with open(temp_slice, "wb") as f:
            f.write(b"sliced-mp4")

        fallback_res = store.create_clip(
            temp_slice,
            start_time=45.0,
            end_time=60.0,
            theme="Fallback Slice",
            extract_audio=True,
            folder_name="Streamed_vid123",
            source_start_offset=0.0,
        )
        assert fallback_res["clip_id"] == "45_60_Fallback_Slice"
        assert fallback_res["folder_name"] == "Streamed_vid123"
        assert fallback_res["duration"] == 15.0
        assert os.path.exists(fallback_res["file_path"])
        last_ffmpeg = [args for name, args in adapter.calls if name == "run_ffmpeg"][-1]
        ss_idx = last_ffmpeg.index("-ss")
        assert last_ffmpeg[ss_idx + 1] == "0.0"
        t_idx = last_ffmpeg.index("-t")
        assert last_ffmpeg[t_idx + 1] == "15.0"


def test_finalize_clip_creation_serializes_concurrent_writers_and_writes_atomically():
    """Concurrent create_clip_from_streams calls for one clip extract once via a sibling temp file."""
    from concurrent.futures import ThreadPoolExecutor

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        entered = threading.Event()
        release = threading.Event()
        seen_video_targets = []
        target_existed_during_write = []
        calls_lock = threading.Lock()

        def side_effect(args):
            # Capture the MP4 output path passed to FFmpeg (before thumbnail/audio outputs)
            mp4_targets = [
                tok for tok in args
                if isinstance(tok, str) and tok.endswith(".mp4") and not tok.startswith("http")
            ]
            target = mp4_targets[-1]
            final_video = os.path.join(os.path.dirname(target), "video.mp4")
            with calls_lock:
                seen_video_targets.append(target)
                target_existed_during_write.append(os.path.exists(final_video))
            entered.set()
            release.wait(timeout=3.0)
            with open(target, "wb") as f:
                f.write(b"atomic-mp4-bytes")

        adapter = FakeMediaAdapter(ffmpeg_side_effect=side_effect)
        store = ClipSessionStore(
            clips_dir=clips_dir,
            output_dir=temp_dir,
            media_transcoder=MediaTranscoder(adapter=adapter),
        )

        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(
                store.create_clip_from_streams,
                "VidRace",
                "https://example.com/v1080",
                10.0,
                25.0,
                "Race Hook",
            )
            assert entered.wait(timeout=2.0)
            f2 = pool.submit(
                store.create_clip_from_streams,
                "VidRace",
                "https://example.com/v1080",
                10.0,
                25.0,
                "Race Hook",
            )
            # While extraction is in flight, final video.mp4 must not exist half-written
            # and the second caller must block on the per-clip lock rather than entering FFmpeg.
            clip_dir = os.path.join(clips_dir, "VidRace", "10_25_Race_Hook")
            assert not f2.done()
            assert not os.path.exists(os.path.join(clip_dir, "video.mp4"))
            release.set()
            r1 = f1.result(timeout=3.0)
            r2 = f2.result(timeout=3.0)

        assert len(seen_video_targets) == 1
        assert seen_video_targets[0] != os.path.join(clip_dir, "video.mp4")
        assert target_existed_during_write == [False]
        assert r1["file_path"] == os.path.join(clip_dir, "video.mp4")
        assert r2["file_path"] == os.path.join(clip_dir, "video.mp4")
        with open(os.path.join(clip_dir, "video.mp4"), "rb") as f:
            assert f.read() == b"atomic-mp4-bytes"
        assert not [n for n in os.listdir(clip_dir) if ".tmp." in n]

        # Failed extraction leaves no final video.mp4 and no leftover temp files
        def fail_side_effect(args):
            mp4_targets = [
                tok for tok in args
                if isinstance(tok, str) and tok.endswith(".mp4") and not tok.startswith("http")
            ]
            with open(mp4_targets[-1], "wb") as f:
                f.write(b"partial-bad")
            raise RuntimeError("boom")

        failing_store = ClipSessionStore(
            clips_dir=clips_dir,
            output_dir=temp_dir,
            media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter(ffmpeg_side_effect=fail_side_effect)),
        )
        with pytest.raises(RuntimeError, match="boom"):
            failing_store.create_clip_from_streams(
                "VidRace",
                "https://example.com/v1080",
                30.0,
                40.0,
                "Fail Hook",
            )
        fail_dir = os.path.join(clips_dir, "VidRace", "30_40_Fail_Hook")
        assert not os.path.exists(os.path.join(fail_dir, "video.mp4"))
        assert not [n for n in os.listdir(fail_dir) if ".tmp." in n]


def test_create_clip_from_streams_raises_on_missing_video_and_cleans_temp_audio():
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        os.makedirs(clips_dir, exist_ok=True)
        seen_audio = []

        # Adapter returns without writing output video -> must raise RuntimeError and remove temp WAV
        def noop_side_effect(args):
            for tok in args:
                if isinstance(tok, str) and tok.endswith(".wav"):
                    seen_audio.append(tok)
                    with open(tok, "wb") as f:
                        f.write(b"RIFFtemp")

        class NoopAdapter(FakeMediaAdapter):
            def run_ffmpeg_with_progress(
                self,
                args,
                *,
                duration=0.0,
                progress_callback=None,
                cancel_event=None,
            ):
                noop_side_effect(args)
                return True

        store = ClipSessionStore(
            clips_dir=clips_dir,
            output_dir=temp_dir,
            media_transcoder=MediaTranscoder(adapter=NoopAdapter()),
        )
        with pytest.raises(RuntimeError, match="output video"):
            store.create_clip_from_streams(
                "VidMissing",
                "https://example.com/v",
                0.0,
                10.0,
                "Missing Hook",
                extract_audio=True,
            )
        assert len(seen_audio) == 1
        assert not os.path.exists(seen_audio[0])
        assert not os.path.exists(os.path.join(clips_dir, "VidMissing", "0_10_Missing_Hook", "video.mp4"))


def test_list_clips_for_source_scans_only_target_and_isolates_cache():
    """list_clips_for_source scans only the requested folder, rejects traversal, and keeps sibling cache intact."""
    import shutil
    from unittest.mock import patch

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        src_a_c1 = os.path.join(clips_dir, "SourceA_aaaaaaaaaaa", "10_20_Older")
        src_a_c2 = os.path.join(clips_dir, "SourceA_aaaaaaaaaaa", "30_40_Newer")
        src_b_c1 = os.path.join(clips_dir, "SourceB_bbbbbbbbbbb", "custom_sibling")
        for d, mtime in ((src_a_c1, 1000.0), (src_a_c2, 2000.0), (src_b_c1, 1500.0)):
            os.makedirs(d, exist_ok=True)
            vp = os.path.join(d, "video.mp4")
            with open(vp, "wb") as f:
                f.write(b"video-data")
            os.utime(vp, (mtime, mtime))
            with open(os.path.join(d, "thumbnail.jpg"), "wb") as f:
                f.write(b"jpg")

        adapter = FakeMediaAdapter(default_duration=12.5)
        store = ClipSessionStore(
            clips_dir=clips_dir,
            output_dir=temp_dir,
            media_transcoder=MediaTranscoder(adapter=adapter),
        )

        # Missing source returns []
        assert store.list_clips_for_source("Missing_ccccccccccc") == []

        # Traversal and invalid names raise ValueError
        for bad in ("../etc", "a/b", "a\\b", "..", ".", "CON", ""):
            with pytest.raises(ValueError):
                store.list_clips_for_source(bad)

        # Scans only SourceA folder, sorted by mtime desc
        scanned_paths = []
        real_scandir = os.scandir

        def spy_scandir(path="."):
            scanned_paths.append(os.path.realpath(str(path)))
            return real_scandir(path)

        with patch("core.clip_session_store.os.scandir", side_effect=spy_scandir):
            clips_a = store.list_clips_for_source("SourceA_aaaaaaaaaaa")

        assert [c["clip_id"] for c in clips_a] == ["30_40_Newer", "10_20_Older"]
        assert scanned_paths == [os.path.realpath(os.path.join(clips_dir, "SourceA_aaaaaaaaaaa"))]

        # Cache isolation: populate both A and B, delete A's clip, list A -> B stays cached with 0 re-probes
        all_clips = store.list_all_clips()
        assert len(all_clips) == 3
        assert len([c for c in adapter.calls if c[0] == "ffprobe_info"]) == 1
        adapter.calls.clear()

        shutil.rmtree(src_a_c2)
        clips_a_after = store.list_clips_for_source("SourceA_aaaaaaaaaaa")
        assert [c["clip_id"] for c in clips_a_after] == ["10_20_Older"]

        remaining = store.list_all_clips()
        assert sorted(c["clip_id"] for c in remaining) == ["10_20_Older", "custom_sibling"]
        assert [c for c in adapter.calls if c[0] == "ffprobe_info"] == []


def test_delete_clip_retries_and_preserves_siblings_on_permission_error():
    """Verify delete_clip invokes on_before_delete, retries, and leaves sibling files intact when locked."""
    from unittest.mock import patch

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        clip_dir = os.path.join(clips_dir, "source_lock", "0_10_Locked")
        os.makedirs(clip_dir, exist_ok=True)
        for name in ("video.mp4", "thumbnail.jpg", "transcript.json"):
            with open(os.path.join(clip_dir, name), "wb") as f:
                f.write(b"data")

        abort_calls = []
        store = ClipSessionStore(
            clips_dir=clips_dir,
            output_dir=temp_dir,
            on_before_delete=lambda path: abort_calls.append(os.path.abspath(path)),
        )

        with patch("core.fs_utils.os.rename", side_effect=PermissionError(13, "Locked")), patch("core.fs_utils.time.sleep"):
            with pytest.raises(PermissionError):
                store.delete_clip("source_lock", "0_10_Locked")

        assert len(abort_calls) >= 2
        assert all(p == os.path.abspath(clip_dir) for p in abort_calls)
        assert sorted(os.listdir(clip_dir)) == ["thumbnail.jpg", "transcript.json", "video.mp4"]


def test_delete_batch_returns_friendly_error_on_permission_error():
    """Verify delete_batch reports a clean user-facing error without leaking OS paths."""
    from unittest.mock import patch

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        clip_dir = os.path.join(clips_dir, "source_batch", "0_10_Locked")
        os.makedirs(clip_dir, exist_ok=True)
        with open(os.path.join(clip_dir, "video.mp4"), "wb") as f:
            f.write(b"video")

        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)
        with patch("core.clip_session_store.safe_rmtree_dir", side_effect=PermissionError(32, "secret\\path\\video.mp4")):
            results = store.delete_batch([{"folder_name": "source_batch", "clip_id": "0_10_Locked"}])

        assert len(results) == 1
        assert results[0]["success"] is False
        assert "currently in use" in results[0]["error"]
        assert "secret\\path" not in results[0]["error"]


def test_list_all_clips_ignores_deleting_staging_dirs():
    """Verify .deleting-* staging directories are hidden from list_all_clips()."""
    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        staged_source = os.path.join(clips_dir, ".deleting-abcdef123456", "0_10_Staged")
        staged_clip = os.path.join(clips_dir, "real_source", ".deleting-123456abcdef")
        real_clip = os.path.join(clips_dir, "real_source", "10_20_Real")
        for d in (staged_source, staged_clip, real_clip):
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, "video.mp4"), "wb") as f:
                f.write(b"mp4")

        adapter = FakeMediaAdapter(default_duration=10.0)
        store = ClipSessionStore(
            clips_dir=clips_dir,
            output_dir=temp_dir,
            media_transcoder=MediaTranscoder(adapter=adapter),
        )
        clips = store.list_all_clips()
        assert [c["clip_id"] for c in clips] == ["10_20_Real"]


def test_windows_external_handle_lock_returns_409_without_partial_delete(monkeypatch):
    """On Windows, an open external OS handle keeps all sibling files intact and returns HTTP 409."""
    import sys
    from unittest.mock import patch

    if sys.platform != "win32":
        pytest.skip("Windows-specific file lock semantics")

    from fastapi.testclient import TestClient
    import main

    with tempfile.TemporaryDirectory() as temp_dir:
        clips_dir = os.path.join(temp_dir, "clips")
        folder_name = "win_lock_source"
        clip_id = "0_10_WinLocked"
        clip_dir = os.path.join(clips_dir, folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)
        video_path = os.path.join(clip_dir, "video.mp4")
        for name in ("video.mp4", "thumbnail.jpg", "transcript.json"):
            with open(os.path.join(clip_dir, name), "wb") as f:
                f.write(b"payload")

        store = ClipSessionStore(clips_dir=clips_dir, output_dir=temp_dir)
        monkeypatch.setattr(main, "clip_session_store", store)
        client = TestClient(main.app)

        with open(video_path, "rb"):
            with patch("core.fs_utils.time.sleep"):
                resp = client.delete(f"/api/ready-clips/{folder_name}/{clip_id}")

        assert resp.status_code == 409
        assert "currently in use" in resp.json()["detail"]
        assert sorted(os.listdir(clip_dir)) == ["thumbnail.jpg", "transcript.json", "video.mp4"]


