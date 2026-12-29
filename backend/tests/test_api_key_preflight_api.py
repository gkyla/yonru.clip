import json
import os
import sys
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import main
from core.asset_repository import AssetRepository
from core.hook_discovery_engine import HookDiscoveryEngine
from core.job_store import InMemoryJobStore
from core.workflow_coordinator import ClipWorkflowCoordinator


def _build_api_fixture(tmp_path, monkeypatch, raw_api_key):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    jobs = InMemoryJobStore()
    output_dir = tmp_path / "output"
    output_dir.mkdir(parents=True, exist_ok=True)

    yt = MagicMock()
    yt.extract_video_id.side_effect = (
        lambda url: url.split("v=")[-1].split("&")[0] if "v=" in url else None
    )
    yt.get_video_info_fast.return_value = {
        "id": "pre12345678",
        "title": "Preflight Test Video",
        "channel": "Tester",
        "duration": 120.0,
        "fps": 30.0,
    }
    yt.get_video_metadata.return_value = yt.get_video_info_fast.return_value
    yt.validate_download_format.return_value = yt.get_video_info_fast.return_value
    yt.fetch_transcript.return_value = [
        {"start": 0.0, "duration": 5.0, "text": "Hello world"}
    ]

    transcoder = MagicMock()
    asset_repo = AssetRepository(
        youtube_client=yt,
        media_transcoder=transcoder,
        output_dir=str(output_dir),
    )
    config_store = {} if raw_api_key is None else {"GEMINI_API_KEY": raw_api_key}
    hook_engine = HookDiscoveryEngine(
        config_store=config_store,
        media_transcoder=transcoder,
    )
    hook_engine.discover_from_transcript = MagicMock(
        return_value=[{"start": 0.0, "end": 15.0, "theme": "Hook 1"}]
    )
    hook_engine.ensure_hook_thumbnails = MagicMock(
        side_effect=lambda hooks, *a, **kw: hooks
    )
    preview_cache = MagicMock()
    audio_analyzer = MagicMock()

    coordinator = ClipWorkflowCoordinator(
        job_store=jobs,
        asset_repository=asset_repo,
        youtube_client=yt,
        speech_transcriber=MagicMock(),
        prompt_repository=MagicMock(),
        config_store=config_store,
        hook_discovery_engine=hook_engine,
        clip_session_store=MagicMock(),
        preview_stream_cache=preview_cache,
        audio_signal_analyzer=audio_analyzer,
    )
    monkeypatch.setattr(main, "workflow_coordinator", coordinator)
    monkeypatch.setattr(main, "asset_repository", asset_repo)
    return (
        TestClient(main.app),
        output_dir,
        jobs,
        yt,
        preview_cache,
        audio_analyzer,
    )


@pytest.mark.parametrize("content_mode", ["podcast", "gaming"])
@pytest.mark.parametrize(
    "raw_key,expected_code",
    [
        (None, "missing_api_key"),
        ("your_gemini_api_key_here", "missing_api_key"),
        ("AIza bad key", "auth_error"),
    ],
)
def test_analyze_url_rejects_synchronously_with_400_before_ingestion(
    tmp_path, monkeypatch, content_mode, raw_key, expected_code
):
    client, output_dir, jobs, yt, preview_cache, audio_analyzer = _build_api_fixture(
        tmp_path, monkeypatch, raw_key
    )

    res = client.post(
        "/api/analyze-url",
        json={
            "url": "https://youtube.com/watch?v=pre12345678",
            "content_mode": content_mode,
        },
    )

    assert res.status_code == 400
    body = res.json()
    assert isinstance(body["detail"], str) and body["detail"]
    assert body["error"] == body["detail"]
    assert body["error_detail"]["origin"] == "config"
    assert body["error_detail"]["code"] == expected_code
    assert body["error_detail"]["retryable"] is False

    assert len(jobs) == 0
    yt.get_video_info_fast.assert_not_called()
    yt.fetch_transcript.assert_not_called()
    yt.validate_download_format.assert_not_called()
    yt.download_low_bitrate_audio.assert_not_called()
    audio_analyzer.analyze.assert_not_called()
    preview_cache.ensure_audio_segment.assert_not_called()
    sources_dir = output_dir / "sources"
    assert not sources_dir.exists() or list(sources_dir.iterdir()) == []


def test_analyze_url_allows_multi_key_when_one_key_is_valid(tmp_path, monkeypatch):
    client, _, jobs, _, _, _ = _build_api_fixture(
        tmp_path,
        monkeypatch,
        json.dumps(
            [
                {"title": "Bad", "value": "AIza bad key"},
                {"title": "Good", "value": "AIzaSyValidFallbackKey123"},
            ]
        ),
    )

    res = client.post(
        "/api/analyze-url",
        json={"url": "https://youtube.com/watch?v=pre12345678"},
    )

    assert res.status_code == 200
    assert res.json()["job_id"] in jobs


def test_analyze_cached_rejects_force_and_missing_hooks_but_allows_instant_load(
    tmp_path, monkeypatch
):
    client, output_dir, jobs, yt, _, _ = _build_api_fixture(
        tmp_path, monkeypatch, None
    )
    folder = "[Tester] Cached_Preflight_cac12345678"
    source_dir = output_dir / "sources" / folder
    source_dir.mkdir(parents=True, exist_ok=True)
    (source_dir / "metadata.json").write_text(
        json.dumps(
            {
                "video_id": "cac12345678",
                "title": "Cached Preflight",
                "channel": "Tester",
                "added_at": 1700000100.0,
                "duration": 120.0,
                "width": 1280,
                "height": 720,
                "fps": 30.0,
            }
        ),
        encoding="utf-8",
    )

    # Missing hooks.json on force=false falls back to AI analysis -> HTTP 400
    res_missing = client.post("/api/analyze-cached/cac12345678?force=false", json={})
    assert res_missing.status_code == 400
    missing_body = res_missing.json()
    assert missing_body["error_detail"]["origin"] == "config"
    assert missing_body["error_detail"]["code"] == "missing_api_key"
    assert len(jobs) == 0

    # Add hooks.json -> instant Load Hooks works without an API key
    (source_dir / "hooks.json").write_text(
        json.dumps([{"theme": "Saved Hook", "start": 5.0, "end": 25.0}]),
        encoding="utf-8",
    )
    res_load = client.post("/api/analyze-cached/cac12345678?force=false", json={})
    assert res_load.status_code == 200
    assert res_load.json()["status"] == "ready"
    assert len(res_load.json()["hooks"]) == 1

    # force=true still rejects synchronously with HTTP 400 without adding another job
    jobs_before_force = len(jobs)
    res_force = client.post("/api/analyze-cached/cac12345678?force=true", json={})
    assert res_force.status_code == 400
    force_body = res_force.json()
    assert force_body["error_detail"]["origin"] == "config"
    assert force_body["error_detail"]["code"] == "missing_api_key"
    assert len(jobs) == jobs_before_force
    yt.fetch_transcript.assert_not_called()
