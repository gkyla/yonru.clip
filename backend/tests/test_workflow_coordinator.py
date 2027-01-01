import pytest
import json
import os
import sys
import threading
import time
from unittest.mock import MagicMock, patch

# Dynamic path resolution to backend root
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.workflow_coordinator import ClipWorkflowCoordinator
from core.clip_session_store import ClipInspection, ClipRenderArtifacts, ClipSessionStore
from core.job_store import InMemoryJobStore
from core.media_transcoder import FakeMediaAdapter, MediaSpecs, MediaTranscoder


@pytest.fixture
def mock_dependencies():
    asset_repo = MagicMock()
    config_store = MagicMock()
    config_store.get.side_effect = (
        lambda key, default=None: "fake-gemini-key" if key == "GEMINI_API_KEY" else default
    )
    return {
        "job_store": InMemoryJobStore(),
        "asset_repository": asset_repo,
        "youtube_client": MagicMock(),
        "speech_transcriber": MagicMock(),
        "prompt_repository": MagicMock(),
        "config_store": config_store,
    }


def _write_test_jpeg(path, width: int, height: int) -> None:
    from PIL import Image

    img = Image.new("RGB", (width, height), color=(24, 48, 96))
    img.save(path, format="JPEG")

def test_run_full_analysis_cache_hit(mock_dependencies, tmp_path):
    """Verify run_full_analysis skips network calls and reads cached video and hooks if available."""
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"]
    )
    
    # Setup mock job
    job_id = "test_job"
    coordinator.jobs[job_id] = {
        "status": "queued",
        "url": "https://youtube.com/watch?v=cached123",
        "video_info": None,
        "full_video_path": None,
        "hooks": None,
        "error": None
    }
    
    # Create temp files for mock cache
    video_file = tmp_path / "video.mp4"
    video_file.write_text("dummy video")
    hooks_file = tmp_path / "hooks.json"
    hooks_file.write_text(json.dumps([
        {"start": 10.0, "end": 30.0, "duration": 20.0, "title": "Hook 1"}
    ]))
    
    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "file_path": str(video_file),
        "fps": 30.0,
        "duration": 60.0,
        "folder_name": "video_cached123",
        "has_local_video": True,
    }
    
    coordinator.run_full_analysis(job_id, "https://youtube.com/watch?v=cached123", "id", force_reanalyze=False)
    
    # Assertions
    assert coordinator.jobs[job_id]["status"] == "ready"
    assert coordinator.jobs[job_id]["full_video_path"] == str(video_file)
    hooks = coordinator.jobs[job_id]["hooks"]
    assert hooks is not None
    assert len(hooks) == 1
    assert hooks[0]["start"] == 10.0
    assert hooks[0]["end"] == 30.0
    
    # Ensure no network calls were made
    mock_dependencies["youtube_client"].extract_video_id.assert_not_called()
    mock_dependencies["asset_repository"].get_or_create_source.assert_not_called()
    mock_dependencies["asset_repository"].ensure_source_entry.assert_not_called()

def test_run_full_analysis_success_flow(mock_dependencies, tmp_path):
    """Verify 3-stage run_full_analysis saves metadata only (no source video download) and reaches ready."""
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"]
    )
    
    job_id = "test_job"
    coordinator.jobs[job_id] = {
        "status": "queued",
        "url": "https://youtube.com/watch?v=new12345678",
        "video_info": None,
        "full_video_path": None,
        "hooks": None,
        "error": None
    }
    
    mock_dependencies["youtube_client"].extract_video_id.return_value = "new12345678"
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Hello world", "start": 0.0, "duration": 2.0}
    ]
    
    source_dir = tmp_path / "sources" / "video_new12345678"
    source_dir.mkdir(parents=True)
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    mock_dependencies["asset_repository"].ensure_source_entry.return_value = {
        "video_id": "new12345678",
        "file_path": None,
        "folder_path": str(source_dir),
        "duration": 120.0,
        "fps": 30.0,
        "folder_name": "video_new12345678",
        "has_local_video": False,
        "thumbnail_url": "/assets/sources/video_new12345678/thumb.jpg",
    }
    
    mock_dependencies["config_store"].get.return_value = "fake-gemini-key"
    
    mock_hooks_response = [
        {"start": 5.0, "end": 25.0, "title": "Mock Hook"}
    ]
    
    with patch.object(coordinator.hook_discovery_engine, "discover_from_transcript", return_value=mock_hooks_response):
        coordinator.run_full_analysis(job_id, "https://youtube.com/watch?v=new12345678", "id", force_reanalyze=False)
    
    # Assertions
    assert coordinator.jobs[job_id]["status"] == "ready"
    assert coordinator.jobs[job_id]["full_video_path"] is None
    assert coordinator.jobs[job_id]["download_percent"] == 0.0
    assert (source_dir / "youtube-transcript.json").exists()
    assert (source_dir / "hooks.json").exists()
    mock_dependencies["asset_repository"].get_or_create_source.assert_not_called()
    hooks = coordinator.jobs[job_id]["hooks"]
    assert hooks is not None
    assert len(hooks) == 1
    assert hooks[0]["start"] == 5.0
    assert hooks[0]["end"] == 25.0
    assert hooks[0]["duration"] == 20.0

def test_run_full_analysis_no_transcript(mock_dependencies):
    """Verify run_full_analysis fails gracefully when no transcript is found."""
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"]
    )
    
    job_id = "test_job"
    coordinator.jobs[job_id] = {
        "status": "queued",
        "url": "https://youtube.com/watch?v=new123",
        "error": None
    }
    
    mock_dependencies["youtube_client"].extract_video_id.return_value = "new123"
    mock_dependencies["youtube_client"].fetch_transcript.return_value = None # No transcript
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    
    coordinator.run_full_analysis(job_id, "https://youtube.com/watch?v=new123", "id")
    
    assert coordinator.jobs[job_id]["status"] == "error"
    error_msg = coordinator.jobs[job_id]["error"]
    assert error_msg is not None
    assert "No transcript found" in error_msg

def test_run_local_cut_success_flow(mock_dependencies, tmp_path):
    """Verify run_local_cut successfully cuts and transcribes the clip, and saves it."""
    clips_dir = tmp_path / "clips"
    clips_dir.mkdir()
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
    )

    job_id = "test_job"
    video_file = tmp_path / "video.mp4"
    video_file.write_text("dummy")

    coordinator.jobs[job_id] = {
        "status": "queued",
        "full_video_path": str(video_file),
        "video_info": {"fps": 30.0},
        "clip": None
    }

    clip_dir = clips_dir / "src_folder" / "clip_10_30"
    clip_dir.mkdir(parents=True)
    clip_file = clip_dir / "video.mp4"
    clip_file.write_text("dummy clip")

    mock_dependencies["speech_transcriber"].transcribe.return_value = [
        {"start": 0.5, "duration": 1.0, "text": "Hello"}
    ]

    (tmp_path / "default_style_settings.json").write_text(json.dumps({"font": "Arial"}), encoding="utf-8")
    (tmp_path / "default_thumbnail_style.json").write_text(json.dumps({"thumbnailDuration": 2.5, "fontSize": 80}), encoding="utf-8")

    with patch.object(ClipSessionStore, "create_clip", return_value={"file_path": str(clip_file), "duration": 20.0}), \
         patch.object(ClipSessionStore, "extract_clip_audio", return_value="dummy_audio.wav"):
        coordinator.run_local_cut(job_id, 10.0, 30.0)

    assert coordinator.jobs[job_id]["status"] == "ready"
    assert coordinator.jobs[job_id]["clip_path"] == str(clip_file)
    assert coordinator.jobs[job_id]["clip_duration"] == 20.0
    clip = coordinator.jobs[job_id]["clip"]
    assert clip is not None
    assert clip["transcript_quote"] == "Hello"

    with open(clip_dir / "transcript.json", "r") as f:
        saved_transcript = json.load(f)
    assert len(saved_transcript) == 1
    assert saved_transcript[0]["text"] == "Hello"

    assert (clip_dir / "style_settings.json").exists()
    with open(clip_dir / "cover_config.json", "r") as f:
        cover_config = json.load(f)
    assert cover_config["duration"] == 2.5
    assert cover_config["enabled"] is False
    assert not (clip_dir / "thumbnail_config.json").exists()


def test_run_local_cut_reuse_transcript(mock_dependencies, tmp_path):
    """Verify run_local_cut reuses the existing transcript and style if present."""
    clips_dir = tmp_path / "clips"
    clips_dir.mkdir()
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
    )

    job_id = "test_job"
    video_file = tmp_path / "video.mp4"
    video_file.write_text("dummy")

    coordinator.jobs[job_id] = {
        "status": "queued",
        "full_video_path": str(video_file),
        "video_info": {"fps": 30.0},
        "clip": None
    }

    clip_dir = clips_dir / "src_folder" / "clip_10_30_reuse"
    clip_dir.mkdir(parents=True)
    clip_file = clip_dir / "video.mp4"
    clip_file.write_text("dummy clip")

    transcript_file = clip_dir / "transcript.json"
    transcript_file.write_text(json.dumps([
        {"start": 0.5, "duration": 1.0, "text": "Reused"}
    ]))

    with patch.object(ClipSessionStore, "create_clip", return_value={"file_path": str(clip_file), "duration": 20.0}):
        coordinator.run_local_cut(job_id, 10.0, 30.0)

    assert coordinator.jobs[job_id]["status"] == "ready"
    assert coordinator.jobs[job_id]["clip_path"] == str(clip_file)
    mock_dependencies["speech_transcriber"].transcribe.assert_not_called()


def test_run_local_cut_whisper_fails(mock_dependencies, tmp_path):
    """Verify run_local_cut writes a fallback empty transcript and finishes normally if Whisper fails."""
    clips_dir = tmp_path / "clips"
    clips_dir.mkdir()
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
    )

    job_id = "test_job_fail"
    video_file = tmp_path / "video.mp4"
    video_file.write_text("dummy")

    coordinator.jobs[job_id] = {
        "status": "queued",
        "full_video_path": str(video_file),
        "video_info": {"fps": 30.0},
        "clip": None
    }

    clip_dir = clips_dir / "src_folder" / "clip_10_30_fail"
    clip_dir.mkdir(parents=True)
    clip_file = clip_dir / "video.mp4"
    clip_file.write_text("dummy clip")

    mock_dependencies["speech_transcriber"].transcribe.side_effect = Exception("Whisper failed")

    with patch.object(ClipSessionStore, "create_clip", return_value={"file_path": str(clip_file), "duration": 20.0}), \
         patch.object(ClipSessionStore, "extract_clip_audio", return_value="dummy_audio.wav"):
        coordinator.run_local_cut(job_id, 10.0, 30.0)

    assert coordinator.jobs[job_id]["status"] == "ready"
    assert coordinator.jobs[job_id]["clip_path"] == str(clip_file)

    # Whisper exceptions must not persist an empty [] manifest so reopening retries Whisper
    transcript_path = clip_dir / "transcript.json"
    assert not transcript_path.exists()
    assert (
        coordinator.clip_session_store.get_clip_session(
            "src_folder", "clip_10_30_fail", create_transcript=False
        )["transcript"]
        == []
    )


def test_run_local_cut_whisper_fails_fallback_to_global_transcript(mock_dependencies, tmp_path):
    """Verify run_local_cut recovers and slices cached youtube-transcript.json when Whisper fails."""
    clips_dir = tmp_path / "clips"
    clips_dir.mkdir()
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
    )
    
    job_id = "test_job_fail_with_global"
    video_dir = tmp_path / "video_source"
    video_dir.mkdir()
    video_file = video_dir / "full.mp4"
    video_file.write_text("dummy")
    
    # Save a cached global youtube-transcript.json
    global_transcript = [
        {"start": 5.0, "duration": 2.0, "text": "Before clip"},
        {"start": 12.0, "duration": 3.0, "text": "Inside segment one"},
        {"start": 20.0, "duration": 4.0, "text": "Inside segment two"},
        {"start": 35.0, "duration": 2.0, "text": "After clip"}
    ]
    (video_dir / "youtube-transcript.json").write_text(json.dumps(global_transcript))
    
    coordinator.jobs[job_id] = {
        "status": "queued",
        "full_video_path": str(video_file),
        "video_info": {"fps": 30.0},
        "clip": None
    }
    
    clip_dir = clips_dir / "src_folder" / "clip_10_30_recovered"
    clip_dir.mkdir(parents=True)
    clip_file = clip_dir / "video.mp4"
    clip_file.write_text("dummy clip")
    
    mock_dependencies["speech_transcriber"].transcribe.side_effect = Exception("Whisper failed")
    
    with patch.object(ClipSessionStore, "create_clip", return_value={"file_path": str(clip_file), "duration": 20.0}), \
         patch.object(ClipSessionStore, "extract_clip_audio", return_value="dummy_audio.wav"):
        coordinator.run_local_cut(job_id, 10.0, 30.0)
    
    assert coordinator.jobs[job_id]["status"] == "ready"
    transcript_path = clip_dir / "transcript.json"
    assert transcript_path.exists()
    with open(transcript_path, "r") as f:
        saved_transcript = json.load(f)
        
    assert len(saved_transcript) == 2
    assert saved_transcript[0]["text"] == "Inside segment one"
    assert saved_transcript[0]["start"] == 2.0  # 12.0 - 10.0
    assert saved_transcript[1]["text"] == "Inside segment two"
    assert saved_transcript[1]["start"] == 10.0  # 20.0 - 10.0



def test_run_full_analysis_uses_cached_youtube_transcript(mock_dependencies, tmp_path):
    """Verify that run_full_analysis loads cached youtube-transcript.json even for metadata-only sources and bypasses YouTube client fetch."""
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"]
    )
    
    job_id = "test_job_transcript_cache"
    coordinator.jobs[job_id] = {
        "status": "queued",
        "url": "https://youtube.com/watch?v=cachedtrans123",
        "video_info": None,
        "full_video_path": None,
        "hooks": None,
        "error": None
    }
    
    # Create mock folder and cached files (metadata-only source without full.mp4)
    video_dir = tmp_path / "video_cachedtrans123"
    video_dir.mkdir()
    
    # Save a cached youtube-transcript.json
    transcript_cache_file = video_dir / "youtube-transcript.json"
    transcript_cache_file.write_text(json.dumps([
        {"text": "Cached transcript hello", "start": 0.0, "duration": 3.0}
    ]))
    
    # Setup mock asset repository to return this cached video
    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "file_path": None,
        "folder_path": str(video_dir),
        "duration": 60.0,
        "fps": 30.0,
        "folder_name": "video_cachedtrans123",
        "has_local_video": False,
    }
    
    mock_dependencies["youtube_client"].extract_video_id.return_value = "cachedtrans123"
    mock_dependencies["config_store"].get.return_value = "fake-gemini-key"
    
    # Mock HookDiscoveryEngine
    mock_hooks_response = [
        {"start": 0.0, "end": 3.0, "title": "Hook from cache"}
    ]
    
    with patch.object(coordinator.hook_discovery_engine, "discover_from_transcript", return_value=mock_hooks_response) as mock_discover:
        coordinator.run_full_analysis(job_id, "https://youtube.com/watch?v=cachedtrans123", "id", force_reanalyze=True)
        
        called_segments = mock_discover.call_args[0][0] if mock_discover.call_args[0] else mock_discover.call_args[1].get("transcript_segments")
        assert called_segments == [
            {"text": "Cached transcript hello", "start": 0.0, "duration": 3.0}
        ]
        
    # Assertions
    assert coordinator.jobs[job_id]["status"] == "ready"
    hooks = coordinator.jobs[job_id]["hooks"]
    assert len(hooks) == 1
    
    # Verify youtube_client.fetch_transcript was NOT called
    mock_dependencies["youtube_client"].fetch_transcript.assert_not_called()


def test_provision_clip_cached_ready(mock_dependencies, tmp_path):
    """Verify provision_clip returns status 'ready' immediately if clip and transcript exist on disk."""
    clips_dir = tmp_path / "clips"
    clips_dir.mkdir()
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
    )

    # Create fake default files in output_dir
    (tmp_path / "default_style_settings.json").write_text(json.dumps({"fontSize": 48}))
    (tmp_path / "default_thumbnail_style.json").write_text(json.dumps({"thumbnailDuration": 2.0}))

    # Setup job
    job_id = "job_cached_ready"
    video_path = tmp_path / "sources" / "vid1" / "video.mp4"
    video_path.parent.mkdir(parents=True)
    video_path.write_text("dummy video")

    coordinator.jobs[job_id] = {
        "status": "pending",
        "video_info": {
            "file_path": str(video_path),
            "fps": 30.0,
            "duration": 60.0
        }
    }

    # Setup clip directory on disk with valid transcript
    clip_dir = clips_dir / "vid1" / "10_25_test_theme"
    clip_dir.mkdir(parents=True)
    (clip_dir / "video.mp4").write_text("dummy clip")
    (clip_dir / "transcript.json").write_text(json.dumps([{"text": "hello", "start": 0.0, "duration": 1.0}]))
    
    # Provision clip
    res = coordinator.provision_clip(
        job_id=job_id,
        start_time=10.0,
        end_time=25.0,
        theme="test theme",
        whisper_model="base"
    )
    
    # Verify return value and job state
    assert res["status"] == "ready"
    assert res["job_id"] == job_id
    assert coordinator.jobs[job_id]["status"] == "ready"
    assert coordinator.jobs[job_id]["clip_path"] == str(clip_dir / "video.mp4")
    assert coordinator.jobs[job_id]["clip_duration"] == 15.0
    assert coordinator.jobs[job_id]["clip_start"] == 10.0
    
    # Verify default files and crop_map were seeded
    assert (clip_dir / "style_settings.json").exists()
    assert (clip_dir / "cover_config.json").exists()
    assert not (clip_dir / "thumbnail_config.json").exists()
    assert (clip_dir / "crop_map.json").exists()


def test_provision_clip_new_cut_enqueues_background_task(mock_dependencies, tmp_path):
    """Verify provision_clip sets status to 'cutting' and enqueues background cut when clip does not exist."""
    clips_dir = tmp_path / "clips"
    clips_dir.mkdir()
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"]
    )
    
    job_id = "job_new_cut"
    video_path = tmp_path / "sources" / "vid2" / "video.mp4"
    video_path.parent.mkdir(parents=True)
    video_path.write_text("dummy video")
    
    coordinator.jobs[job_id] = {
        "status": "pending",
        "video_info": {
            "file_path": str(video_path),
            "fps": 30.0,
            "duration": 60.0
        }
    }
    
    mock_bg_tasks = MagicMock()
    
    res = coordinator.provision_clip(
        job_id=job_id,
        start_time=5.0,
        end_time=20.0,
        theme="fresh clip",
        whisper_model="base",
        background_tasks=mock_bg_tasks
    )
    
    assert res["status"] == "cutting"
    assert res["job_id"] == job_id
    assert coordinator.jobs[job_id]["status"] == "cutting"
    mock_bg_tasks.add_task.assert_called_once_with(
        coordinator.run_local_cut,
        job_id,
        5.0,
        20.0,
        "fresh clip",
        "base"
    )


def test_provision_clip_corrupt_transcript_cleans_and_schedules(mock_dependencies, tmp_path):
    """Verify provision_clip deletes corrupt transcript.json and triggers background cut."""
    clips_dir = tmp_path / "clips"
    clips_dir.mkdir()
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"]
    )
    
    job_id = "job_corrupt"
    video_path = tmp_path / "sources" / "vid3" / "video.mp4"
    video_path.parent.mkdir(parents=True)
    video_path.write_text("dummy video")
    
    coordinator.jobs[job_id] = {
        "status": "pending",
        "video_info": {
            "file_path": str(video_path),
            "fps": 30.0,
            "duration": 60.0
        }
    }
    
    # Clip exists but transcript is invalid JSON
    clip_dir = clips_dir / "vid3" / "0_10"
    clip_dir.mkdir(parents=True)
    (clip_dir / "video.mp4").write_text("dummy clip")
    transcript_file = clip_dir / "transcript.json"
    transcript_file.write_text("NOT_JSON{{{")
    
    mock_bg_tasks = MagicMock()
    
    res = coordinator.provision_clip(
        job_id=job_id,
        start_time=0.0,
        end_time=10.0,
        whisper_model="base",
        background_tasks=mock_bg_tasks
    )
    
    assert res["status"] == "cutting"
    assert not transcript_file.exists()
    mock_bg_tasks.add_task.assert_called_once()


def test_load_ready_clip_success(mock_dependencies, tmp_path):
    """Verify load_ready_clip loads existing clip via single get_clip_session call and returns unified payload."""
    clips_dir = tmp_path / "clips"
    clips_dir.mkdir()
    sources_dir = tmp_path / "sources"
    sources_dir.mkdir()
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["asset_repository"].get_saved_hooks.return_value = [{"id": "sh1", "theme": "Saved"}]

    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
    )

    mock_dependencies["asset_repository"].get_cached_video_by_folder.return_value = {
        "folder_name": "vid_folder_1",
        "video_id": "yt_123",
        "file_path": str(tmp_path / "full.mp4"),
        "fps": 30.0,
        "duration": 120.0
    }
    mock_dependencies["asset_repository"].transcoder.probe_video.return_value = MagicMock(duration=15.0)

    clip_dir = clips_dir / "vid_folder_1" / "10_25_awesome_clip"
    clip_dir.mkdir(parents=True)
    (clip_dir / "video.mp4").write_text("dummy video")
    (clip_dir / "transcript.json").write_text(json.dumps([{"text": "Sample clip text", "start": 0.0, "duration": 2.0}]))

    source_folder = sources_dir / "vid_folder_1"
    source_folder.mkdir(parents=True)
    (source_folder / "hooks.json").write_text(json.dumps([{"start": 10.0, "end": 25.0, "title": "Hook 1"}]))

    res = coordinator.load_ready_clip("vid_folder_1", "10_25_awesome_clip", whisper_model="base")

    assert res["status"] == "ready"
    assert "job_id" in res
    assert res["job"]["clip"]["transcript_quote"] == "Sample clip text"
    assert res["job"]["clip"]["theme"] == "awesome clip"
    assert len(res["job"]["hooks"]) == 1
    assert res["saved_hooks"] == [{"id": "sh1", "theme": "Saved"}]
    assert res["session"]["folder_name"] == "vid_folder_1"
    assert res["session"]["clip_id"] == "10_25_awesome_clip"
    assert res["session"]["crop_map"] == [{"time": 0.0, "x": 960}]
    assert (clip_dir / "crop_map.json").exists()


def test_replay_cached_analysis_instant_ready(mock_dependencies, tmp_path):
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"]
    )
    
    source_dir = tmp_path / "sources" / "vid_123"
    source_dir.mkdir(parents=True)
    video_path = source_dir / "full.mp4"
    video_path.write_text("dummy video")
    hooks_path = source_dir / "hooks.json"
    hooks_path.write_text(json.dumps([{"start": 5.0, "end": 20.0, "title": "Hook 1"}]))
    
    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "video_id": "vid_123",
        "title": "Cached Video Title",
        "duration": 60.0,
        "file_path": str(video_path),
        "folder_name": "vid_123",
        "hd_ready": True,
        "fps": 30.0,
        "asset_url": "/assets/sources/vid_123/full.mp4"
    }
    
    res = coordinator.replay_cached_analysis(video_id="vid_123", force=False)
    assert res["status"] == "ready"
    assert res["cached"] is True
    assert len(res["hooks"]) == 1
    assert res["video"]["title"] == "Cached Video Title"
    assert res["job_id"] in coordinator.jobs
    assert coordinator.jobs[res["job_id"]]["status"] == "ready"


def test_replay_cached_analysis_metadata_only_source_instant_ready(mock_dependencies, tmp_path):
    """Stream-backed cached entries without local MP4 load instantly to ready without spawning prefetch."""
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"]
    )
    
    source_dir = tmp_path / "sources" / "vid_456"
    source_dir.mkdir(parents=True)
    _write_test_jpeg(source_dir / "thumb_10.jpg", 1280, 720)
    hooks_path = source_dir / "hooks.json"
    hooks_path.write_text(json.dumps([{"start": 10.0, "end": 25.0, "title": "Stream Hook"}]))
    
    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "video_id": "vid_456",
        "title": "Streamed Video",
        "duration": 60.0,
        "file_path": None,
        "folder_path": str(source_dir),
        "folder_name": "vid_456",
        "has_local_video": False,
        "fps": 30.0,
        "asset_url": None,
        "thumbnail_url": "/assets/sources/vid_456/thumb.jpg",
    }
    
    background_tasks = MagicMock()
    res = coordinator.replay_cached_analysis(video_id="vid_456", background_tasks=background_tasks, force=False)
    assert res["status"] == "ready"
    assert res["cached"] is True
    assert res["video"]["video_id"] == "vid_456"
    assert res["video"]["has_local_video"] is False
    assert res["video"]["asset_url"] is None
    background_tasks.add_task.assert_not_called()
    assert coordinator.jobs[res["job_id"]]["status"] == "ready"
    assert coordinator.jobs[res["job_id"]]["download_percent"] == 0.0


def test_replay_cached_analysis_returns_readonly_and_backfills_thumbnails_in_background(mock_dependencies, tmp_path):
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder

    adapter = FakeMediaAdapter(default_duration=60.0)
    transcoder = MediaTranscoder(adapter=adapter)
    engine = HookDiscoveryEngine(media_transcoder=transcoder)
    mock_dependencies["asset_repository"].transcoder = transcoder

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=engine,
    )

    source_dir = tmp_path / "sources" / "vid_backfill"
    source_dir.mkdir(parents=True)
    video_path = source_dir / "full.mp4"
    video_path.write_text("dummy full")
    hooks_path = source_dir / "hooks.json"
    hooks_path.write_text(json.dumps([{"start": 12.0, "end": 30.0, "theme": "Late Hook"}]))

    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "video_id": "vid_backfill",
        "title": "Backfill Video",
        "duration": 60.0,
        "file_path": str(video_path),
        "folder_name": "vid_backfill",
        "hd_ready": True,
        "fps": 30.0,
        "asset_url": "/assets/sources/vid_backfill/full.mp4",
    }

    scheduled = []

    class RecordingBackgroundTasks:
        def add_task(self, fn, *args, **kwargs):
            scheduled.append((fn, args, kwargs))

    res = coordinator.replay_cached_analysis(
        video_id="vid_backfill",
        background_tasks=RecordingBackgroundTasks(),
        force=False,
    )
    assert res["status"] == "ready"
    assert res["hooks"][0]["thumbnail_url"] is None
    assert adapter.calls == []
    assert len(scheduled) == 1

    fn, args, kwargs = scheduled[0]
    fn(*args, **kwargs)

    expected_url = "/assets/sources/vid_backfill/thumb_12.jpg"
    assert (source_dir / "thumb_12.jpg").exists()
    assert coordinator.jobs[res["job_id"]]["hooks"][0]["thumbnail_url"] == expected_url
    persisted = json.loads(hooks_path.read_text())
    assert persisted[0]["thumbnail_url"] == expected_url


def test_run_full_analysis_cache_hit_backfills_thumbnails_in_background(mock_dependencies, tmp_path):
    import time as time_mod
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder

    adapter = FakeMediaAdapter(default_duration=60.0)
    transcoder = MediaTranscoder(adapter=adapter)
    engine = HookDiscoveryEngine(media_transcoder=transcoder)
    mock_dependencies["asset_repository"].transcoder = transcoder

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=engine,
    )

    source_dir = tmp_path / "sources" / "vid_full_cache"
    source_dir.mkdir(parents=True)
    video_path = source_dir / "full.mp4"
    video_path.write_text("dummy full")
    hooks_path = source_dir / "hooks.json"
    hooks_path.write_text(json.dumps([{"start": 15.0, "end": 40.0, "theme": "Cached Hook"}]))

    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "video_id": "vid_full_cache",
        "title": "Cached Title",
        "duration": 60.0,
        "file_path": str(video_path),
        "folder_name": "vid_full_cache",
        "hd_ready": True,
        "fps": 30.0,
        "asset_url": "/assets/sources/vid_full_cache/full.mp4",
    }

    job_id = "job_cache_backfill"
    coordinator.jobs[job_id] = {
        "status": "queued",
        "url": "https://youtube.com/watch?v=vid_full_cache",
        "video_info": None,
        "full_video_path": None,
        "hooks": None,
        "error": None,
    }
    coordinator.run_full_analysis(job_id, "https://youtube.com/watch?v=vid_full_cache", "id", force_reanalyze=False)
    assert coordinator.jobs[job_id]["status"] == "ready"

    expected_url = "/assets/sources/vid_full_cache/thumb_15.jpg"
    deadline = time_mod.monotonic() + 2.0
    while time_mod.monotonic() < deadline:
        hooks = coordinator.jobs[job_id].get("hooks") or []
        if hooks and hooks[0].get("thumbnail_url") == expected_url:
            break
        time_mod.sleep(0.01)

    assert coordinator.jobs[job_id]["hooks"][0]["thumbnail_url"] == expected_url
    assert (source_dir / "thumb_15.jpg").exists()
    persisted = json.loads(hooks_path.read_text())
    assert persisted[0]["thumbnail_url"] == expected_url


def test_replay_cached_analysis_not_found_raises(mock_dependencies):
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"]
    )
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    
    with pytest.raises(FileNotFoundError, match="Cached video for ID missing_id not found"):
        coordinator.replay_cached_analysis(video_id="missing_id")


def test_get_job_summary_hydration(mock_dependencies, tmp_path):
    """get_job_summary returns a lightweight JobStore poll projection without reading or healing ClipSessionStore."""
    clips_dir = tmp_path / "clips"
    clips_dir.mkdir()
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"]
    )

    clip_dir = clips_dir / "folder_abc" / "clip_xyz"
    clip_dir.mkdir(parents=True)
    clip_video = clip_dir / "video.mp4"
    clip_video.write_text("clip content")
    transcript_file = clip_dir / "transcript.json"
    transcript_file.write_text(json.dumps([{"start": 0.0, "duration": 1.5, "text": "Hydrated word"}]))
    history_file = clip_dir / "history.json"
    history_file.write_text(json.dumps({"undo_stack": [{"step": 1}], "redo_stack": []}))

    job_id = "summary_job_1"
    coordinator.jobs[job_id] = {
        "status": "ready",
        "clip_path": str(clip_video),
        "clip_duration": 15.0,
        "clip": {
            "asset_url": "/assets/clips/folder_abc/clip_xyz/video.mp4",
            "duration": 15.0,
            "start": 0.0,
            "end": 15.0,
            "theme": "Test Theme",
            "transcript_quote": "Hydrated word",
        },
        "hooks": [{"title": "Hook A"}]
    }

    with patch.object(
        coordinator.clip_session_store,
        "get_clip_session",
        wraps=coordinator.clip_session_store.get_clip_session,
    ) as mock_get_session:
        summary = coordinator.get_job_summary(job_id)

    assert summary["job_id"] == job_id
    assert summary["status"] == "ready"
    assert summary["folder_name"] == "folder_abc"
    assert summary["clip"] == {
        "asset_url": "/assets/clips/folder_abc/clip_xyz/video.mp4",
        "duration": 15.0,
        "start": 0.0,
        "end": 15.0,
        "theme": "Test Theme",
        "transcript_quote": "Hydrated word",
    }
    assert "transcript" not in summary["clip"]
    assert "history" not in summary
    assert summary["hooks"] == [{"title": "Hook A"}]
    mock_get_session.assert_not_called()
    assert not (clip_dir / "style_settings.json").exists()
    assert not (clip_dir / "cover_config.json").exists()


def test_extract_clip_thumbnail_bounds_clamping(mock_dependencies, tmp_path):
    clip_dir = tmp_path / "clips" / "my_folder" / "clip_1"
    clip_dir.mkdir(parents=True)
    clip_path = clip_dir / "video.mp4"
    clip_path.write_text("dummy")

    mock_clip_store = MagicMock()
    mock_clip_store.resolve_clip_artifacts.return_value = ClipRenderArtifacts(
        folder_name="my_folder",
        clip_id="clip_1",
        clip_dir=str(clip_dir),
        video_path=str(clip_path),
        transcript_path=None,
        crop_map_path=None,
        cover_image_path=None,
    )
    mock_clip_store.extract_cover_frame.return_value = {
        "status": "ok",
        "timestamp": 9.9,
        "cover_url": "/assets/clips/my_folder/clip_1/cover.jpg",
        "thumbnail_url": "/assets/clips/my_folder/clip_1/cover.jpg"
    }
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        clip_session_store=mock_clip_store,
    )
    
    job_id = "thumb_job"
    coordinator.jobs[job_id] = {
        "status": "ready",
        "clip_path": str(clip_path),
        "clip_duration": 10.0
    }
    
    # Request timestamp 25.0
    res = coordinator.extract_clip_cover(job_id, timestamp=25.0)
    assert res["status"] == "ok"
    assert res["timestamp"] == 9.9
    assert "cover.jpg" in res["cover_url"]
    
    # Verify coordinator delegates directly to clip_session_store without callback leaks
    mock_clip_store.resolve_clip_artifacts.assert_called_once_with(video_path=str(clip_path))
    mock_clip_store.extract_cover_frame.assert_called_once_with(
        "my_folder", "clip_1", timestamp=25.0
    )


def test_coordinator_injects_transcoder_into_session_store(mock_dependencies, tmp_path):
    """Verify ClipWorkflowCoordinator injects asset_repository.transcoder into ClipSessionStore."""
    mock_transcoder = MagicMock()
    mock_dependencies["asset_repository"].transcoder = mock_transcoder
    mock_dependencies["asset_repository"].clips_dir = str(tmp_path / "clips")
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    store = coordinator.clip_session_store
    assert store.transcoder is mock_transcoder


def test_get_or_create_crop_map_workflow(mock_dependencies, tmp_path):
    clips_dir = tmp_path / "clips"
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    
    clip_dir = clips_dir / "folder_test" / "clip_test"
    clip_dir.mkdir(parents=True)
    video_path = clip_dir / "video.mp4"
    video_path.write_text("video dummy")
    
    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [
        {"time": 0.0, "x": 500},
        {"time": 1.0, "x": 650}
    ]
    
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker
    )
    
    # 1. First run computes and writes crop_map.json
    res1 = coordinator.get_or_create_crop_map("folder_test", "clip_test")
    assert res1["status"] == "ready"
    assert len(res1["crop_map"]) == 2
    assert res1["crop_map"][0]["x"] == 500
    assert (clip_dir / "crop_map.json").exists()
    assert mock_tracker.analyze_video.call_count == 1
    
    # 2. Second run reads from crop_map.json without re-running tracker
    res2 = coordinator.get_or_create_crop_map("folder_test", "clip_test")
    assert res2["status"] == "ready"
    assert len(res2["crop_map"]) == 2
    assert mock_tracker.analyze_video.call_count == 1


def test_get_or_create_crop_map_path_traversal(mock_dependencies, tmp_path):
    clips_dir = tmp_path / "clips"
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"]
    )
    
    with pytest.raises(ValueError, match="Path traversal detected"):
        coordinator.get_or_create_crop_map("../../etc", "passwd")


def test_load_ready_clip_calls_get_clip_session_once(mock_dependencies, tmp_path):
    """Verify load_ready_clip hydrates via single clip_session_store.get_clip_session call."""
    output_dir = tmp_path / "custom_output"
    clips_dir = output_dir / "clips"
    clip_dir = clips_dir / "video1" / "0_10"
    clip_dir.mkdir(parents=True)
    (clip_dir / "video.mp4").write_text("dummy")

    mock_dependencies["asset_repository"].output_dir = str(output_dir)
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].get_cached_video_by_folder.return_value = {
        "folder_name": "video1",
        "video_id": "yt1",
        "file_path": str(tmp_path / "full.mp4"),
        "fps": 30.0,
    }
    mock_dependencies["asset_repository"].get_saved_hooks.return_value = []

    mock_store = MagicMock()
    mock_store.inspect_clip.return_value = ClipInspection(
        folder_name="video1",
        clip_id="0_10",
        clip_dir=str(clip_dir),
        video_path=str(clip_dir / "video.mp4"),
        transcript_path=str(clip_dir / "transcript.json"),
        has_video=True,
        has_transcript=False,
        has_valid_transcript=False,
        start_time=0.0,
        end_time=10.0,
        theme="",
        has_valid_bounds=True,
        asset_url="/assets/clips/video1/0_10/video.mp4",
    )
    mock_store.get_clip_media_specs.return_value = MediaSpecs(duration=10.0)
    mock_store.get_clip_session.return_value = {
        "folder_name": "video1",
        "clip_id": "0_10",
        "transcript": [],
        "style_settings": {"videoLayout": "vertical"},
        "timeline": [],
        "history": {"undo_stack": [], "redo_stack": []},
        "cover_config": {"enabled": False},
        "crop_map": [{"time": 0.0, "x": 960}],
        "asset_url": "/assets/clips/video1/0_10/video.mp4",
        "thumbnail_url": "/assets/clips/video1/0_10/thumbnail.jpg",
        "cover_url": None,
    }

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        clip_session_store=mock_store,
    )

    with patch("threading.Thread"):
        res = coordinator.load_ready_clip("video1", "0_10")

    mock_store.get_clip_session.assert_called_once_with("video1", "0_10")
    assert res["session"]["crop_map"] == [{"time": 0.0, "x": 960}]


def test_delete_source_video_cascading(mock_dependencies):
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"]
    )
    mock_store = MagicMock()
    coordinator.clip_session_store = mock_store
    mock_store.delete_source_clips.return_value = 3
    mock_dependencies["asset_repository"].delete_cached_video.return_value = True

    # Setup active jobs
    coordinator.jobs["job_src"] = {
        "status": "processing",
        "video_info": {"folder_name": "target_folder"}
    }
    coordinator.jobs["job_other"] = {
        "status": "processing",
        "video_info": {"folder_name": "other_folder"}
    }

    result = coordinator.delete_source_video("target_folder")

    assert result["deleted"] == 2
    assert result["folder"] == "target_folder"
    assert coordinator.jobs["job_src"]["status"] == "cancelled"
    assert coordinator.jobs["job_other"]["status"] == "processing"
    mock_store.delete_source_clips.assert_called_once_with("target_folder", job_store=coordinator.jobs)
    mock_dependencies["asset_repository"].delete_cached_video.assert_called_once_with("target_folder")


def test_run_local_cut_uses_injected_clip_session_store(mock_dependencies, tmp_path):
    """Verify run_local_cut delegates directly to injected clip_session_store without touching asset_repository."""
    mock_clip_store = MagicMock()
    clip_file = tmp_path / "mock_video.mp4"
    clip_file.write_text("mock")
    mock_clip_store.create_clip.return_value = {
        "file_path": str(clip_file),
        "duration": 15.0
    }
    mock_clip_store.resolve_clip_artifacts.return_value = ClipRenderArtifacts(
        folder_name="mock_folder",
        clip_id="5_20",
        clip_dir=str(tmp_path),
        video_path=str(clip_file),
        transcript_path=None,
        crop_map_path=None,
        cover_image_path=None,
    )
    mock_clip_store.inspect_clip.return_value = ClipInspection(
        folder_name="mock_folder",
        clip_id="5_20",
        clip_dir=str(tmp_path),
        video_path=str(clip_file),
        transcript_path=str(tmp_path / "transcript.json"),
        has_video=True,
        has_transcript=False,
        has_valid_transcript=False,
        start_time=5.0,
        end_time=20.0,
        theme="",
        has_valid_bounds=True,
        asset_url="/assets/clips/mock_folder/5_20/video.mp4",
    )
    mock_clip_store.extract_clip_audio.return_value = "dummy.wav"

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        clip_session_store=mock_clip_store
    )
    
    job_id = "test_injected_store_job"
    video_file = tmp_path / "video.mp4"
    video_file.write_text("dummy source")
    coordinator.jobs[job_id] = {
        "status": "queued",
        "full_video_path": str(video_file),
        "video_info": {"fps": 30.0},
        "clip": None
    }
    mock_dependencies["speech_transcriber"].transcribe.return_value = [
        {"start": 0.0, "duration": 1.0, "text": "Injected Store"}
    ]
    
    coordinator.run_local_cut(job_id, 5.0, 20.0)
    
    assert coordinator.jobs[job_id]["status"] == "ready"
    assert coordinator.jobs[job_id]["clip_duration"] == 15.0
    mock_clip_store.create_clip.assert_called_once_with(
        str(video_file), 5.0, 20.0, theme=None, extract_audio=True
    )
    mock_clip_store.extract_clip_audio.assert_called_once_with(str(clip_file))


def test_run_local_cut_single_pass_ephemeral_audio_cleaned_up_on_success_and_failure(mock_dependencies, tmp_path):
    """run_local_cut extracts video+thumb+ephemeral WAV in one pass and cleans up the WAV on both success and failure."""
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder

    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources" / "src_folder"
    clips_dir.mkdir(parents=True)
    sources_dir.mkdir(parents=True)
    source_video = sources_dir / "full.mp4"
    source_video.write_text("dummy full video")

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)
    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]
    clip_store = ClipSessionStore(
        clips_dir=str(clips_dir),
        output_dir=str(tmp_path),
        media_transcoder=transcoder,
        face_tracker=mock_tracker,
    )

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        clip_session_store=clip_store,
        face_tracker=mock_tracker,
    )

    seen_wav_paths = []

    def transcribe_success(wav_path, model_size="base"):
        assert os.path.exists(wav_path)
        seen_wav_paths.append(wav_path)
        return [{"start": 0.0, "duration": 1.0, "text": "Single pass"}]

    mock_dependencies["speech_transcriber"].transcribe.side_effect = transcribe_success
    coordinator.jobs["job_ok"] = {
        "status": "queued",
        "full_video_path": str(source_video),
        "video_info": {"fps": 30.0},
        "clip": None,
    }
    coordinator.run_local_cut("job_ok", 5.0, 20.0, theme="One Pass")

    assert coordinator.jobs["job_ok"]["status"] == "ready"
    ffmpeg_calls_1 = [args for name, args in adapter.calls if name == "run_ffmpeg"]
    assert len(ffmpeg_calls_1) == 1
    assert len(seen_wav_paths) == 1
    assert not os.path.exists(seen_wav_paths[0])
    clip_dir_1 = os.path.dirname(coordinator.jobs["job_ok"]["clip_path"])
    assert not os.path.exists(os.path.join(clip_dir_1, "audio_v2.wav"))
    assert "audio_path" not in coordinator.jobs["job_ok"]["clip"]
    assert "audio_missing" not in coordinator.jobs["job_ok"]["clip"]

    # Verify cleanup even when Whisper raises an error
    adapter.calls.clear()
    failed_wav_paths = []

    def transcribe_failure(wav_path, model_size="base"):
        assert os.path.exists(wav_path)
        failed_wav_paths.append(wav_path)
        raise RuntimeError("Whisper failure")

    mock_dependencies["speech_transcriber"].transcribe.side_effect = transcribe_failure
    coordinator.jobs["job_fail"] = {
        "status": "queued",
        "full_video_path": str(source_video),
        "video_info": {"fps": 30.0},
        "clip": None,
    }
    coordinator.run_local_cut("job_fail", 25.0, 40.0, theme="Fail Safe")

    assert coordinator.jobs["job_fail"]["status"] == "ready"
    ffmpeg_calls_2 = [args for name, args in adapter.calls if name == "run_ffmpeg"]
    assert len(ffmpeg_calls_2) == 1
    assert len(failed_wav_paths) == 1
    assert not os.path.exists(failed_wav_paths[0])
    clip_dir_2 = os.path.dirname(coordinator.jobs["job_fail"]["clip_path"])
    assert not os.path.exists(os.path.join(clip_dir_2, "audio_v2.wav"))
    assert "audio_path" not in coordinator.jobs["job_fail"]["clip"]
    assert "audio_missing" not in coordinator.jobs["job_fail"]["clip"]


def test_on_demand_fetch_primary_streams_reports_progress_and_retries_once(mock_dependencies, tmp_path):
    """Stream-backed clip fetch transitions to fetching, retries resolve_clip_streams once on error, and falls back to cached transcript."""
    from core.job_store import JSONFileJobStore

    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    source_dir = sources_dir / "Stream_vid12345678"
    clips_dir.mkdir()
    source_dir.mkdir(parents=True)
    (source_dir / "youtube-transcript.json").write_text(
        json.dumps([{"start": 12.0, "duration": 3.0, "text": "Fetched global line"}]),
        encoding="utf-8",
    )

    store = JSONFileJobStore(str(tmp_path / "jobs"))
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["asset_repository"].transcoder = MediaTranscoder(adapter=FakeMediaAdapter())

    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]
    mock_dependencies["speech_transcriber"].transcribe.side_effect = RuntimeError("Whisper unavailable")

    resolve_calls = []

    def fake_resolve_clip_streams(url, *, quality="1080p", force_refresh=False):
        resolve_calls.append((url, quality, force_refresh))
        if not force_refresh:
            raise RuntimeError("Expired signed stream URL")
        return {
            "video": {"url": "https://rr1.example.com/v1080", "headers": {"User-Agent": "UA"}},
            "audio": {"url": "https://rr1.example.com/a128", "headers": {"Referer": "https://youtube.com"}},
            "muxed": False,
        }

    mock_dependencies["youtube_client"].resolve_clip_streams.side_effect = fake_resolve_clip_streams

    coordinator = ClipWorkflowCoordinator(
        job_store=store,
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
    )

    job_id = "job_stream_fetch"
    store.create_job(job_id, {
        "status": "ready",
        "url": "https://youtube.com/watch?v=vid12345678",
        "full_video_path": None,
        "video_info": {
            "video_id": "vid12345678",
            "folder_name": "Stream_vid12345678",
            "folder_path": str(source_dir),
            "file_path": None,
            "has_local_video": False,
            "fps": 30.0,
        },
    })

    mock_bg = MagicMock()
    prov_res = coordinator.provision_clip(job_id, 10.0, 25.0, theme="Stream Hook", background_tasks=mock_bg)
    assert prov_res["status"] == "fetching"
    assert store[job_id]["status"] == "fetching"
    assert mock_bg.add_task.called

    with patch.object(store, "set_download_progress", wraps=store.set_download_progress) as spy_progress:
        coordinator.run_local_cut(job_id, 10.0, 25.0, theme="Stream Hook")

    assert resolve_calls == [
        ("https://youtube.com/watch?v=vid12345678", "1080p", False),
        ("https://youtube.com/watch?v=vid12345678", "1080p", True),
    ]
    assert spy_progress.call_count >= 2
    assert store[job_id]["status"] == "ready"
    assert store[job_id]["download_percent"] == 100.0
    assert store[job_id]["clip"]["transcript_quote"] == "Fetched global line"
    assert os.path.exists(store[job_id]["clip_path"])


def test_on_demand_fetch_falls_back_to_download_clip_segment_and_preserves_error_detail(mock_dependencies, tmp_path):
    """When primary stream extraction fails, fallback uses download_clip_segment + source_start_offset=0.0, cleans temp files, and preserves YouTubeDownloadError."""
    from core.gemini_errors import ErrorDetail
    from core.youtube_errors import YouTubeDownloadError

    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    source_dir = sources_dir / "Fallback_fb123456789"
    clips_dir.mkdir()
    source_dir.mkdir(parents=True)

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["asset_repository"].transcoder = MediaTranscoder(adapter=FakeMediaAdapter())

    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]
    mock_dependencies["speech_transcriber"].transcribe.return_value = [
        {"start": 0.5, "duration": 1.0, "text": "Fallback ok"}
    ]
    mock_dependencies["youtube_client"].resolve_clip_streams.side_effect = RuntimeError("Stream resolve blocked")

    temp_paths_seen = []

    def fake_download_segment(url, output_path, start_time, end_time, *, quality="1080p", progress_callback=None, cancel_event=None):
        temp_paths_seen.append(output_path)
        assert quality == "1080p"
        assert start_time == 40.0
        assert end_time == 55.0
        if progress_callback:
            progress_callback(45.0, {"status": "downloading"})
        os.makedirs(os.path.dirname(output_path), exist_ok=True)
        with open(output_path, "wb") as f:
            f.write(b"fake-slice-mp4")
        return output_path

    mock_dependencies["youtube_client"].download_clip_segment.side_effect = fake_download_segment

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
    )

    job_id = "job_fallback_fetch"
    coordinator.jobs[job_id] = {
        "status": "fetching",
        "url": "https://youtube.com/watch?v=fb123456789",
        "full_video_path": None,
        "video_info": {
            "video_id": "fb123456789",
            "folder_name": "Fallback_fb123456789",
            "folder_path": str(source_dir),
            "file_path": None,
            "has_local_video": False,
            "fps": 30.0,
        },
    }

    with patch.object(coordinator.clip_session_store, "create_clip", wraps=coordinator.clip_session_store.create_clip) as spy_create:
        coordinator.run_local_cut(job_id, 40.0, 55.0, theme="Fallback Clip")

    assert spy_create.call_args.kwargs["folder_name"] == "Fallback_fb123456789"
    assert spy_create.call_args.kwargs["source_start_offset"] == 0.0
    assert len(temp_paths_seen) == 1
    assert not os.path.exists(temp_paths_seen[0])
    assert coordinator.jobs[job_id]["status"] == "ready"
    assert coordinator.jobs[job_id]["download_percent"] == 100.0

    # Structured YouTubeDownloadError propagates error_detail cleanly
    err_detail = ErrorDetail(
        origin="youtube",
        code="youtube_forbidden",
        title="Download blocked by YouTube (403)",
        message="YouTube rejected the 1080p clip request.",
        hint="Retry later.",
        model=None,
        raw_error="403 Forbidden",
        retryable=True,
    )
    mock_dependencies["youtube_client"].download_clip_segment.side_effect = YouTubeDownloadError(err_detail)
    coordinator.jobs[job_id]["clip_path"] = None
    coordinator.run_local_cut(job_id, 70.0, 85.0, theme="Broken Clip")
    assert coordinator.jobs[job_id]["status"] == "error"
    assert coordinator.jobs[job_id]["error_detail"]["origin"] == "youtube"
    assert coordinator.jobs[job_id]["error_detail"]["code"] == "youtube_forbidden"


def test_on_demand_fetch_cancels_without_retrying_or_falling_back_when_job_cancelled(mock_dependencies, tmp_path):
    """When a job is cancelled mid-stream extraction, cancel_event is set and retries/fallbacks are skipped."""
    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    source_dir = sources_dir / "Cancel_cc123456789"
    clips_dir.mkdir()
    source_dir.mkdir(parents=True)

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["asset_repository"].transcoder = MediaTranscoder(adapter=FakeMediaAdapter())

    mock_dependencies["youtube_client"].resolve_clip_streams.return_value = {
        "video_id": "cc123456789",
        "video": {"url": "https://rr1.googlevideo.com/v", "headers": {}},
        "audio": None,
        "muxed": True,
    }
    mock_dependencies["youtube_client"].download_clip_segment.reset_mock()

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=MagicMock(),
    )

    job_id = "job_cancel_fetch"
    coordinator.jobs[job_id] = {
        "status": "fetching",
        "url": "https://youtube.com/watch?v=cc123456789",
        "full_video_path": None,
        "video_info": {
            "video_id": "cc123456789",
            "folder_name": "Cancel_cc123456789",
            "folder_path": str(source_dir),
            "file_path": None,
            "has_local_video": False,
            "fps": 30.0,
        },
    }

    seen_cancel_events = []

    def fake_stream_create(*_args, cancel_event=None, **_kwargs):
        seen_cancel_events.append(cancel_event)
        # Simulate delete_source_video cancelling the job while stream extraction is active
        coordinator.jobs.update_job(job_id, status="cancelled")
        if cancel_event is not None:
            cancel_event.wait(timeout=1.5)
        raise RuntimeError("Stream interrupted")

    with patch.object(coordinator.clip_session_store, "create_clip_from_streams", side_effect=fake_stream_create):
        coordinator.run_local_cut(job_id, 10.0, 20.0, theme="Cancelled Clip")

    assert len(seen_cancel_events) == 1
    assert seen_cancel_events[0] is not None
    assert seen_cancel_events[0].is_set() is True
    assert mock_dependencies["youtube_client"].resolve_clip_streams.call_count == 1
    mock_dependencies["youtube_client"].download_clip_segment.assert_not_called()
    assert coordinator.jobs[job_id]["status"] == "cancelled"


def test_fetch_stream_backed_clip_cancel_polling_avoids_deepcopy(mock_dependencies, tmp_path):
    """Stream-backed clip cancel polling checks status without deep-copying the job dict."""
    from core.youtube_errors import YouTubeDownloadCancelledError

    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    source_dir = sources_dir / "Poll_cc123456789"
    clips_dir.mkdir()
    source_dir.mkdir(parents=True)

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["asset_repository"].transcoder = MediaTranscoder(adapter=FakeMediaAdapter())
    mock_dependencies["youtube_client"].resolve_clip_streams.return_value = {
        "video_id": "cc123456789",
        "video": {"url": "https://rr1.googlevideo.com/v", "headers": {}},
        "audio": None,
        "muxed": True,
    }

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=MagicMock(),
    )

    job_id = "job_zero_copy_poll"
    coordinator.jobs.create_job(job_id, {
        "status": "fetching",
        "folder_name": "Poll_cc123456789",
        "url": "https://youtube.com/watch?v=cc123456789",
        "hooks": [{"start": 0.0, "end": 10.0, "theme": "Big Hook"}],
    })

    deepcopy_count = [0]
    real_deepcopy = __import__("copy").deepcopy

    def counting_deepcopy(obj, memo=None):
        deepcopy_count[0] += 1
        return real_deepcopy(obj, memo)

    def fake_stream_create(*_args, cancel_event=None, progress_callback=None, **_kwargs):
        if progress_callback is not None:
            progress_callback(10.0)
        assert coordinator.jobs.cancel_source_jobs("Poll_cc123456789") == 1
        if cancel_event is not None:
            assert cancel_event.wait(timeout=1.5)
        raise RuntimeError("cancelled")

    with (
        patch("core.job_store.copy.deepcopy", side_effect=counting_deepcopy),
        patch.object(coordinator.clip_session_store, "create_clip_from_streams", side_effect=fake_stream_create),
    ):
        with pytest.raises(YouTubeDownloadCancelledError):
            coordinator._fetch_stream_backed_clip(
                job_id,
                "https://youtube.com/watch?v=cc123456789",
                "Poll_cc123456789",
                10.0,
                20.0,
                "Hook",
                source_dir=str(source_dir),
            )

    assert deepcopy_count[0] == 0


def test_load_ready_clip_reads_transcript_once_via_session_store(mock_dependencies, tmp_path):
    """load_ready_clip reads transcript.json only once through get_clip_session and derives quote in memory."""
    import builtins

    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    clip_dir = clips_dir / "vid_once" / "10_25_clip"
    source_dir = sources_dir / "vid_once"
    clip_dir.mkdir(parents=True)
    source_dir.mkdir(parents=True)

    (clip_dir / "video.mp4").write_text("dummy clip")
    transcript_path = clip_dir / "transcript.json"
    transcript_path.write_text(
        json.dumps([
            {"text": "Hello", "start": 0.0, "duration": 1.0},
            {"text": "world", "start": 1.0, "duration": 1.0},
        ])
    )
    (source_dir / "full.mp4").write_text("dummy source")

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["asset_repository"].get_saved_hooks.return_value = []
    mock_dependencies["asset_repository"].get_cached_video_by_folder.return_value = {
        "folder_name": "vid_once",
        "video_id": "yt_once",
        "file_path": str(source_dir / "full.mp4"),
        "fps": 30.0,
        "duration": 120.0,
    }
    mock_dependencies["asset_repository"].transcoder.probe_video.return_value = MagicMock(duration=15.0)

    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
    )

    real_open = builtins.open
    transcript_reads = 0

    def counting_open(file, mode="r", *args, **kwargs):
        nonlocal transcript_reads
        if isinstance(file, (str, os.PathLike)) and os.fspath(file) == str(transcript_path) and "r" in mode:
            transcript_reads += 1
        return real_open(file, mode, *args, **kwargs)

    with patch("builtins.open", side_effect=counting_open):
        res = coordinator.load_ready_clip("vid_once", "10_25_clip", whisper_model="base")

    assert transcript_reads == 1
    assert res["status"] == "ready"
    assert res["job"]["clip"]["transcript_quote"] == "Hello world"
    assert len(res["session"]["transcript"]) == 2


def test_load_ready_clip_passes_real_source_video_info_to_load_cached_hooks(mock_dependencies, tmp_path):
    """load_ready_clip passes real source video_info so late hooks stay valid with 0 source FFmpeg seeks."""
    from core.hook_discovery_engine import HookDiscoveryEngine

    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    source_folder = sources_dir / "vid_long"
    clip_dir = clips_dir / "vid_long" / "120_165_late_hook"
    source_folder.mkdir(parents=True)
    clip_dir.mkdir(parents=True)

    source_video_path = source_folder / "full.mp4"
    source_video_path.write_text("dummy full")
    (source_folder / "hooks.json").write_text(
        json.dumps([
            {"start": 120.0, "end": 165.0, "title": "Late Hook 1"},
            {"start": 450.0, "end": 495.0, "title": "Late Hook 2"},
        ])
    )
    (clip_dir / "video.mp4").write_text("dummy clip")
    (clip_dir / "transcript.json").write_text(
        json.dumps([{"text": "Clip line", "start": 0.0, "duration": 2.0}])
    )

    mock_transcoder = MagicMock()
    mock_transcoder.probe_video.return_value = MagicMock(duration=45.0)
    mock_transcoder.capture_screenshot.return_value = True

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["asset_repository"].transcoder = mock_transcoder
    mock_dependencies["asset_repository"].get_saved_hooks.return_value = []
    mock_dependencies["asset_repository"].get_cached_video_by_folder.return_value = {
        "folder_name": "vid_long",
        "video_id": "yt_long",
        "file_path": str(source_video_path),
        "fps": 30.0,
        "duration": 600.0,
    }

    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=HookDiscoveryEngine(media_transcoder=mock_transcoder),
        face_tracker=mock_tracker,
    )

    res = coordinator.load_ready_clip("vid_long", "120_165_late_hook")

    assert len(res["job"]["hooks"]) == 2
    assert [h["start"] for h in res["job"]["hooks"]] == [120.0, 450.0]
    assert all(h["thumbnail_url"] is None for h in res["job"]["hooks"])
    hook_calls = [
        call
        for call in mock_transcoder.capture_screenshot.call_args_list
        if "thumb_" in str(call) or str(source_video_path) in str(call)
    ]
    assert hook_calls == []
    mock_transcoder.extract_frames.assert_not_called()
    assert res["job"]["clip"]["start"] == 120.0
    assert res["job"]["clip"]["end"] == 165.0


def test_run_local_cut_calls_ensure_clip_defaults_once_when_transcription_empty(mock_dependencies, tmp_path):
    """run_local_cut heals defaults exactly once even when transcription produces no words."""
    clips_dir = tmp_path / "clips"
    clip_dir = clips_dir / "vid_empty" / "0_10"
    clip_dir.mkdir(parents=True)
    clip_file = clip_dir / "video.mp4"
    clip_file.write_text("dummy clip")

    source_file = tmp_path / "full.mp4"
    source_file.write_text("dummy source")

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["speech_transcriber"].transcribe.return_value = []

    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
    )

    job_id = "job_empty_transcript"
    coordinator.jobs[job_id] = {
        "status": "queued",
        "full_video_path": str(source_file),
        "video_info": {"fps": 30.0},
        "clip": None,
    }

    with patch.object(
        coordinator.clip_session_store,
        "create_clip",
        return_value={"file_path": str(clip_file), "duration": 10.0, "start": 0.0, "end": 10.0},
    ), patch.object(
        coordinator.clip_session_store,
        "extract_clip_audio",
        return_value="dummy.wav",
    ), patch.object(
        coordinator.clip_session_store,
        "ensure_clip_defaults",
        wraps=coordinator.clip_session_store.ensure_clip_defaults,
    ) as spy_ensure:
        coordinator.run_local_cut(job_id, 0.0, 10.0)

    assert coordinator.jobs[job_id]["status"] == "ready"
    assert spy_ensure.call_count == 1


def test_run_full_analysis_quota_error_propagates_actionable_message(mock_dependencies, tmp_path):
    """Quota errors from HookDiscoveryEngine fail the job with the actionable model message."""
    from core.hook_discovery_engine import HookDiscoveryQuotaError

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    job_id = "job_quota_err"
    coordinator.jobs[job_id] = {
        "status": "queued",
        "url": "https://youtube.com/watch?v=quota123",
        "video_info": None,
        "full_video_path": None,
        "hooks": None,
        "error": None,
    }

    mock_dependencies["youtube_client"].extract_video_id.return_value = "quota123"
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Hello world", "start": 0.0, "duration": 2.0}
    ]
    source_dir = tmp_path / "video_quota123"
    source_dir.mkdir()
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    mock_dependencies["asset_repository"].ensure_source_entry.return_value = {
        "file_path": None,
        "folder_path": str(source_dir),
        "duration": 120.0,
        "fps": 30.0,
        "folder_name": "video_quota123",
    }
    mock_dependencies["config_store"].get.return_value = "fake-gemini-key"

    err = HookDiscoveryQuotaError(model_name="gemini-3.8-flash", raw_error="429 RESOURCE_EXHAUSTED")
    with patch.object(
        coordinator.hook_discovery_engine,
        "discover_from_transcript",
        side_effect=err,
    ):
        coordinator.run_full_analysis(job_id, "https://youtube.com/watch?v=quota123", "id")

    assert coordinator.jobs[job_id]["status"] == "error"
    assert "Gemini 3.8 Flash" in coordinator.jobs[job_id]["error"]
    assert "Gemini 3.5 Flash-Lite" in coordinator.jobs[job_id]["error"]
    assert coordinator.jobs[job_id]["error_detail"]["origin"] == "provider"
    assert coordinator.jobs[job_id]["error_detail"]["code"] == "quota_exceeded"


def test_run_full_analysis_503_high_demand_sets_provider_error_detail(mock_dependencies, tmp_path):
    """503 high demand errors set structured provider error_detail on the job and summary."""
    from core.gemini_errors import classify_gemini_exception

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    job_id = "job_503_err"
    coordinator.jobs[job_id] = {
        "status": "queued",
        "url": "https://youtube.com/watch?v=busy123",
        "video_info": None,
        "full_video_path": None,
        "hooks": None,
        "error": None,
    }

    mock_dependencies["youtube_client"].extract_video_id.return_value = "busy123"
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Hello world", "start": 0.0, "duration": 2.0}
    ]
    source_dir = tmp_path / "video_busy123"
    source_dir.mkdir()
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    mock_dependencies["asset_repository"].ensure_source_entry.return_value = {
        "file_path": None,
        "folder_path": str(source_dir),
        "duration": 120.0,
        "fps": 30.0,
        "folder_name": "video_busy123",
    }
    mock_dependencies["config_store"].get.return_value = "fake-gemini-key"

    err = classify_gemini_exception(
        RuntimeError("503 UNAVAILABLE. This model is currently experiencing high demand."),
        model_name="gemini-3.5-flash-lite",
    )
    with patch.object(
        coordinator.hook_discovery_engine,
        "discover_from_transcript",
        side_effect=err,
    ):
        coordinator.run_full_analysis(job_id, "https://youtube.com/watch?v=busy123", "id")

    summary = coordinator.get_job_summary(job_id)
    assert summary["status"] == "error"
    assert summary["error_detail"]["origin"] == "provider"
    assert summary["error_detail"]["code"] == "high_demand"
    assert "Gemini's side" in summary["error"]


def test_run_full_analysis_zero_usable_hooks_sets_output_error_detail(mock_dependencies, tmp_path):
    """Empty sanitized hooks list sets output/no_hooks_found error_detail instead of generic Gemini message."""
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    job_id = "job_empty_hooks"
    coordinator.jobs[job_id] = {
        "status": "queued",
        "url": "https://youtube.com/watch?v=empty123",
        "video_info": None,
        "full_video_path": None,
        "hooks": None,
        "error": None,
    }

    mock_dependencies["youtube_client"].extract_video_id.return_value = "empty123"
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Hello world", "start": 0.0, "duration": 2.0}
    ]
    source_dir = tmp_path / "video_empty123"
    source_dir.mkdir()
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    mock_dependencies["asset_repository"].ensure_source_entry.return_value = {
        "file_path": None,
        "folder_path": str(source_dir),
        "duration": 120.0,
        "fps": 30.0,
        "folder_name": "video_empty123",
    }
    mock_dependencies["config_store"].get.return_value = "fake-gemini-key"

    with patch.object(
        coordinator.hook_discovery_engine,
        "discover_from_transcript",
        return_value=[],
    ):
        coordinator.run_full_analysis(job_id, "https://youtube.com/watch?v=empty123", "id")

    summary = coordinator.get_job_summary(job_id)
    assert summary["status"] == "error"
    assert summary["error_detail"]["origin"] == "output"
    assert summary["error_detail"]["code"] == "no_hooks_found"
    assert "Gemini failed to generate hooks from the transcript" not in summary["error"]


def test_run_full_analysis_prefetches_storyboards_concurrently_with_gemini_and_slices_previews(mock_dependencies, tmp_path):
    """Gemini hook discovery overlaps with storyboard sprite sheet prefetch and slices hook thumbnails without video downloads."""
    import cv2
    import numpy as np
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder
    from core.storyboard_extractor import StoryboardExtractor

    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)
    barrier = threading.Barrier(2, timeout=2.0)

    sheet_img = np.full((180, 320, 3), 100, dtype=np.uint8)
    ok, encoded = cv2.imencode(".jpg", sheet_img)
    assert ok
    sheet_bytes = encoded.tobytes()

    class ConcurrentGenAIClient(MockGenAIClient):
        def generate_json(
            self,
            prompt: str,
            model_name: str,
            response_schema=None,
            temperature=None,
            thinking_level=None,
            cancel_event=None,
            content_parts=None,
        ) -> str:
            barrier.wait()
            return super().generate_json(
                prompt,
                model_name,
                response_schema=response_schema,
                temperature=temperature,
                thinking_level=thinking_level,
                cancel_event=cancel_event,
                content_parts=content_parts,
            )

    def fetch_sheet_with_barrier(url: str) -> bytes:
        barrier.wait()
        return sheet_bytes

    sb_extractor = StoryboardExtractor(fetch_bytes=fetch_sheet_with_barrier)
    video_dir = tmp_path / "[Mock Channel] Overlap_overlap1234"
    video_dir.mkdir()
    gemini_payload = json.dumps([
        {
            "start": 0.0,
            "end": 35.0,
            "duration_seconds": 35.0,
            "transcript_quote": "Opening overlapped hook.",
            "theme": "Overlapped Hook",
            "virality_score": 91,
            "virality_reason": "Strong lead",
        }
    ])
    engine = HookDiscoveryEngine(
        genai_client=ConcurrentGenAIClient(gemini_payload),
        media_transcoder=transcoder,
        storyboard_extractor=sb_extractor,
    )
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=engine,
    )

    job_id = "job_sb_overlap"
    coordinator.jobs[job_id] = {
        "status": "queued",
        "url": "https://youtube.com/watch?v=overlap1234",
        "video_info": None,
        "full_video_path": None,
        "hooks": None,
        "error": None,
    }

    mock_dependencies["youtube_client"].extract_video_id.return_value = "overlap1234"
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Opening", "start": 0.0, "duration": 10.0},
        {"text": "overlapped", "start": 10.0, "duration": 12.0},
        {"text": "hook.", "start": 22.0, "duration": 15.0},
    ]
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    mock_dependencies["asset_repository"].ensure_source_entry.return_value = {
        "video_id": "overlap1234",
        "file_path": None,
        "folder_path": str(video_dir),
        "duration": 60.0,
        "fps": 30.0,
        "folder_name": "[Mock Channel] Overlap_overlap1234",
        "storyboards": [
            {
                "width": 160,
                "height": 90,
                "rows": 2,
                "columns": 2,
                "fps": 0.5,
                "fragments": [{"url": "https://i.ytimg.com/sb/s0.jpg", "duration": 8.0}],
            }
        ],
    }

    coordinator.run_full_analysis(job_id, "https://youtube.com/watch?v=overlap1234", "id", force_reanalyze=False)

    assert mock_dependencies["asset_repository"].get_cached_video.call_count == 1
    mock_dependencies["asset_repository"].get_or_create_source.assert_not_called()
    assert coordinator.jobs[job_id]["status"] == "ready"
    assert coordinator.jobs[job_id]["download_percent"] == 0.0
    assert (video_dir / "youtube-transcript.json").exists()
    assert (video_dir / "hooks.json").exists()
    assert (video_dir / "thumb_0.jpg").exists()
    hooks = coordinator.jobs[job_id]["hooks"]
    assert len(hooks) == 1
    assert hooks[0]["thumbnail_url"] == "/assets/sources/[Mock Channel] Overlap_overlap1234/thumb_0.jpg"


def test_run_full_analysis_storyboard_prefetch_failure_does_not_fail_analysis(mock_dependencies, tmp_path):
    """Best-effort storyboard network failures fall back to source cover thumb.jpg without failing analysis."""
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.storyboard_extractor import StoryboardExtractor

    def failing_sheet_fetch(_url: str) -> bytes:
        raise RuntimeError("Storyboard CDN 404")

    sb_extractor = StoryboardExtractor(fetch_bytes=failing_sheet_fetch)
    video_dir = tmp_path / "video_sb_fallback"
    video_dir.mkdir()
    (video_dir / "thumb.jpg").write_bytes(b"\xff\xd8\xffcover")
    engine = HookDiscoveryEngine(
        genai_client=MockGenAIClient(json.dumps([
            {"start": 0.0, "end": 30.0, "duration_seconds": 30.0, "transcript_quote": "Opening line.", "theme": "CoverFallback", "virality_score": 88, "virality_reason": "Good"}
        ])),
        media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter()),
        storyboard_extractor=sb_extractor,
    )
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=engine,
    )

    job_id = "job_sb_fail_safe"
    coordinator.jobs[job_id] = {"status": "queued", "url": "https://youtube.com/watch?v=sbfail12345"}
    mock_dependencies["youtube_client"].extract_video_id.return_value = "sbfail12345"
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Opening line.", "start": 0.0, "duration": 30.0}
    ]
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    mock_dependencies["asset_repository"].ensure_source_entry.return_value = {
        "video_id": "sbfail12345",
        "file_path": None,
        "folder_path": str(video_dir),
        "duration": 90.0,
        "fps": 30.0,
        "folder_name": "video_sb_fallback",
        "thumbnail_url": "/assets/sources/video_sb_fallback/thumb.jpg",
        "storyboards": [
            {"width": 160, "height": 90, "rows": 2, "columns": 2, "fps": 0.5, "fragments": [{"url": "https://i.ytimg.com/sb/s0.jpg", "duration": 8.0}]}
        ],
    }

    coordinator.run_full_analysis(job_id, "https://youtube.com/watch?v=sbfail12345", "id")
    assert coordinator.jobs[job_id]["status"] == "ready"
    assert coordinator.jobs[job_id]["hooks"][0]["thumbnail_url"] == "/assets/sources/video_sb_fallback/thumb.jpg"


def test_run_full_analysis_preserves_transcript_when_gemini_fails(mock_dependencies, tmp_path):
    """When ingestion persists metadata and Gemini raises HookDiscoveryError, youtube-transcript.json stays cached."""
    from core.hook_discovery_engine import HookDiscoveryQuotaError

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    mock_dependencies["youtube_client"].extract_video_id.return_value = "err12345678"
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Transcript segment", "start": 0.0, "duration": 20.0}
    ]
    mock_dependencies["asset_repository"].get_cached_video.return_value = None

    video_dir = tmp_path / "video_gem_fail"
    video_dir.mkdir()
    mock_dependencies["asset_repository"].ensure_source_entry.return_value = {
        "file_path": None,
        "folder_path": str(video_dir),
        "duration": 60.0,
        "fps": 30.0,
        "folder_name": "video_gem_fail",
    }

    job_id = "job_gem_fail"
    coordinator.jobs[job_id] = {"status": "queued", "url": "https://youtube.com/watch?v=err12345678", "error": None}
    err = HookDiscoveryQuotaError(model_name="gemini-3.5-flash-lite", raw_error="429 RESOURCE_EXHAUSTED")

    with patch.object(coordinator.hook_discovery_engine, "discover_from_transcript", side_effect=err):
        coordinator.run_full_analysis(job_id, "https://youtube.com/watch?v=err12345678", "id")

    assert (video_dir / "youtube-transcript.json").exists()
    assert coordinator.jobs[job_id]["status"] == "error"
    assert coordinator.jobs[job_id]["error_detail"]["code"] == "quota_exceeded"


def test_end_to_end_pipeline_single_info_fetch_and_folder_continuity_with_real_repo(tmp_path):
    """Fresh ingestion executes 1 metadata extraction, persists metadata/transcript/hooks with 0 source MP4 bytes, and reaches ready."""
    from core.asset_repository import AssetRepository
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder
    from core.youtube_client import MockYouTubeClient

    class CountingMockYouTubeClient(MockYouTubeClient):
        def __init__(self):
            super().__init__(
                mock_info={
                    "title": "End to End Video",
                    "id": "e2e12345678",
                    "channel": "Real Repo Channel",
                    "duration": 90.0,
                },
                mock_transcript=[
                    {"start": 0.0, "duration": 20.0, "text": "Hook sentence one."},
                    {"start": 20.0, "duration": 20.0, "text": "Hook sentence two."},
                ],
            )
            self.info_calls = 0

        def extract_video_id(self, url: str) -> str:
            return "e2e12345678"

        def get_video_info_fast(self, url: str) -> dict:
            self.info_calls += 1
            return super().get_video_info_fast(url)

    yt_client = CountingMockYouTubeClient()
    media_adapter = FakeMediaAdapter()
    media_adapter.default_duration = 90.0
    transcoder = MediaTranscoder(adapter=media_adapter)
    repo = AssetRepository(
        output_dir=str(tmp_path),
        youtube_client=yt_client,
        media_transcoder=transcoder,
        thumbnail_fetcher=lambda _url: b"\xff\xd8\xffcover",
    )
    genai = MockGenAIClient(json.dumps([
        {
            "start": 0.0,
            "end": 35.0,
            "duration_seconds": 35.0,
            "transcript_quote": "Hook sentence one. Hook sentence two.",
            "theme": "E2E Hook",
            "virality_score": 88,
            "virality_reason": "Clear opener",
        }
    ]))
    engine = HookDiscoveryEngine(genai_client=genai, media_transcoder=transcoder)
    store = InMemoryJobStore()
    prompt_repo = MagicMock()
    config_store = MagicMock()
    config_store.get.return_value = None

    coordinator = ClipWorkflowCoordinator(
        job_store=store,
        asset_repository=repo,
        youtube_client=yt_client,
        speech_transcriber=MagicMock(),
        prompt_repository=prompt_repo,
        config_store=config_store,
        hook_discovery_engine=engine,
    )

    url = "https://youtube.com/watch?v=e2e12345678"
    job_id = "job_e2e"
    store.create_job(job_id, {"status": "queued", "url": url, "error": None})

    coordinator.run_full_analysis(job_id, url, "id")

    assert yt_client.info_calls == 1
    assert store[job_id]["status"] == "ready"
    assert store[job_id]["download_percent"] == 0.0
    folder = store[job_id]["video_info"]["folder_name"]
    source_folder = tmp_path / "sources" / folder
    assert (source_folder / "metadata.json").exists()
    assert (source_folder / "thumb.jpg").exists()
    assert (source_folder / "hooks.json").exists()
    assert (source_folder / "youtube-transcript.json").exists()
    assert not (source_folder / "preview.mp4").exists()
    assert not (source_folder / "full.mp4").exists()
    summary = coordinator.get_job_summary(job_id)
    assert summary["video"]["has_local_video"] is False
    assert summary["video"]["asset_url"] is None


def test_run_full_analysis_skips_prefetch_when_source_already_local_full_mp4(mock_dependencies, tmp_path):
    """Forced re-analysis of an existing local full.mp4 settles cleanly at ready without spawning prefetch."""
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    job_id = "job_reanalyze_hd"
    coordinator.jobs[job_id] = {
        "status": "queued",
        "url": "https://youtube.com/watch?v=hd123456789",
        "video_info": None,
        "full_video_path": None,
        "hooks": None,
        "error": None,
    }

    video_dir = tmp_path / "video_hd123456789"
    video_dir.mkdir()
    full_file = video_dir / "full.mp4"
    full_file.write_text("dummy full hd")
    (video_dir / "youtube-transcript.json").write_text(
        json.dumps([{"text": "Hello world", "start": 0.0, "duration": 2.0}]),
        encoding="utf-8",
    )

    mock_dependencies["youtube_client"].extract_video_id.return_value = "hd123456789"
    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "video_id": "hd123456789",
        "file_path": str(full_file),
        "folder_path": str(video_dir),
        "duration": 120.0,
        "fps": 30.0,
        "folder_name": "video_hd123456789",
        "has_local_video": True,
    }

    with patch.object(
        coordinator.hook_discovery_engine,
        "discover_from_transcript",
        return_value=[{"start": 5.0, "end": 25.0, "title": "Mock Hook"}],
    ):
        coordinator.run_full_analysis(
            job_id,
            "https://youtube.com/watch?v=hd123456789",
            "id",
            force_reanalyze=True,
        )

    assert coordinator.jobs[job_id]["status"] == "ready"
    assert coordinator.jobs[job_id]["download_percent"] == 0.0
    summary = coordinator.get_job_summary(job_id)
    assert summary["video"]["has_local_video"] is True
    assert not hasattr(coordinator, "run_source_download")


def test_load_ready_clip_backfills_media_specs_and_seeds_probe_cache(mock_dependencies, tmp_path):
    """load_ready_clip backfills media_specs.json once, keeps ensure_crop_map=True, and hits 0 ffprobe on cold restart."""
    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    clip_dir = clips_dir / "vid_backfill" / "10_25_hook"
    source_dir = sources_dir / "vid_backfill"
    clip_dir.mkdir(parents=True)
    source_dir.mkdir(parents=True)

    clip_video = clip_dir / "video.mp4"
    clip_video.write_bytes(b"ready clip bytes")
    (clip_dir / "transcript.json").write_text(
        json.dumps([{"start": 0.0, "duration": 1.0, "text": "Hello"}]),
        encoding="utf-8",
    )
    (source_dir / "full.mp4").write_bytes(b"source bytes")

    adapter = FakeMediaAdapter()
    adapter.probe_overrides[str(clip_video)] = {
        "streams": [{"codec_type": "video", "width": 1080, "height": 1920, "avg_frame_rate": "60/1"}],
        "format": {"duration": "15.4"},
    }
    transcoder = MediaTranscoder(adapter=adapter)
    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 640}]

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["asset_repository"].transcoder = transcoder
    mock_dependencies["asset_repository"].get_saved_hooks.return_value = []
    mock_dependencies["asset_repository"].get_cached_video_by_folder.return_value = {
        "folder_name": "vid_backfill",
        "video_id": "yt_bf",
        "file_path": str(source_dir / "full.mp4"),
        "fps": 60.0,
        "duration": 120.0,
    }

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
    )

    res = coordinator.load_ready_clip("vid_backfill", "10_25_hook")
    assert res["status"] == "ready"
    assert res["job"]["clip"]["duration"] == 15.4
    assert res["session"]["crop_map"] == [{"time": 0.0, "x": 640}]
    assert (clip_dir / "crop_map.json").exists()
    assert (clip_dir / "media_specs.json").exists()
    assert len([c for c in adapter.calls if c[0] == "ffprobe_info"]) == 1

    # Cold restart coordinator reads media_specs.json with 0 ffprobe calls and seeds its transcoder.probe_cache
    cold_adapter = FakeMediaAdapter()
    cold_transcoder = MediaTranscoder(adapter=cold_adapter)
    mock_dependencies["asset_repository"].transcoder = cold_transcoder
    cold_coordinator = ClipWorkflowCoordinator(
        job_store=InMemoryJobStore(),
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
    )
    cold_res = cold_coordinator.load_ready_clip("vid_backfill", "10_25_hook")
    assert cold_res["job"]["clip"]["duration"] == 15.4
    assert cold_transcoder.probe_video(str(clip_video)).has_audio is False
    assert cold_adapter.calls == []


def test_load_ready_clip_preserves_empty_zero_speech_transcript_and_prunes_corrupt(mock_dependencies, tmp_path):
    """load_ready_clip preserves valid zero-speech transcript.json ([]) as ready while still pruning corrupt files."""
    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    clip_dir = clips_dir / "vid_empty_t" / "0_10_hook"
    source_dir = sources_dir / "vid_empty_t"
    clip_dir.mkdir(parents=True)
    source_dir.mkdir(parents=True)

    (clip_dir / "video.mp4").write_bytes(b"clip")
    transcript_path = clip_dir / "transcript.json"
    transcript_path.write_text("[]", encoding="utf-8")
    (source_dir / "full.mp4").write_bytes(b"source")

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["asset_repository"].transcoder = MediaTranscoder(adapter=FakeMediaAdapter(default_duration=10.0))
    mock_dependencies["asset_repository"].get_saved_hooks.return_value = []
    mock_dependencies["asset_repository"].get_cached_video_by_folder.return_value = {
        "folder_name": "vid_empty_t",
        "video_id": "yt_et",
        "file_path": str(source_dir / "full.mp4"),
        "fps": 30.0,
        "duration": 100.0,
    }

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=MagicMock(analyze_video=MagicMock(return_value=[{"time": 0.0, "x": 960}])),
    )

    mock_bg = MagicMock()
    res = coordinator.load_ready_clip("vid_empty_t", "0_10_hook", background_tasks=mock_bg)
    assert res["status"] == "ready"
    assert res["session"]["transcript"] == []
    assert res["job"]["clip"]["transcript_quote"] == ""
    assert transcript_path.exists()
    mock_bg.add_task.assert_not_called()

    # Corrupt transcript is still pruned and queues background transcription
    transcript_path.write_text("CORRUPT{{{", encoding="utf-8")
    mock_bg_corrupt = MagicMock()
    res_corrupt = coordinator.load_ready_clip("vid_empty_t", "0_10_hook", background_tasks=mock_bg_corrupt)
    assert res_corrupt["status"] == "queued"
    assert not transcript_path.exists()
    mock_bg_corrupt.add_task.assert_called_once()


def test_load_ready_clip_preserves_empty_theme_for_two_part_clip_id(mock_dependencies, tmp_path):
    """load_ready_clip keeps theme='' for 2-part IDs (0_10) so re-transcription does not duplicate the clip folder."""
    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    source_dir = sources_dir / "vid_no_theme"
    clip_dir = clips_dir / "vid_no_theme" / "0_10"
    source_dir.mkdir(parents=True)
    clip_dir.mkdir(parents=True)

    (clip_dir / "video.mp4").write_bytes(b"clip")
    (source_dir / "full.mp4").write_bytes(b"source")

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["asset_repository"].transcoder = MediaTranscoder(
        adapter=FakeMediaAdapter(default_duration=10.0)
    )
    mock_dependencies["asset_repository"].get_saved_hooks.return_value = []
    mock_dependencies["asset_repository"].get_cached_video_by_folder.return_value = {
        "folder_name": "vid_no_theme",
        "video_id": "yt_nt",
        "file_path": str(source_dir / "full.mp4"),
        "fps": 30.0,
        "duration": 60.0,
    }

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=MagicMock(analyze_video=MagicMock(return_value=[{"time": 0.0, "x": 960}])),
    )

    # 1. Missing/empty transcript queues run_local_cut with theme=""
    mock_bg = MagicMock()
    queued_res = coordinator.load_ready_clip("vid_no_theme", "0_10", background_tasks=mock_bg)
    assert queued_res["status"] == "queued"
    assert queued_res["job"]["clip"]["theme"] == ""
    mock_bg.add_task.assert_called_once_with(
        coordinator.run_local_cut,
        queued_res["job_id"],
        0.0,
        10.0,
        "",
        "medium",
    )

    # 2. Valid transcript for 0_10 also keeps theme=""
    (clip_dir / "transcript.json").write_text(
        json.dumps([{"start": 0.0, "duration": 1.0, "text": "Hello"}]),
        encoding="utf-8",
    )
    ready_res = coordinator.load_ready_clip("vid_no_theme", "0_10")
    assert ready_res["status"] == "ready"
    assert ready_res["job"]["clip"]["theme"] == ""


def test_run_full_analysis_early_metadata_three_linear_stages_and_preview_progress(mock_dependencies, tmp_path):
    """Fresh URL runs 3 linear stages (ingestion -> analysis -> previews) with early metadata hydration and extracting_previews telemetry."""
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine

    adapter = FakeMediaAdapter(default_duration=600.0)
    transcoder = MediaTranscoder(adapter=adapter)
    mock_dependencies["asset_repository"].transcoder = transcoder

    engine = HookDiscoveryEngine(
        config_store=mock_dependencies["config_store"],
        genai_client=MockGenAIClient("[]"),
        prompt_repository=mock_dependencies["prompt_repository"],
        media_transcoder=transcoder,
    )
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=engine,
    )

    job_id = "job_telemetry_fresh"
    url = "https://www.youtube.com/watch?v=fresh123456"
    coordinator.jobs.create_job(job_id, {"status": "queued", "url": url})

    mock_dependencies["youtube_client"].extract_video_id.return_value = "fresh123456"
    mock_dependencies["youtube_client"].get_video_info_fast.return_value = {
        "id": "fresh123456",
        "title": "Early Talk",
        "channel": "Design Channel",
        "duration": 600.0,
    }
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Hook setup line.", "start": 0.0, "duration": 25.0}
    ]
    mock_dependencies["asset_repository"].get_cached_video.return_value = None

    video_dir = tmp_path / "video_fresh123456"
    video_dir.mkdir()
    (video_dir / "thumb.jpg").write_bytes(b"\xff\xd8\xffcover")

    early_summary = {}
    recorded_statuses = []
    orig_update_job = coordinator.jobs.update_job

    def spy_update_job(jid, **kwargs):
        if jid == job_id and "status" in kwargs:
            recorded_statuses.append(kwargs["status"])
        return orig_update_job(jid, **kwargs)

    coordinator.jobs.update_job = spy_update_job

    def fake_ensure_source_entry(target_url, prefetched_info=None):
        early_summary.update(coordinator.get_job_summary(job_id))
        return {
            "video_id": "fresh123456",
            "title": "Early Talk",
            "channel": "Design Channel",
            "file_path": None,
            "folder_path": str(video_dir),
            "duration": 600.0,
            "fps": 30.0,
            "folder_name": "video_fresh123456",
            "thumbnail_url": "/assets/sources/video_fresh123456/thumb.jpg",
            "has_local_video": False,
        }

    mock_dependencies["asset_repository"].ensure_source_entry.side_effect = fake_ensure_source_entry

    def fake_discover(*args, on_attempt=None, **kwargs):
        if on_attempt:
            on_attempt(1, 3, "running")
            on_attempt(1, 3, "retrying")
            on_attempt(2, 3, "running")
        return [{"start": 0.0, "end": 25.0, "theme": "Fresh Hook", "transcript_quote": "Hook setup line."}]

    with patch.object(coordinator.hook_discovery_engine, "discover_from_transcript", side_effect=fake_discover):
        coordinator.run_full_analysis(job_id, url, "id", force_reanalyze=False)

    assert early_summary["video"]["title"] == "Early Talk"
    assert early_summary["video"]["channel"] == "Design Channel"
    assert early_summary["video"]["duration"] == 600.0
    assert early_summary["video"]["thumbnail_url"] == "https://img.youtube.com/vi/fresh123456/hqdefault.jpg"

    assert "extracting_previews" in recorded_statuses
    assert recorded_statuses[-1] == "ready"

    final_summary = coordinator.get_job_summary(job_id)
    assert isinstance(final_summary["pipeline_started_at"], float)
    assert [s["id"] for s in final_summary["stages"]] == [
        "ingestion",
        "analysis",
        "previews",
    ]
    final_stages = {s["id"]: s for s in final_summary["stages"]}
    for stage_id in ("ingestion", "analysis", "previews"):
        assert final_stages[stage_id]["status"] == "completed"
        assert final_stages[stage_id]["percent"] == 100.0
        assert final_stages[stage_id]["eta_seconds"] == 0.0
        assert final_stages[stage_id]["parallel_group"] is None
    assert final_stages["analysis"]["attempt"] == 2
    assert final_stages["analysis"]["max_attempts"] == 3
    assert final_stages["previews"]["completed_items"] == 1
    assert final_stages["previews"]["total_items"] == 1


def test_run_full_analysis_propagates_retry_metadata_and_clears_wait_delay(mock_dependencies, tmp_path):
    """ClipWorkflowCoordinator records plain 'Retrying AI analysis' detail, retry trigger history, and clears wait delay once running."""
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine

    adapter = FakeMediaAdapter(default_duration=120.0)
    transcoder = MediaTranscoder(adapter=adapter)
    mock_dependencies["asset_repository"].transcoder = transcoder

    engine = HookDiscoveryEngine(
        config_store=mock_dependencies["config_store"],
        genai_client=MockGenAIClient("[]"),
        prompt_repository=mock_dependencies["prompt_repository"],
        media_transcoder=transcoder,
    )
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=engine,
    )
    job_id = "job-retry-meta"
    url = "https://www.youtube.com/watch?v=retry123456"
    coordinator.jobs.create_job(job_id, {"status": "queued", "url": url})
    video_dir = tmp_path / "video_retry123456"
    video_dir.mkdir(parents=True, exist_ok=True)
    (video_dir / "thumb.jpg").write_bytes(b"\xff\xd8\xffcover")

    mock_dependencies["youtube_client"].extract_video_id.return_value = "retry123456"
    mock_dependencies["youtube_client"].get_video_info_fast.return_value = {
        "id": "retry123456",
        "title": "Retry Talk",
        "channel": "Demo",
        "duration": 120.0,
    }
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"start": 0.0, "duration": 25.0, "text": "Opening hook"}
    ]
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    mock_dependencies["asset_repository"].ensure_source_entry.return_value = {
        "video_id": "retry123456",
        "title": "Retry Talk",
        "channel": "Demo",
        "file_path": None,
        "folder_path": str(video_dir),
        "duration": 120.0,
        "fps": 30.0,
        "folder_name": "video_retry123456",
        "thumbnail_url": "/assets/sources/video_retry123456/thumb.jpg",
        "has_local_video": False,
    }

    snapshots = []

    def fake_discover(*args, on_attempt=None, **kwargs):
        assert on_attempt is not None
        retry_trigger = {
            "attempt": 1,
            "code": "provider_error",
            "summary": "Gemini timed out analyzing transcript",
            "status_code": 504,
        }
        on_attempt(
            1,
            3,
            "running",
            {
                "retry_triggers": [],
                "retry_delay_seconds": None,
                "retry_timeout_capped": False,
                "thinking_level_stepped_down": False,
            },
        )
        on_attempt(
            1,
            2,
            "retrying",
            {
                "retry_triggers": [retry_trigger],
                "retry_delay_seconds": 2.0,
                "retry_timeout_capped": True,
                "thinking_level_stepped_down": True,
            },
        )
        mid_stages = {s["id"]: s for s in coordinator.get_job_summary(job_id)["stages"]}
        snapshots.append(dict(mid_stages["analysis"]))

        on_attempt(
            2,
            2,
            "running",
            {
                "retry_triggers": [retry_trigger],
                "retry_delay_seconds": None,
                "retry_timeout_capped": True,
                "thinking_level_stepped_down": True,
            },
        )
        running_stages = {s["id"]: s for s in coordinator.get_job_summary(job_id)["stages"]}
        snapshots.append(dict(running_stages["analysis"]))
        return [{"start": 0.0, "end": 25.0, "theme": "Retry Hook", "transcript_quote": "Opening hook"}]

    with patch.object(coordinator.hook_discovery_engine, "discover_from_transcript", side_effect=fake_discover):
        coordinator.run_full_analysis(job_id, url, "id", force_reanalyze=False)

    retrying_stage, retry_running_stage = snapshots
    assert retrying_stage["detail"] == "Retrying AI analysis"
    assert retrying_stage["attempt"] == 2
    assert retrying_stage["max_attempts"] == 2
    assert retrying_stage["retry_delay_seconds"] == 2.0
    assert retrying_stage["retry_timeout_capped"] is True
    assert retrying_stage["thinking_level_stepped_down"] is True
    assert retrying_stage["retry_triggers"] == [
        {
            "attempt": 1,
            "code": "provider_error",
            "summary": "Gemini timed out analyzing transcript",
            "status_code": 504,
        }
    ]

    assert retry_running_stage["detail"] == "Retrying AI analysis"
    assert retry_running_stage["retry_delay_seconds"] is None
    assert retry_running_stage["retry_timeout_capped"] is True
    assert retry_running_stage["thinking_level_stepped_down"] is True
    assert len(retry_running_stage["retry_triggers"]) == 1


def test_run_full_analysis_cached_reanalysis_uses_three_stages_and_extracting_previews(mock_dependencies, tmp_path):
    """Cached force re-analysis tracks 3 stages (cache_lookup, analysis, previews) and transitions through extracting_previews."""
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine

    adapter = FakeMediaAdapter(default_duration=120.0)
    transcoder = MediaTranscoder(adapter=adapter)
    mock_dependencies["asset_repository"].transcoder = transcoder

    engine = HookDiscoveryEngine(
        config_store=mock_dependencies["config_store"],
        genai_client=MockGenAIClient("[]"),
        prompt_repository=mock_dependencies["prompt_repository"],
        media_transcoder=transcoder,
    )
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=engine,
    )

    video_dir = tmp_path / "cached_reanalyze_dir"
    video_dir.mkdir()
    video_file = video_dir / "full.mp4"
    video_file.write_text("hd video")
    (video_dir / "youtube-transcript.json").write_text(
        json.dumps([{"text": "Cached line", "start": 0.0, "duration": 20.0}]),
        encoding="utf-8",
    )

    cached_info = {
        "video_id": "reana123456",
        "title": "Cached Episode",
        "channel": "Creator Hub",
        "file_path": str(video_file),
        "duration": 120.0,
        "fps": 30.0,
        "folder_name": "cached_reanalyze_dir",
        "thumbnail_url": "/assets/sources/cached_reanalyze_dir/thumb.jpg",
        "hd_ready": True,
    }
    mock_dependencies["youtube_client"].extract_video_id.return_value = "reana123456"
    mock_dependencies["asset_repository"].get_cached_video.return_value = cached_info
    mock_dependencies["asset_repository"].get_or_create_source.return_value = cached_info

    job_id = "job_reanalyze_3stage"
    coordinator.jobs.create_job(job_id, {"status": "queued", "url": "https://youtube.com/watch?v=reana123456"})

    recorded_statuses = []
    orig_update_job = coordinator.jobs.update_job

    def spy_update_job(jid, **kwargs):
        if jid == job_id and "status" in kwargs:
            recorded_statuses.append(kwargs["status"])
        return orig_update_job(jid, **kwargs)

    coordinator.jobs.update_job = spy_update_job

    with patch.object(
        coordinator.hook_discovery_engine,
        "discover_from_transcript",
        return_value=[{"start": 0.0, "end": 20.0, "theme": "Reanalyzed Hook", "transcript_quote": "Cached line"}],
    ):
        coordinator.run_full_analysis(
            job_id,
            "https://youtube.com/watch?v=reana123456",
            "id",
            force_reanalyze=True,
        )

    assert "extracting_previews" in recorded_statuses
    summary = coordinator.get_job_summary(job_id)
    assert summary["status"] == "ready"
    assert summary["video"]["channel"] == "Creator Hub"
    assert summary["video"]["thumbnail_url"] == "/assets/sources/cached_reanalyze_dir/thumb.jpg"
    assert [s["id"] for s in summary["stages"]] == ["cache_lookup", "analysis", "previews"]
    assert all(s["status"] == "completed" for s in summary["stages"])


def test_replay_cached_analysis_instant_hit_exposes_channel_thumbnail_and_single_stage(mock_dependencies, tmp_path):
    """Instant cache hit exposes channel, thumbnail_url, and one completed cache_lookup stage."""
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )
    video_dir = tmp_path / "cached_instant_dir"
    video_dir.mkdir()
    video_file = video_dir / "full.mp4"
    video_file.write_text("video")
    (video_dir / "thumb_10.jpg").write_bytes(b"jpg")
    (video_dir / "hooks.json").write_text(
        json.dumps([{"start": 10.0, "end": 40.0, "duration": 30.0, "theme": "Saved Hook", "thumbnail_url": "/assets/sources/cached_instant_dir/thumb_10.jpg"}]),
        encoding="utf-8",
    )

    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "video_id": "vid12345678",
        "title": "Instant Cached Video",
        "channel": "Cached Creator",
        "file_path": str(video_file),
        "duration": 180.0,
        "fps": 30.0,
        "folder_name": "cached_instant_dir",
        "thumbnail_url": "/assets/sources/cached_instant_dir/thumb.jpg",
        "asset_url": "/assets/sources/cached_instant_dir/full.mp4",
        "hd_ready": True,
    }

    res = coordinator.replay_cached_analysis("vid12345678", force=False)
    assert res["video"]["channel"] == "Cached Creator"
    assert res["video"]["thumbnail_url"] == "/assets/sources/cached_instant_dir/thumb.jpg"
    assert isinstance(res["pipeline_started_at"], float)
    assert [s["id"] for s in res["stages"]] == ["cache_lookup"]
    assert res["stages"][0]["status"] == "completed"
    assert res["stages"][0]["percent"] == 100.0
    assert res["stages"][0]["is_estimated"] is False

    summary = coordinator.get_job_summary(res["job_id"])
    assert summary["video"]["channel"] == "Cached Creator"
    assert summary["video"]["thumbnail_url"] == "/assets/sources/cached_instant_dir/thumb.jpg"
    assert [s["id"] for s in summary["stages"]] == ["cache_lookup"]
    assert summary["stages"][0]["status"] == "completed"
    assert summary["stages"][0]["percent"] == 100.0
    assert summary["stages"][0]["is_estimated"] is False


def test_run_full_analysis_ignores_unknown_fallback_early_metadata(mock_dependencies, tmp_path):
    """Failed get_video_info_fast returning Unknown/Unknown Channel must not overwrite early placeholder."""
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    job_id = "job_unknown_fallback"
    url = "https://www.youtube.com/watch?v=unkn1234567"
    coordinator.jobs.create_job(job_id, {"status": "queued", "url": url})

    mock_dependencies["youtube_client"].extract_video_id.return_value = "unkn1234567"
    mock_dependencies["youtube_client"].get_video_info_fast.return_value = {
        "title": "Unknown",
        "id": "unkn1234567",
        "channel": "Unknown Channel",
        "duration": None,
    }
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Line one.", "start": 0.0, "duration": 20.0}
    ]
    mock_dependencies["asset_repository"].get_cached_video.return_value = None

    early_video_in_summary = None
    video_dir = tmp_path / "video_unkn"
    video_dir.mkdir()

    def fake_source(target_url, prefetched_info=None):
        nonlocal early_video_in_summary
        early_video_in_summary = coordinator.get_job_summary(job_id).get("video")
        return {
            "file_path": None,
            "folder_path": str(video_dir),
            "duration": 60.0,
            "fps": 30.0,
            "folder_name": "video_unkn",
            "title": "Real Resolved Title",
            "channel": "Real Channel",
        }

    mock_dependencies["asset_repository"].ensure_source_entry.side_effect = fake_source
    with patch.object(
        coordinator.hook_discovery_engine,
        "discover_from_transcript",
        return_value=[{"start": 0.0, "end": 20.0, "theme": "H"}],
    ):
        coordinator.run_full_analysis(job_id, url, "id")

    assert early_video_in_summary is None


def test_estimate_analysis_seconds_scales_by_model_tier_and_video_length():
    """Model-aware ETA estimates stay inside Q10 tier ranges and order from fastest to deepest."""
    expected_bounds = {
        "gemini-3.5-flash-lite": (12.0, 28.0),
        "gemini-3.6-flash": (16.0, 38.0),
        "gemini-helium": (25.0, 65.0),
        "gemini-4-hydrogen": (25.0, 65.0),
        "gemini-3.8-flash": (25.0, 65.0),
        "gemini-4-neon": (30.0, 75.0),
        "gemini-4-carbon": (40.0, 95.0),
    }

    short_estimates = {}
    long_estimates = {}
    for model_id, (lo, hi) in expected_bounds.items():
        short_est = ClipWorkflowCoordinator._estimate_analysis_seconds(duration_seconds=60, model_name=model_id)
        long_est = ClipWorkflowCoordinator._estimate_analysis_seconds(duration_seconds=3600, model_name=model_id)
        default_est = ClipWorkflowCoordinator._estimate_analysis_seconds(model_name=model_id)
        assert lo <= short_est <= hi
        assert lo <= default_est <= hi
        assert lo <= long_est <= hi
        assert short_est == lo
        assert long_est == hi
        short_estimates[model_id] = short_est
        long_estimates[model_id] = long_est

    assert short_estimates["gemini-4-carbon"] > short_estimates["gemini-4-neon"]
    assert short_estimates["gemini-4-neon"] > short_estimates["gemini-helium"]
    assert short_estimates["gemini-helium"] == short_estimates["gemini-4-hydrogen"]
    assert short_estimates["gemini-4-hydrogen"] == short_estimates["gemini-3.8-flash"]
    assert short_estimates["gemini-3.8-flash"] > short_estimates["gemini-3.6-flash"]
    assert short_estimates["gemini-3.6-flash"] > short_estimates["gemini-3.5-flash-lite"]

    # Transcript-length fallback also scales inside tier bounds
    seg_short = [{"text": "w", "start": 0.0, "duration": 1.0}] * 50
    seg_long = [{"text": "w", "start": 0.0, "duration": 1.0}] * 5000
    assert (
        ClipWorkflowCoordinator._estimate_analysis_seconds(transcript_segments=seg_short, model_name="gemini-3.6-flash")
        == 16.0
    )
    assert (
        ClipWorkflowCoordinator._estimate_analysis_seconds(transcript_segments=seg_long, model_name="gemini-3.6-flash")
        == 38.0
    )


def test_run_full_analysis_preflight_failure_skips_gemini_and_marks_only_ingestion_error(mock_dependencies):
    """Zero-byte 1080p format pre-flight failure stops before Gemini and marks only ingestion error."""
    from core.gemini_errors import ErrorDetail
    from core.youtube_errors import YouTubeDownloadError

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    job_id = "job_preflight_fail"
    url = "https://www.youtube.com/watch?v=story123456"
    coordinator.jobs.create_job(job_id, {"status": "queued", "url": url})

    mock_dependencies["youtube_client"].extract_video_id.return_value = "story123456"
    mock_dependencies["youtube_client"].get_video_info_fast.return_value = {
        "id": "story123456",
        "title": "Storyboard Only",
        "channel": "Test Channel",
        "duration": 180.0,
    }
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Caption line.", "start": 0.0, "duration": 15.0}
    ]
    mock_dependencies["asset_repository"].get_cached_video.return_value = None

    preflight_err = YouTubeDownloadError(
        ErrorDetail(
            origin="youtube",
            code="youtube_download_error",
            title="No downloadable video format available",
            message="YouTube did not return a playable video format for this video.",
            hint="Retry later.",
            model=None,
            raw_error="ERROR: Only images are available for download.",
            retryable=True,
        )
    )
    validate_calls = []

    def fake_validate(target_url, quality="1080p"):
        validate_calls.append((target_url, quality))
        raise preflight_err

    mock_dependencies["youtube_client"].validate_download_format.side_effect = fake_validate

    with patch.object(coordinator.hook_discovery_engine, "discover_from_transcript") as discover_mock:
        coordinator.run_full_analysis(job_id, url, "id")

    assert validate_calls == [(url, "1080p")]
    discover_mock.assert_not_called()
    mock_dependencies["asset_repository"].ensure_source_entry.assert_not_called()

    summary = coordinator.get_job_summary(job_id)
    assert summary["status"] == "error"
    assert summary["error_detail"]["origin"] == "youtube"
    assert summary["error_detail"]["code"] == "youtube_download_error"
    stages = {s["id"]: s for s in summary["stages"]}
    assert stages["ingestion"]["status"] == "error"
    assert stages["analysis"]["status"] == "pending"
    assert stages["previews"]["status"] == "pending"


def test_run_full_analysis_preflight_hydrates_early_metadata_when_fast_info_returned_unknown(mock_dependencies, tmp_path):
    """When fast info returns Unknown fallback, 1080p pre-flight metadata hydrates early job info, ensure_source_entry, and ETA."""
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    job_id = "job_preflight_hydrate"
    url = "https://www.youtube.com/watch?v=hydr1234567"
    coordinator.jobs.create_job(job_id, {"status": "queued", "url": url})

    mock_dependencies["youtube_client"].extract_video_id.return_value = "hydr1234567"
    mock_dependencies["youtube_client"].get_video_info_fast.return_value = {
        "title": "Unknown",
        "id": "hydr1234567",
        "channel": "Unknown Channel",
        "duration": None,
    }
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Hook line.", "start": 0.0, "duration": 20.0}
    ]
    validated_info = {
        "id": "hydr1234567",
        "title": "Recovered Preflight Title",
        "channel": "Recovered Channel",
        "duration": 3600.0,
    }
    mock_dependencies["youtube_client"].validate_download_format.return_value = validated_info
    mock_dependencies["asset_repository"].get_cached_video.return_value = None

    video_dir = tmp_path / "video_hydr"
    video_dir.mkdir()

    summary_before_entry = {}
    summary_during_discover = {}
    captured_prefetched = []
    captured_discover_video_info = []

    def fake_ensure(target_url, prefetched_info=None):
        summary_before_entry.update(coordinator.get_job_summary(job_id))
        captured_prefetched.append(prefetched_info)
        return {
            "video_id": "hydr1234567",
            "file_path": None,
            "folder_path": str(video_dir),
            "duration": 3600.0,
            "fps": 30.0,
            "folder_name": "video_hydr",
            "title": "Recovered Preflight Title",
            "channel": "Recovered Channel",
        }

    def fake_discover(segments, video_info=None, options=None, grouped_segments=None, **kwargs):
        summary_during_discover.update(coordinator.get_job_summary(job_id))
        captured_discover_video_info.append(video_info)
        return [{"start": 0.0, "end": 20.0, "theme": "Hydrated Hook"}]

    mock_dependencies["asset_repository"].ensure_source_entry.side_effect = fake_ensure
    with patch.object(coordinator.hook_discovery_engine, "discover_from_transcript", side_effect=fake_discover):
        coordinator.run_full_analysis(job_id, url, "id")

    assert summary_before_entry["video"]["title"] == "Recovered Preflight Title"
    assert summary_before_entry["video"]["channel"] == "Recovered Channel"
    assert summary_before_entry["video"]["duration"] == 3600.0
    assert summary_before_entry["video"]["thumbnail_url"] == "https://img.youtube.com/vi/hydr1234567/hqdefault.jpg"
    discover_stages = {s["id"]: s for s in summary_during_discover["stages"]}
    assert discover_stages["analysis"]["status"] == "active"
    assert discover_stages["analysis"]["estimated_seconds"] == 65.0
    assert captured_prefetched == [validated_info]
    assert captured_discover_video_info == [{"duration": 3600.0}]


def test_run_full_analysis_cached_reanalysis_skips_preflight_validation(mock_dependencies, tmp_path):
    """Cached force re-analysis skips format pre-flight validation and transitions directly to generating_hooks."""
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    video_dir = tmp_path / "cached_reanalyze_skip"
    video_dir.mkdir()
    video_file = video_dir / "full.mp4"
    video_file.write_text("hd video")
    (video_dir / "youtube-transcript.json").write_text(
        json.dumps([{"text": "Cached line.", "start": 0.0, "duration": 20.0}]),
        encoding="utf-8",
    )

    cached_info = {
        "video_id": "skip1234567",
        "title": "Cached Episode",
        "channel": "Creator Hub",
        "file_path": str(video_file),
        "duration": 120.0,
        "fps": 30.0,
        "folder_name": "cached_reanalyze_skip",
        "thumbnail_url": "/assets/sources/cached_reanalyze_skip/thumb.jpg",
        "hd_ready": True,
    }
    mock_dependencies["youtube_client"].extract_video_id.return_value = "skip1234567"
    mock_dependencies["youtube_client"].validate_download_format.side_effect = AssertionError(
        "Pre-flight validation must not run for cached reanalysis"
    )
    mock_dependencies["asset_repository"].get_cached_video.return_value = cached_info
    mock_dependencies["asset_repository"].get_or_create_source.return_value = cached_info

    job_id = "job_reanalyze_skip_preflight"
    url = "https://youtube.com/watch?v=skip1234567"
    coordinator.jobs.create_job(job_id, {"status": "queued", "url": url})

    recorded_statuses = []
    orig_update_job = coordinator.jobs.update_job

    def spy_update_job(jid, **kwargs):
        if jid == job_id and "status" in kwargs:
            recorded_statuses.append(kwargs["status"])
        return orig_update_job(jid, **kwargs)

    coordinator.jobs.update_job = spy_update_job

    with patch.object(
        coordinator.hook_discovery_engine,
        "discover_from_transcript",
        return_value=[{"start": 0.0, "end": 20.0, "theme": "Cached Hook"}],
    ):
        coordinator.run_full_analysis(job_id, url, "id", force_reanalyze=True)

    mock_dependencies["youtube_client"].validate_download_format.assert_not_called()
    assert "downloading_video" not in recorded_statuses
    assert "generating_hooks" in recorded_statuses
    summary = coordinator.get_job_summary(job_id)
    assert summary["status"] == "ready"
    assert [s["id"] for s in summary["stages"]] == ["cache_lookup", "analysis", "previews"]


def _make_real_format_ydl_factory(
    *,
    extract_fn,
    extract_calls=None,
    process_calls=None,
    download_calls=None,
):
    import copy
    import yt_dlp

    class PatchedRealFormatYoutubeDL(yt_dlp.YoutubeDL):
        def __init__(self, opts):
            self._raw_opts = dict(opts)
            super().__init__(opts)

        def extract_info(self, target_url, download=True, process=True, **kwargs):  # type: ignore[override]
            if extract_calls is not None:
                extract_calls.append((self._raw_opts.get("cookiefile"), target_url, download, process))
            return extract_fn(self._raw_opts, target_url, download, process)

        def process_ie_result(self, ie_result, download=True, *args, **kwargs):
            if process_calls is not None:
                process_calls.append((self._raw_opts.get("cookiefile"), download, self._raw_opts.get("format")))
            if not download:
                return super().process_ie_result(ie_result, download=False, *args, **kwargs)
            resolved = super().process_ie_result(copy.deepcopy(ie_result), download=False, *args, **kwargs)
            outtmpl = self._raw_opts.get("outtmpl")
            if isinstance(outtmpl, str) and outtmpl:
                out_path = outtmpl.replace("%(ext)s", "mp4")
                os.makedirs(os.path.dirname(out_path), exist_ok=True)
                with open(out_path, "w", encoding="utf-8") as f:
                    f.write("mock-video")
            return resolved

        def download(self, url_list):
            if download_calls is not None:
                download_calls.append((self._raw_opts.get("cookiefile"), list(url_list)))
            raise AssertionError(f"Unexpected ydl.download fallback for {url_list}")

    return PatchedRealFormatYoutubeDL


def test_run_full_analysis_with_real_youtube_client_stops_before_gemini_on_storyboard_only_formats(tmp_path):
    """Real YouTubeClient pre-flight rejects storyboard-only formats via yt-dlp before Gemini or metadata persistence."""
    from core.asset_repository import AssetRepository
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.youtube_client import YouTubeClient

    url = "https://www.youtube.com/watch?v=realsb12345"
    extract_calls = []
    process_calls = []
    download_calls = []

    def extract_fn(_opts, target_url, _dl, _proc):
        return {
            "id": "realsb12345",
            "title": "Storyboard Only Talk",
            "channel": "Storyboard Channel",
            "duration": 120,
            "webpage_url": target_url,
            "extractor": "youtube",
            "extractor_key": "Youtube",
            "formats": [
                {
                    "format_id": "sb0",
                    "ext": "mhtml",
                    "vcodec": "none",
                    "acodec": "none",
                    "url": "https://example.invalid/sb",
                }
            ],
        }

    fake_ydl_cls = _make_real_format_ydl_factory(
        extract_fn=extract_fn,
        extract_calls=extract_calls,
        process_calls=process_calls,
        download_calls=download_calls,
    )

    yt_client = YouTubeClient()
    transcoder = MediaTranscoder(adapter=FakeMediaAdapter(default_duration=120.0))
    repo = AssetRepository(output_dir=str(tmp_path), youtube_client=yt_client, media_transcoder=transcoder)
    engine = HookDiscoveryEngine(genai_client=MockGenAIClient("[]"), media_transcoder=transcoder)
    store = InMemoryJobStore()
    coordinator = ClipWorkflowCoordinator(
        job_store=store,
        asset_repository=repo,
        youtube_client=yt_client,
        speech_transcriber=MagicMock(),
        prompt_repository=MagicMock(),
        config_store=MagicMock(),
        hook_discovery_engine=engine,
    )

    job_id = "job_real_storyboard"
    store.create_job(job_id, {"status": "queued", "url": url})

    with (
        patch("core.youtube_client._create_youtube_dl", fake_ydl_cls),
        patch.object(
            yt_client,
            "fetch_transcript",
            return_value=[{"text": "Storyboard caption.", "start": 0.0, "duration": 20.0}],
        ),
        patch.object(coordinator.hook_discovery_engine, "discover_from_transcript") as discover_mock,
        patch.object(repo, "ensure_source_entry", wraps=repo.ensure_source_entry) as source_spy,
    ):
        coordinator.run_full_analysis(job_id, url, "id")

    discover_mock.assert_not_called()
    source_spy.assert_not_called()
    assert len(extract_calls) == 1
    assert len(process_calls) == 1
    assert process_calls[0][1] is False
    assert download_calls == []

    summary = coordinator.get_job_summary(job_id)
    assert summary["status"] == "error"
    assert summary["error_detail"]["origin"] == "youtube"
    assert summary["error_detail"]["code"] == "youtube_download_error"
    assert summary["error_detail"]["title"] == "No downloadable video format available"
    stages = {s["id"]: s for s in summary["stages"]}
    assert stages["ingestion"]["status"] == "error"
    assert stages["analysis"]["status"] == "pending"
    assert stages["previews"]["status"] == "pending"


def test_run_full_analysis_with_real_youtube_client_recovers_cookieless_in_preflight_and_writes_zero_mp4s(tmp_path):
    """Real YouTubeClient recovers cookieless in pre-flight, reuses info cache, saves metadata/hooks only, and reaches ready."""
    from core.asset_repository import AssetRepository
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.youtube_client import YouTubeClient

    url = "https://www.youtube.com/watch?v=realck12345"
    cookie_file = tmp_path / "cookies.txt"
    original_cookies = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tstale\n"
    cookie_file.write_text(original_cookies, encoding="utf-8")

    extract_calls = []
    process_calls = []
    download_calls = []

    def extract_fn(opts, target_url, _dl, _proc):
        if opts.get("cookiefile") == str(cookie_file):
            formats = [
                {
                    "format_id": "sb0",
                    "ext": "mhtml",
                    "vcodec": "none",
                    "acodec": "none",
                    "url": "https://example.invalid/sb",
                }
            ]
        else:
            formats = [
                {
                    "format_id": "137",
                    "ext": "mp4",
                    "width": 1920,
                    "height": 1080,
                    "vcodec": "avc1",
                    "acodec": "none",
                    "url": "https://example.invalid/1080p_v",
                },
                {
                    "format_id": "140",
                    "ext": "m4a",
                    "vcodec": "none",
                    "acodec": "mp4a",
                    "url": "https://example.invalid/1080p_a",
                },
            ]
        return {
            "id": "realck12345",
            "title": "Cookieless Recovery Talk",
            "channel": "Recovery Channel",
            "duration": 90,
            "webpage_url": target_url,
            "extractor": "youtube",
            "extractor_key": "Youtube",
            "formats": formats,
        }

    fake_ydl_cls = _make_real_format_ydl_factory(
        extract_fn=extract_fn,
        extract_calls=extract_calls,
        process_calls=process_calls,
        download_calls=download_calls,
    )

    yt_client = YouTubeClient(cookie_path=str(cookie_file))
    transcoder = MediaTranscoder(adapter=FakeMediaAdapter(default_duration=90.0))
    repo = AssetRepository(
        output_dir=str(tmp_path),
        youtube_client=yt_client,
        media_transcoder=transcoder,
        thumbnail_fetcher=lambda _url: b"\xff\xd8\xffcover",
    )
    genai = MockGenAIClient(
        json.dumps(
            [
                {
                    "start": 0.0,
                    "end": 35.0,
                    "duration_seconds": 35.0,
                    "transcript_quote": "Opening line. Second line.",
                    "theme": "Recovery Hook",
                    "virality_score": 90,
                    "virality_reason": "Clear hook",
                }
            ]
        )
    )
    engine = HookDiscoveryEngine(genai_client=genai, media_transcoder=transcoder)
    store = InMemoryJobStore()
    config_store = MagicMock()
    config_store.get.return_value = None
    coordinator = ClipWorkflowCoordinator(
        job_store=store,
        asset_repository=repo,
        youtube_client=yt_client,
        speech_transcriber=MagicMock(),
        prompt_repository=MagicMock(),
        config_store=config_store,
        hook_discovery_engine=engine,
    )

    job_id = "job_real_cookieless"
    store.create_job(job_id, {"status": "queued", "url": url})

    with (
        patch("core.youtube_client._create_youtube_dl", fake_ydl_cls),
        patch.object(
            yt_client,
            "fetch_transcript",
            return_value=[
                {"text": "Opening line.", "start": 0.0, "duration": 20.0},
                {"text": "Second line.", "start": 20.0, "duration": 20.0},
            ],
        ),
    ):
        coordinator.run_full_analysis(job_id, url, "id")

    assert [c[0] for c in extract_calls] == [str(cookie_file), None]
    assert [(c[0], c[1]) for c in process_calls] == [
        (str(cookie_file), False),
        (None, False),
    ]
    assert download_calls == []
    assert cookie_file.read_text(encoding="utf-8") == original_cookies
    assert store[job_id]["status"] == "ready"
    assert store[job_id]["download_percent"] == 0.0
    folder_name = store[job_id]["video_info"]["folder_name"]
    assert not (tmp_path / "sources" / folder_name / "preview.mp4").exists()
    assert not (tmp_path / "sources" / folder_name / "full.mp4").exists()
    assert (tmp_path / "sources" / folder_name / "metadata.json").exists()
    assert (tmp_path / "sources" / folder_name / "hooks.json").exists()


def test_run_local_cut_uses_stream_proxy_loopback_reports_eta_and_deletes_video_cache(mock_dependencies, tmp_path):
    from contextlib import contextmanager
    from core.job_store import JSONFileJobStore
    from core.stream_proxy import LoopbackSession

    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    source_dir = sources_dir / "Cache_vid12345678"
    clips_dir.mkdir()
    source_dir.mkdir(parents=True)

    store = JSONFileJobStore(str(tmp_path / "jobs"))
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["asset_repository"].transcoder = MediaTranscoder(adapter=FakeMediaAdapter())

    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]
    mock_dependencies["speech_transcriber"].transcribe.return_value = [
        {"start": 0.0, "duration": 1.0, "text": "Hello"}
    ]
    mock_dependencies["youtube_client"].resolve_clip_streams.return_value = {
        "video_id": "vid12345678",
        "muxed": False,
        "duration": 60.0,
        "video": {
            "url": "https://rr1.googlevideo.com/v1080",
            "format_id": "137",
            "filesize": 1000,
            "headers": {"User-Agent": "UA"},
        },
        "audio": {
            "url": "https://rr1.googlevideo.com/a140",
            "format_id": "140",
            "filesize": 500,
            "headers": {},
        },
    }

    fake_proxy = MagicMock()
    session_flags = {"all_cached": True}

    @contextmanager
    def fake_loopback(video_id, bundle, *, start_time, end_time, on_miss=None):
        assert video_id == "vid12345678"
        yield LoopbackSession(
            video_url="http://127.0.0.1:45678/tok/video",
            audio_url="http://127.0.0.1:45678/tok/audio",
            all_cached=session_flags["all_cached"],
        )

    fake_proxy.open_loopback_session.side_effect = fake_loopback

    coordinator = ClipWorkflowCoordinator(
        job_store=store,
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
        stream_proxy=fake_proxy,
    )

    seen_urls = []
    orig_create = coordinator.clip_session_store.create_clip_from_streams

    def spy_create(folder_name, video_url, start_time, end_time, **kwargs):
        seen_urls.append((video_url, kwargs.get("audio_url")))
        cb = kwargs.get("progress_callback")
        if cb:
            cb(2.0)   # noisy early sample -> ETA must stay None
            cb(25.0)
        return orig_create(folder_name, video_url, start_time, end_time, **kwargs)

    job_cached = "job_cached_hit"
    store.create_job(job_cached, {
        "status": "ready",
        "url": "https://youtube.com/watch?v=vid12345678",
        "full_video_path": None,
        "video_info": {
            "video_id": "vid12345678",
            "folder_name": "Cache_vid12345678",
            "folder_path": str(source_dir),
            "file_path": None,
            "has_local_video": False,
        },
    })
    with patch.object(coordinator.clip_session_store, "create_clip_from_streams", side_effect=spy_create):
        coordinator.run_local_cut(job_cached, 5.0, 15.0, theme="Cached Hook")

    assert seen_urls == [("http://127.0.0.1:45678/tok/video", "http://127.0.0.1:45678/tok/audio")]
    assert store[job_cached]["fetch_from_cache"] is True
    assert store[job_cached]["fetch_eta_seconds"] is None

    # Uncached fetch suppresses early ETA and emits smoothed ETA once elapsed >= 1.5s & pct >= 5%
    session_flags["all_cached"] = False
    recorded_eta = []
    orig_set_prog = store.set_download_progress

    def spy_prog(jid, pct, **kwargs):
        recorded_eta.append((pct, kwargs.get("eta_seconds"), kwargs.get("from_cache")))
        return orig_set_prog(jid, pct, **kwargs)

    clock_vals = iter([100.0, 100.2, 102.0, 104.0, 105.0, 106.0])
    job_miss = "job_uncached_eta"
    store.create_job(job_miss, {
        "status": "ready",
        "url": "https://youtube.com/watch?v=vid12345678",
        "full_video_path": None,
        "video_info": {
            "video_id": "vid12345678",
            "folder_name": "Cache_vid12345678",
            "folder_path": str(source_dir),
            "file_path": None,
            "has_local_video": False,
        },
    })
    with (
        patch("core.workflow_coordinator.time.monotonic", side_effect=lambda: next(clock_vals, 110.0)),
        patch.object(store, "set_download_progress", side_effect=spy_prog),
        patch.object(coordinator.clip_session_store, "create_clip_from_streams", side_effect=spy_create),
    ):
        coordinator.run_local_cut(job_miss, 20.0, 35.0, theme="Uncached Hook")

    # Early 2% sample suppressed; 25% sample after elapsed >= 1.5s yields positive ETA
    pct_2 = [eta for pct, eta, _fc in recorded_eta if pct == 2.0]
    pct_25 = [eta for pct, eta, _fc in recorded_eta if pct == 25.0]
    assert pct_2 == [None]
    assert len(pct_25) == 1 and pct_25[0] is not None and pct_25[0] > 0.0
    assert store[job_miss]["fetch_from_cache"] is False

    # delete_source_video cleans stream cache for the source video_id
    coordinator.delete_source_video("Cache_vid12345678")
    fake_proxy.delete_video_cache.assert_called_once_with("vid12345678")


def test_provision_clip_deduplicates_inflight_same_job_and_clip(mock_dependencies, tmp_path):
    """Duplicate provision_clip calls for the same active (job_id, clip_id) must not enqueue a second run."""
    clips_dir = tmp_path / "clips"
    clips_dir.mkdir()
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    job_id = "job_dup_guard"
    source_dir = tmp_path / "sources" / "VidDup"
    source_dir.mkdir(parents=True)
    coordinator.jobs[job_id] = {
        "status": "hooks_ready",
        "url": "https://www.youtube.com/watch?v=vid12345678",
        "video_info": {
            "video_id": "vid12345678",
            "folder_name": "VidDup",
            "folder_path": str(source_dir),
            "file_path": None,
            "has_local_video": False,
        },
    }

    bg1 = MagicMock()
    bg2 = MagicMock()
    r1 = coordinator.provision_clip(job_id, 10.0, 25.0, theme="Dup Hook", background_tasks=bg1)
    assert r1["status"] == "fetching"
    assert bg1.add_task.call_count == 1

    # Simulate progress made by first task before duplicate request arrives
    coordinator.jobs.set_download_progress(job_id, 42.0)
    r2 = coordinator.provision_clip(job_id, 10.0, 25.0, theme="Dup Hook", background_tasks=bg2)
    assert r2["status"] == "fetching"
    assert bg2.add_task.call_count == 0
    assert coordinator.jobs[job_id]["download_percent"] == 42.0

    # After the first run finishes (even with an error), retry is allowed again
    coordinator.run_local_cut(job_id, 10.0, 25.0, theme="Dup Hook")
    bg3 = MagicMock()
    r3 = coordinator.provision_clip(job_id, 10.0, 25.0, theme="Dup Hook", background_tasks=bg3)
    assert r3["status"] == "fetching"
    assert bg3.add_task.call_count == 1


def test_storyboard_prefetch_timeout_sets_cancel_event(mock_dependencies, tmp_path):
    """If storyboard prefetch exceeds the grace timeout after Gemini finishes, analysis_cancel_event must be set."""
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.storyboard_extractor import StoryboardExtractor

    started = threading.Event()
    seen_cancel_events = []

    def slow_prefetch(spec, *, max_sheets=12, cancel_event=None):
        seen_cancel_events.append(cancel_event)
        started.set()
        if cancel_event is not None:
            cancel_event.wait(timeout=1.0)
        return {}

    sb_extractor = StoryboardExtractor(fetch_bytes=lambda _u: b"")
    sb_extractor.prefetch_sheets = slow_prefetch
    hook_engine = HookDiscoveryEngine(
        genai_client=MagicMock(),
        storyboard_extractor=sb_extractor,
    )
    hook_engine.discover_from_transcript = lambda *args, **kwargs: [
        {"start": 0.0, "end": 15.0, "theme": "Fast", "transcript_quote": "hi"}
    ]

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=hook_engine,
    )
    job_id = "job_sb_timeout"
    coordinator.jobs[job_id] = {"status": "analyzing"}
    video_info = {
        "video_id": "vid12345678",
        "title": "SB",
        "duration": 60.0,
        "storyboards": [
            {"width": 160, "height": 90, "rows": 2, "columns": 2, "fragments": [{"url": "https://i.ytimg.com/sb/s0.jpg"}]}
        ],
    }

    # Short-circuit Future.result(timeout=...) to raise TimeoutError without waiting 5s
    orig_result = __import__("concurrent.futures").futures.Future.result

    def fast_timeout(self, timeout=None):
        if timeout is not None:
            started.wait(timeout=1.0)
            raise TimeoutError("prefetch timed out")
        return orig_result(self, timeout=timeout)

    with patch("concurrent.futures.Future.result", fast_timeout):
        hooks, sheets = coordinator._run_discovery_stage(
            job_id,
            video_info,
            [{"start": 0.0, "end": 15.0, "text": "hello"}],
            [],
            MagicMock(),
            "gemini-2.5-flash",
            None,
            None,
        )

    assert len(hooks) == 1
    assert sheets == {}
    assert len(seen_cancel_events) == 1
    assert seen_cancel_events[0] is not None and seen_cancel_events[0].is_set()


def test_analyze_url_endpoint_returns_ready_synchronously_on_cache_hit(tmp_path, monkeypatch):
    """POST /api/analyze-url returns status=ready directly when hooks.json exists and force=false, and queues on force=true or missing hooks."""
    from fastapi.testclient import TestClient
    import main

    source_dir = tmp_path / "sources" / "unpaginated_vid"
    source_dir.mkdir(parents=True)
    hooks_file = source_dir / "hooks.json"
    hooks_file.write_text(
        json.dumps([
            {
                "start": 10.0,
                "end": 35.0,
                "duration": 25.0,
                "theme": "Unpaginated Hook",
                "thumbnail_url": "/assets/sources/unpaginated_vid/thumb_10.jpg",
            }
        ]),
        encoding="utf-8",
    )
    _write_test_jpeg(source_dir / "thumb_10.jpg", 1280, 720)

    cached_entry = {
        "video_id": "abc12345678",
        "title": "Unpaginated Cached Video",
        "channel": "Channel One",
        "duration": 180.0,
        "file_path": None,
        "folder_path": str(source_dir),
        "folder_name": "unpaginated_vid",
        "has_local_video": False,
        "fps": 30.0,
        "asset_url": None,
        "thumbnail_url": "/assets/sources/unpaginated_vid/thumb.jpg",
    }

    queued_calls = []

    def fake_run_full_analysis(*args, **kwargs):
        queued_calls.append((args, kwargs))

    monkeypatch.setattr(main.workflow_coordinator.asset_repository, "get_cached_video", lambda _url: cached_entry)
    monkeypatch.setattr(main.workflow_coordinator, "run_full_analysis", fake_run_full_analysis)
    monkeypatch.setattr(main.workflow_coordinator.hook_discovery_engine, "ensure_api_key_ready", lambda **_kw: None)

    client = TestClient(main.app)
    payload = {"url": "https://youtube.com/watch?v=abc12345678", "language": "id"}

    res = client.post("/api/analyze-url", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ready"
    assert body["cached"] is True
    assert body["folder_name"] == "unpaginated_vid"
    assert body["video"]["title"] == "Unpaginated Cached Video"
    assert body["hooks"][0]["theme"] == "Unpaginated Hook"
    assert queued_calls == []

    # force=true bypasses cache and queues background analysis
    res_force = client.post("/api/analyze-url?force=true", json=payload)
    assert res_force.status_code == 200
    assert res_force.json()["status"] == "queued"
    assert len(queued_calls) == 1

    # missing hooks.json also queues background analysis with cache_lookup as Stage 1
    hooks_file.unlink()
    res_missing = client.post("/api/analyze-url", json=payload)
    assert res_missing.status_code == 200
    missing_body = res_missing.json()
    assert missing_body["status"] == "queued"
    assert missing_body["cached"] is True
    assert [s["id"] for s in missing_body["stages"]] == ["cache_lookup", "analysis", "previews"]
    assert len(queued_calls) == 2


def test_run_full_analysis_marks_ready_with_storyboard_then_upgrades_to_720p(mock_dependencies, tmp_path):
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.storyboard_extractor import StoryboardExtractor

    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    source_dir = sources_dir / "Preview_vid"
    clips_dir.mkdir()
    source_dir.mkdir(parents=True)

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    upgrade_gate = threading.Event()

    def write_720p(args):
        assert upgrade_gate.wait(timeout=3.0)
        _write_test_jpeg(args[-1], 1280, 720)

    adapter = FakeMediaAdapter(ffmpeg_side_effect=write_720p)
    adapter.simulate_output_creation = False
    transcoder = MediaTranscoder(adapter=adapter)
    mock_dependencies["asset_repository"].transcoder = transcoder

    class FakeStoryboardExtractor(StoryboardExtractor):
        def extract_frames(self, storyboards, requests, **kwargs):
            out = {}
            for _ts, path in requests:
                _write_test_jpeg(path, 320, 180)
                out[path] = True
            return out

    engine = HookDiscoveryEngine(
        genai_client=MockGenAIClient("[]"),
        media_transcoder=transcoder,
        storyboard_extractor=FakeStoryboardExtractor(),
    )

    video_info = {
        "video_id": "prev1234567",
        "folder_path": str(source_dir),
        "folder_name": "Preview_vid",
        "file_path": None,
        "duration": 120.0,
        "width": 1920,
        "height": 1080,
        "thumbnail_url": "/assets/sources/Preview_vid/thumb.jpg",
        "storyboards": [{"width": 320, "height": 180, "rows": 1, "columns": 1, "fps": 1.0, "fragments": []}],
    }
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    mock_dependencies["asset_repository"].ensure_source_entry.return_value = video_info
    mock_dependencies["youtube_client"].extract_video_id.return_value = "prev1234567"
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"start": 0.0, "duration": 50.0, "text": "Hello world"}
    ]
    mock_dependencies["youtube_client"].resolve_thumbnail_stream.return_value = {
        "video_id": "prev1234567",
        "video": {
            "url": "https://rr1.googlevideo.com/v720",
            "headers": {"User-Agent": "TestUA"},
            "width": 1280,
            "height": 720,
        },
        "audio": None,
        "muxed": False,
    }

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=engine,
    )

    job_id = "job_prog_thumb"
    coordinator.jobs.create_job(job_id, {
        "status": "queued",
        "url": "https://youtube.com/watch?v=prev1234567",
        "video_info": None,
        "hooks": None,
    })

    raw_hooks = [{"start": 10.0, "end": 40.0, "theme": "Progressive Hook", "transcript_quote": "Hello world"}]
    with patch.object(engine, "discover_from_transcript", return_value=raw_hooks):
        coordinator.run_full_analysis(job_id, "https://youtube.com/watch?v=prev1234567", "en")

    try:
        immediate = coordinator.get_job_summary(job_id)
        assert immediate["status"] == "ready"
        assert immediate["thumbnail_upgrade_pending"] is True
        assert immediate["hooks"][0]["thumbnail_url"] == "/assets/sources/Preview_vid/thumb_10.jpg"
    finally:
        upgrade_gate.set()

    deadline = time.monotonic() + 3.0
    final_summary = coordinator.get_job_summary(job_id)
    while final_summary.get("thumbnail_upgrade_pending") and time.monotonic() < deadline:
        time.sleep(0.02)
        final_summary = coordinator.get_job_summary(job_id)

    assert final_summary["thumbnail_upgrade_pending"] is False
    upgraded_url = final_summary["hooks"][0]["thumbnail_url"]
    assert upgraded_url.startswith("/assets/sources/Preview_vid/thumb_10.jpg?v=")
    reloaded = engine.load_cached_hooks(video_info)
    assert reloaded is not None
    assert reloaded[0]["thumbnail_url"] == upgraded_url


def test_background_hd_upgrade_persists_job_json_once_and_streams_live_updates(mock_dependencies, tmp_path):
    """Per-hook 720p thumbnail upgrades stay live in memory and persist job.json once at completion."""
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.job_store import JSONFileJobStore

    jobs_dir = tmp_path / "jobs"
    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    source_dir = sources_dir / "Batch_vid"
    clips_dir.mkdir()
    source_dir.mkdir(parents=True)

    hooks = [
        {"start": 10.0, "end": 25.0, "theme": "Hook 1", "thumbnail_url": "/assets/sources/Batch_vid/thumb_10.jpg"},
        {"start": 30.0, "end": 45.0, "theme": "Hook 2", "thumbnail_url": "/assets/sources/Batch_vid/thumb_30.jpg"},
        {"start": 50.0, "end": 65.0, "theme": "Hook 3", "thumbnail_url": "/assets/sources/Batch_vid/thumb_50.jpg"},
    ]
    for h in hooks:
        _write_test_jpeg(source_dir / f"thumb_{int(h['start'])}.jpg", 320, 180)
    (source_dir / "hooks.json").write_text(json.dumps(hooks), encoding="utf-8")

    def write_720p(args):
        _write_test_jpeg(args[-1], 1280, 720)

    adapter = FakeMediaAdapter(ffmpeg_side_effect=write_720p)
    adapter.simulate_output_creation = False
    transcoder = MediaTranscoder(adapter=adapter)
    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["asset_repository"].transcoder = transcoder
    mock_dependencies["youtube_client"].resolve_thumbnail_stream.return_value = {
        "video_id": "bat12345678",
        "video": {
            "url": "https://rr1.googlevideo.com/v720",
            "headers": {"User-Agent": "TestUA"},
            "width": 1280,
            "height": 720,
        },
        "audio": None,
        "muxed": False,
    }

    store = JSONFileJobStore(str(jobs_dir))
    engine = HookDiscoveryEngine(genai_client=MockGenAIClient("[]"), media_transcoder=transcoder)
    coordinator = ClipWorkflowCoordinator(
        job_store=store,
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=engine,
    )

    video_info = {
        "video_id": "bat12345678",
        "folder_path": str(source_dir),
        "folder_name": "Batch_vid",
        "file_path": None,
        "duration": 120.0,
        "width": 1920,
        "height": 1080,
    }
    job_id = "job_batch_thumb"
    store.create_job(job_id, {
        "status": "ready",
        "url": "https://youtube.com/watch?v=bat12345678",
        "video_info": video_info,
        "hooks": hooks,
        "thumbnail_upgrade_pending": True,
    })

    persist_calls = []
    mid_observations = []
    orig_persist = store._persist_job
    orig_upgrade = engine.upgrade_hook_thumbnails

    def counting_persist(jid, data):
        persist_calls.append(jid)
        return orig_persist(jid, data)

    def wrapped_upgrade(*args, on_hook_upgraded=None, **kwargs):
        def spy_hook_upgraded(span, versioned_url):
            if on_hook_upgraded is not None:
                on_hook_upgraded(span, versioned_url)
            summary = coordinator.get_job_summary(job_id)
            mid_observations.append((
                span,
                versioned_url,
                summary["thumbnail_upgrade_pending"],
                list(persist_calls),
                [h["thumbnail_url"] for h in summary["hooks"]],
            ))

        return orig_upgrade(*args, on_hook_upgraded=spy_hook_upgraded, **kwargs)

    with (
        patch.object(store, "_persist_job", side_effect=counting_persist),
        patch.object(engine, "upgrade_hook_thumbnails", side_effect=wrapped_upgrade),
    ):
        coordinator._backfill_cached_hook_thumbnails(
            job_id,
            video_info,
            hooks,
            run_missing_backfill=False,
            run_hd_upgrade=True,
            video_key="bat12345678",
            resolved_url="https://youtube.com/watch?v=bat12345678",
        )

    assert len(mid_observations) == 3
    for _span, versioned_url, pending, writes_so_far, live_urls in mid_observations:
        assert pending is True
        assert writes_so_far == []
        assert versioned_url in live_urls

    assert persist_calls == [job_id]

    reloaded_store = JSONFileJobStore(str(jobs_dir))
    persisted_job = reloaded_store.get_job(job_id)
    assert persisted_job is not None
    assert persisted_job["thumbnail_upgrade_pending"] is False
    assert all("?v=" in h["thumbnail_url"] for h in persisted_job["hooks"])

    persisted_hooks = engine.load_cached_hooks(video_info)
    assert persisted_hooks is not None
    assert [h["thumbnail_url"] for h in persisted_hooks] == [h["thumbnail_url"] for h in persisted_job["hooks"]]


def test_find_ready_clip_hook_spans_scans_only_target_source_folder(mock_dependencies, tmp_path):
    """_find_ready_clip_hook_spans uses list_clips_for_source and never scans sibling source folders."""
    from core.clip_session_store import ClipSessionStore

    clips_dir = tmp_path / "clips"
    target_clip_dir = clips_dir / "Target_vid12345678" / "10_25_Target"
    sibling_clip_dir = clips_dir / "Sibling_other123456" / "10_25_Sibling"
    target_clip_dir.mkdir(parents=True)
    sibling_clip_dir.mkdir(parents=True)
    (target_clip_dir / "video.mp4").write_bytes(b"clip")
    _write_test_jpeg(target_clip_dir / "thumbnail.jpg", 1280, 720)
    (sibling_clip_dir / "video.mp4").write_bytes(b"clip")
    _write_test_jpeg(sibling_clip_dir / "thumbnail.jpg", 1280, 720)

    store = ClipSessionStore(
        clips_dir=str(clips_dir),
        output_dir=str(tmp_path),
        media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter()),
    )
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        clip_session_store=store,
    )

    scanned_paths = []
    real_scandir = os.scandir

    def spy_scandir(path="."):
        scanned_paths.append(os.path.realpath(str(path)))
        return real_scandir(path)

    hooks = [
        {"start": 10.0, "end": 25.0, "theme": "Target"},
        {"start": 40.0, "end": 55.0, "theme": "Unrendered"},
    ]
    with (
        patch.object(store, "list_all_clips", side_effect=AssertionError("must not call list_all_clips")),
        patch("core.clip_session_store.os.scandir", side_effect=spy_scandir),
    ):
        spans = coordinator._find_ready_clip_hook_spans("Target_vid12345678", hooks)

    assert spans == {(10.0, 25.0)}
    assert scanned_paths == [os.path.realpath(str(clips_dir / "Target_vid12345678"))]


def test_replay_cached_analysis_upgrades_low_res_skips_hd_and_ready_clips(mock_dependencies, tmp_path):
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine

    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    source_dir = sources_dir / "Cached_vid"
    clip_dir = clips_dir / "Cached_vid" / "48_80_Rendered_Hook"
    poster_only_dir = clips_dir / "Cached_vid" / "138_170_Legacy_Poster"
    source_dir.mkdir(parents=True)
    clip_dir.mkdir(parents=True)
    poster_only_dir.mkdir(parents=True)

    _write_test_jpeg(source_dir / "thumb_10.jpg", 320, 180)
    _write_test_jpeg(source_dir / "thumb_50.jpg", 320, 180)
    _write_test_jpeg(source_dir / "thumb_90.jpg", 1280, 720)
    _write_test_jpeg(source_dir / "thumb_140.jpg", 320, 180)
    (clip_dir / "video.mp4").write_bytes(b"clip")
    _write_test_jpeg(clip_dir / "thumbnail.jpg", 1920, 1080)
    (poster_only_dir / "video.mp4").write_bytes(b"clip")
    _write_test_jpeg(poster_only_dir / "poster.jpg", 640, 360)

    hooks = [
        {"start": 10.0, "end": 40.0, "theme": "NeedsUpgrade", "thumbnail_url": "/assets/sources/Cached_vid/thumb_10.jpg"},
        {"start": 50.0, "end": 80.0, "theme": "Rendered Hook", "thumbnail_url": "/assets/sources/Cached_vid/thumb_50.jpg"},
        {"start": 90.0, "end": 120.0, "theme": "AlreadyHD", "thumbnail_url": "/assets/sources/Cached_vid/thumb_90.jpg"},
        {"start": 140.0, "end": 170.0, "theme": "LegacyPosterOnly", "thumbnail_url": "/assets/sources/Cached_vid/thumb_140.jpg"},
    ]
    (source_dir / "hooks.json").write_text(json.dumps(hooks), encoding="utf-8")

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    extracted_paths = []

    def write_720p(args):
        extracted_paths.append(args[-1])
        _write_test_jpeg(args[-1], 1280, 720)

    adapter = FakeMediaAdapter(ffmpeg_side_effect=write_720p)
    adapter.simulate_output_creation = False
    transcoder = MediaTranscoder(adapter=adapter)
    mock_dependencies["asset_repository"].transcoder = transcoder

    cached = {
        "video_id": "cach1234567",
        "folder_path": str(source_dir),
        "folder_name": "Cached_vid",
        "file_path": None,
        "duration": 200.0,
        "width": 1920,
        "height": 1080,
    }
    mock_dependencies["asset_repository"].get_cached_video.return_value = cached
    mock_dependencies["youtube_client"].resolve_thumbnail_stream.return_value = {
        "video_id": "cach1234567",
        "video": {"url": "https://rr1.googlevideo.com/v720", "headers": {}, "width": 1280, "height": 720},
        "audio": None,
        "muxed": False,
    }

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=HookDiscoveryEngine(genai_client=MockGenAIClient("[]"), media_transcoder=transcoder),
    )

    ready_resp = coordinator.replay_cached_analysis("cach1234567")
    assert ready_resp["thumbnail_upgrade_pending"] is True

    job_id = ready_resp["job_id"]
    deadline = time.monotonic() + 3.0
    summary = coordinator.get_job_summary(job_id)
    while summary.get("thumbnail_upgrade_pending") and time.monotonic() < deadline:
        time.sleep(0.02)
        summary = coordinator.get_job_summary(job_id)

    assert summary["thumbnail_upgrade_pending"] is False
    assert summary["hooks"][0]["thumbnail_url"].startswith("/assets/sources/Cached_vid/thumb_10.jpg?v=")
    assert summary["hooks"][1]["thumbnail_url"] == "/assets/sources/Cached_vid/thumb_50.jpg"
    assert summary["hooks"][2]["thumbnail_url"] == "/assets/sources/Cached_vid/thumb_90.jpg"
    assert summary["hooks"][3]["thumbnail_url"].startswith("/assets/sources/Cached_vid/thumb_140.jpg?v=")
    extracted_names = sorted(os.path.basename(p) for p in extracted_paths)
    assert len(extracted_names) == 2
    assert all("thumb_50" not in n and "thumb_90" not in n for n in extracted_names)


def test_replay_cached_analysis_session_loop_guard_prevents_retry_after_failure(mock_dependencies, tmp_path):
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine

    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    source_dir = sources_dir / "Guard_vid"
    clips_dir.mkdir()
    source_dir.mkdir(parents=True)
    _write_test_jpeg(source_dir / "thumb_10.jpg", 320, 180)
    hooks = [{"start": 10.0, "end": 40.0, "theme": "RetryOnce", "thumbnail_url": "/assets/sources/Guard_vid/thumb_10.jpg"}]
    (source_dir / "hooks.json").write_text(json.dumps(hooks), encoding="utf-8")

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].source_dir = str(sources_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)

    adapter = FakeMediaAdapter(ffmpeg_side_effect=lambda _args: (_ for _ in ()).throw(RuntimeError("network error")))
    adapter.simulate_output_creation = False
    transcoder = MediaTranscoder(adapter=adapter)
    mock_dependencies["asset_repository"].transcoder = transcoder

    cached = {
        "video_id": "gard1234567",
        "folder_path": str(source_dir),
        "folder_name": "Guard_vid",
        "file_path": None,
        "duration": 120.0,
        "width": 1920,
        "height": 1080,
    }
    mock_dependencies["asset_repository"].get_cached_video.return_value = cached
    mock_dependencies["youtube_client"].resolve_thumbnail_stream.return_value = {
        "video_id": "gard1234567",
        "video": {"url": "https://rr1.googlevideo.com/v720", "headers": {}, "width": 1280, "height": 720},
        "audio": None,
        "muxed": False,
    }

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=HookDiscoveryEngine(genai_client=MockGenAIClient("[]"), media_transcoder=transcoder),
    )

    first_resp = coordinator.replay_cached_analysis("gard1234567")
    assert first_resp["thumbnail_upgrade_pending"] is True

    deadline = time.monotonic() + 3.0
    first_summary = coordinator.get_job_summary(first_resp["job_id"])
    while first_summary.get("thumbnail_upgrade_pending") and time.monotonic() < deadline:
        time.sleep(0.02)
        first_summary = coordinator.get_job_summary(first_resp["job_id"])

    assert first_summary["thumbnail_upgrade_pending"] is False
    assert mock_dependencies["youtube_client"].resolve_thumbnail_stream.call_count == 1

    # Second cached load in the same session must not retry
    second_resp = coordinator.replay_cached_analysis("gard1234567")
    assert second_resp["thumbnail_upgrade_pending"] is False
    assert mock_dependencies["youtube_client"].resolve_thumbnail_stream.call_count == 1


def test_run_full_analysis_cached_reanalysis_backfills_zero_duration_from_youtube_metadata(mock_dependencies, tmp_path):
    source_dir = tmp_path / "sources" / "cached_zero"
    source_dir.mkdir(parents=True)
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    job_id = "job_cached_zero_backfill"
    url = "https://youtube.com/watch?v=zero1234567"
    coordinator.jobs[job_id] = {
        "status": "queued",
        "url": url,
        "video_info": None,
        "full_video_path": None,
        "hooks": None,
        "error": None,
    }

    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "video_id": "zero1234567",
        "has_local_video": False,
        "file_path": None,
        "folder_path": str(source_dir),
        "folder_name": "cached_zero",
        "duration": 0.0,
        "width": 0,
        "height": 0,
        "fps": 30.0,
        "storyboards": [],
    }
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Hello world from cached video.", "start": 0.0, "duration": 60.0}
    ]
    mock_dependencies["youtube_client"].get_video_metadata.return_value = {
        "duration": 3832.917,
        "width": 1920,
        "height": 1080,
        "fps": 24.0,
        "storyboards": [],
    }

    with patch.object(
        coordinator.hook_discovery_engine,
        "discover_from_transcript",
        return_value=[{"start": 10.0, "end": 50.0, "theme": "Test Hook", "virality_score": 90}],
    ):
        coordinator.run_full_analysis(job_id, url, "id", force_reanalyze=True)

    job = coordinator.jobs[job_id]
    assert job["status"] == "ready"
    assert job["video_info"]["duration"] == 3832.917
    assert job["video_info"]["width"] == 1920
    assert job["video_info"]["height"] == 1080
    assert job["video_info"]["fps"] == 24.0
    assert len(job["hooks"]) == 1
    mock_dependencies["asset_repository"].ensure_source_entry.assert_not_called()


def test_run_full_analysis_cached_reanalysis_succeeds_even_when_youtube_metadata_fails(mock_dependencies, tmp_path):
    source_dir = tmp_path / "sources" / "cached_zero_fail"
    source_dir.mkdir(parents=True)
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    job_id = "job_cached_zero_meta_fail"
    url = "https://youtube.com/watch?v=zero7654321"
    coordinator.jobs[job_id] = {
        "status": "queued",
        "url": url,
        "video_info": None,
        "full_video_path": None,
        "hooks": None,
        "error": None,
    }

    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "video_id": "zero7654321",
        "has_local_video": False,
        "file_path": None,
        "folder_path": str(source_dir),
        "folder_name": "cached_zero_fail",
        "duration": 0.0,
        "width": 0,
        "height": 0,
        "fps": 30.0,
        "storyboards": [],
    }
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Hello world from cached video.", "start": 0.0, "duration": 60.0}
    ]
    mock_dependencies["youtube_client"].get_video_metadata.side_effect = RuntimeError("network error")

    with patch.object(
        coordinator.hook_discovery_engine,
        "discover_from_transcript",
        return_value=[{"start": 10.0, "end": 50.0, "theme": "Test Hook", "virality_score": 90}],
    ):
        coordinator.run_full_analysis(job_id, url, "id", force_reanalyze=True)

    job = coordinator.jobs[job_id]
    assert job["status"] == "ready"
    assert len(job["hooks"]) == 1
    mock_dependencies["asset_repository"].ensure_source_entry.assert_not_called()


def test_run_full_analysis_marks_video_analyzed_only_when_saving_non_empty_hooks(mock_dependencies, tmp_path):
    """Only runs that save non-empty hooks mark last_analyzed_at; Load Hooks and empty runs do not."""
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    folder_name = "Test_Analyzed_ana12345678"
    source_dir = tmp_path / folder_name
    source_dir.mkdir()
    video_info = {
        "video_id": "ana12345678",
        "title": "Test Analyzed",
        "file_path": None,
        "folder_path": str(source_dir),
        "folder_name": folder_name,
        "duration": 120.0,
        "fps": 30.0,
        "has_local_video": False,
    }

    url = "https://youtube.com/watch?v=ana12345678"
    mock_dependencies["youtube_client"].extract_video_id.return_value = "ana12345678"
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"text": "Hello world segment", "start": 0.0, "duration": 40.0}
    ]
    mock_dependencies["config_store"].get.return_value = "fake-gemini-key"
    mock_dependencies["asset_repository"].get_cached_video.return_value = video_info

    # 1. Load Hooks cache hit (force_reanalyze=False with existing hooks) must NOT call mark_video_analyzed
    cached_hooks = [{"start": 0.0, "end": 30.0, "title": "Cached Hook"}]
    coordinator.jobs.create_job("job_cache_hit", {"status": "queued", "url": url})
    with patch.object(coordinator.hook_discovery_engine, "load_cached_hooks", return_value=cached_hooks):
        coordinator.run_full_analysis("job_cache_hit", url, "en", force_reanalyze=False)
    assert coordinator.jobs["job_cache_hit"]["status"] == "ready"
    mock_dependencies["asset_repository"].mark_video_analyzed.assert_not_called()

    # 2. Missing-hooks fallback (force_reanalyze=False, load_cached_hooks returns None) MUST call mark_video_analyzed
    discovered = [{"start": 5.0, "end": 40.0, "theme": "Fresh Hook", "virality_score": 88}]
    coordinator.jobs.create_job("job_missing_hooks", {"status": "queued", "url": url})
    with (
        patch.object(coordinator.hook_discovery_engine, "load_cached_hooks", return_value=None),
        patch.object(coordinator.hook_discovery_engine, "discover_from_transcript", return_value=discovered),
        patch.object(coordinator.hook_discovery_engine, "sanitize_and_prepare_hooks", return_value=discovered),
    ):
        coordinator.run_full_analysis("job_missing_hooks", url, "en", force_reanalyze=False)
    assert coordinator.jobs["job_missing_hooks"]["status"] == "ready"
    assert (source_dir / "hooks.json").exists()
    mock_dependencies["asset_repository"].mark_video_analyzed.assert_called_once_with(folder_name)

    # 3. Reanalysis saving non-empty hooks MUST call mark_video_analyzed again
    mock_dependencies["asset_repository"].mark_video_analyzed.reset_mock()
    coordinator.jobs.create_job("job_reanalyze", {"status": "queued", "url": url})
    with (
        patch.object(coordinator.hook_discovery_engine, "discover_from_transcript", return_value=discovered),
        patch.object(coordinator.hook_discovery_engine, "sanitize_and_prepare_hooks", return_value=discovered),
    ):
        coordinator.run_full_analysis("job_reanalyze", url, "en", force_reanalyze=True)
    assert coordinator.jobs["job_reanalyze"]["status"] == "ready"
    mock_dependencies["asset_repository"].mark_video_analyzed.assert_called_once_with(folder_name)

    # 4. Initial analysis (no cached video) saving non-empty hooks MUST call mark_video_analyzed
    mock_dependencies["asset_repository"].mark_video_analyzed.reset_mock()
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    mock_dependencies["asset_repository"].ensure_source_entry.return_value = video_info
    coordinator.jobs.create_job("job_initial", {"status": "queued", "url": url})
    with (
        patch.object(coordinator.hook_discovery_engine, "discover_from_transcript", return_value=discovered),
        patch.object(coordinator.hook_discovery_engine, "sanitize_and_prepare_hooks", return_value=discovered),
    ):
        coordinator.run_full_analysis("job_initial", url, "en", force_reanalyze=False)
    assert coordinator.jobs["job_initial"]["status"] == "ready"
    mock_dependencies["asset_repository"].mark_video_analyzed.assert_called_once_with(folder_name)

    # 5. Empty hooks run MUST NOT call mark_video_analyzed
    mock_dependencies["asset_repository"].mark_video_analyzed.reset_mock()
    mock_dependencies["asset_repository"].get_cached_video.return_value = video_info
    coordinator.jobs.create_job("job_empty", {"status": "queued", "url": url})
    with (
        patch.object(coordinator.hook_discovery_engine, "discover_from_transcript", return_value=[]),
        patch.object(coordinator.hook_discovery_engine, "sanitize_and_prepare_hooks", return_value=[]),
    ):
        coordinator.run_full_analysis("job_empty", url, "en", force_reanalyze=True)
    assert coordinator.jobs["job_empty"]["status"] == "error"
    mock_dependencies["asset_repository"].mark_video_analyzed.assert_not_called()

    # 6. Disk write failure saving hooks.json MUST NOT call mark_video_analyzed (even when prior hooks.json exists)
    mock_dependencies["asset_repository"].mark_video_analyzed.reset_mock()
    coordinator.jobs.create_job("job_write_fail", {"status": "queued", "url": url})
    with (
        patch.object(coordinator.hook_discovery_engine, "discover_from_transcript", return_value=discovered),
        patch.object(coordinator.hook_discovery_engine, "sanitize_and_prepare_hooks", return_value=discovered),
        patch("core.hook_discovery_engine.os.replace", side_effect=OSError("disk full")),
    ):
        coordinator.run_full_analysis("job_write_fail", url, "en", force_reanalyze=True)
    assert coordinator.jobs["job_write_fail"]["status"] == "ready"
    mock_dependencies["asset_repository"].mark_video_analyzed.assert_not_called()


def test_find_ready_clip_hook_spans_uses_strict_exact_cut_bounds(mock_dependencies, tmp_path):
    """_find_ready_clip_hook_spans matches exact 2s/0s derived cut bounds and rejects fuzzy drift or overlap."""
    from core.clip_session_store import ClipSessionStore

    clips_dir = tmp_path / "clips"
    folder = "Strict_vid12345678"
    for cid in [
        "48_80_Buffered_Exact",   # matches 50.0..80.0 (2s buffer)
        "8_26_Fractional_Exact",  # matches 10.4..25.3 (floor(8.4)=8, ceil(25.3)=26)
        "100_125_Legacy_Zero",    # matches 100.0..125.0 (legacy 0s buffer)
        "141_160_One_Sec_Drift",  # must NOT match 142.0..160.0 (1s start drift vs 140/142)
        "202_220_Overlap_Only",   # must NOT match 200.0..220.0 (90% overlap)
    ]:
        cdir = clips_dir / folder / cid
        cdir.mkdir(parents=True)
        (cdir / "video.mp4").write_bytes(b"clip")
        _write_test_jpeg(cdir / "thumbnail.jpg", 1280, 720)

    store = ClipSessionStore(
        clips_dir=str(clips_dir),
        output_dir=str(tmp_path),
        media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter()),
    )
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        clip_session_store=store,
    )

    hooks = [
        {"start": 50.0, "end": 80.0, "theme": "Buffered"},
        {"start": 10.4, "end": 25.3, "theme": "Fractional"},
        {"start": 100.0, "end": 125.0, "theme": "LegacyZero"},
        {"start": 142.0, "end": 160.0, "theme": "Drift"},
        {"start": 200.0, "end": 220.0, "theme": "Overlap"},
    ]
    spans = coordinator._find_ready_clip_hook_spans(folder, hooks)
    assert spans == {(50.0, 80.0), (10.4, 25.3), (100.0, 125.0)}


def test_replay_cached_analysis_preserves_short_edited_hook_and_matches_ready_clip(mock_dependencies, tmp_path):
    """replay_cached_analysis keeps creator-trimmed <15s hooks intact and _find_ready_clip_hook_spans matches 11s and 2s clips."""
    from core.clip_session_store import ClipSessionStore

    clips_dir = tmp_path / "clips"
    sources_dir = tmp_path / "sources"
    folder = "Edited_vid12345678"
    source_dir = sources_dir / folder
    source_dir.mkdir(parents=True)
    for cid in ["2618_2629_Debat_26_Jam", "2618_2620_Very_Short"]:
        cdir = clips_dir / folder / cid
        cdir.mkdir(parents=True)
        (cdir / "video.mp4").write_bytes(b"clip")
        _write_test_jpeg(cdir / "thumbnail.jpg", 1280, 720)

    hooks_data = [
        {
            "start": 2620.0,
            "end": 2629.0,
            "duration": 9.0,
            "originalStart": 2574.25,
            "originalEnd": 2705.6,
            "theme": "Debat 26 Jam",
        },
        {
            "start": 2620.0,
            "end": 2620.0,
            "duration": 0.0,
            "originalStart": 2610.0,
            "originalEnd": 2640.0,
            "theme": "Very Short",
        },
    ]
    (source_dir / "hooks.json").write_text(json.dumps(hooks_data), encoding="utf-8")

    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "video_id": "vid12345678",
        "title": "Edited Test Video",
        "duration": 3600.0,
        "file_path": None,
        "folder_path": str(source_dir),
        "folder_name": folder,
        "hd_ready": True,
        "fps": 30.0,
    }
    store = ClipSessionStore(
        clips_dir=str(clips_dir),
        output_dir=str(tmp_path),
        media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter()),
    )
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        clip_session_store=store,
    )

    res = coordinator.replay_cached_analysis(video_id="vid12345678", force=False)
    assert res["status"] == "ready"
    by_theme = {h["theme"]: h for h in res["hooks"]}
    assert by_theme["Debat 26 Jam"]["start"] == 2620.0
    assert by_theme["Debat 26 Jam"]["end"] == 2629.0
    assert by_theme["Very Short"]["start"] == 2620.0
    assert by_theme["Very Short"]["end"] == 2620.0

    spans = coordinator._find_ready_clip_hook_spans(folder, res["hooks"])
    assert spans == {(2620.0, 2629.0), (2620.0, 2620.0)}


def test_recut_ready_clip_replaces_atomically_after_success_and_preserves_active_job(mock_dependencies, tmp_path):
    """Replacing a Ready Clip updates hooks/saved_hooks, starts fresh, deletes old clip only after success, and keeps active job_id."""
    import hashlib
    from core.asset_repository import AssetRepository
    from core.clip_session_store import ClipSessionStore

    folder = "Recut_vid12345678"
    old_clip_id = "8_25_Main_Hook"
    new_clip_id = "10_28_Main_Hook"
    sources_dir = tmp_path / "sources" / folder
    clips_dir = tmp_path / "clips"
    sources_dir.mkdir(parents=True)
    old_clip_dir = clips_dir / folder / old_clip_id
    old_clip_dir.mkdir(parents=True)

    full_mp4 = sources_dir / "full.mp4"
    full_mp4.write_bytes(b"full-video")
    hooks_path = sources_dir / "hooks.json"
    saved_path = sources_dir / "saved_hooks.json"
    hooks_path.write_text(json.dumps([{"start": 10.0, "end": 25.0, "duration": 15.0, "theme": "Main Hook"}]), encoding="utf-8")
    saved_path.write_text(json.dumps([{"_id": "s-1", "start": 10.0, "end": 25.0, "duration": 15.0, "theme": "Main Hook"}]), encoding="utf-8")

    (old_clip_dir / "video.mp4").write_bytes(b"old-clip")
    (old_clip_dir / "transcript.json").write_text(json.dumps([{"start": 0.0, "duration": 1.0, "text": "Old"}]), encoding="utf-8")
    (old_clip_dir / "style_settings.json").write_text(json.dumps({"fontSize": 99}), encoding="utf-8")
    (old_clip_dir / "cover_config.json").write_text(json.dumps({"enabled": True, "textOverlays": [{"id": "t1"}]}), encoding="utf-8")

    store = ClipSessionStore(
        clips_dir=str(clips_dir),
        output_dir=str(tmp_path),
        media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter()),
    )
    repo = AssetRepository(output_dir=str(tmp_path), youtube_client=mock_dependencies["youtube_client"])
    job_id = hashlib.md5(f"{folder}_{old_clip_id}".encode("utf-8")).hexdigest()[:8]
    mock_dependencies["job_store"].create_job(job_id, {
        "status": "ready",
        "full_video_path": str(full_mp4),
        "video_info": {"video_id": "vid12345678", "folder_name": folder, "folder_path": str(sources_dir), "file_path": str(full_mp4), "fps": 30.0},
    })
    mock_dependencies["speech_transcriber"].transcribe.return_value = [{"start": 0.0, "duration": 1.0, "text": "New"}]

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=repo,
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        clip_session_store=store,
    )

    bounds_update = {
        "previous_start": 10.0,
        "previous_end": 25.0,
        "start": 12.0,
        "end": 28.0,
        "original_start": 10.0,
        "original_end": 25.0,
        "hook_id": "s-1",
    }
    coordinator.run_local_cut(
        job_id,
        10.0,
        28.0,
        theme="Main Hook",
        replace_clip_id=old_clip_id,
        hook_bounds_update=bounds_update,
    )

    assert not old_clip_dir.exists()
    new_clip_dir = clips_dir / folder / new_clip_id
    assert new_clip_dir.exists()
    new_style = json.loads((new_clip_dir / "style_settings.json").read_text(encoding="utf-8"))
    assert new_style.get("fontSize") != 99
    if (new_clip_dir / "cover_config.json").exists():
        new_cover = json.loads((new_clip_dir / "cover_config.json").read_text(encoding="utf-8"))
        assert new_cover.get("enabled") is not True
        assert not new_cover.get("textOverlays")

    hooks_saved = json.loads(hooks_path.read_text(encoding="utf-8"))
    saved_saved = json.loads(saved_path.read_text(encoding="utf-8"))
    assert hooks_saved[0]["start"] == 12.0
    assert hooks_saved[0]["end"] == 28.0
    assert hooks_saved[0]["originalStart"] == 10.0
    assert hooks_saved[0]["originalEnd"] == 25.0
    assert saved_saved[0]["start"] == 12.0
    assert saved_saved[0]["end"] == 28.0
    assert saved_saved[0]["originalStart"] == 10.0
    assert saved_saved[0]["originalEnd"] == 25.0

    # Active job_id MUST survive even though its id matched md5(f"{folder}_{old_clip_id}")[:8]
    summary = coordinator.get_job_summary(job_id)
    assert summary["status"] == "ready"
    assert summary["replaced_clip_id"] == old_clip_id
    assert summary["saved_hooks"][0]["start"] == 12.0
    assert summary["hooks"][0]["start"] == 12.0


def test_recut_ready_clip_preserves_old_clip_and_hooks_on_failure_and_cancellation(mock_dependencies, tmp_path):
    """If extraction or crop fails or job is cancelled, old Ready Clip and persisted hook bounds remain untouched."""
    from core.asset_repository import AssetRepository
    from core.clip_session_store import ClipSessionStore

    folder = "FailRecut_vid123456"
    old_clip_id = "8_25_Main_Hook"
    sources_dir = tmp_path / "sources" / folder
    clips_dir = tmp_path / "clips"
    sources_dir.mkdir(parents=True)
    old_clip_dir = clips_dir / folder / old_clip_id
    old_clip_dir.mkdir(parents=True)
    full_mp4 = sources_dir / "full.mp4"
    full_mp4.write_bytes(b"full-video")
    original_hooks = [{"start": 10.0, "end": 25.0, "theme": "Main Hook"}]
    (sources_dir / "hooks.json").write_text(json.dumps(original_hooks), encoding="utf-8")
    (old_clip_dir / "video.mp4").write_bytes(b"old-clip")

    store = ClipSessionStore(
        clips_dir=str(clips_dir),
        output_dir=str(tmp_path),
        media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter()),
    )
    repo = AssetRepository(output_dir=str(tmp_path), youtube_client=mock_dependencies["youtube_client"])
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=repo,
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        clip_session_store=store,
    )

    bounds_update = {
        "previous_start": 10.0,
        "previous_end": 25.0,
        "start": 12.0,
        "end": 28.0,
        "original_start": 10.0,
        "original_end": 25.0,
    }

    # Case 1: cut returns None / failure
    mock_dependencies["job_store"].create_job("job-fail", {
        "status": "cutting",
        "full_video_path": str(full_mp4),
        "video_info": {"video_id": "vid123456", "folder_name": folder, "folder_path": str(sources_dir), "file_path": str(full_mp4), "fps": 30.0},
    })
    with patch.object(store, "create_clip", return_value=None):
        coordinator.run_local_cut("job-fail", 10.0, 28.0, theme="Main Hook", replace_clip_id=old_clip_id, hook_bounds_update=bounds_update)
    assert mock_dependencies["job_store"].get_job("job-fail")["status"] == "error"
    assert old_clip_dir.exists()
    assert json.loads((sources_dir / "hooks.json").read_text(encoding="utf-8")) == original_hooks

    # Case 2: crop map fails after cut
    mock_dependencies["job_store"].create_job("job-crop-fail", {
        "status": "cutting",
        "full_video_path": str(full_mp4),
        "video_info": {"video_id": "vid123456", "folder_name": folder, "folder_path": str(sources_dir), "file_path": str(full_mp4), "fps": 30.0},
    })
    with patch.object(store, "ensure_crop_map", side_effect=RuntimeError("crop boom")):
        coordinator.run_local_cut("job-crop-fail", 10.0, 28.0, theme="Main Hook", replace_clip_id=old_clip_id, hook_bounds_update=bounds_update)
    assert mock_dependencies["job_store"].get_job("job-crop-fail")["status"] == "error"
    assert old_clip_dir.exists()
    assert json.loads((sources_dir / "hooks.json").read_text(encoding="utf-8")) == original_hooks

    # Case 3: cancelled before finalization
    mock_dependencies["job_store"].create_job("job-cancel", {
        "status": "cancelled",
        "full_video_path": str(full_mp4),
        "video_info": {"video_id": "vid123456", "folder_name": folder, "folder_path": str(sources_dir), "file_path": str(full_mp4), "fps": 30.0},
    })
    coordinator.run_local_cut("job-cancel", 10.0, 28.0, theme="Main Hook", replace_clip_id=old_clip_id, hook_bounds_update=bounds_update)
    assert old_clip_dir.exists()
    assert json.loads((sources_dir / "hooks.json").read_text(encoding="utf-8")) == original_hooks


def test_provision_clip_disk_hit_finalizes_replacement_and_rejects_bad_replace_id(mock_dependencies, tmp_path):
    """provision_clip disk hit persists bounds and deletes replace_clip_id; traversal replace_clip_id raises ValueError."""
    from core.asset_repository import AssetRepository
    from core.clip_session_store import ClipSessionStore

    folder = "DiskHit_vid123456"
    old_clip_id = "8_25_Main_Hook"
    target_clip_id = "10_28_Main_Hook"
    sources_dir = tmp_path / "sources" / folder
    clips_dir = tmp_path / "clips"
    sources_dir.mkdir(parents=True)
    old_dir = clips_dir / folder / old_clip_id
    target_dir = clips_dir / folder / target_clip_id
    old_dir.mkdir(parents=True)
    target_dir.mkdir(parents=True)

    (sources_dir / "hooks.json").write_text(json.dumps([{"start": 10.0, "end": 25.0, "theme": "Main Hook"}]), encoding="utf-8")
    (old_dir / "video.mp4").write_bytes(b"old")
    (target_dir / "video.mp4").write_bytes(b"target")
    (target_dir / "transcript.json").write_text(json.dumps([{"start": 0.0, "duration": 1.0, "text": "Hi"}]), encoding="utf-8")

    store = ClipSessionStore(
        clips_dir=str(clips_dir),
        output_dir=str(tmp_path),
        media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter()),
    )
    repo = AssetRepository(output_dir=str(tmp_path), youtube_client=mock_dependencies["youtube_client"])
    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=repo,
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        clip_session_store=store,
    )
    mock_dependencies["job_store"].create_job("job-hit", {
        "status": "ready",
        "video_info": {"video_id": "vid123456", "folder_name": folder, "folder_path": str(sources_dir), "fps": 30.0},
    })

    for bad_id in ("../evil", "a/b", "a\\b", ".."):
        with pytest.raises(ValueError):
            coordinator.provision_clip("job-hit", 10.0, 28.0, theme="Main Hook", replace_clip_id=bad_id)

    bounds_update = {
        "previous_start": 10.0,
        "previous_end": 25.0,
        "start": 12.0,
        "end": 28.0,
        "original_start": 10.0,
        "original_end": 25.0,
    }
    resp = coordinator.provision_clip(
        "job-hit",
        10.0,
        28.0,
        theme="Main Hook",
        replace_clip_id=old_clip_id,
        hook_bounds_update=bounds_update,
    )
    assert resp["status"] == "ready"
    assert not old_dir.exists()
    assert target_dir.exists()
    hooks_saved = json.loads((sources_dir / "hooks.json").read_text(encoding="utf-8"))
    assert hooks_saved[0]["start"] == 12.0
    assert hooks_saved[0]["end"] == 28.0
    assert hooks_saved[0]["originalStart"] == 10.0
    summary = coordinator.get_job_summary("job-hit")
    assert summary["replaced_clip_id"] == old_clip_id


def test_gaming_stage1_captionless_discovery_persists_signals_reuses_cache_and_keeps_podcast_strict(tmp_path):
    from core.asset_repository import AssetRepository
    from core.audio_signal_analyzer import FakeAudioSignalAnalyzer
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.preview_stream_cache import PreviewStreamCache
    from core.youtube_client import MockYouTubeClient

    video_id = "gamstg12345"
    url = f"https://youtube.com/watch?v={video_id}"
    heatmap = [
        {"start_time": 0.0, "end_time": 10.0, "value": 0.2},
        {"start_time": 10.0, "end_time": 20.0, "value": 0.25},
        {"start_time": 20.0, "end_time": 30.0, "value": 0.2},
        {"start_time": 30.0, "end_time": 45.0, "value": 0.96},
    ]
    chapters = [{"start_time": 28.0, "end_time": 60.0, "title": "Final Clutch"}]
    peaks = [
        {
            "time": 36.0,
            "start": 34.0,
            "end": 39.0,
            "score": 0.94,
            "energy": 0.92,
            "onset": 0.85,
            "silence_to_spike": 0.88,
            "kind": "silence_to_spike",
        }
    ]

    yt_calls = {"fetch_transcript": 0}

    class CountingMockYouTube(MockYouTubeClient):
        def fetch_transcript(self, video_id: str) -> list:
            yt_calls["fetch_transcript"] += 1
            return []

    yt = CountingMockYouTube(
        mock_info={
            "id": video_id,
            "title": "Silent Clutch VOD",
            "channel": "AceStreamer",
            "duration": 120.0,
            "width": 1920,
            "height": 1080,
            "fps": 60.0,
            "heatmap": heatmap,
            "chapters": chapters,
        },
        mock_transcript=[],
        mock_low_bitrate_audio_bytes=b"low-bitrate-audio-64k",
    )
    stream_cache = PreviewStreamCache(cache_dir=str(tmp_path / "stream_cache"))
    analyzer = FakeAudioSignalAnalyzer(peaks=peaks)
    transcoder = MediaTranscoder(adapter=FakeMediaAdapter())
    repo = AssetRepository(output_dir=str(tmp_path), youtube_client=yt, media_transcoder=transcoder)
    jobs = InMemoryJobStore()
    mock_ai = MockGenAIClient(
        json.dumps([
            {
                "theme": "Big Silence-to-Spike Play",
                "start_id": 0,
                "end_id": 0,
                "virality_score": 95,
                "virality_reason": "Massive audio eruption during Most Replayed segment.",
            }
        ])
    )
    hook_engine = HookDiscoveryEngine(
        config_store={"GEMINI_API_KEY": "fake-key"},
        genai_client=mock_ai,
        media_transcoder=transcoder,
    )
    coordinator = ClipWorkflowCoordinator(
        job_store=jobs,
        asset_repository=repo,
        youtube_client=yt,
        speech_transcriber=MagicMock(),
        prompt_repository=MagicMock(),
        config_store={"GEMINI_API_KEY": "fake-key"},
        hook_discovery_engine=hook_engine,
        preview_stream_cache=stream_cache,
        audio_signal_analyzer=analyzer,
    )

    # 1. Initial captionless Gaming analysis downloads ONLY <=64kbps audio, persists signals, produces badges
    jobs.create_job("gam-1", {"status": "queued", "url": url})
    coordinator.run_full_analysis(
        "gam-1",
        url,
        "auto",
        force_reanalyze=False,
        preset_id="gaming_all",
        min_duration=5,
        max_duration=60,
        content_mode="gaming",
    )
    summary = coordinator.get_job_summary("gam-1")
    assert summary["status"] == "ready"
    assert summary["video"]["has_heatmap"] is True
    assert summary["video"]["chapters"] == chapters
    assert summary["video"]["content_mode"] == "gaming"
    assert len(summary["hooks"]) == 1
    assert summary["hooks"][0]["transcript_quote"] == ""
    assert summary["hooks"][0]["signal_badges"] == ["audio_peak", "most_replayed", "chapter"]
    assert yt.downloaded_urls == []
    assert yt.downloaded_audio_urls == [(url, 64)]
    assert len(analyzer.calls) == 1
    cached_audio = stream_cache.get_analysis_audio_path(video_id)
    assert cached_audio is not None
    assert open(cached_audio, "rb").read() == b"low-bitrate-audio-64k"

    folder_name = summary["folder_name"]
    persisted = repo.load_discovery_signals(folder_name)
    assert persisted is not None
    assert persisted["content_mode"] == "gaming"
    assert persisted["audio_analyzed"] is True
    assert persisted["transcript_checked"] is True
    assert len(persisted["audio_peaks"]) == 1
    assert persisted["heatmap"] == heatmap
    assert persisted["chapters"] == chapters

    # 2. Reanalyze with persisted discovery_signals.json: 0 downloads, 0 analyzer calls, 0 transcript fetches
    yt.downloaded_audio_urls.clear()
    analyzer.calls.clear()
    yt_calls["fetch_transcript"] = 0
    jobs.create_job("gam-2", {"status": "queued", "url": url})
    coordinator.run_full_analysis(
        "gam-2",
        url,
        "auto",
        force_reanalyze=True,
        preset_id="gaming_clutch",
        min_duration=5,
        max_duration=60,
        content_mode="gaming",
    )
    summary2 = coordinator.get_job_summary("gam-2")
    assert summary2["status"] == "ready"
    assert yt.downloaded_urls == []
    assert yt.downloaded_audio_urls == []
    assert analyzer.calls == []
    assert yt_calls["fetch_transcript"] == 0

    # 3. Delete discovery_signals.json while cached low-bitrate audio stays: reuses cached audio without re-download
    signals_path = tmp_path / "sources" / folder_name / "discovery_signals.json"
    signals_path.unlink()
    jobs.create_job("gam-3", {"status": "queued", "url": url})
    coordinator.run_full_analysis(
        "gam-3",
        url,
        "auto",
        force_reanalyze=True,
        preset_id="gaming_all",
        min_duration=5,
        max_duration=60,
        content_mode="gaming",
    )
    summary3 = coordinator.get_job_summary("gam-3")
    assert summary3["status"] == "ready"
    assert yt.downloaded_audio_urls == []
    assert len(analyzer.calls) == 1
    assert analyzer.calls[0][0] == cached_audio
    assert repo.load_discovery_signals(folder_name) is not None

    # 4. Podcast / Talk mode with missing captions STILL fails cleanly without downloading audio
    pod_url = "https://youtube.com/watch?v=podnocap123"
    yt.downloaded_audio_urls.clear()
    analyzer.calls.clear()
    jobs.create_job("pod-1", {"status": "queued", "url": pod_url})
    coordinator.run_full_analysis(
        "pod-1",
        pod_url,
        "auto",
        force_reanalyze=False,
        content_mode="podcast",
    )
    pod_summary = coordinator.get_job_summary("pod-1")
    assert pod_summary["status"] == "error"
    assert "No transcript found" in (pod_summary["error"] or "")
    assert yt.downloaded_audio_urls == []
    assert analyzer.calls == []

    # 5. Cached replay also surfaces chapters on video payload
    replay = coordinator.replay_cached_analysis(video_id, force=False)
    assert replay["video"]["chapters"] == chapters


def test_gaming_audio_fetch_forwards_cancel_event_and_leaves_cancelled_job_status(tmp_path):
    from core.asset_repository import AssetRepository
    from core.audio_signal_analyzer import FakeAudioSignalAnalyzer
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.preview_stream_cache import PreviewStreamCache
    from core.youtube_client import MockYouTubeClient
    from core.youtube_errors import YouTubeDownloadCancelledError

    video_id = "canc1234567"
    url = f"https://youtube.com/watch?v={video_id}"
    jobs = InMemoryJobStore()
    seen = {"cancel_event": None, "progress_called": False}

    class CancellingYouTube(MockYouTubeClient):
        def download_low_bitrate_audio(
            self,
            url: str,
            target_dir: str,
            *,
            max_abr_kbps: int = 64,
            progress_callback=None,
            cancel_event=None,
        ):
            seen["cancel_event"] = cancel_event
            if progress_callback is not None:
                jobs.update_job("gam-cancel", status="cancelled")
                progress_callback(40.0)
                seen["progress_called"] = True
            if cancel_event is not None and cancel_event.is_set():
                raise YouTubeDownloadCancelledError("Cancelled mid-audio fetch")
            return None

    yt = CancellingYouTube(
        mock_info={
            "id": video_id,
            "title": "Cancel VOD",
            "channel": "Streamer",
            "duration": 120.0,
            "width": 1920,
            "height": 1080,
            "fps": 60.0,
        },
        mock_transcript=[],
    )
    transcoder = MediaTranscoder(adapter=FakeMediaAdapter())
    repo = AssetRepository(output_dir=str(tmp_path), youtube_client=yt, media_transcoder=transcoder)
    analyzer = FakeAudioSignalAnalyzer(peaks=[])
    coordinator = ClipWorkflowCoordinator(
        job_store=jobs,
        asset_repository=repo,
        youtube_client=yt,
        speech_transcriber=MagicMock(),
        prompt_repository=MagicMock(),
        config_store={"GEMINI_API_KEY": "fake-key"},
        hook_discovery_engine=HookDiscoveryEngine(
            config_store={"GEMINI_API_KEY": "fake-key"},
            media_transcoder=transcoder,
        ),
        preview_stream_cache=PreviewStreamCache(cache_dir=str(tmp_path / "stream_cache")),
        audio_signal_analyzer=analyzer,
    )
    jobs.create_job("gam-cancel", {"status": "queued", "url": url})
    coordinator.run_full_analysis(
        "gam-cancel",
        url,
        "auto",
        force_reanalyze=False,
        preset_id="gaming_all",
        min_duration=5,
        max_duration=60,
        content_mode="gaming",
    )
    assert seen["cancel_event"] is not None
    assert seen["progress_called"] is True
    cancelled_job = jobs.get_job("gam-cancel")
    assert cancelled_job is not None
    assert cancelled_job["status"] == "cancelled"
    assert analyzer.calls == []


def test_gaming_stage2_multimodal_peeks_use_cached_audio_and_storyboards_across_initial_and_reanalyze(tmp_path):
    import io
    from PIL import Image
    from core.asset_repository import AssetRepository
    from core.audio_signal_analyzer import FakeAudioSignalAnalyzer
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.preview_stream_cache import PreviewStreamCache
    from core.storyboard_extractor import StoryboardExtractor
    from core.youtube_client import MockYouTubeClient

    buf = io.BytesIO()
    Image.new("RGB", (160, 90), (20, 140, 220)).save(buf, format="JPEG", quality=90)
    sheet_bytes = buf.getvalue()
    storyboards = [
        {
            "format_id": "sb0",
            "width": 80,
            "height": 45,
            "rows": 2,
            "columns": 2,
            "fps": 0.05,
            "fragments": [{"url": "https://sb.invalid/coord_sb.jpg", "duration": 120.0}],
        }
    ]
    video_id = "gammm123456"
    url = f"https://youtube.com/watch?v={video_id}"
    peaks = [
        {
            "time": 36.0,
            "start": 34.0,
            "end": 39.0,
            "score": 0.95,
            "energy": 0.95,
            "onset": 0.9,
            "silence_to_spike": 0.88,
            "kind": "silence_to_spike",
        }
    ]
    yt = MockYouTubeClient(
        mock_info={
            "id": video_id,
            "title": "Captionless MM VOD",
            "channel": "StreamerMM",
            "duration": 120.0,
            "width": 1920,
            "height": 1080,
            "fps": 60.0,
            "storyboards": storyboards,
        },
        mock_transcript=[],
        mock_low_bitrate_audio_bytes=b"cached-64k-audio",
    )
    stream_cache = PreviewStreamCache(cache_dir=str(tmp_path / "stream_cache"))
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)
    repo = AssetRepository(output_dir=str(tmp_path), youtube_client=yt, media_transcoder=transcoder)
    jobs = InMemoryJobStore()
    mock_ai = MockGenAIClient(
        json.dumps([
            {
                "theme": "MM Verified Clutch",
                "start_id": 0,
                "end_id": 0,
                "virality_score": 96,
                "virality_reason": "Audio spike and storyboard confirm clutch play.",
            }
        ])
    )
    sb_fetch_calls = []

    def counting_sb_fetch(target_url: str) -> bytes:
        sb_fetch_calls.append(target_url)
        return sheet_bytes

    sb_extractor = StoryboardExtractor(fetch_bytes=counting_sb_fetch)
    engine = HookDiscoveryEngine(
        config_store={"GEMINI_API_KEY": "fake-key"},
        genai_client=mock_ai,
        media_transcoder=transcoder,
        storyboard_extractor=sb_extractor,
    )
    coordinator = ClipWorkflowCoordinator(
        job_store=jobs,
        asset_repository=repo,
        youtube_client=yt,
        speech_transcriber=MagicMock(),
        prompt_repository=MagicMock(),
        config_store={"GEMINI_API_KEY": "fake-key"},
        hook_discovery_engine=engine,
        preview_stream_cache=stream_cache,
        audio_signal_analyzer=FakeAudioSignalAnalyzer(peaks=peaks),
    )

    # 1. Initial captionless gaming analysis attaches both audio/wav and image/jpeg inline parts
    jobs.create_job("gam-mm-1", {"status": "queued", "url": url})
    coordinator.run_full_analysis(
        "gam-mm-1",
        url,
        "auto",
        force_reanalyze=False,
        preset_id="gaming_all",
        min_duration=5,
        max_duration=60,
        content_mode="gaming",
    )
    assert coordinator.get_job_summary("gam-mm-1")["status"] == "ready"
    assert mock_ai.last_content_parts is not None
    assert {p.mime_type for p in mock_ai.last_content_parts if p.mime_type} == {"audio/wav", "image/jpeg"}
    assert yt.downloaded_audio_urls == [(url, 64)]
    assert sb_fetch_calls == ["https://sb.invalid/coord_sb.jpg"]

    # 2. Reanalyze reuses cached analysis audio with 0 re-downloads and still sends multimodal peeks
    yt.downloaded_audio_urls.clear()
    jobs.create_job("gam-mm-2", {"status": "queued", "url": url})
    coordinator.run_full_analysis(
        "gam-mm-2",
        url,
        "auto",
        force_reanalyze=True,
        preset_id="gaming_clutch",
        min_duration=5,
        max_duration=60,
        content_mode="gaming",
    )
    assert coordinator.get_job_summary("gam-mm-2")["status"] == "ready"
    assert yt.downloaded_audio_urls == []
    assert len(mock_ai.calls) == 2
    reanalyze_parts = mock_ai.calls[1]["content_parts"]
    assert reanalyze_parts is not None
    assert {p.mime_type for p in reanalyze_parts if p.mime_type} == {"audio/wav", "image/jpeg"}

    # 3. Podcast / Talk run still sends text-only (content_parts=None) and runs 0 FFmpeg snippet calls
    pod_id = "podmm123456"
    pod_url = f"https://youtube.com/watch?v={pod_id}"
    pod_yt = MockYouTubeClient(
        mock_info={
            "id": pod_id,
            "title": "Podcast Episode",
            "channel": "Host",
            "duration": 120.0,
            "width": 1920,
            "height": 1080,
            "fps": 30.0,
            "storyboards": storyboards,
        },
        mock_transcript=[{"start": 0.0, "duration": 40.0, "text": "Long spoken podcast story with full captions."}],
    )
    pod_adapter = FakeMediaAdapter()
    pod_transcoder = MediaTranscoder(adapter=pod_adapter)
    pod_repo = AssetRepository(output_dir=str(tmp_path / "pod"), youtube_client=pod_yt, media_transcoder=pod_transcoder)
    pod_ai = MockGenAIClient(
        json.dumps([{"theme": "Podcast Hook", "start_id": 0, "end_id": 0, "virality_score": 88, "virality_reason": "Clear story."}])
    )
    pod_coord = ClipWorkflowCoordinator(
        job_store=jobs,
        asset_repository=pod_repo,
        youtube_client=pod_yt,
        speech_transcriber=MagicMock(),
        prompt_repository=MagicMock(),
        config_store={"GEMINI_API_KEY": "fake-key"},
        hook_discovery_engine=HookDiscoveryEngine(
            config_store={"GEMINI_API_KEY": "fake-key"},
            genai_client=pod_ai,
            media_transcoder=pod_transcoder,
            storyboard_extractor=sb_extractor,
        ),
        preview_stream_cache=stream_cache,
    )
    jobs.create_job("pod-mm-1", {"status": "queued", "url": pod_url})
    pod_coord.run_full_analysis("pod-mm-1", pod_url, "auto", content_mode="podcast")
    assert pod_coord.get_job_summary("pod-mm-1")["status"] == "ready"
    assert pod_ai.last_content_parts is None
    assert [c for c in pod_adapter.calls if c[0] == "run_ffmpeg"] == []


def test_gaming_single_window_preserves_detail_and_multi_window_reports_progress(mock_dependencies, tmp_path):
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine

    adapter = FakeMediaAdapter(default_duration=8700.0)
    transcoder = MediaTranscoder(adapter=adapter)
    mock_dependencies["asset_repository"].transcoder = transcoder

    engine = HookDiscoveryEngine(
        config_store=mock_dependencies["config_store"],
        genai_client=MockGenAIClient("[]"),
        prompt_repository=mock_dependencies["prompt_repository"],
        media_transcoder=transcoder,
    )
    jobs = mock_dependencies["job_store"]
    coordinator = ClipWorkflowCoordinator(
        job_store=jobs,
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        hook_discovery_engine=engine,
    )
    video_dir = tmp_path / "video_gamprog123"
    video_dir.mkdir(parents=True, exist_ok=True)
    (video_dir / "thumb.jpg").write_bytes(b"\xff\xd8\xffcover")
    mock_dependencies["youtube_client"].extract_video_id.return_value = "gamprog1234"
    mock_dependencies["youtube_client"].get_video_info_fast.return_value = {
        "id": "gamprog1234",
        "title": "Long Gaming VOD",
        "channel": "Gamer",
        "duration": 8700.0,
    }
    mock_dependencies["youtube_client"].fetch_transcript.return_value = [
        {"start": 0.0, "duration": 25.0, "text": "Opening clutch"}
    ]
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    mock_dependencies["asset_repository"].ensure_source_entry.return_value = {
        "video_id": "gamprog1234",
        "title": "Long Gaming VOD",
        "channel": "Gamer",
        "file_path": None,
        "folder_path": str(video_dir),
        "duration": 8700.0,
        "fps": 60.0,
        "folder_name": "video_gamprog123",
        "thumbnail_url": "/assets/sources/video_gamprog123/thumb.jpg",
        "has_local_video": False,
    }

    analysis_updates = []
    orig_update_stage = jobs.update_stage

    def recording_update_stage(job_id, stage_id, **fields):
        if stage_id == "analysis":
            analysis_updates.append((job_id, dict(fields)))
        return orig_update_stage(job_id, stage_id, **fields)

    url = "https://www.youtube.com/watch?v=gamprog1234"

    # 1. Single-window gaming run preserves gaming detail label on Attempt 1
    jobs.create_job("gam-single-1", {"status": "queued", "url": url})

    def fake_single_discover(*args, on_attempt=None, on_window_progress=None, **kwargs):
        assert on_attempt is not None
        assert on_window_progress is not None
        on_attempt(1, 3, "running")
        return [{"start": 0.0, "end": 25.0, "theme": "Single Hook", "transcript_quote": "Opening clutch"}]

    with patch.object(jobs, "update_stage", side_effect=recording_update_stage), patch.object(
        coordinator.hook_discovery_engine, "discover_from_transcript", side_effect=fake_single_discover
    ):
        coordinator.run_full_analysis(
            "gam-single-1", url, "auto", force_reanalyze=False, content_mode="gaming"
        )

    single_details = [f.get("detail") for jid, f in analysis_updates if jid == "gam-single-1"]
    assert "Analyzing gaming signals for hooks" in single_details
    assert "Analyzing transcript for hooks" not in single_details

    # 2. Multi-window gaming run reports window progress and window-aware retry detail
    analysis_updates.clear()
    jobs.create_job("gam-multi-1", {"status": "queued", "url": url})

    def fake_multi_discover(*args, on_attempt=None, on_window_progress=None, **kwargs):
        assert on_attempt is not None
        assert on_window_progress is not None
        on_window_progress(1, 3, "running")
        on_attempt(1, 3, "running")
        on_window_progress(1, 3, "completed")
        on_window_progress(2, 3, "running")
        on_attempt(1, 3, "retrying", {"retry_triggers": [], "retry_delay_seconds": 1.0})
        on_attempt(2, 3, "running")
        on_window_progress(2, 3, "completed")
        on_window_progress(3, 3, "running")
        on_window_progress(3, 3, "completed")
        return [{"start": 0.0, "end": 25.0, "theme": "Multi Hook", "transcript_quote": "Opening clutch"}]

    with patch.object(jobs, "update_stage", side_effect=recording_update_stage), patch.object(
        coordinator.hook_discovery_engine, "discover_from_transcript", side_effect=fake_multi_discover
    ):
        coordinator.run_full_analysis(
            "gam-multi-1", url, "auto", force_reanalyze=True, content_mode="gaming"
        )

    multi_updates = [f for jid, f in analysis_updates if jid == "gam-multi-1"]
    multi_details = [f.get("detail") for f in multi_updates]
    assert "Scanning gaming window 1/3" in multi_details
    assert "Scanned 1/3 gaming windows" in multi_details
    assert "Retrying AI analysis (window 2/3)" in multi_details
    assert "Scanning gaming window 3/3" in multi_details
    scanned_1 = next(f for f in multi_updates if f.get("detail") == "Scanned 1/3 gaming windows")
    assert scanned_1["is_estimated"] is False
    assert scanned_1["percent"] > 0
    assert all("completed_items" not in f and "total_items" not in f for f in multi_updates)
    assert multi_updates[-1]["status"] == "completed"
    assert multi_updates[-1]["percent"] == 100.0


def test_gaming_late_vod_storyboard_sheet_reused_between_stage2_and_stage3(tmp_path):
    import io
    from PIL import Image
    from core.asset_repository import AssetRepository
    from core.audio_signal_analyzer import FakeAudioSignalAnalyzer
    from core.genai_client import MockGenAIClient
    from core.hook_discovery_engine import HookDiscoveryEngine
    from core.preview_stream_cache import PreviewStreamCache
    from core.storyboard_extractor import StoryboardExtractor
    from core.youtube_client import MockYouTubeClient

    buf = io.BytesIO()
    Image.new("RGB", (160, 90), (200, 80, 40)).save(buf, format="JPEG", quality=90)
    sheet_bytes = buf.getvalue()
    storyboards = [
        {
            "format_id": "sb0",
            "width": 80,
            "height": 45,
            "rows": 2,
            "columns": 2,
            "fps": 4.0 / 625.0,
            "fragments": [
                {"url": f"https://sb.invalid/sb_{i}.jpg", "duration": 625.0}
                for i in range(14)
            ],
        }
    ]
    video_id = "latevod1234"
    url = f"https://youtube.com/watch?v={video_id}"
    peaks = [
        {
            "time": 8400.0,
            "start": 8385.0,
            "end": 8415.0,
            "score": 0.96,
            "energy": 0.95,
            "onset": 0.9,
            "silence_to_spike": 0.9,
            "kind": "silence_to_spike",
        }
    ]
    yt = MockYouTubeClient(
        mock_info={
            "id": video_id,
            "title": "145m Gaming VOD",
            "channel": "LateStreamer",
            "duration": 8700.0,
            "width": 1920,
            "height": 1080,
            "fps": 60.0,
            "storyboards": storyboards,
        },
        mock_transcript=[],
        mock_low_bitrate_audio_bytes=b"cached-late-audio",
    )
    stream_cache = PreviewStreamCache(cache_dir=str(tmp_path / "stream_cache"))
    adapter = FakeMediaAdapter(default_duration=8700.0)
    transcoder = MediaTranscoder(adapter=adapter)
    repo = AssetRepository(output_dir=str(tmp_path), youtube_client=yt, media_transcoder=transcoder)
    jobs = InMemoryJobStore()
    mock_ai = MockGenAIClient(
        json.dumps([
            {
                "theme": "Late Sheet Clutch",
                "start_id": 0,
                "end_id": 0,
                "virality_score": 95,
                "virality_reason": "Late VOD spike verified via sheet 13.",
            }
        ])
    )
    sb_fetch_calls = []

    def counting_sb_fetch(target_url: str) -> bytes:
        sb_fetch_calls.append(target_url)
        return sheet_bytes

    sb_extractor = StoryboardExtractor(fetch_bytes=counting_sb_fetch)
    engine = HookDiscoveryEngine(
        config_store={"GEMINI_API_KEY": "fake-key"},
        genai_client=mock_ai,
        media_transcoder=transcoder,
        storyboard_extractor=sb_extractor,
    )
    coordinator = ClipWorkflowCoordinator(
        job_store=jobs,
        asset_repository=repo,
        youtube_client=yt,
        speech_transcriber=MagicMock(),
        prompt_repository=MagicMock(),
        config_store={"GEMINI_API_KEY": "fake-key"},
        hook_discovery_engine=engine,
        preview_stream_cache=stream_cache,
        audio_signal_analyzer=FakeAudioSignalAnalyzer(peaks=peaks),
    )

    jobs.create_job("gam-late-1", {"status": "queued", "url": url})
    coordinator.run_full_analysis(
        "gam-late-1",
        url,
        "auto",
        force_reanalyze=False,
        preset_id="gaming_all",
        min_duration=5,
        max_duration=60,
        content_mode="gaming",
    )
    assert coordinator.get_job_summary("gam-late-1")["status"] == "ready"
    assert sb_fetch_calls.count("https://sb.invalid/sb_13.jpg") == 1


def _make_fake_create_clip(store, clips_dir, folder_name):
    def _fake_create_clip(video_path, start, end, theme=None, *, create_transcript=True, **kwargs):
        cid = store.derive_clip_id(start, end, theme=theme)
        cdir = clips_dir / folder_name / cid
        cdir.mkdir(parents=True, exist_ok=True)
        out = cdir / "video.mp4"
        out.write_bytes(b"clip-mp4")
        store.ensure_clip_defaults(
            folder_name,
            cid,
            create_transcript=create_transcript,
        )
        return {
            "file_path": str(out),
            "asset_url": f"/assets/clips/{folder_name}/{cid}/video.mp4",
            "thumbnail_url": f"/assets/clips/{folder_name}/{cid}/thumbnail.jpg",
            "duration": end - start,
            "clip_id": cid,
            "folder_name": folder_name,
            "start": start,
            "end": end,
            "theme": theme,
        }

    return _fake_create_clip


def test_gaming_clips_skip_face_tracker_detect_once_and_inherit_source_facecam(
    mock_dependencies, tmp_path
):
    """Gaming clips skip FaceTracker, detect facecam once on source, initialize 35/65 split, and cache for clip 2."""
    from core.asset_repository import AssetRepository
    from core.facecam_detector import MockFacecamDetector

    output_dir = tmp_path / "temp_assets"
    sources_dir = output_dir / "sources"
    clips_dir = output_dir / "clips"
    folder_name = "Gaming_VOD_abc12345678"
    source_dir = sources_dir / folder_name
    source_dir.mkdir(parents=True)
    clips_dir.mkdir(parents=True)
    full_mp4 = source_dir / "full.mp4"
    full_mp4.write_bytes(b"source-mp4")
    (source_dir / "metadata.json").write_text(
        json.dumps(
            {
                "video_id": "abc12345678",
                "title": "Ranked Match",
                "channel": "Streamer",
                "content_mode": "gaming",
                "added_at": 1700000000.0,
            }
        ),
        encoding="utf-8",
    )

    detected_box = {"x": 0.02, "y": 0.04, "w": 0.25, "h": 0.25}
    mock_detector = MockFacecamDetector(result=detected_box)
    exploding_tracker = MagicMock()
    exploding_tracker.analyze_video.side_effect = AssertionError(
        "FaceTracker must never be called for gaming clips"
    )
    repo = AssetRepository(
        output_dir=str(output_dir),
        media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter(default_duration=120.0)),
    )
    store = ClipSessionStore(
        clips_dir=str(clips_dir),
        output_dir=str(output_dir),
        face_tracker=exploding_tracker,
        media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter(default_duration=15.0)),
    )
    mock_dependencies["speech_transcriber"].transcribe.return_value = [
        {"start": 0.0, "duration": 1.0, "text": "Clutch"}
    ]

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=repo,
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=exploding_tracker,
        clip_session_store=store,
        facecam_detector=mock_detector,
    )

    _fake_create_clip = _make_fake_create_clip(store, clips_dir, folder_name)

    job_id = "gaming-job-1"
    coordinator.jobs.create_job(
        job_id,
        {
            "status": "queued",
            "full_video_path": str(full_mp4),
            "video_info": {
                "video_id": "abc12345678",
                "folder_name": folder_name,
                "folder_path": str(source_dir),
                "file_path": str(full_mp4),
                "content_mode": "gaming",
                "fps": 30.0,
            },
        },
    )

    with patch.object(store, "create_clip", side_effect=_fake_create_clip), patch.object(
        store, "extract_clip_audio", return_value="dummy.wav"
    ):
        coordinator.run_local_cut(job_id, 0.0, 12.0, theme="First Ace")
        coordinator.run_local_cut(job_id, 20.0, 32.0, theme="Second Ace")

    # FaceTracker never invoked; FacecamDetector ran exactly once for the whole source
    exploding_tracker.analyze_video.assert_not_called()
    assert len(mock_detector.calls) == 1
    assert repo.get_source_facecam_state(folder_name) == (True, detected_box)

    # Both clips initialized to Gaming Split (35/65, fill, seam-anchored subtitles, inheriting source box)
    for cid in ("0_12_First_Ace", "20_32_Second_Ace"):
        session = store.get_clip_session(folder_name, cid)
        styles = session["style_settings"]
        assert styles["videoLayout"] == "gaming_split"
        assert styles["gamingSplitRatio"] == 0.35
        assert styles["facecamPosition"] == "top"
        assert styles["facecamMode"] == "fill"
        assert styles["gameplayMode"] == "fill"
        assert styles["gameplayPanX"] == 50.0
        assert styles["landscapeBackground"] == "blur"
        assert styles["autoAdaptiveSubtitles"] is True
        assert styles["facecamBox"] is None

    # Job summary projects source_facecam_box
    summary = coordinator.get_job_summary(job_id)
    assert summary["source_facecam_box"] == detected_box
    assert summary["video"]["facecam_box"] == detected_box

    # Reopening via load_ready_clip and provision_clip never invokes FaceTracker
    ready_res = coordinator.load_ready_clip(folder_name, "0_12_First_Ace")
    assert ready_res["status"] == "ready"
    prov_res = coordinator.provision_clip(job_id, 0.0, 12.0, theme="First Ace")
    assert prov_res["status"] == "ready"
    exploding_tracker.analyze_video.assert_not_called()
    assert len(mock_detector.calls) == 1


def test_gaming_clips_no_facecam_cache_negative_and_fallback_to_landscape_with_zero_speech(
    mock_dependencies, tmp_path
):
    """No-cam gaming clips cache negative result, fall back to Landscape (Fit), skip FaceTracker, and round-trip zero-speech []."""
    from core.asset_repository import AssetRepository
    from core.facecam_detector import MockFacecamDetector

    output_dir = tmp_path / "temp_assets"
    sources_dir = output_dir / "sources"
    clips_dir = output_dir / "clips"
    folder_name = "NoCam_Gaming_xyz12345678"
    source_dir = sources_dir / folder_name
    source_dir.mkdir(parents=True)
    clips_dir.mkdir(parents=True)
    full_mp4 = source_dir / "full.mp4"
    full_mp4.write_bytes(b"source-mp4")
    # Presence of auto-captions ([Music]) must NOT override Whisper's confirmed zero-speech []
    (source_dir / "youtube-transcript.json").write_text(
        json.dumps([{"start": 0.0, "duration": 5.0, "text": "[Music]"}]),
        encoding="utf-8",
    )
    (source_dir / "metadata.json").write_text(
        json.dumps(
            {
                "video_id": "xyz12345678",
                "title": "Silent Gameplay",
                "channel": "NoCam",
                "content_mode": "gaming",
                "added_at": 1700000000.0,
            }
        ),
        encoding="utf-8",
    )

    mock_detector = MockFacecamDetector(result=None)
    exploding_tracker = MagicMock()
    exploding_tracker.analyze_video.side_effect = AssertionError(
        "FaceTracker must never be called for landscape gaming clips"
    )
    repo = AssetRepository(
        output_dir=str(output_dir),
        media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter(default_duration=120.0)),
    )
    store = ClipSessionStore(
        clips_dir=str(clips_dir),
        output_dir=str(output_dir),
        face_tracker=exploding_tracker,
        media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter(default_duration=12.0)),
    )
    # Zero spoken words returned by Whisper
    mock_dependencies["speech_transcriber"].transcribe.return_value = []

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=repo,
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=exploding_tracker,
        clip_session_store=store,
        facecam_detector=mock_detector,
    )

    _fake_create_clip = _make_fake_create_clip(store, clips_dir, folder_name)

    job_id = "nocam-job-1"
    coordinator.jobs.create_job(
        job_id,
        {
            "status": "queued",
            "full_video_path": str(full_mp4),
            "video_info": {
                "video_id": "xyz12345678",
                "folder_name": folder_name,
                "folder_path": str(source_dir),
                "file_path": str(full_mp4),
                "content_mode": "gaming",
                "fps": 30.0,
            },
        },
    )

    with patch.object(store, "create_clip", side_effect=_fake_create_clip), patch.object(
        store, "extract_clip_audio", return_value="dummy.wav"
    ):
        coordinator.run_local_cut(job_id, 0.0, 10.0, theme="Goal One")
        coordinator.run_local_cut(job_id, 15.0, 25.0, theme="Goal Two")

    # Negative detection cached -> detector only ran once
    assert len(mock_detector.calls) == 1
    assert repo.get_source_facecam_state(folder_name) == (True, None)
    exploding_tracker.analyze_video.assert_not_called()

    # Both clips fell back to landscape and preserved valid zero-speech transcript []
    for cid in ("0_10_Goal_One", "15_25_Goal_Two"):
        t_path = clips_dir / folder_name / cid / "transcript.json"
        assert t_path.exists()
        assert json.loads(t_path.read_text(encoding="utf-8")) == []
        session = store.get_clip_session(folder_name, cid)
        assert session["style_settings"]["videoLayout"] == "landscape"
        assert session["style_settings"].get("landscapeBackground") != "blur"

    # Reopening zero-speech clip succeeds immediately without re-queuing Whisper
    mock_bg = MagicMock()
    reopened = coordinator.load_ready_clip(folder_name, "0_10_Goal_One", background_tasks=mock_bg)
    assert reopened["status"] == "ready"
    assert reopened["session"]["transcript"] == []
    assert reopened["job"]["clip"]["transcript_quote"] == ""
    mock_bg.add_task.assert_not_called()
    exploding_tracker.analyze_video.assert_not_called()

    # Replacing a clip when Whisper succeeds with [] does not raise RuntimeError
    old_cid = "50_60_Old_Clip"
    old_dir = clips_dir / folder_name / old_cid
    old_dir.mkdir(parents=True)
    (old_dir / "video.mp4").write_bytes(b"old")
    with patch.object(store, "create_clip", side_effect=_fake_create_clip), patch.object(
        store, "extract_clip_audio", return_value="dummy.wav"
    ):
        coordinator.run_local_cut(job_id, 30.0, 40.0, theme="Goal Three", replace_clip_id=old_cid)
    assert coordinator.jobs.get_job(job_id)["status"] == "ready"
    assert not old_dir.exists()


def test_podcast_clip_still_calls_face_tracker_and_not_facecam_detector(
    mock_dependencies, tmp_path
):
    """Podcast / Talk clips keep existing FaceTracker behavior and skip FacecamDetector."""
    from core.facecam_detector import MockFacecamDetector

    clips_dir = tmp_path / "clips"
    clip_dir = clips_dir / "podcast_vid" / "0_10_Talk"
    clip_dir.mkdir(parents=True)
    clip_file = clip_dir / "video.mp4"
    clip_file.write_bytes(b"clip")
    full_mp4 = tmp_path / "full.mp4"
    full_mp4.write_bytes(b"source")

    mock_dependencies["asset_repository"].clips_dir = str(clips_dir)
    mock_dependencies["asset_repository"].output_dir = str(tmp_path)
    mock_dependencies["speech_transcriber"].transcribe.return_value = [
        {"start": 0.0, "duration": 1.0, "text": "Hello"}
    ]
    mock_tracker = MagicMock()
    mock_tracker.analyze_video.return_value = [{"time": 0.0, "x": 960}]
    mock_detector = MockFacecamDetector(result={"x": 0.02, "y": 0.02, "w": 0.25, "h": 0.25})

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        face_tracker=mock_tracker,
        facecam_detector=mock_detector,
    )
    job_id = "podcast-job-1"
    coordinator.jobs.create_job(
        job_id,
        {
            "status": "queued",
            "full_video_path": str(full_mp4),
            "video_info": {
                "folder_name": "podcast_vid",
                "content_mode": "podcast",
                "fps": 30.0,
            },
        },
    )
    with patch.object(
        coordinator.clip_session_store,
        "create_clip",
        return_value={
            "file_path": str(clip_file),
            "folder_name": "podcast_vid",
            "clip_id": "0_10_Talk",
            "duration": 10.0,
            "start": 0.0,
            "end": 10.0,
        },
    ), patch.object(
        coordinator.clip_session_store,
        "extract_clip_audio",
        return_value="dummy.wav",
    ):
        coordinator.run_local_cut(job_id, 0.0, 10.0, theme="Talk")

    mock_tracker.analyze_video.assert_called_once()
    assert mock_detector.calls == []


def test_start_url_analysis_rejects_missing_or_malformed_key_before_enqueuing(
    mock_dependencies, tmp_path, monkeypatch
):
    """start_url_analysis fails synchronously on cache miss or force=True without creating jobs or calling YouTube."""
    from core.gemini_errors import HookDiscoveryError

    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    mock_dependencies["config_store"].get.side_effect = (
        lambda key, default=None: None if key == "GEMINI_API_KEY" else default
    )
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    background_tasks = MagicMock()

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    with pytest.raises(HookDiscoveryError) as exc_info:
        coordinator.start_url_analysis(
            "https://youtube.com/watch?v=nokey123456",
            background_tasks=background_tasks,
            force=False,
        )

    assert exc_info.value.detail.origin == "config"
    assert exc_info.value.detail.code == "missing_api_key"
    assert exc_info.value.detail.retryable is False
    assert len(mock_dependencies["job_store"]) == 0
    background_tasks.add_task.assert_not_called()
    mock_dependencies["youtube_client"].fetch_transcript.assert_not_called()
    mock_dependencies["youtube_client"].get_video_info_fast.assert_not_called()
    mock_dependencies["asset_repository"].ensure_source_entry.assert_not_called()

    # force=True on a cached video must also reject before enqueuing
    cached_dir = tmp_path / "cached_force_nokey"
    cached_dir.mkdir()
    (cached_dir / "hooks.json").write_text(
        json.dumps([{"start": 1.0, "end": 12.0, "theme": "Cached Hook"}]),
        encoding="utf-8",
    )
    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "video_id": "nokey123456",
        "folder_name": "cached_force_nokey",
        "folder_path": str(cached_dir),
        "duration": 60.0,
        "fps": 30.0,
    }
    mock_dependencies["config_store"].get.side_effect = (
        lambda key, default=None: "AIza bad key" if key == "GEMINI_API_KEY" else default
    )

    with pytest.raises(HookDiscoveryError) as force_exc:
        coordinator.start_url_analysis(
            "https://youtube.com/watch?v=nokey123456",
            background_tasks=background_tasks,
            force=True,
        )

    assert force_exc.value.detail.origin == "config"
    assert force_exc.value.detail.code == "auth_error"
    assert len(mock_dependencies["job_store"]) == 0
    background_tasks.add_task.assert_not_called()

    # Instant Load Hooks (force=False cache hit) still works without a usable key
    ready = coordinator.start_url_analysis(
        "https://youtube.com/watch?v=nokey123456",
        background_tasks=background_tasks,
        force=False,
    )
    assert ready["status"] == "ready"
    assert len(ready["hooks"]) == 1
    assert len(mock_dependencies["job_store"]) == 1
    assert mock_dependencies["job_store"][ready["job_id"]]["status"] == "ready"


def test_replay_cached_analysis_gates_force_and_missing_hooks_only(
    mock_dependencies, tmp_path, monkeypatch
):
    """replay_cached_analysis rejects force=True and missing-hooks fallback, while preserving instant Load Hooks."""
    from core.gemini_errors import HookDiscoveryError

    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    mock_dependencies["config_store"].get.side_effect = (
        lambda key, default=None: None if key == "GEMINI_API_KEY" else default
    )
    cached_dir = tmp_path / "cached_replay_nokey"
    cached_dir.mkdir()
    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "video_id": "rep12345678",
        "folder_name": "cached_replay_nokey",
        "folder_path": str(cached_dir),
        "duration": 90.0,
        "fps": 30.0,
    }
    background_tasks = MagicMock()

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    # Missing hooks.json with force=False requires AI analysis -> reject
    with pytest.raises(HookDiscoveryError) as missing_exc:
        coordinator.replay_cached_analysis(
            "rep12345678", background_tasks=background_tasks, force=False
        )
    assert missing_exc.value.detail.origin == "config"
    assert missing_exc.value.detail.code == "missing_api_key"
    assert len(mock_dependencies["job_store"]) == 0
    background_tasks.add_task.assert_not_called()

    # Add hooks.json -> force=False instant Load Hooks works without key
    (cached_dir / "hooks.json").write_text(
        json.dumps([{"start": 5.0, "end": 20.0, "theme": "Instant Hook"}]),
        encoding="utf-8",
    )
    res_ready = coordinator.replay_cached_analysis(
        "rep12345678", background_tasks=background_tasks, force=False
    )
    assert res_ready["status"] == "ready"
    assert len(res_ready["hooks"]) == 1

    # force=True still requires key -> reject without adding another job or task
    jobs_before_force = len(mock_dependencies["job_store"])
    tasks_before_force = background_tasks.add_task.call_count
    with pytest.raises(HookDiscoveryError) as force_exc:
        coordinator.replay_cached_analysis(
            "rep12345678", background_tasks=background_tasks, force=True
        )
    assert force_exc.value.detail.origin == "config"
    assert force_exc.value.detail.code == "missing_api_key"
    assert len(mock_dependencies["job_store"]) == jobs_before_force
    assert background_tasks.add_task.call_count == tasks_before_force


def test_start_url_analysis_defaults_language_to_auto(mock_dependencies):
    """start_url_analysis defaults source_language to 'auto' when language is omitted."""
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    background_tasks = MagicMock()

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    res = coordinator.start_url_analysis(
        url="https://youtube.com/watch?v=defauto1234",
        background_tasks=background_tasks,
    )
    assert mock_dependencies["job_store"][res["job_id"]]["source_language"] == "auto"


def test_start_url_analysis_preserves_explicit_language(mock_dependencies):
    """start_url_analysis forwards an explicit language argument to job source_language."""
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    background_tasks = MagicMock()

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    res = coordinator.start_url_analysis(
        url="https://youtube.com/watch?v=expen123456",
        language="en",
        background_tasks=background_tasks,
    )
    assert mock_dependencies["job_store"][res["job_id"]]["source_language"] == "en"


def test_replay_cached_analysis_defaults_language_to_auto(mock_dependencies, tmp_path):
    """replay_cached_analysis enqueues re-analysis with source_language='auto'."""
    background_tasks = MagicMock()
    cached_dir = tmp_path / "cached_replay_auto"
    cached_dir.mkdir()
    mock_dependencies["asset_repository"].get_cached_video.return_value = {
        "video_id": "repauto1234",
        "folder_name": "cached_replay_auto",
        "folder_path": str(cached_dir),
        "duration": 90.0,
        "fps": 30.0,
    }

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
    )

    res = coordinator.replay_cached_analysis(
        video_id="repauto1234",
        background_tasks=background_tasks,
        force=True,
    )
    assert mock_dependencies["job_store"][res["job_id"]]["source_language"] == "auto"


def test_run_full_analysis_fails_before_ingestion_when_api_key_missing(
    mock_dependencies, monkeypatch
):
    """Defensive guard in run_full_analysis stops before ingestion, transcript fetch, folder creation, or audio analysis."""
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    mock_dependencies["config_store"].get.side_effect = (
        lambda key, default=None: None if key == "GEMINI_API_KEY" else default
    )
    mock_dependencies["asset_repository"].get_cached_video.return_value = None
    mock_audio_analyzer = MagicMock()
    mock_preview_cache = MagicMock()

    coordinator = ClipWorkflowCoordinator(
        job_store=mock_dependencies["job_store"],
        asset_repository=mock_dependencies["asset_repository"],
        youtube_client=mock_dependencies["youtube_client"],
        speech_transcriber=mock_dependencies["speech_transcriber"],
        prompt_repository=mock_dependencies["prompt_repository"],
        config_store=mock_dependencies["config_store"],
        audio_signal_analyzer=mock_audio_analyzer,
        preview_stream_cache=mock_preview_cache,
    )
    job_id = "job_direct_nokey"
    coordinator.jobs.create_job(job_id, {"status": "queued", "url": "https://youtube.com/watch?v=dir12345678"})

    coordinator.run_full_analysis(
        job_id,
        "https://youtube.com/watch?v=dir12345678",
        "en",
        force_reanalyze=False,
        content_mode="gaming",
    )

    job = coordinator.jobs[job_id]
    assert job["status"] == "error"
    assert job["error_detail"]["origin"] == "config"
    assert job["error_detail"]["code"] == "missing_api_key"
    assert job["error_detail"]["retryable"] is False
    mock_dependencies["youtube_client"].extract_video_id.assert_not_called()
    mock_dependencies["youtube_client"].get_video_info_fast.assert_not_called()
    mock_dependencies["youtube_client"].fetch_transcript.assert_not_called()
    mock_dependencies["youtube_client"].validate_download_format.assert_not_called()
    mock_dependencies["asset_repository"].ensure_source_entry.assert_not_called()
    mock_preview_cache.assert_not_called()
    mock_audio_analyzer.analyze.assert_not_called()



















