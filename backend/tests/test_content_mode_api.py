import json
import os
import sys
from unittest.mock import MagicMock

from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import main
from core.asset_repository import AssetRepository
from core.hook_discovery_engine import HookDiscoveryEngine
from core.job_store import InMemoryJobStore
from core.workflow_coordinator import ClipWorkflowCoordinator


def _build_coordinator_and_client(tmp_path, monkeypatch):
    jobs = InMemoryJobStore()
    output_dir = tmp_path / "output"
    output_dir.mkdir(parents=True, exist_ok=True)
    yt = MagicMock()
    yt.extract_video_id.side_effect = lambda url: url.split("v=")[-1].split("&")[0] if "v=" in url else None
    yt.fetch_transcript.return_value = [
        {"start": 0.0, "duration": 6.0, "text": "Clutch moment"},
        {"start": 6.0, "duration": 6.0, "text": "Big play"},
    ]
    yt.get_video_info_fast.return_value = {
        "id": "gam12345678",
        "title": "Ranked Match",
        "channel": "ProGamer",
        "duration": 180.0,
        "width": 1920,
        "height": 1080,
        "fps": 60.0,
    }
    yt.get_video_metadata.return_value = yt.get_video_info_fast.return_value
    yt.validate_download_format.return_value = yt.get_video_info_fast.return_value

    transcoder = MagicMock()
    asset_repo = AssetRepository(
        youtube_client=yt,
        media_transcoder=transcoder,
        output_dir=str(output_dir),
    )
    hook_engine = HookDiscoveryEngine(media_transcoder=transcoder)
    hook_engine.discover_from_transcript = MagicMock(
        return_value=[
            {
                "theme": "Quick Clutch",
                "start": 0.0,
                "end": 6.0,
                "virality_score": 93,
                "virality_reason": "Clean 1v3 finish.",
            }
        ]
    )
    hook_engine.ensure_hook_thumbnails = MagicMock(side_effect=lambda hooks, *a, **kw: hooks)
    coordinator = ClipWorkflowCoordinator(
        job_store=jobs,
        asset_repository=asset_repo,
        youtube_client=yt,
        speech_transcriber=MagicMock(),
        prompt_repository=MagicMock(),
        config_store={"GEMINI_API_KEY": "fake-key"},
        hook_discovery_engine=hook_engine,
        clip_session_store=MagicMock(),
    )
    monkeypatch.setattr(main, "workflow_coordinator", coordinator)
    monkeypatch.setattr(main, "asset_repository", asset_repo)
    return TestClient(main.app), coordinator, asset_repo, jobs


def test_analyze_url_content_mode_defaults_and_validation(tmp_path, monkeypatch):
    client, coordinator, asset_repo, jobs = _build_coordinator_and_client(tmp_path, monkeypatch)

    # Reject unsupported content_mode
    res_bad_mode = client.post(
        "/api/analyze-url",
        json={"url": "https://youtube.com/watch?v=gam12345678", "content_mode": "sports"},
    )
    assert res_bad_mode.status_code == 400

    # Reject min_duration < 5 (including 0 which must NOT silently default to 30)
    for bad_min in (0, 4, -5):
        res_bad_min = client.post(
            "/api/analyze-url",
            json={
                "url": "https://youtube.com/watch?v=gam12345678",
                "content_mode": "gaming",
                "min_duration": bad_min,
                "max_duration": 60,
            },
        )
        assert res_bad_min.status_code == 400, f"Expected 400 for min_duration={bad_min}"

    # Reject max_duration < min_duration
    res_inverted = client.post(
        "/api/analyze-url",
        json={
            "url": "https://youtube.com/watch?v=gam12345678",
            "content_mode": "gaming",
            "min_duration": 30,
            "max_duration": 15,
        },
    )
    assert res_inverted.status_code == 400

    # Valid gaming request with 5s min persists content_mode='gaming' and preserves 6s hook
    captured = {}
    orig_discover = coordinator.hook_discovery_engine.discover_from_transcript

    def spy_discover(segs, video_info, options, grouped_segments=None, **kwargs):
        captured["options"] = options
        return orig_discover(segs, video_info=video_info, options=options, grouped_segments=grouped_segments)

    monkeypatch.setattr(coordinator.hook_discovery_engine, "discover_from_transcript", spy_discover)
    res_ok = client.post(
        "/api/analyze-url",
        json={
            "url": "https://youtube.com/watch?v=gam12345678",
            "content_mode": "gaming",
            "min_duration": 5,
            "max_duration": 60,
        },
    )
    assert res_ok.status_code == 200
    assert captured["options"].content_mode == "gaming"
    assert captured["options"].preset_id == "gaming_all"
    assert captured["options"].min_duration == 5
    assert captured["options"].max_duration == 60

    job_summary = client.get(f"/api/job/{res_ok.json()['job_id']}").json()
    assert job_summary["status"] == "ready"
    assert job_summary["video"]["content_mode"] == "gaming"
    assert job_summary["hooks"][0]["end"] - job_summary["hooks"][0]["start"] == 6.0


def test_analyze_cached_force_updates_mode_and_load_preserves_mode(tmp_path, monkeypatch):
    client, coordinator, asset_repo, _ = _build_coordinator_and_client(tmp_path, monkeypatch)

    # Seed a legacy cached source video missing content_mode in metadata.json
    folder = "[Test] Podcast_Ep_pod12345678"
    source_dir = tmp_path / "output" / "sources" / folder
    source_dir.mkdir(parents=True, exist_ok=True)
    meta_path = source_dir / "metadata.json"
    meta_path.write_text(
        json.dumps(
            {
                "video_id": "pod12345678",
                "title": "Podcast Ep",
                "channel": "Test",
                "added_at": 1700000100.0,
                "duration": 180.0,
                "width": 1280,
                "height": 720,
                "fps": 30.0,
            }
        ),
        encoding="utf-8",
    )
    (source_dir / "hooks.json").write_text(
        json.dumps([{"theme": "Hook 1", "start": 10.0, "end": 40.0, "virality_score": 88}]),
        encoding="utf-8",
    )

    # force=False load hooks preserves podcast default and returns content_mode in video
    res_load = client.post("/api/analyze-cached/pod12345678?force=false", json={"content_mode": "gaming"})
    assert res_load.status_code == 200
    assert res_load.json()["video"]["content_mode"] == "podcast"
    loaded_entry = asset_repo.get_cached_video_by_folder(folder)
    assert loaded_entry is not None
    assert loaded_entry["content_mode"] == "podcast"

    # force=True reanalyze with gaming persists content_mode='gaming' and uses gaming defaults (15-60s)
    captured = {}
    orig_discover = coordinator.hook_discovery_engine.discover_from_transcript

    def spy_discover(segs, video_info, options, grouped_segments=None, **kwargs):
        captured["options"] = options
        return orig_discover(segs, video_info=video_info, options=options, grouped_segments=grouped_segments)

    monkeypatch.setattr(coordinator.hook_discovery_engine, "discover_from_transcript", spy_discover)
    res_force = client.post(
        "/api/analyze-cached/pod12345678?force=true",
        json={"content_mode": "gaming"},
    )
    assert res_force.status_code == 200
    assert captured["options"].content_mode == "gaming"
    assert captured["options"].preset_id == "gaming_all"
    assert captured["options"].min_duration == 15
    assert captured["options"].max_duration == 60
    cold_repo = AssetRepository(
        youtube_client=asset_repo.client,
        media_transcoder=asset_repo.transcoder,
        output_dir=str(tmp_path / "output"),
    )
    forced_entry = cold_repo.get_cached_video_by_folder(folder)
    assert forced_entry is not None
    assert forced_entry["content_mode"] == "gaming"

    # Re-analyzing the same cached gaming video via /api/analyze-url without content_mode preserves gaming mode
    captured.clear()
    res_url_preserve = client.post(
        "/api/analyze-url?force=true",
        json={"url": "https://youtube.com/watch?v=pod12345678"},
    )
    assert res_url_preserve.status_code == 200
    assert captured["options"].content_mode == "gaming"
    assert captured["options"].preset_id == "gaming_all"
    preserved_entry = cold_repo.get_cached_video_by_folder(folder)
    assert preserved_entry is not None
    assert preserved_entry["content_mode"] == "gaming"


def test_analyze_url_captionless_gaming_returns_heatmap_and_signal_badges(tmp_path, monkeypatch):
    from core.audio_signal_analyzer import FakeAudioSignalAnalyzer
    from core.genai_client import MockGenAIClient
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder
    from core.preview_stream_cache import PreviewStreamCache
    from core.youtube_client import MockYouTubeClient

    video_id = "apigam12345"
    url = f"https://youtube.com/watch?v={video_id}"
    yt = MockYouTubeClient(
        mock_info={
            "id": video_id,
            "title": "Captionless Clutch Compilation",
            "channel": "ProStreamer",
            "duration": 180.0,
            "width": 1920,
            "height": 1080,
            "fps": 60.0,
            "heatmap": [
                {"start_time": 0.0, "end_time": 10.0, "value": 0.2},
                {"start_time": 10.0, "end_time": 20.0, "value": 0.25},
                {"start_time": 20.0, "end_time": 30.0, "value": 0.2},
                {"start_time": 30.0, "end_time": 45.0, "value": 0.95},
            ],
            "chapters": [{"start_time": 29.0, "end_time": 60.0, "title": "Final Fight"}],
        },
        mock_transcript=[],
        mock_low_bitrate_audio_bytes=b"api-low-audio-bytes",
    )
    transcoder = MediaTranscoder(adapter=FakeMediaAdapter())
    output_dir = tmp_path / "output"
    output_dir.mkdir(parents=True, exist_ok=True)
    asset_repo = AssetRepository(
        youtube_client=yt,
        media_transcoder=transcoder,
        output_dir=str(output_dir),
    )
    jobs = InMemoryJobStore()
    hook_engine = HookDiscoveryEngine(
        config_store={"GEMINI_API_KEY": "fake-key"},
        genai_client=MockGenAIClient(
            json.dumps([
                {
                    "theme": "Crowd Eruption Moment",
                    "start_id": 0,
                    "end_id": 0,
                    "virality_score": 94,
                    "virality_reason": "Sharp scream and replay spike.",
                }
            ])
        ),
        media_transcoder=transcoder,
    )
    coordinator = ClipWorkflowCoordinator(
        job_store=jobs,
        asset_repository=asset_repo,
        youtube_client=yt,
        speech_transcriber=MagicMock(),
        prompt_repository=MagicMock(),
        config_store={"GEMINI_API_KEY": "fake-key"},
        hook_discovery_engine=hook_engine,
        clip_session_store=MagicMock(),
        preview_stream_cache=PreviewStreamCache(cache_dir=str(tmp_path / "stream_cache")),
        audio_signal_analyzer=FakeAudioSignalAnalyzer(
            peaks=[
                {
                    "time": 36.0,
                    "start": 34.0,
                    "end": 39.0,
                    "score": 0.93,
                    "energy": 0.9,
                    "onset": 0.8,
                    "silence_to_spike": 0.85,
                    "kind": "silence_to_spike",
                }
            ]
        ),
    )
    monkeypatch.setattr(main, "workflow_coordinator", coordinator)
    monkeypatch.setattr(main, "asset_repository", asset_repo)

    client = TestClient(main.app)
    res = client.post(
        "/api/analyze-url",
        json={"url": url, "content_mode": "gaming", "min_duration": 5, "max_duration": 60},
    )
    assert res.status_code == 200
    job = client.get(f"/api/job/{res.json()['job_id']}").json()
    assert job["status"] == "ready"
    assert job["video"]["content_mode"] == "gaming"
    assert job["video"]["has_heatmap"] is True
    assert job["video"]["chapters"] == [{"start_time": 29.0, "end_time": 60.0, "title": "Final Fight"}]
    assert len(job["hooks"]) == 1
    assert job["hooks"][0]["transcript_quote"] == ""
    assert job["hooks"][0]["signal_badges"] == ["audio_peak", "most_replayed", "chapter"]
