import pytest
import httpx
import json
import os
import sys
from pathlib import Path
from unittest.mock import patch

# Dynamic path resolution to backend root
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.hook_discovery_engine import (
    DEFAULT_GEMINI_MODEL,
    HOOK_DISCOVERY_MODELS,
    HookDiscoveryEngine,
    HookDiscoveryError,
    HookDiscoveryOptions,
    HookDiscoveryQuotaError,
)
from core.config_store import InMemoryConfigStore
from core.media_transcoder import MediaTranscoder, FakeMediaAdapter
from core.genai_client import (
    HOOK_DISCOVERY_RESPONSE_SCHEMA,
    GenAIClient,
    MockGenAIClient,
)

class MockAPIError(Exception):
    def __init__(self, message, code):
        super().__init__(message)
        self.code = code
        self.message = message

@pytest.fixture
def fake_transcoder():
    return MediaTranscoder(adapter=FakeMediaAdapter())

@pytest.fixture
def sample_transcript():
    return [
        {"start": 0.0, "duration": 2.5, "text": "This is a compelling clip hook sentence."},
        {"start": 2.5, "duration": 3.0, "text": "Everyone should watch this video."}
    ]

@pytest.fixture
def sample_gemini_response():
    return json.dumps([
        {
            "start": 0.0,
            "end": 35.0,
            "duration_seconds": 35.0,
            "transcript_quote": "This is a compelling clip hook sentence.",
            "theme": "Top Viral Intro",
            "virality_score": 92,
            "virality_reason": "Punchy hook"
        },
        {
            "start": 40.0,
            "end": 75.0,
            "duration_seconds": 35.0,
            "transcript_quote": "Everyone should watch this video.",
            "theme": "Secondary Point",
            "virality_score": 75,
            "virality_reason": "Clear narrative transition"
        }
    ])

def test_load_cached_hooks_when_file_exists_is_strictly_readonly(tmp_path):
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)
    video_dir = tmp_path / "video_source_1"
    video_dir.mkdir()
    video_file = video_dir / "video.mp4"
    video_file.touch()

    cached_hooks = [
        {"start": 10.0, "end": 30.0, "duration": 20.0, "theme": "Existing Cached Hook"},
        {"start": 40.0, "end": 65.0, "duration": 25.0, "theme": "Thumb Present Hook"},
    ]
    hooks_file = video_dir / "hooks.json"
    hooks_file.write_text(json.dumps(cached_hooks))
    (video_dir / "thumb_40.jpg").write_bytes(b"\xff\xd8\xff")

    engine = HookDiscoveryEngine(media_transcoder=transcoder)
    video_info = {
        "file_path": str(video_file),
        "duration": 100.0,
        "folder_name": "video_source_1"
    }

    result = engine.load_cached_hooks(video_info)
    assert result is not None
    assert len(result) == 2
    assert result[0]["theme"] == "Existing Cached Hook"
    assert result[0]["start"] == 10.0
    assert result[0]["duration"] == 20.0
    assert result[0]["thumbnail_url"] is None
    assert not (video_dir / "thumb_10.jpg").exists()
    assert result[1]["thumbnail_url"] == "/assets/sources/video_source_1/thumb_40.jpg"
    assert adapter.calls == []

def test_load_cached_hooks_returns_none_when_no_cache(tmp_path, fake_transcoder):
    video_dir = tmp_path / "video_source_2"
    video_dir.mkdir()
    video_file = video_dir / "video.mp4"
    video_file.touch()
    
    engine = HookDiscoveryEngine(media_transcoder=fake_transcoder)
    video_info = {
        "file_path": str(video_file),
        "duration": 100.0,
        "folder_name": "video_source_2"
    }
    
    result = engine.load_cached_hooks(video_info)
    assert result is None

def test_get_or_discover_hooks_cache_hit_backfills_missing_thumbs_and_preserves_edits(tmp_path):
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)
    video_dir = tmp_path / "video_source_3"
    video_dir.mkdir()
    video_file = video_dir / "video.mp4"
    video_file.touch()

    hooks_file = video_dir / "hooks.json"
    cached_hooks = [
        {"start": 5.0, "end": 25.0, "duration": 20.0, "theme": "Cache Hit"},
        {"start": 30.0, "end": 55.0, "duration": 25.0, "theme": "Already Ready"},
    ]
    hooks_file.write_text(json.dumps(cached_hooks))
    (video_dir / "thumb_30.jpg").write_bytes(b"\xff\xd8\xff")

    class ExplodingClient(GenAIClient):
        def generate_json(self, prompt, model_name):
            raise AssertionError("Gemini should not be called when cached hooks exist!")

    engine = HookDiscoveryEngine(genai_client=ExplodingClient(), media_transcoder=transcoder)
    video_info = {
        "file_path": str(video_file),
        "duration": 100.0,
        "folder_name": "video_source_3"
    }

    result = engine.get_or_discover_hooks(video_info, transcript_segments=[])
    assert len(result) == 2
    assert result[0]["theme"] == "Cache Hit"
    assert result[0]["thumbnail_url"] == "/assets/sources/video_source_3/thumb_5.jpg"
    assert (video_dir / "thumb_5.jpg").exists()
    # Only the missing thumbnail triggered FFmpeg; duration came from video_info -> 0 ffprobe calls
    assert len([c for c in adapter.calls if c[0] == "ffprobe_info"]) == 0
    assert len([c for c in adapter.calls if c[0] == "run_ffmpeg"]) == 1


def test_ensure_hook_thumbnails_persist_merges_without_clobbering_concurrent_edits(tmp_path):
    video_dir = tmp_path / "video_merge"
    video_dir.mkdir()
    video_file = video_dir / "video.mp4"
    video_file.touch()
    hooks_file = video_dir / "hooks.json"
    hooks_file.write_text(json.dumps([
        {"start": 10.0, "end": 30.0, "duration": 20.0, "theme": "Original Theme"}
    ]))

    def simulate_concurrent_edit(_args):
        hooks_file.write_text(json.dumps([
            {"start": 10.0, "end": 30.0, "duration": 20.0, "theme": "Creator Edited Theme"}
        ]))

    adapter = FakeMediaAdapter(ffmpeg_side_effect=simulate_concurrent_edit)
    engine = HookDiscoveryEngine(media_transcoder=MediaTranscoder(adapter=adapter))
    video_info = {"file_path": str(video_file), "duration": 100.0, "folder_name": "video_merge"}

    stale_snapshot = engine.load_cached_hooks(video_info)
    assert stale_snapshot is not None
    assert stale_snapshot[0]["thumbnail_url"] is None

    backfilled = engine.ensure_hook_thumbnails(stale_snapshot, video_info, persist=True)
    assert backfilled[0]["thumbnail_url"] == "/assets/sources/video_merge/thumb_10.jpg"

    persisted = json.loads(hooks_file.read_text())
    assert persisted[0]["theme"] == "Creator Edited Theme"
    assert persisted[0]["thumbnail_url"] == "/assets/sources/video_merge/thumb_10.jpg"


def test_get_or_discover_hooks_cache_miss_generates_and_persists(
    tmp_path, sample_transcript, sample_gemini_response
):
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)
    video_dir = tmp_path / "video_source_4"
    video_dir.mkdir()
    video_file = video_dir / "video.mp4"
    video_file.touch()

    mock_client = MockGenAIClient(sample_gemini_response)
    engine = HookDiscoveryEngine(genai_client=mock_client, media_transcoder=transcoder)

    group_calls = 0
    orig_group = engine._group_words_into_sentences

    def spy_group(*args, **kwargs):
        nonlocal group_calls
        group_calls += 1
        return orig_group(*args, **kwargs)

    engine._group_words_into_sentences = spy_group

    video_info = {
        "file_path": str(video_file),
        "duration": 120.0,
        "folder_name": "video_source_4"
    }

    options = HookDiscoveryOptions(preset_id="educational", num_hooks=5)
    result = engine.get_or_discover_hooks(
        video_info=video_info,
        transcript_segments=sample_transcript,
        options=options
    )

    assert group_calls == 1
    assert len(result) == 2
    # Verify descending sort by virality score
    assert result[0]["virality_score"] == 92
    assert result[1]["virality_score"] == 75
    # Verify thumbnails extracted via batch with 0 ffprobes
    assert result[0]["thumbnail_url"] == "/assets/sources/video_source_4/thumb_0.jpg"
    assert result[1]["thumbnail_url"] == "/assets/sources/video_source_4/thumb_40.jpg"
    assert len([c for c in adapter.calls if c[0] == "ffprobe_info"]) == 0
    assert len([c for c in adapter.calls if c[0] == "run_ffmpeg"]) == 2

    # Verify written to disk cache
    hooks_file = video_dir / "hooks.json"
    assert hooks_file.exists()
    saved = json.loads(hooks_file.read_text())
    assert len(saved) == 2
    assert saved[0]["virality_score"] == 92

def test_get_or_discover_hooks_force_reanalyze(
    tmp_path, fake_transcoder, sample_transcript, sample_gemini_response
):
    video_dir = tmp_path / "video_source_5"
    video_dir.mkdir()
    video_file = video_dir / "video.mp4"
    video_file.touch()
    
    # Existing outdated cache
    old_hooks = [{"start": 10.0, "end": 30.0, "theme": "Old Stale Hook"}]
    (video_dir / "hooks.json").write_text(json.dumps(old_hooks))
    
    mock_client = MockGenAIClient(sample_gemini_response)
    engine = HookDiscoveryEngine(genai_client=mock_client, media_transcoder=fake_transcoder)
    
    video_info = {
        "file_path": str(video_file),
        "duration": 120.0,
        "folder_name": "video_source_5"
    }
    
    result = engine.get_or_discover_hooks(
        video_info=video_info,
        transcript_segments=sample_transcript,
        force_reanalyze=True
    )
    
    assert len(result) == 2
    assert result[0]["theme"] == "Top Viral Intro"
    
    # Verify disk cache overwritten
    saved = json.loads((video_dir / "hooks.json").read_text())
    assert saved[0]["theme"] == "Top Viral Intro"


def test_finalize_discovered_hooks_clamps_extracts_thumbs_and_persists_atomically(tmp_path):
    """Post-download finalization clamps hooks to probed duration, re-slices quotes, extracts thumbs, and writes hooks.json."""
    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)
    video_dir = tmp_path / "video_finalize"
    video_dir.mkdir()
    video_file = video_dir / "preview.mp4"
    video_file.touch()

    engine = HookDiscoveryEngine(media_transcoder=transcoder)
    grouped_segments = engine.group_transcript_segments([
        {"start": 0.0, "duration": 20.0, "text": "Opening hook statement."},
        {"start": 20.0, "duration": 20.0, "text": "Second sentence inside limit."},
        {"start": 40.0, "duration": 25.0, "text": "Tail sentence beyond limit."},
    ])
    raw_hooks = [
        {"start": 0.0, "end": 52.0, "duration_seconds": 52.0, "transcript_quote": "stale quote", "theme": "Clamped Hook", "virality_score": 90},
        {"start": 100.0, "end": 120.0, "duration_seconds": 20.0, "transcript_quote": "past end", "theme": "Out of Bounds", "virality_score": 80},
    ]
    video_info = {
        "file_path": str(video_file),
        "duration": 50.0,
        "folder_name": "video_finalize",
    }
    options = HookDiscoveryOptions(min_duration=15, max_duration=45)

    finalized = engine.finalize_discovered_hooks(
        raw_hooks,
        video_info,
        options=options,
        grouped_segments=grouped_segments,
    )

    assert len(finalized) == 1
    assert finalized[0]["theme"] == "Clamped Hook"
    assert finalized[0]["start"] == 0.0
    assert finalized[0]["end"] == 40.0
    assert finalized[0]["duration"] == 40.0
    assert finalized[0]["transcript_quote"] == "Opening hook statement. Second sentence inside limit."
    assert finalized[0]["thumbnail_url"] == "/assets/sources/video_finalize/thumb_0.jpg"
    assert (video_dir / "thumb_0.jpg").exists()
    assert len([c for c in adapter.calls if c[0] == "ffprobe_info"]) == 0
    assert len([c for c in adapter.calls if c[0] == "run_ffmpeg"]) == 1

    persisted = json.loads((video_dir / "hooks.json").read_text())
    assert len(persisted) == 1
    assert persisted[0]["end"] == 40.0


def test_finalize_discovered_hooks_invokes_on_hooks_persisted_only_after_write(tmp_path, fake_transcoder):
    """on_hooks_persisted fires only when hooks.json is actually written atomically."""
    video_dir = tmp_path / "video_persist_cb"
    video_dir.mkdir()
    video_file = video_dir / "preview.mp4"
    video_file.touch()
    video_info = {"file_path": str(video_file), "duration": 90.0, "folder_name": "video_persist_cb"}
    raw_hooks = [{"start": 5.0, "end": 25.0, "theme": "Saved Hook", "virality_score": 88}]

    engine = HookDiscoveryEngine(media_transcoder=fake_transcoder)
    calls = []

    engine.finalize_discovered_hooks(
        raw_hooks,
        video_info,
        on_hooks_persisted=lambda: calls.append("persisted"),
    )
    assert calls == ["persisted"]
    assert (video_dir / "hooks.json").exists()

    calls.clear()
    engine.finalize_discovered_hooks(
        [],
        video_info,
        on_hooks_persisted=lambda: calls.append("persisted"),
    )
    assert calls == []

    calls.clear()
    engine.finalize_discovered_hooks(
        raw_hooks,
        {},
        on_hooks_persisted=lambda: calls.append("persisted"),
    )
    assert calls == []

    calls.clear()
    with patch("core.hook_discovery_engine.os.replace", side_effect=OSError("disk full")):
        returned = engine.finalize_discovered_hooks(
            raw_hooks,
            video_info,
            on_hooks_persisted=lambda: calls.append("persisted"),
        )
    assert len(returned) == 1
    assert calls == []
    assert list(video_dir.glob("hooks.json.*.tmp")) == []


def test_finalize_discovered_hooks_empty_returns_empty_and_preserves_existing_cache(tmp_path, fake_transcoder):
    """Empty raw or fully-filtered hooks return [] without writing or overwriting hooks.json."""
    video_dir = tmp_path / "video_empty_finalize"
    video_dir.mkdir()
    video_file = video_dir / "preview.mp4"
    video_file.touch()
    hooks_file = video_dir / "hooks.json"
    existing = [{"start": 5.0, "end": 25.0, "theme": "Existing Hook"}]
    hooks_file.write_text(json.dumps(existing))

    engine = HookDiscoveryEngine(media_transcoder=fake_transcoder)
    video_info = {"file_path": str(video_file), "duration": 90.0, "folder_name": "video_empty_finalize"}

    assert engine.finalize_discovered_hooks([], video_info) == []
    assert json.loads(hooks_file.read_text()) == existing

    out_of_bounds_hooks = [{"start": 200.0, "end": 220.0, "theme": "Dropped During Sanitize"}]
    assert engine.finalize_discovered_hooks(out_of_bounds_hooks, video_info) == []
    assert json.loads(hooks_file.read_text()) == existing

    no_cache_dir = tmp_path / "video_no_cache"
    no_cache_dir.mkdir()
    no_cache_file = no_cache_dir / "preview.mp4"
    no_cache_file.touch()
    no_cache_info = {"file_path": str(no_cache_file), "duration": 90.0, "folder_name": "video_no_cache"}
    assert engine.finalize_discovered_hooks([], no_cache_info) == []
    assert engine.finalize_discovered_hooks(out_of_bounds_hooks, no_cache_info) == []
    assert not (no_cache_dir / "hooks.json").exists()

def test_sanitize_and_prepare_hooks_clamping_and_bounds(tmp_path, fake_transcoder):
    video_dir = tmp_path / "video_source_6"
    video_dir.mkdir()
    video_file = video_dir / "video.mp4"
    video_file.touch()
    
    engine = HookDiscoveryEngine(media_transcoder=fake_transcoder)
    video_info = {
        "file_path": str(video_file),
        "duration": 300.0,
        "folder_name": "video_source_6"
    }
    
    raw_hooks = [
        # Out of bounds: start before 0
        {"start": -5.0, "end": 20.0, "title": "Negative Start"},
        # Out of bounds: start >= video duration
        {"start": 305.0, "end": 320.0, "title": "Past Duration"},
        # Dur < MIN_DUR (15s): 10.0 to 15.0 (5s) -> clamped to 10.0 to 25.0 (15s)
        {"start": 10.0, "end": 15.0, "title": "Too Short"},
        # Dur > MAX_DUR (180s): 0.0 to 250.0 -> clamped to 0.0 to 180.0 (180s)
        {"start": 0.0, "end": 250.0, "title": "Too Long"},
        # Normal hook
        {"start": 30.123, "end": 60.456, "title": "Normal"}
    ]
    
    cleaned = engine.sanitize_and_prepare_hooks(raw_hooks, video_info)
    assert len(cleaned) == 3
    
    # Check clamped short
    assert cleaned[0]["title"] == "Too Short"
    assert cleaned[0]["start"] == 10.0
    assert cleaned[0]["end"] == 25.0
    assert cleaned[0]["duration"] == 15.0
    
    # Check clamped long
    assert cleaned[1]["title"] == "Too Long"
    assert cleaned[1]["start"] == 0.0
    assert cleaned[1]["end"] == 180.0
    assert cleaned[1]["duration"] == 180.0
    
    # Check rounding
    assert cleaned[2]["title"] == "Normal"
    assert cleaned[2]["start"] == 30.12
    assert cleaned[2]["end"] == 60.46
    assert cleaned[2]["duration"] == 30.33
    
    # Check thumbnails generated via transcoder
    assert cleaned[0]["thumbnail_url"] == "/assets/sources/video_source_6/thumb_10.jpg"
    assert (video_dir / "thumb_10.jpg").exists()

def test_transient_error_retry(sample_transcript, sample_gemini_response, fake_transcoder):
    class TransientClient(GenAIClient):
        def __init__(self):
            self.calls = 0
        def generate_json(self, prompt, model_name):
            self.calls += 1
            if self.calls == 1:
                raise MockAPIError("503 UNAVAILABLE. This model is currently experiencing high demand.", 503)
            return sample_gemini_response

    sleep_calls = []
    client = TransientClient()
    engine = HookDiscoveryEngine(
        genai_client=client,
        media_transcoder=fake_transcoder,
        sleep_fn=sleep_calls.append,
    )

    hooks = engine.discover_from_transcript(sample_transcript)
    assert len(hooks) == 2
    assert client.calls == 2
    assert sleep_calls == [2.0]

def test_fatal_error_fails_immediately(sample_transcript, fake_transcoder):
    class FatalClient(GenAIClient):
        def __init__(self):
            self.calls = 0
        def generate_json(self, prompt, model_name):
            self.calls += 1
            raise MockAPIError("Auth Failed API_KEY_INVALID AIzaSyTestSecretKey12345", 401)

    client = FatalClient()
    engine = HookDiscoveryEngine(
        genai_client=client,
        media_transcoder=fake_transcoder,
        sleep_fn=lambda _: None,
    )

    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert client.calls == 1
    assert exc_info.value.detail.origin == "config"
    assert exc_info.value.detail.code == "auth_error"
    assert exc_info.value.detail.retryable is False
    assert "AIzaSyTestSecretKey12345" not in (exc_info.value.detail.raw_error or "")
    assert "AIza***REDACTED***" in (exc_info.value.detail.raw_error or "")


def test_retry_exhaustion_on_transient_rate_limit(sample_transcript, fake_transcoder):
    """Verify that persistent 503 high demand retries 3 times with 2s -> 4s backoff and raises provider error."""
    class PersistentFailureMockClient(GenAIClient):
        def __init__(self):
            self.call_count = 0
        def generate_json(self, prompt, model_name):
            self.call_count += 1
            raise MockAPIError("503 UNAVAILABLE. This model is currently experiencing high demand.", 503)

    sleep_calls = []
    mock_client = PersistentFailureMockClient()
    engine = HookDiscoveryEngine(
        genai_client=mock_client,
        media_transcoder=fake_transcoder,
        sleep_fn=sleep_calls.append,
    )

    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert mock_client.call_count == 3
    assert sleep_calls == [2.0, 4.0]
    assert exc_info.value.detail.origin == "provider"
    assert exc_info.value.detail.code == "high_demand"
    assert exc_info.value.detail.retryable is True
    assert "Gemini's side" in exc_info.value.detail.message


def test_group_words_into_sentences(fake_transcoder):
    """Verify that _group_words_into_sentences correctly groups word-level and sentence-level inputs."""
    engine = HookDiscoveryEngine(genai_client=MockGenAIClient(), media_transcoder=fake_transcoder)
    
    # 1. Test word-level input
    word_level = [
        {"start": 0.0, "duration": 0.5, "text": "Hello"},
        {"start": 0.5, "duration": 0.5, "text": "world."},
        {"start": 1.0, "duration": 0.5, "text": "This"},
        {"start": 1.5, "duration": 0.5, "text": "is"},
        {"start": 2.0, "duration": 0.5, "text": "a"},
        {"start": 2.5, "duration": 0.5, "text": "test."},
    ]
    grouped = engine._group_words_into_sentences(word_level)
    assert len(grouped) == 2
    assert grouped[0]["text"] == "Hello world."
    assert grouped[0]["start"] == 0.0
    assert abs(grouped[0]["duration"] - 1.0) < 1e-5
    
    assert grouped[1]["text"] == "This is a test."
    assert grouped[1]["start"] == 1.0
    assert abs(grouped[1]["duration"] - 2.0) < 1e-5

    # 2. Test max_words limit
    many_words = [{"start": float(i), "duration": 1.0, "text": f"word{i}"} for i in range(25)]
    grouped_limit = engine._group_words_into_sentences(many_words, max_words=10)
    assert len(grouped_limit) == 3
    assert len(grouped_limit[0]["text"].split()) == 10
    assert len(grouped_limit[1]["text"].split()) == 10
    assert len(grouped_limit[2]["text"].split()) == 5

    # 3. Test silence gap limit
    silence_input = [
        {"start": 0.0, "duration": 1.0, "text": "first"},
        {"start": 1.0, "duration": 1.0, "text": "second"},
        {"start": 5.0, "duration": 1.0, "text": "third"},
    ]
    grouped_silence = engine._group_words_into_sentences(silence_input, max_silence=2.0)
    assert len(grouped_silence) == 2
    assert grouped_silence[0]["text"] == "first second"
    assert grouped_silence[1]["text"] == "third"


def test_hook_discovery_virality_score_fallback(sample_transcript, fake_transcoder):
    """Verify fallback defaults if LLM output omits virality_score or virality_reason."""
    raw_response = json.dumps([
        {
            "start": 0.0,
            "end": 30.0,
            "duration_seconds": 30.0,
            "transcript_quote": "Hook without virality quote",
            "theme": "Fallback Hook",
        }
    ])
    
    mock_client = MockGenAIClient(raw_response)
    engine = HookDiscoveryEngine(genai_client=mock_client, media_transcoder=fake_transcoder)
    
    result = engine.discover_from_transcript(sample_transcript)
    assert len(result) == 1
    assert result[0]["virality_score"] >= 0
    assert "virality_reason" in result[0]


def test_deprecated_hook_generator_compat_shims_removed(fake_transcoder):
    """Deprecated find_hooks_from_transcript and hook_generator shims have been removed."""
    engine = HookDiscoveryEngine(genai_client=MockGenAIClient(), media_transcoder=fake_transcoder)
    assert not hasattr(engine, "find_hooks_from_transcript")
    assert not hasattr(engine, "hook_generator")


def test_discover_from_transcript_uses_default_and_dynamic_config_models(
    sample_transcript, sample_gemini_response, fake_transcoder
):
    """Models are ordered Free Tier Available then Paid Only with gemini-helium as default and dynamic config updates."""
    assert [m["id"] for m in HOOK_DISCOVERY_MODELS] == [
        "gemini-helium",
        "gemini-4-hydrogen",
        "gemini-3.8-flash",
        "gemini-3.6-flash",
        "gemini-3.5-flash-lite",
        "gemini-4-carbon",
        "gemini-4-neon",
    ]
    config_store = InMemoryConfigStore()
    mock_client = MockGenAIClient(sample_gemini_response)
    engine = HookDiscoveryEngine(
        config_store=config_store,
        genai_client=mock_client,
        media_transcoder=fake_transcoder,
    )

    engine.discover_from_transcript(sample_transcript)
    assert mock_client.last_model_name == DEFAULT_GEMINI_MODEL == "gemini-helium"

    config_store.set("GEMINI_MODEL", "gemini-2.5-flash")
    engine.discover_from_transcript(sample_transcript)
    assert mock_client.last_model_name == "gemini-helium"

    config_store.set("GEMINI_MODEL", "gemini-4-hydrogen")
    engine.discover_from_transcript(sample_transcript)
    assert mock_client.last_model_name == "gemini-4-hydrogen"

    config_store.set("GEMINI_MODEL", "gemini-3.8-flash")
    engine.discover_from_transcript(sample_transcript)
    assert mock_client.last_model_name == "gemini-3.8-flash"

    config_store.set("GEMINI_MODEL", "gemini-3.6-flash")
    engine.discover_from_transcript(sample_transcript)
    assert mock_client.last_model_name == "gemini-3.6-flash"

    config_store.set("GEMINI_MODEL", "gemini-3.5-flash-lite")
    engine.discover_from_transcript(sample_transcript)
    assert mock_client.last_model_name == "gemini-3.5-flash-lite"

    config_store.set("GEMINI_MODEL", "gemini-4-carbon")
    engine.discover_from_transcript(sample_transcript)
    assert mock_client.last_model_name == "gemini-4-carbon"

    config_store.set("GEMINI_MODEL", "gemini-4-neon")
    engine.discover_from_transcript(sample_transcript)
    assert mock_client.last_model_name == "gemini-4-neon"


def test_quota_exhaustion_fails_fast_without_retries_or_downgrade(sample_transcript, fake_transcoder):
    """429/quota errors must fail fast on the first attempt with actionable model guidance."""
    config_store = InMemoryConfigStore({"GEMINI_MODEL": "gemini-3.8-flash"})

    class QuotaClient(GenAIClient):
        def __init__(self):
            self.calls = 0
            self.models_called = []

        def generate_json(self, prompt, model_name):
            self.calls += 1
            self.models_called.append(model_name)
            raise MockAPIError("429 RESOURCE_EXHAUSTED Quota exceeded", 429)

    client = QuotaClient()
    engine = HookDiscoveryEngine(
        config_store=config_store,
        genai_client=client,
        media_transcoder=fake_transcoder,
    )

    with pytest.raises(HookDiscoveryQuotaError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert client.calls == 1
    assert client.models_called == ["gemini-3.8-flash"]
    assert "Gemini 3.8 Flash" in str(exc_info.value)
    assert "Gemini 3.5 Flash-Lite" in str(exc_info.value)


def test_quota_exhaustion_on_fallback_model_names_active_model(sample_transcript, fake_transcoder):
    """When already on gemini-3.5-flash-lite, 429 error avoids suggesting switching to itself."""
    config_store = InMemoryConfigStore({"GEMINI_MODEL": "gemini-3.5-flash-lite"})

    class QuotaClient(GenAIClient):
        def __init__(self):
            self.calls = 0

        def generate_json(self, prompt, model_name):
            self.calls += 1
            raise MockAPIError("Quota exceeded for free tier", 429)

    client = QuotaClient()
    engine = HookDiscoveryEngine(
        config_store=config_store,
        genai_client=client,
        media_transcoder=fake_transcoder,
    )

    with pytest.raises(HookDiscoveryQuotaError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert client.calls == 1
    assert "Gemini 3.5 Flash-Lite" in str(exc_info.value)
    assert "Switch to" not in str(exc_info.value)


def test_quota_exhaustion_on_default_model_recommends_flash_lite_fallback(sample_transcript, fake_transcoder):
    """429 quota error on gemini-3.6-flash advises switching to Gemini 3.5 Flash-Lite."""
    config_store = InMemoryConfigStore({"GEMINI_MODEL": "gemini-3.6-flash"})

    class QuotaClient(GenAIClient):
        def __init__(self):
            self.calls = 0

        def generate_json(self, prompt, model_name):
            self.calls += 1
            raise MockAPIError("Quota exceeded for free tier", 429)

    client = QuotaClient()
    engine = HookDiscoveryEngine(
        config_store=config_store,
        genai_client=client,
        media_transcoder=fake_transcoder,
    )

    with pytest.raises(HookDiscoveryQuotaError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert client.calls == 1
    assert "Gemini 3.6 Flash" in str(exc_info.value)
    assert "Gemini 3.5 Flash-Lite" in str(exc_info.value)


def test_quota_exhaustion_on_gemini_4_hydrogen_recommends_flash_lite_fallback(
    sample_transcript, fake_transcoder
):
    """429 quota error on gemini-4-hydrogen names Gemini 4 Hydrogen and recommends Gemini 3.5 Flash-Lite."""
    config_store = InMemoryConfigStore({"GEMINI_MODEL": "gemini-4-hydrogen"})

    class QuotaClient(GenAIClient):
        def __init__(self):
            self.calls = 0

        def generate_json(self, prompt, model_name):
            self.calls += 1
            raise MockAPIError("Quota exceeded for free tier", 429)

    client = QuotaClient()
    engine = HookDiscoveryEngine(
        config_store=config_store,
        genai_client=client,
        media_transcoder=fake_transcoder,
    )

    with pytest.raises(HookDiscoveryQuotaError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert client.calls == 1
    assert "Gemini 4 Hydrogen" in str(exc_info.value)
    assert "Gemini 3.5 Flash-Lite" in str(exc_info.value)


def test_quota_exhaustion_on_paid_only_carbon_gives_billing_guidance(
    sample_transcript, fake_transcoder
):
    """429 quota error on gemini-4-carbon gives billing guidance and avoids free-tier assumptions."""
    config_store = InMemoryConfigStore({"GEMINI_MODEL": "gemini-4-carbon"})

    class QuotaClient(GenAIClient):
        def __init__(self):
            self.calls = 0

        def generate_json(self, prompt, model_name):
            self.calls += 1
            raise MockAPIError("429 RESOURCE_EXHAUSTED Quota exceeded", 429)

    client = QuotaClient()
    engine = HookDiscoveryEngine(
        config_store=config_store,
        genai_client=client,
        media_transcoder=fake_transcoder,
    )

    with pytest.raises(HookDiscoveryQuotaError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    msg = str(exc_info.value)
    assert client.calls == 1
    assert "Gemini 4 Carbon" in msg
    assert "billing" in msg.lower()
    assert "Gemini Helium" in msg
    assert "Gemini 3.5 Flash-Lite" in msg
    assert "free-tier" not in msg.lower()
    assert "free tier" not in msg.lower()


def test_missing_api_key_raises_config_error(sample_transcript, fake_transcoder, monkeypatch):
    """Missing API key raises structured config/missing_api_key error instead of returning []."""
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    engine = HookDiscoveryEngine(
        config_store=InMemoryConfigStore(),
        genai_client=None,
        media_transcoder=fake_transcoder,
        sleep_fn=lambda _: None,
    )
    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert exc_info.value.detail.origin == "config"
    assert exc_info.value.detail.code == "missing_api_key"
    assert exc_info.value.detail.retryable is False


def test_model_unavailable_404_fails_fast(sample_transcript, fake_transcoder):
    class MissingModelClient(GenAIClient):
        def __init__(self):
            self.calls = 0

        def generate_json(self, prompt, model_name):
            self.calls += 1
            raise MockAPIError("404 NOT_FOUND model not found", 404)

    client = MissingModelClient()
    engine = HookDiscoveryEngine(
        genai_client=client,
        media_transcoder=fake_transcoder,
        sleep_fn=lambda _: None,
    )
    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert client.calls == 1
    assert exc_info.value.detail.origin == "provider"
    assert exc_info.value.detail.code == "model_unavailable"
    assert exc_info.value.detail.retryable is False


def test_network_timeout_retries_and_raises_network_error(sample_transcript, fake_transcoder):
    class TimeoutClient(GenAIClient):
        def __init__(self):
            self.calls = 0

        def generate_json(self, prompt, model_name):
            self.calls += 1
            raise ConnectionError("Connection timed out while contacting generativelanguage.googleapis.com")

    sleep_calls = []
    client = TimeoutClient()
    engine = HookDiscoveryEngine(
        genai_client=client,
        media_transcoder=fake_transcoder,
        sleep_fn=sleep_calls.append,
    )
    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert client.calls == 3
    assert sleep_calls == [2.0, 4.0]
    assert exc_info.value.detail.origin == "network"
    assert exc_info.value.detail.code == "network_error"
    assert exc_info.value.detail.retryable is True


def test_invalid_json_output_retries_and_raises_output_error(sample_transcript, fake_transcoder):
    class BadJsonClient(GenAIClient):
        def __init__(self):
            self.calls = 0

        def generate_json(self, prompt, model_name):
            self.calls += 1
            return "{not valid json"

    client = BadJsonClient()
    engine = HookDiscoveryEngine(
        genai_client=client,
        media_transcoder=fake_transcoder,
        sleep_fn=lambda _: None,
    )
    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert client.calls == 3
    assert exc_info.value.detail.origin == "output"
    assert exc_info.value.detail.code == "invalid_response"
    assert exc_info.value.detail.retryable is True


@pytest.mark.parametrize("raw_key", ["your_gemini_api_key_here", "[]"])
def test_placeholder_or_empty_json_api_key_raises_missing_api_key(
    sample_transcript, fake_transcoder, monkeypatch, raw_key
):
    """Placeholder or empty JSON-array API key configs classify as missing_api_key, not auth_error."""
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    engine = HookDiscoveryEngine(
        config_store=InMemoryConfigStore({"GEMINI_API_KEY": raw_key}),
        genai_client=None,
        media_transcoder=fake_transcoder,
        sleep_fn=lambda _: None,
    )
    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert exc_info.value.detail.origin == "config"
    assert exc_info.value.detail.code == "missing_api_key"
    assert exc_info.value.detail.retryable is False


def test_non_ascii_api_key_fails_fast_as_config_auth_error(
    sample_transcript, fake_transcoder, monkeypatch
):
    """Non-ASCII API key fails fast as config/auth_error with zero retries and no SDK call."""
    from core.genai_client import GeminiGenAIClient

    bad_key = "AQ.Ab8RNhookbad\u00e5\u222b"
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    GeminiGenAIClient.clear_degradation(bad_key)
    sleep_calls = []

    try:
        engine = HookDiscoveryEngine(
            config_store=InMemoryConfigStore({"GEMINI_API_KEY": bad_key}),
            genai_client=None,
            media_transcoder=fake_transcoder,
            sleep_fn=sleep_calls.append,
        )
        with patch("google.genai.Client") as mock_genai_client:
            with pytest.raises(HookDiscoveryError) as exc_info:
                engine.discover_from_transcript(sample_transcript)

        mock_genai_client.assert_not_called()
        assert sleep_calls == []
        assert exc_info.value.detail.origin == "config"
        assert exc_info.value.detail.code == "auth_error"
        assert exc_info.value.detail.retryable is False
    finally:
        GeminiGenAIClient.clear_degradation(bad_key)


@pytest.mark.parametrize(
    "raw_key",
    [
        None,
        "",
        "   ",
        "your_gemini_api_key_here",
        "[]",
        json.dumps([{"title": "Default", "value": "your_api_key_here"}]),
    ],
)
def test_ensure_api_key_ready_missing_or_placeholder_raises_missing_api_key(
    fake_transcoder, monkeypatch, raw_key
):
    """Missing, blank, or placeholder API key configs fail preflight with config/missing_api_key."""
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    store = InMemoryConfigStore({} if raw_key is None else {"GEMINI_API_KEY": raw_key})
    engine = HookDiscoveryEngine(
        config_store=store,
        genai_client=None,
        media_transcoder=fake_transcoder,
    )

    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.ensure_api_key_ready()

    assert exc_info.value.detail.origin == "config"
    assert exc_info.value.detail.code == "missing_api_key"
    assert exc_info.value.detail.retryable is False


@pytest.mark.parametrize(
    "raw_key",
    [
        "AIza bad key",
        "AIza\nline-break",
        "AQ.Ab8RNbad\u00e5\u222b",
        "your_api_key_here, AIza bad key",
        json.dumps(
            [
                {"title": "Bad 1", "value": "AIza bad key"},
                {"title": "Bad 2", "value": "AQ.bad\u00e5"},
            ]
        ),
    ],
)
def test_ensure_api_key_ready_all_malformed_keys_raise_auth_error(
    fake_transcoder, monkeypatch, raw_key
):
    """When every configured non-placeholder key fails character validation, raise config/auth_error."""
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    engine = HookDiscoveryEngine(
        config_store=InMemoryConfigStore({"GEMINI_API_KEY": raw_key}),
        genai_client=None,
        media_transcoder=fake_transcoder,
    )

    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.ensure_api_key_ready()

    assert exc_info.value.detail.origin == "config"
    assert exc_info.value.detail.code == "auth_error"
    assert exc_info.value.detail.retryable is False


@pytest.mark.parametrize(
    "raw_key",
    [
        "AIza bad key, AIzaSyValidFallbackKey123",
        json.dumps(
            [
                {"title": "Bad", "value": "AQ.bad\u00e5"},
                {"title": "Good", "value": "AIzaSyValidFallbackKey123"},
            ]
        ),
    ],
)
def test_ensure_api_key_ready_passes_when_at_least_one_key_is_valid(
    fake_transcoder, monkeypatch, raw_key
):
    """Multi-key configs pass preflight when at least one non-placeholder key is valid."""
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    engine = HookDiscoveryEngine(
        config_store=InMemoryConfigStore({"GEMINI_API_KEY": raw_key}),
        genai_client=None,
        media_transcoder=fake_transcoder,
    )

    engine.ensure_api_key_ready()


def test_ensure_api_key_ready_uses_fallback_config_store_when_engine_store_is_none(
    fake_transcoder, monkeypatch
):
    """fallback_config_store is consulted when HookDiscoveryEngine has no config_store."""
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    engine = HookDiscoveryEngine(
        config_store=None,
        genai_client=None,
        media_transcoder=fake_transcoder,
    )

    engine.ensure_api_key_ready(fallback_config_store={"GEMINI_API_KEY": "AIzaSyFallbackValid123"})

    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.ensure_api_key_ready(fallback_config_store={})

    assert exc_info.value.detail.origin == "config"
    assert exc_info.value.detail.code == "missing_api_key"


def test_ensure_api_key_ready_skips_key_check_for_injected_client(
    fake_transcoder, monkeypatch
):
    """Engines with an injected genai_client pass preflight even when config_store is empty."""
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    engine = HookDiscoveryEngine(
        config_store=InMemoryConfigStore({}),
        genai_client=MockGenAIClient("[]"),
        media_transcoder=fake_transcoder,
    )

    engine.ensure_api_key_ready()


def test_json_decode_error_with_http_like_numbers_classifies_as_invalid_response(
    sample_transcript, fake_transcoder
):
    """Malformed JSON offsets like 'column 400 (char 500)' must classify as output/invalid_response."""
    class JsonOffsetErrorClient(GenAIClient):
        def generate_json(self, prompt, model_name):
            raise json.JSONDecodeError("Expecting value", "{bad", 500)

    engine = HookDiscoveryEngine(
        genai_client=JsonOffsetErrorClient(),
        media_transcoder=fake_transcoder,
        sleep_fn=lambda _: None,
    )
    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert exc_info.value.detail.origin == "output"
    assert exc_info.value.detail.code == "invalid_response"


def test_timeout_with_5000ms_classifies_as_network_error(sample_transcript, fake_transcoder):
    """Timeout message containing '5000ms' must classify as network/network_error, not provider 500."""
    class MillisecondTimeoutClient(GenAIClient):
        def generate_json(self, prompt, model_name):
            raise TimeoutError("Read timed out after 5000ms")

    engine = HookDiscoveryEngine(
        genai_client=MillisecondTimeoutClient(),
        media_transcoder=fake_transcoder,
        sleep_fn=lambda _: None,
    )
    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert exc_info.value.detail.origin == "network"
    assert exc_info.value.detail.code == "network_error"


def test_discover_slices_verbatim_transcript_quote_when_llm_omits_it(fake_transcoder):
    """When LLM omits transcript_quote, engine deterministically slices verbatim text from [start, end]."""
    transcript = [
        {"start": 0.0, "duration": 5.0, "text": "Preceding intro banter."},
        {"start": 10.0, "duration": 15.0, "text": "First real hook opening sentence."},
        {"start": 25.0, "duration": 15.0, "text": "Payoff punchline lands here."},
        {"start": 40.0, "duration": 10.0, "text": "Following unrelated topic."},
    ]
    llm_response = json.dumps([
        {
            "start": 10.0,
            "end": 40.0,
            "theme": "Real Hook",
            "virality_score": 88,
            "virality_reason": "Sharp insight with clear payoff.",
        }
    ])
    mock_client = MockGenAIClient(llm_response)
    engine = HookDiscoveryEngine(genai_client=mock_client, media_transcoder=fake_transcoder)

    hooks = engine.discover_from_transcript(transcript, video_info={"duration": 60.0})
    assert len(hooks) == 1
    assert hooks[0]["transcript_quote"] == "First real hook opening sentence. Payoff punchline lands here."
    assert "Preceding intro banter" not in hooks[0]["transcript_quote"]
    assert "Following unrelated topic" not in hooks[0]["transcript_quote"]
    assert hooks[0]["duration_seconds"] == 30.0


def test_discover_preserves_existing_quote_when_transcript_range_empty(fake_transcoder):
    """Fallback preserves pre-existing quote (or sets empty string) if sliced range has no words."""
    transcript = [
        {"start": 0.0, "duration": 5.0, "text": "Only early audio."},
    ]
    llm_response = json.dumps([
        {
            "start": 30.0,
            "end": 60.0,
            "transcript_quote": "Legacy quote preserved.",
            "theme": "Out Of Range With Legacy Quote",
            "virality_score": 82,
            "virality_reason": "Fallback check.",
        },
        {
            "start": 70.0,
            "end": 100.0,
            "theme": "Out Of Range Without Quote",
            "virality_score": 76,
            "virality_reason": "Empty quote check.",
        },
    ])
    mock_client = MockGenAIClient(llm_response)
    engine = HookDiscoveryEngine(genai_client=mock_client, media_transcoder=fake_transcoder)

    hooks = engine.discover_from_transcript(transcript, video_info={"duration": 120.0})
    assert len(hooks) == 2
    assert hooks[0]["transcript_quote"] == "Legacy quote preserved."
    assert hooks[1]["transcript_quote"] == ""


def test_discover_deduplicates_heavy_overlaps_and_keeps_back_to_back_hooks(fake_transcoder):
    """Deduplicates >20% overlap keeping highest virality_score, while touching/slight overlaps survive."""
    transcript = [
        {"start": 0.0, "duration": 200.0, "text": "Continuous multi-topic podcast conversation."},
    ]
    # 1. Back-to-back pair: [0, 50] (score 91) and [50, 100] (score 84) -> both survive (0% overlap)
    # 2. Heavy overlap pair A (longer higher): [200, 280] (80s, score 95) vs [220, 260] (40s, score 89) -> 40/40 = 100% > 20% -> [200, 280] wins
    # 3. Heavy overlap pair B (shorter higher): [300, 380] (80s, score 78) vs [310, 350] (40s, score 93) -> 40/40 = 100% > 20% -> [310, 350] wins
    # 4. Slight overlap <= 20%: [400, 460] (60s, score 86) vs [450, 510] (60s, score 80) -> 10/60 = 16.7% <= 20% -> both survive
    llm_response = json.dumps([
        {"start": 0.0, "end": 50.0, "theme": "Back To Back 1", "virality_score": 91},
        {"start": 50.0, "end": 100.0, "theme": "Back To Back 2", "virality_score": 84},
        {"start": 220.0, "end": 260.0, "theme": "Weaker Shorter Overlap", "virality_score": 89},
        {"start": 200.0, "end": 280.0, "theme": "Stronger Longer Overlap", "virality_score": 95},
        {"start": 300.0, "end": 380.0, "theme": "Weaker Longer Overlap", "virality_score": 78},
        {"start": 310.0, "end": 350.0, "theme": "Stronger Shorter Overlap", "virality_score": 93},
        {"start": 400.0, "end": 460.0, "theme": "Slight Overlap 1", "virality_score": 86},
        {"start": 450.0, "end": 510.0, "theme": "Slight Overlap 2", "virality_score": 80},
    ])
    mock_client = MockGenAIClient(llm_response)
    engine = HookDiscoveryEngine(genai_client=mock_client, media_transcoder=fake_transcoder)

    hooks = engine.discover_from_transcript(transcript, video_info={"duration": 600.0})
    themes = [h["theme"] for h in hooks]
    assert "Stronger Longer Overlap" in themes
    assert "Weaker Shorter Overlap" not in themes
    assert "Stronger Shorter Overlap" in themes
    assert "Weaker Longer Overlap" not in themes
    assert "Back To Back 1" in themes
    assert "Back To Back 2" in themes
    assert "Slight Overlap 1" in themes
    assert "Slight Overlap 2" in themes
    assert len(hooks) == 6


def test_discover_preserves_tier3_hooks_sorted_descending(fake_transcoder):
    """Borderline Tier 3 hooks (<75) are preserved alongside higher tiers, sorted descending."""
    transcript = [{"start": 0.0, "duration": 300.0, "text": "Full timeline discussion."}]
    llm_response = json.dumps([
        {"start": 0.0, "end": 40.0, "theme": "Low", "virality_score": 68},
        {"start": 50.0, "end": 90.0, "theme": "Top", "virality_score": 94},
        {"start": 100.0, "end": 140.0, "theme": "Borderline", "virality_score": 72},
        {"start": 150.0, "end": 190.0, "theme": "Strong", "virality_score": 83},
    ])
    engine = HookDiscoveryEngine(genai_client=MockGenAIClient(llm_response), media_transcoder=fake_transcoder)

    hooks = engine.discover_from_transcript(transcript, video_info={"duration": 300.0})
    assert [h["virality_score"] for h in hooks] == [94, 83, 72, 68]


def test_discover_derives_video_duration_from_transcript_when_metadata_missing(fake_transcoder):
    """Falls back to transcript span when video_info is absent or lacks positive duration."""
    transcript = [
        {"start": 0.0, "duration": 450.0, "text": "First half of the podcast."},
        {"start": 450.0, "duration": 450.0, "text": "Second half up to fifteen minutes."},
    ]
    llm_response = json.dumps([
        {"start": 10.0, "end": 50.0, "theme": "Early Clip", "virality_score": 88}
    ])

    for info in (None, {"duration": None}, {"duration": 0}):
        mock_client = MockGenAIClient(llm_response)
        engine = HookDiscoveryEngine(genai_client=mock_client, media_transcoder=fake_transcoder)
        engine.discover_from_transcript(transcript, video_info=info)

        assert mock_client.last_prompt is not None
        assert "VIDEO DURATION: The total length is 900.0 seconds" in mock_client.last_prompt
        assert "COVERAGE SANITY CHECK" in mock_client.last_prompt


def test_group_words_into_sentences_normalizes_overlapping_captions(fake_transcoder):
    """Overlapping/backwards-jumping YouTube caption runs become strictly monotonic in spoken order."""
    overlapping_words = [
        {"start": 0.12, "duration": 0.613, "text": "Yuk,"},
        {"start": 0.733, "duration": 0.613, "text": "sekarang"},
        {"start": 1.346, "duration": 0.614, "text": "kita"},
        {"start": 1.96, "duration": 1.84, "text": "jendela."},
        # Next caption starts earlier than previous caption's stretched display end
        {"start": 1.80, "duration": 0.567, "text": "Makannya"},
        {"start": 2.367, "duration": 0.567, "text": "kita"},
        {"start": 2.934, "duration": 2.266, "text": "atur."},
        # Third caption overlaps the second
        {"start": 3.80, "duration": 1.16, "text": "Kalimat"},
        {"start": 4.96, "duration": 1.16, "text": "terakhir."},
    ]
    engine = HookDiscoveryEngine(genai_client=MockGenAIClient(), media_transcoder=fake_transcoder)
    grouped = engine._group_words_into_sentences(overlapping_words)

    assert [g["text"] for g in grouped] == [
        "Yuk, sekarang kita jendela.",
        "Makannya kita atur.",
        "Kalimat terakhir.",
    ]
    for i, seg in enumerate(grouped):
        assert seg["duration"] >= 0.0
        if i > 0:
            prev_end = grouped[i - 1]["start"] + grouped[i - 1]["duration"]
            assert seg["start"] >= grouped[i - 1]["start"]
            assert seg["start"] >= prev_end - 1e-6


def test_discover_resolves_segment_ids_and_passes_structured_config(fake_transcoder):
    """Segment IDs resolve exact timestamps/quotes, strip IDs, skip invalid IDs, and pass temp=0.2 + schema."""
    transcript = [
        {"start": 0.0, "duration": 4.0, "text": "Intro chatter ignored."},
        {"start": 4.0, "duration": 18.0, "text": "Kenapa diet sering gagal padahal sudah olahraga?"},
        {"start": 22.0, "duration": 20.0, "text": "Karena jendela makan dan hormon insulin belum diatur."},
        {"start": 42.0, "duration": 5.0, "text": "Closing remark."},
    ]
    llm_response = json.dumps([
        {
            "theme": "Kenapa diet sering gagal",
            "start_id": 1,
            "end_id": 2,
            "virality_score": 91,
            "virality_reason": "Clear question and complete hormonal payoff.",
        },
        {
            "theme": "Out of bounds id",
            "start_id": 99,
            "end_id": 102,
            "virality_score": 80,
            "virality_reason": "Invalid segment id should be skipped.",
        },
    ])
    mock_client = MockGenAIClient(llm_response)
    engine = HookDiscoveryEngine(genai_client=mock_client, media_transcoder=fake_transcoder)

    hooks = engine.discover_from_transcript(
        transcript,
        video_info={"duration": 120.0},
        options=HookDiscoveryOptions(min_duration=30, max_duration=180),
    )

    assert mock_client.last_temperature == 0.2
    assert mock_client.last_response_schema is HOOK_DISCOVERY_RESPONSE_SCHEMA
    assert mock_client.last_prompt is not None
    assert "[#0 | 0.00s-4.00s] Intro chatter ignored." in mock_client.last_prompt
    assert "[#1 | 4.00s-22.00s] Kenapa diet sering gagal" in mock_client.last_prompt

    assert len(hooks) == 1
    assert hooks[0]["start"] == 4.0
    assert hooks[0]["end"] == 42.0
    assert hooks[0]["duration_seconds"] == 38.0
    assert hooks[0]["transcript_quote"] == (
        "Kenapa diet sering gagal padahal sudah olahraga? "
        "Karena jendela makan dan hormon insulin belum diatur."
    )
    assert "start_id" not in hooks[0]
    assert "end_id" not in hooks[0]


def test_discover_trims_leading_and_trailing_boundary_fillers_preserving_content(fake_transcoder):
    """Standalone transition/backchannel lines are trimmed from boundaries without dropping real content."""
    transcript = [
        {"start": 0.0, "duration": 1.5, "text": "Next."},
        {"start": 1.5, "duration": 1.5, "text": "Oke, next."},
        {"start": 3.0, "duration": 18.0, "text": "Apakah penderita aritmia boleh lari jarak jauh?"},
        {"start": 21.0, "duration": 18.0, "text": "Ini penting: cek dokter dulu karena risikonya 30%."},
        {"start": 39.0, "duration": 2.0, "text": "Oh, gitu ya."},
        {"start": 41.0, "duration": 1.5, "text": "Gitu."},
        {"start": 42.5, "duration": 15.0, "text": "Sebanyak 30%."},
        {"start": 57.5, "duration": 16.0, "text": "Ini penting."},
        {"start": 73.5, "duration": 1.5, "text": "Yeah."},
        {"start": 75.0, "duration": 1.5, "text": "Right."},
        {"start": 76.5, "duration": 1.5, "text": "Oke."},
    ]
    llm_response = json.dumps([
        {
            "theme": "Bolehkah penderita aritmia lari",
            "start_id": 0,
            "end_id": 5,
            "virality_score": 89,
            "virality_reason": "Practical medical guidance.",
        },
        {
            "theme": "Persentase penting tetap utuh",
            "start_id": 6,
            "end_id": 10,
            "virality_score": 82,
            "virality_reason": "Preserves factual number and emphasis.",
        },
    ])
    engine = HookDiscoveryEngine(genai_client=MockGenAIClient(llm_response), media_transcoder=fake_transcoder)

    hooks = engine.discover_from_transcript(
        transcript,
        video_info={"duration": 120.0},
        options=HookDiscoveryOptions(min_duration=30, max_duration=180),
    )

    assert len(hooks) == 2
    assert hooks[0]["start"] == 3.0
    assert hooks[0]["end"] == 39.0
    assert hooks[0]["transcript_quote"] == (
        "Apakah penderita aritmia boleh lari jarak jauh? "
        "Ini penting: cek dokter dulu karena risikonya 30%."
    )
    assert hooks[1]["start"] == 42.5
    assert hooks[1]["end"] == 73.5
    assert hooks[1]["transcript_quote"] == "Sebanyak 30%. Ini penting."


def test_discover_enforces_real_min_duration_with_short_video_exemption(fake_transcoder):
    """Hooks shorter than opts.min_duration are dropped on normal videos, allowed when configurable or short video."""
    transcript = [
        {"start": 0.0, "duration": 17.0, "text": "Short seventeen second segment."},
        {"start": 20.0, "duration": 24.0, "text": "Twenty four second segment."},
        {"start": 50.0, "duration": 36.0, "text": "Complete thirty six second insight with full resolution."},
    ]
    llm_response = json.dumps([
        {"theme": "Hook 17s", "start_id": 0, "end_id": 0, "virality_score": 95},
        {"theme": "Hook 24s", "start_id": 1, "end_id": 1, "virality_score": 90},
        {"theme": "Hook 36s", "start_id": 2, "end_id": 2, "virality_score": 84},
    ])
    engine = HookDiscoveryEngine(genai_client=MockGenAIClient(llm_response), media_transcoder=fake_transcoder)

    hooks_min_30 = engine.discover_from_transcript(
        transcript,
        video_info={"duration": 120.0},
        options=HookDiscoveryOptions(min_duration=30, max_duration=180),
    )
    assert [h["theme"] for h in hooks_min_30] == ["Hook 36s"]

    hooks_min_15 = engine.discover_from_transcript(
        transcript,
        video_info={"duration": 120.0},
        options=HookDiscoveryOptions(min_duration=15, max_duration=180),
    )
    assert [h["theme"] for h in hooks_min_15] == ["Hook 17s", "Hook 24s", "Hook 36s"]

    short_video_hooks = engine.discover_from_transcript(
        [{"start": 0.0, "duration": 17.0, "text": "Compact teaser clip."}],
        video_info={"duration": 18.0},
        options=HookDiscoveryOptions(min_duration=30, max_duration=180),
    )
    assert [h["theme"] for h in short_video_hooks] == ["Hook 17s"]


def test_discover_snaps_overlong_segment_id_span_and_retrims_filler(fake_transcoder):
    """Spans exceeding max_duration snap back to last fitting sentence and re-trim newly exposed trailing filler."""
    transcript = [
        {"start": 0.0, "duration": 20.0, "text": "First complete setup sentence."},
        {"start": 20.0, "duration": 20.0, "text": "Core payoff lands cleanly here."},
        {"start": 40.0, "duration": 5.0, "text": "Oh, gitu ya."},
        {"start": 45.0, "duration": 30.0, "text": "Extra continuation that pushes duration past max limit."},
    ]
    llm_response = json.dumps([
        {
            "theme": "Overlong span snaps cleanly",
            "start_id": 0,
            "end_id": 3,
            "virality_score": 88,
            "virality_reason": "Strong opening payoff.",
        }
    ])
    engine = HookDiscoveryEngine(genai_client=MockGenAIClient(llm_response), media_transcoder=fake_transcoder)

    hooks = engine.discover_from_transcript(
        transcript,
        video_info={"duration": 120.0},
        options=HookDiscoveryOptions(min_duration=30, max_duration=50),
    )

    assert len(hooks) == 1
    assert hooks[0]["start"] == 0.0
    assert hooks[0]["end"] == 40.0
    assert hooks[0]["duration_seconds"] == 40.0
    assert hooks[0]["transcript_quote"] == "First complete setup sentence. Core payoff lands cleanly here."


def test_sanitize_and_prepare_hooks_updates_duration_seconds_and_reslices_on_clamp(tmp_path, fake_transcoder):
    """Clamping an overlong hook in sanitize_and_prepare_hooks snaps to segment boundary and updates quote/duration."""
    video_dir = tmp_path / "video_source_clamp"
    video_dir.mkdir()
    video_file = video_dir / "video.mp4"
    video_file.touch()

    grouped = [
        {"start": 0.0, "duration": 20.0, "text": "Opening premise sentence."},
        {"start": 20.0, "duration": 25.0, "text": "Second payoff sentence."},
        {"start": 45.0, "duration": 35.0, "text": "Trailing long section beyond limit."},
    ]
    raw_hooks = [
        {
            "start": 0.0,
            "end": 80.0,
            "duration_seconds": 80.0,
            "transcript_quote": "Opening premise sentence. Second payoff sentence. Trailing long section beyond limit.",
            "theme": "Overlong Hook",
        }
    ]
    engine = HookDiscoveryEngine(media_transcoder=fake_transcoder)
    cleaned = engine.sanitize_and_prepare_hooks(
        raw_hooks,
        {"file_path": str(video_file), "duration": 120.0, "folder_name": "video_source_clamp"},
        min_duration=30,
        max_duration=50,
        grouped_segments=grouped,
    )

    assert len(cleaned) == 1
    assert cleaned[0]["end"] == 45.0
    assert cleaned[0]["duration"] == 45.0
    assert cleaned[0]["duration_seconds"] == 45.0
    assert cleaned[0]["transcript_quote"] == "Opening premise sentence. Second payoff sentence."


def test_client_refreshes_and_clears_when_config_store_changes(
    sample_transcript, fake_transcoder, monkeypatch
):
    """Config store key updates rebuild or clear HookDiscoveryEngine.client without restart."""
    from core.genai_client import GeminiGenAIClient

    monkeypatch.setenv("GEMINI_API_KEY", "AIzaEnvFallbackKey")
    store = InMemoryConfigStore({"GEMINI_API_KEY": "AIzaInitialKey"})
    engine = HookDiscoveryEngine(
        config_store=store,
        media_transcoder=fake_transcoder,
        sleep_fn=lambda _: None,
    )

    assert isinstance(engine.client, GeminiGenAIClient)
    assert engine.client.api_keys == ["AIzaInitialKey"]

    store.set("GEMINI_API_KEY", "")
    assert engine.client is None
    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.discover_from_transcript(sample_transcript)
    assert exc_info.value.detail.origin == "config"
    assert exc_info.value.detail.code == "missing_api_key"

    store.set("GEMINI_API_KEY", "AIzaReplacementKey")
    assert isinstance(engine.client, GeminiGenAIClient)
    assert engine.client.api_keys == ["AIzaReplacementKey"]


def test_injected_client_is_preserved_across_config_store_changes(fake_transcoder):
    """Explicitly injected or assigned clients are not overwritten when config_store changes."""
    store = InMemoryConfigStore({"GEMINI_API_KEY": "AIzaInitialKey"})
    injected_client = MockGenAIClient("[]")
    engine = HookDiscoveryEngine(
        config_store=store,
        genai_client=injected_client,
        media_transcoder=fake_transcoder,
    )

    store.set("GEMINI_API_KEY", "")
    assert engine.client is injected_client

    rebound_client = MockGenAIClient("[]")
    auto_engine = HookDiscoveryEngine(
        config_store=store,
        media_transcoder=fake_transcoder,
    )
    auto_engine.client = rebound_client
    store.set("GEMINI_API_KEY", "AIzaNewKey")
    assert auto_engine.client is rebound_client


def test_discover_from_transcript_reports_attempt_retries_via_on_attempt(
    sample_transcript, sample_gemini_response, fake_transcoder
):
    class TransientClient(GenAIClient):
        def __init__(self):
            self.calls = 0

        def generate_json(self, prompt, model_name):
            self.calls += 1
            if self.calls == 1:
                raise MockAPIError("503 UNAVAILABLE. This model is currently experiencing high demand.", 503)
            return sample_gemini_response

    attempts = []
    engine = HookDiscoveryEngine(
        genai_client=TransientClient(),
        media_transcoder=fake_transcoder,
        sleep_fn=lambda _: None,
    )
    hooks = engine.discover_from_transcript(
        sample_transcript,
        on_attempt=lambda attempt, max_attempts, status: attempts.append((attempt, max_attempts, status)),
    )

    assert len(hooks) == 2
    assert attempts == [
        (1, 3, "running"),
        (1, 3, "retrying"),
        (2, 3, "running"),
    ]


def test_finalize_discovered_hooks_forwards_frame_progress_and_reports_cached_thumbs(tmp_path):
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder

    video_dir = tmp_path / "video_thumbs"
    video_dir.mkdir()
    video_file = video_dir / "preview.mp4"
    video_file.write_text("video")

    transcoder = MediaTranscoder(adapter=FakeMediaAdapter(default_duration=120.0))
    engine = HookDiscoveryEngine(media_transcoder=transcoder)
    raw_hooks = [
        {"start": 10.0, "end": 40.0, "theme": "First"},
        {"start": 50.0, "end": 85.0, "theme": "Second"},
    ]

    progress_events = []
    finalized = engine.finalize_discovered_hooks(
        raw_hooks,
        {"file_path": str(video_file), "duration": 120.0, "folder_name": "video_thumbs"},
        on_frame_progress=lambda done, total: progress_events.append((done, total)),
    )
    assert len(finalized) == 2
    assert progress_events == [(1, 2), (2, 2)]

    # Second pass when all thumbnails already exist still emits (2, 2)
    cached_events = []
    engine.finalize_discovered_hooks(
        raw_hooks,
        {"file_path": str(video_file), "duration": 120.0, "folder_name": "video_thumbs"},
        on_frame_progress=lambda done, total: cached_events.append((done, total)),
    )
    assert cached_events == [(2, 2)]


def test_discover_from_transcript_respects_cancel_event_and_aborts_backoff(
    sample_transcript, fake_transcoder
):
    import threading
    import time
    from core.gemini_errors import HookDiscoveryCancelledError

    # 1. Already cancelled before starting -> zero calls, zero on_attempt events
    pre_cancel = threading.Event()
    pre_cancel.set()
    calls = []
    attempts = []

    class CountingClient(GenAIClient):
        def generate_json(self, prompt, model_name):
            calls.append(model_name)
            return "[]"

    engine = HookDiscoveryEngine(genai_client=CountingClient(), media_transcoder=fake_transcoder)
    with pytest.raises(HookDiscoveryCancelledError):
        engine.discover_from_transcript(
            sample_transcript,
            on_attempt=lambda a, m, s: attempts.append((a, m, s)),
            cancel_event=pre_cancel,
        )
    assert calls == []
    assert attempts == []

    # 2. Cancel during retry backoff interrupts real wait immediately (well under 0.5s vs 2.0s backoff)
    mid_cancel = threading.Event()
    mid_attempts = []
    backoff_started = threading.Event()

    class FailingOnceClient(GenAIClient):
        def __init__(self):
            self.n = 0

        def generate_json(self, prompt, model_name):
            self.n += 1
            if self.n == 1:
                raise MockAPIError("503 UNAVAILABLE. high demand", 503)
            return "[]"

    def on_attempt(attempt, max_attempts, state):
        mid_attempts.append((attempt, max_attempts, state))
        if state == "retrying":
            backoff_started.set()

    def trigger_cancel():
        assert backoff_started.wait(timeout=1.0)
        time.sleep(0.02)
        mid_cancel.set()

    cancel_thread = threading.Thread(target=trigger_cancel)
    cancel_thread.start()
    engine_real_sleep = HookDiscoveryEngine(
        genai_client=FailingOnceClient(),
        media_transcoder=fake_transcoder,
    )
    started = time.monotonic()
    with pytest.raises(HookDiscoveryCancelledError):
        engine_real_sleep.discover_from_transcript(
            sample_transcript,
            on_attempt=on_attempt,
            cancel_event=mid_cancel,
        )
    elapsed = time.monotonic() - started
    cancel_thread.join(timeout=1.0)

    assert elapsed < 0.5
    assert mid_attempts == [(1, 3, "running"), (1, 3, "retrying")]


def test_discover_steps_down_thinking_level_on_504_and_succeeds(
    sample_transcript, sample_gemini_response, fake_transcoder
):
    """504 on Attempt 1 (MEDIUM) steps down to LOW on Attempt 2 with capped max_attempts=2."""
    class StepDownClient(GenAIClient):
        def __init__(self):
            self.calls = []

        def generate_json(
            self,
            prompt,
            model_name,
            response_schema=None,
            temperature=None,
            thinking_level=None,
            cancel_event=None,
        ):
            self.calls.append((model_name, thinking_level))
            if len(self.calls) == 1:
                raise MockAPIError("504 DEADLINE_EXCEEDED. Deadline expired before operation could complete.", 504)
            return sample_gemini_response

    client = StepDownClient()
    attempts = []
    engine = HookDiscoveryEngine(
        genai_client=client,
        media_transcoder=fake_transcoder,
        model_name="gemini-4-hydrogen",
        sleep_fn=lambda _: None,
    )
    hooks = engine.discover_from_transcript(
        sample_transcript,
        on_attempt=lambda a, m, s: attempts.append((a, m, s)),
    )

    assert len(hooks) == 2
    assert client.calls == [("gemini-4-hydrogen", "MEDIUM"), ("gemini-4-hydrogen", "LOW")]
    assert attempts == [(1, 3, "running"), (1, 2, "retrying"), (2, 2, "running")]


@pytest.mark.parametrize(
    "make_timeout_error",
    [
        lambda: MockAPIError("504 DEADLINE_EXCEEDED. Deadline expired before operation could complete.", 504),
        lambda: httpx.ReadTimeout("The read operation timed out"),
    ],
)
def test_discover_caps_persistent_deadline_timeout_at_two_attempts(
    sample_transcript, fake_transcoder, make_timeout_error
):
    """Persistent 504 or httpx.ReadTimeout caps retries at 2 attempts (MEDIUM -> LOW) and raises provider timeout error."""
    class PersistentTimeoutClient(GenAIClient):
        def __init__(self):
            self.levels = []

        def generate_json(
            self,
            prompt,
            model_name,
            response_schema=None,
            temperature=None,
            thinking_level=None,
            cancel_event=None,
        ):
            self.levels.append(thinking_level)
            raise make_timeout_error()

    sleep_calls = []
    client = PersistentTimeoutClient()
    engine = HookDiscoveryEngine(
        genai_client=client,
        media_transcoder=fake_transcoder,
        model_name="gemini-4-hydrogen",
        sleep_fn=sleep_calls.append,
    )
    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert client.levels == ["MEDIUM", "LOW"]
    assert sleep_calls == [2.0]
    assert exc_info.value.detail.origin == "provider"
    assert exc_info.value.detail.code == "provider_error"
    assert exc_info.value.detail.title == "Gemini timed out analyzing transcript"
    assert "Settings > AI Model" in exc_info.value.detail.hint


def test_discover_503_keeps_medium_then_504_steps_down_to_low_on_attempt_three(
    sample_transcript, sample_gemini_response, fake_transcoder
):
    """Fast 503 keeps MEDIUM on Attempt 2, then 504 on Attempt 2 steps down to LOW on Attempt 3."""
    class MixedTransientClient(GenAIClient):
        def __init__(self):
            self.levels = []

        def generate_json(
            self,
            prompt,
            model_name,
            response_schema=None,
            temperature=None,
            thinking_level=None,
            cancel_event=None,
        ):
            self.levels.append(thinking_level)
            if len(self.levels) == 1:
                raise MockAPIError("503 UNAVAILABLE. high demand", 503)
            if len(self.levels) == 2:
                raise MockAPIError("504 DEADLINE_EXCEEDED", 504)
            return sample_gemini_response

    client = MixedTransientClient()
    engine = HookDiscoveryEngine(
        genai_client=client,
        media_transcoder=fake_transcoder,
        model_name="gemini-4-hydrogen",
        sleep_fn=lambda _: None,
    )
    hooks = engine.discover_from_transcript(sample_transcript)

    assert len(hooks) == 2
    assert client.levels == ["MEDIUM", "MEDIUM", "LOW"]


def test_discover_emits_plain_retry_trigger_history_and_metadata(
    sample_transcript, sample_gemini_response, fake_transcoder
):
    """4-arg on_attempt receives per-attempt retry history, delay while waiting, timeout cap, and step-down flags without raw dumps."""
    class MixedTransientClient(GenAIClient):
        def __init__(self):
            self.calls = 0

        def generate_json(
            self,
            prompt,
            model_name,
            response_schema=None,
            temperature=None,
            thinking_level=None,
            cancel_event=None,
        ):
            self.calls += 1
            if self.calls == 1:
                raise MockAPIError("503 UNAVAILABLE secret_stack_payload", 503)
            if self.calls == 2:
                raise MockAPIError("504 DEADLINE_EXCEEDED internal_trace_blob", 504)
            return sample_gemini_response

    events = []
    engine = HookDiscoveryEngine(
        genai_client=MixedTransientClient(),
        media_transcoder=fake_transcoder,
        model_name="gemini-4-hydrogen",
        sleep_fn=lambda _: None,
    )

    def on_attempt(attempt, max_attempts, state, retry_info=None):
        events.append((attempt, max_attempts, state, retry_info))

    hooks = engine.discover_from_transcript(sample_transcript, on_attempt=on_attempt)
    assert len(hooks) == 2
    assert len(events) == 5

    # Attempt 1 running: clean slate
    assert events[0] == (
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

    # Attempt 1 failed (503) -> waiting 2s for Attempt 2
    assert events[1][0:3] == (1, 3, "retrying")
    assert events[1][3]["retry_delay_seconds"] == 2.0
    assert events[1][3]["retry_timeout_capped"] is False
    assert events[1][3]["thinking_level_stepped_down"] is False
    assert events[1][3]["retry_triggers"] == [
        {
            "attempt": 1,
            "code": "high_demand",
            "summary": "Gemini is experiencing high demand",
            "status_code": 503,
        }
    ]
    assert "secret_stack_payload" not in str(events[1][3])

    # Attempt 2 running: wait delay cleared, Attempt 1 trigger kept
    assert events[2][0:3] == (2, 3, "running")
    assert events[2][3]["retry_delay_seconds"] is None
    assert len(events[2][3]["retry_triggers"]) == 1

    # Attempt 2 failed (504) -> waiting 4s for Attempt 3, Auto -> Low step-down, not capped below 3 because 2 + 2 >= 3
    assert events[3][0:3] == (2, 3, "retrying")
    assert events[3][3]["retry_delay_seconds"] == 4.0
    assert events[3][3]["retry_timeout_capped"] is False
    assert events[3][3]["thinking_level_stepped_down"] is True
    assert events[3][3]["retry_triggers"] == [
        {
            "attempt": 1,
            "code": "high_demand",
            "summary": "Gemini is experiencing high demand",
            "status_code": 503,
        },
        {
            "attempt": 2,
            "code": "provider_error",
            "summary": "Gemini timed out analyzing transcript",
            "status_code": 504,
        },
    ]
    assert "internal_trace_blob" not in str(events[3][3])

    # Attempt 3 running: wait delay cleared, both Attempt 1 & 2 history kept
    assert events[4][0:3] == (3, 3, "running")
    assert events[4][3]["retry_delay_seconds"] is None
    assert events[4][3]["thinking_level_stepped_down"] is True
    assert len(events[4][3]["retry_triggers"]) == 2


def test_discover_sets_timeout_capped_when_first_attempt_times_out(
    sample_transcript, sample_gemini_response, fake_transcoder
):
    """ReadTimeout on Attempt 1 caps max_attempts to 2, sets retry_timeout_capped, and leaves status_code as None."""
    class ReadTimeoutOnceClient(GenAIClient):
        def __init__(self):
            self.calls = 0

        def generate_json(
            self,
            prompt,
            model_name,
            response_schema=None,
            temperature=None,
            thinking_level=None,
            cancel_event=None,
        ):
            self.calls += 1
            if self.calls == 1:
                raise httpx.ReadTimeout("The read operation timed out")
            return sample_gemini_response

    events = []
    engine = HookDiscoveryEngine(
        genai_client=ReadTimeoutOnceClient(),
        media_transcoder=fake_transcoder,
        model_name="gemini-4-hydrogen",
        sleep_fn=lambda _: None,
    )
    hooks = engine.discover_from_transcript(
        sample_transcript,
        on_attempt=lambda a, m, s, info=None: events.append((a, m, s, info)),
    )
    assert len(hooks) == 2
    assert events[1][0:3] == (1, 2, "retrying")
    assert events[1][3]["retry_timeout_capped"] is True
    assert events[1][3]["thinking_level_stepped_down"] is True
    assert events[1][3]["retry_delay_seconds"] == 2.0
    assert events[1][3]["retry_triggers"] == [
        {
            "attempt": 1,
            "code": "provider_error",
            "summary": "Gemini timed out analyzing transcript",
            "status_code": None,
        }
    ]


def test_extract_retry_status_code_omits_code_when_absent():
    """Plain high-demand text without an HTTP status code omits status_code instead of inventing 503."""
    from core.gemini_errors import classify_gemini_exception, extract_retry_status_code

    err = RuntimeError("Model overloaded right now")
    classified = classify_gemini_exception(err)
    assert classified.detail.code == "high_demand"
    assert extract_retry_status_code(err, classified) is None
    assert extract_retry_status_code(MockAPIError("503 UNAVAILABLE", 503), classified) == 503


def test_discover_reads_configured_thinking_level_and_falls_back_when_unsupported(
    sample_transcript, sample_gemini_response, fake_transcoder
):
    """HookDiscoveryEngine forwards GEMINI_THINKING_LEVEL and falls back to Auto when unsupported."""
    class RecordingClient(GenAIClient):
        def __init__(self):
            self.levels = []

        def generate_json(
            self,
            prompt,
            model_name,
            response_schema=None,
            temperature=None,
            thinking_level=None,
            cancel_event=None,
        ):
            self.levels.append((model_name, thinking_level))
            return sample_gemini_response

    client = RecordingClient()
    store = InMemoryConfigStore({"GEMINI_MODEL": "gemini-3.6-flash", "GEMINI_THINKING_LEVEL": "minimal"})
    engine = HookDiscoveryEngine(
        genai_client=client,
        media_transcoder=fake_transcoder,
        config_store=store,
        sleep_fn=lambda _: None,
    )
    assert engine.get_active_thinking_level() == "minimal"
    engine.discover_from_transcript(sample_transcript)
    assert client.levels == [("gemini-3.6-flash", "MINIMAL")]

    # Unsupported persisted level on gemini-4-hydrogen safely falls back to Auto (MEDIUM)
    store.set("GEMINI_MODEL", "gemini-4-hydrogen")
    assert engine.get_active_thinking_level() == "auto"
    engine.discover_from_transcript(sample_transcript)
    assert client.levels[-1] == ("gemini-4-hydrogen", "MEDIUM")


@pytest.mark.parametrize(
    "model_id,configured_level,expected_upper",
    [
        ("gemini-3.6-flash", "minimal", "MINIMAL"),
        ("gemini-4-hydrogen", "low", "LOW"),
        ("gemini-4-hydrogen", "medium", "MEDIUM"),
    ],
)
def test_discover_explicit_non_high_level_retries_once_without_downgrading(
    sample_transcript, fake_transcoder, model_id, configured_level, expected_upper
):
    """Explicit Minimal, Low, or Medium retries once at the exact chosen level on 504/ReadTimeout."""
    class PersistentTimeoutClient(GenAIClient):
        def __init__(self):
            self.levels = []

        def generate_json(
            self,
            prompt,
            model_name,
            response_schema=None,
            temperature=None,
            thinking_level=None,
            cancel_event=None,
        ):
            self.levels.append(thinking_level)
            raise httpx.ReadTimeout("The read operation timed out")

    sleep_calls = []
    client = PersistentTimeoutClient()
    store = InMemoryConfigStore({"GEMINI_MODEL": model_id, "GEMINI_THINKING_LEVEL": configured_level})
    engine = HookDiscoveryEngine(
        genai_client=client,
        media_transcoder=fake_transcoder,
        config_store=store,
        sleep_fn=sleep_calls.append,
    )
    with pytest.raises(HookDiscoveryError):
        engine.discover_from_transcript(sample_transcript)

    assert client.levels == [expected_upper, expected_upper]
    assert sleep_calls == [2.0]


@pytest.mark.parametrize(
    "make_timeout_error",
    [
        lambda: MockAPIError("504 DEADLINE_EXCEEDED. Deadline expired before operation could complete.", 504),
        lambda: httpx.ReadTimeout("The read operation timed out"),
    ],
)
def test_discover_explicit_high_fails_fast_on_timeout_with_recovery_hint(
    sample_transcript, fake_transcoder, make_timeout_error
):
    """Explicit High fails fast after 1 attempt on timeout and suggests Medium or Low in Settings > AI Model."""
    class HighTimeoutClient(GenAIClient):
        def __init__(self):
            self.levels = []

        def generate_json(
            self,
            prompt,
            model_name,
            response_schema=None,
            temperature=None,
            thinking_level=None,
            cancel_event=None,
        ):
            self.levels.append(thinking_level)
            raise make_timeout_error()

    sleep_calls = []
    client = HighTimeoutClient()
    store = InMemoryConfigStore({"GEMINI_MODEL": "gemini-4-hydrogen", "GEMINI_THINKING_LEVEL": "high"})
    engine = HookDiscoveryEngine(
        genai_client=client,
        media_transcoder=fake_transcoder,
        config_store=store,
        sleep_fn=sleep_calls.append,
    )
    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert client.levels == ["HIGH"]
    assert sleep_calls == []
    assert "Medium or Low" in exc_info.value.detail.hint
    assert "Settings > AI Model" in exc_info.value.detail.hint


def test_discover_explicit_high_still_retries_on_503_overload(
    sample_transcript, sample_gemini_response, fake_transcoder
):
    """Explicit High only fails fast on timeout; transient 503 overload still retries at HIGH."""
    class OverloadThenOkClient(GenAIClient):
        def __init__(self):
            self.levels = []

        def generate_json(
            self,
            prompt,
            model_name,
            response_schema=None,
            temperature=None,
            thinking_level=None,
            cancel_event=None,
        ):
            self.levels.append(thinking_level)
            if len(self.levels) == 1:
                raise MockAPIError("503 UNAVAILABLE. high demand", 503)
            return sample_gemini_response

    client = OverloadThenOkClient()
    store = InMemoryConfigStore({"GEMINI_MODEL": "gemini-4-hydrogen", "GEMINI_THINKING_LEVEL": "high"})
    engine = HookDiscoveryEngine(
        genai_client=client,
        media_transcoder=fake_transcoder,
        config_store=store,
        sleep_fn=lambda _: None,
    )
    hooks = engine.discover_from_transcript(sample_transcript)

    assert len(hooks) == 2
    assert client.levels == ["HIGH", "HIGH"]


def test_discover_forwards_cancel_event_and_aborts_mid_stream_without_retry(
    sample_transcript, fake_transcoder
):
    """HookDiscoveryCancelledError raised mid-stream aborts immediately on Attempt 1 without retrying."""
    import threading
    from core.gemini_errors import HookDiscoveryCancelledError

    cancel_event = threading.Event()
    seen_events = []

    class MidStreamCancelClient(GenAIClient):
        def generate_json(
            self,
            prompt,
            model_name,
            response_schema=None,
            temperature=None,
            thinking_level=None,
            cancel_event=None,
        ):
            seen_events.append(cancel_event)
            if cancel_event is not None:
                cancel_event.set()
            raise HookDiscoveryCancelledError("Hook discovery cancelled.")

    engine = HookDiscoveryEngine(
        genai_client=MidStreamCancelClient(),
        media_transcoder=fake_transcoder,
        sleep_fn=lambda _: None,
    )
    with pytest.raises(HookDiscoveryCancelledError):
        engine.discover_from_transcript(sample_transcript, cancel_event=cancel_event)

    assert seen_events == [cancel_event]


def test_discover_non_key_400_invalid_argument_fails_fast_without_retry(
    sample_transcript, fake_transcoder
):
    """Non-key 400 INVALID_ARGUMENT fails fast on Attempt 1 as non-retryable provider_error."""
    class InvalidRequestClient(GenAIClient):
        def __init__(self):
            self.calls = 0

        def generate_json(self, prompt, model_name):
            self.calls += 1
            raise MockAPIError(
                "400 INVALID_ARGUMENT. Thinking level MINIMAL is not supported for this model.",
                400,
            )

    client = InvalidRequestClient()
    engine = HookDiscoveryEngine(
        genai_client=client,
        media_transcoder=fake_transcoder,
        sleep_fn=lambda _: None,
    )
    with pytest.raises(HookDiscoveryError) as exc_info:
        engine.discover_from_transcript(sample_transcript)

    assert client.calls == 1
    assert exc_info.value.detail.origin == "provider"
    assert exc_info.value.detail.code == "provider_error"
    assert exc_info.value.detail.retryable is False


def test_storyboard_and_cover_fallback_for_metadata_only_source(tmp_path, monkeypatch):
    """Stream-backed sources (file_path=None) slice storyboard frames first and fall back to thumb.jpg."""
    import cv2
    import numpy as np

    source_dir = tmp_path / "sources" / "Stream_vid"
    source_dir.mkdir(parents=True)
    (source_dir / "thumb.jpg").write_bytes(b"\xff\xd8\xff\xe0cover")

    # Build synthetic 320x180 sprite sheet with 2x2 tiles (each 160x90)
    sheet_img = np.full((180, 320, 3), 120, dtype=np.uint8)
    ok, encoded = cv2.imencode(".jpg", sheet_img)
    assert ok
    sheet_bytes = encoded.tobytes()

    from core.genai_client import MockGenAIClient
    from core.storyboard_extractor import StoryboardExtractor

    sb_extractor = StoryboardExtractor(fetch_bytes=lambda url: sheet_bytes)
    engine = HookDiscoveryEngine(
        genai_client=MockGenAIClient("[]"),
        storyboard_extractor=sb_extractor,
    )

    video_info = {
        "file_path": None,
        "folder_path": str(source_dir),
        "folder_name": "Stream_vid",
        "duration": 60.0,
        "thumbnail_url": "/assets/sources/Stream_vid/thumb.jpg",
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
    raw_hooks = [{"start": 2.0, "end": 22.0, "theme": "SB Hook", "transcript_quote": "quote"}]
    finalized = engine.finalize_discovered_hooks(raw_hooks, video_info)
    assert len(finalized) == 1
    assert finalized[0]["thumbnail_url"] == "/assets/sources/Stream_vid/thumb_2.jpg"
    assert (source_dir / "thumb_2.jpg").exists()
    assert (source_dir / "hooks.json").exists()

    # Empty storyboards gracefully fall back to cover thumb.jpg
    no_sb_info = {
        "file_path": None,
        "folder_path": str(source_dir),
        "folder_name": "Stream_vid",
        "duration": 60.0,
        "thumbnail_url": "/assets/sources/Stream_vid/thumb.jpg",
        "storyboards": [],
    }
    fallback_hooks = [{"start": 14.0, "end": 34.0, "theme": "Cover Fallback", "transcript_quote": "q"}]
    prepared = engine.ensure_hook_thumbnails(fallback_hooks, no_sb_info)
    assert prepared[0]["thumbnail_url"] == "/assets/sources/Stream_vid/thumb.jpg"


def test_cover_fallback_is_not_persisted_so_hook_thumb_can_replace_it(tmp_path):
    source_dir = tmp_path / "sources" / "Fallback_vid"
    source_dir.mkdir(parents=True)
    (source_dir / "thumb.jpg").write_bytes(b"\xff\xd8\xff\xe0cover")
    hooks_path = source_dir / "hooks.json"
    hooks_path.write_text(
        json.dumps([{"start": 10.0, "end": 30.0, "theme": "Delayed Thumb", "thumbnail_url": None}]),
        encoding="utf-8",
    )

    from core.genai_client import MockGenAIClient

    engine = HookDiscoveryEngine(genai_client=MockGenAIClient("[]"))
    video_info = {
        "file_path": None,
        "folder_path": str(source_dir),
        "folder_name": "Fallback_vid",
        "duration": 60.0,
        "thumbnail_url": "/assets/sources/Fallback_vid/thumb.jpg",
        "storyboards": [],
    }
    prepared = engine.ensure_hook_thumbnails(
        [{"start": 10.0, "end": 30.0, "theme": "Delayed Thumb", "thumbnail_url": None}],
        video_info,
        persist=True,
    )
    # In-memory response still uses cover fallback, but hooks.json must NOT persist it
    assert prepared[0]["thumbnail_url"] == "/assets/sources/Fallback_vid/thumb.jpg"
    persisted = json.loads(hooks_path.read_text(encoding="utf-8"))
    assert persisted[0]["thumbnail_url"] is None

    # Once thumb_10.jpg exists, persisting replaces the missing thumbnail cleanly
    (source_dir / "thumb_10.jpg").write_bytes(b"\xff\xd8\xff\xe0real")
    prepared_after = engine.ensure_hook_thumbnails(prepared, video_info, persist=True)
    assert prepared_after[0]["thumbnail_url"] == "/assets/sources/Fallback_vid/thumb_10.jpg"
    persisted_after = json.loads(hooks_path.read_text(encoding="utf-8"))
    assert persisted_after[0]["thumbnail_url"] == "/assets/sources/Fallback_vid/thumb_10.jpg"


def _write_jpeg(path, width: int, height: int) -> None:
    from PIL import Image

    img = Image.new("RGB", (width, height), color=(12, 34, 56))
    img.save(path, format="JPEG")


def test_hooks_need_hd_upgrade_checks_dimensions_skip_spans_and_source_resolution(tmp_path):
    from core.genai_client import MockGenAIClient

    source_dir = tmp_path / "sources" / "Upgrade_vid"
    source_dir.mkdir(parents=True)
    _write_jpeg(source_dir / "thumb_10.jpg", 320, 180)
    _write_jpeg(source_dir / "thumb_50.jpg", 1280, 720)
    _write_jpeg(source_dir / "thumb_90.jpg", 320, 180)

    engine = HookDiscoveryEngine(genai_client=MockGenAIClient("[]"))
    hooks = [
        {"start": 10.0, "end": 40.0, "theme": "LowRes"},
        {"start": 50.0, "end": 80.0, "theme": "AlreadyHD"},
        {"start": 90.0, "end": 120.0, "theme": "AlreadyRenderedClip"},
        {"start": 130.0, "end": 160.0, "theme": "MissingFile"},
    ]
    video_info = {
        "file_path": None,
        "folder_path": str(source_dir),
        "folder_name": "Upgrade_vid",
        "width": 1920,
        "height": 1080,
    }

    pending = engine.hooks_need_hd_upgrade(
        hooks,
        video_info,
        skip_spans={(90.0, 120.0)},
    )
    assert [item.start for item in pending] == [10.0, 130.0]

    # Low-resolution source video (< 640px) skips upgrade
    low_res_video = {**video_info, "width": 426, "height": 240}
    assert engine.hooks_need_hd_upgrade(hooks, low_res_video) == []


def test_upgrade_hook_thumbnails_extracts_720p_versions_urls_and_persists(tmp_path):
    from core.genai_client import MockGenAIClient
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder

    source_dir = tmp_path / "sources" / "Upgrade_persist"
    source_dir.mkdir(parents=True)
    _write_jpeg(source_dir / "thumb_10.jpg", 320, 180)
    (source_dir / "hooks.json").write_text(
        json.dumps([
            {
                "start": 10.0,
                "end": 40.0,
                "theme": "LowRes",
                "thumbnail_url": "/assets/sources/Upgrade_persist/thumb_10.jpg",
            }
        ]),
        encoding="utf-8",
    )

    def write_720p_jpeg(args):
        out_path = args[-1]
        _write_jpeg(out_path, 1280, 720)

    adapter = FakeMediaAdapter(ffmpeg_side_effect=write_720p_jpeg)
    adapter.simulate_output_creation = False
    engine = HookDiscoveryEngine(
        genai_client=MockGenAIClient("[]"),
        media_transcoder=MediaTranscoder(adapter=adapter),
    )

    callbacks = []
    video_info = {"file_path": None, "folder_path": str(source_dir), "folder_name": "Upgrade_persist", "width": 1920, "height": 1080, "duration": 120.0}
    upgraded = engine.upgrade_hook_thumbnails(
        [{"start": 10.0, "end": 40.0, "theme": "LowRes", "thumbnail_url": "/assets/sources/Upgrade_persist/thumb_10.jpg"}],
        video_info,
        resolve_stream=lambda refresh: {"video": {"url": "https://rr1.googlevideo.com/v720", "headers": {}, "width": 1280, "height": 720}},
        persist=True,
        on_hook_upgraded=lambda span, url: callbacks.append((span, url)),
    )

    thumb_url = upgraded[0]["thumbnail_url"]
    assert thumb_url.startswith("/assets/sources/Upgrade_persist/thumb_10.jpg?v=")
    assert callbacks == [((10.0, 40.0), thumb_url)]
    reloaded = engine.load_cached_hooks(video_info)
    assert reloaded is not None
    assert reloaded[0]["thumbnail_url"] == thumb_url


def test_upgrade_hook_thumbnails_retries_once_on_403_and_falls_back_silently(tmp_path):
    from core.genai_client import MockGenAIClient
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder

    source_dir = tmp_path / "sources" / "Retry_vid"
    source_dir.mkdir(parents=True)
    _write_jpeg(source_dir / "thumb_10.jpg", 320, 180)
    _write_jpeg(source_dir / "thumb_50.jpg", 320, 180)

    refresh_flags = []

    def resolve_stream(force_refresh: bool):
        refresh_flags.append(force_refresh)
        return {
            "video": {
                "url": f"https://rr1.googlevideo.com/v720?fresh={int(force_refresh)}",
                "headers": {},
                "width": 1280,
                "height": 720,
            }
        }

    def retry_ffmpeg(args):
        if "fresh=0" in " ".join(args):
            # Simulate thumb_10 succeeding or both hitting 403
            raise RuntimeError("HTTP error 403 Forbidden")
        _write_jpeg(args[-1], 1280, 720)

    adapter = FakeMediaAdapter(ffmpeg_side_effect=retry_ffmpeg)
    adapter.simulate_output_creation = False
    engine = HookDiscoveryEngine(
        genai_client=MockGenAIClient("[]"),
        media_transcoder=MediaTranscoder(adapter=adapter),
    )

    hooks = [
        {"start": 10.0, "end": 40.0, "theme": "H1", "thumbnail_url": "/assets/sources/Retry_vid/thumb_10.jpg"},
        {"start": 50.0, "end": 80.0, "theme": "H2", "thumbnail_url": "/assets/sources/Retry_vid/thumb_50.jpg"},
    ]
    video_info = {"file_path": None, "folder_path": str(source_dir), "folder_name": "Retry_vid", "width": 1920, "height": 1080}

    upgraded = engine.upgrade_hook_thumbnails(
        hooks,
        video_info,
        resolve_stream=resolve_stream,
        persist=False,
    )
    assert refresh_flags == [False, True]
    assert all("?v=" in h["thumbnail_url"] for h in upgraded)

    # Full resolver error falls back silently preserving storyboard URLs
    fallback_dir = tmp_path / "sources" / "Fail_vid"
    fallback_dir.mkdir(parents=True)
    _write_jpeg(fallback_dir / "thumb_10.jpg", 320, 180)
    fallback_hooks = [{"start": 10.0, "end": 40.0, "theme": "H1", "thumbnail_url": "/assets/sources/Fail_vid/thumb_10.jpg"}]
    res = engine.upgrade_hook_thumbnails(
        fallback_hooks,
        {"file_path": None, "folder_path": str(fallback_dir), "folder_name": "Fail_vid", "width": 1920, "height": 1080},
        resolve_stream=lambda _refresh: (_ for _ in ()).throw(RuntimeError("network down")),
        persist=False,
    )
    assert res[0]["thumbnail_url"] == "/assets/sources/Fail_vid/thumb_10.jpg"


def test_ensure_hook_thumbnails_preserves_existing_versioned_urls(tmp_path):
    from core.genai_client import MockGenAIClient

    source_dir = tmp_path / "sources" / "Versioned_vid"
    source_dir.mkdir(parents=True)
    _write_jpeg(source_dir / "thumb_10.jpg", 1280, 720)

    engine = HookDiscoveryEngine(genai_client=MockGenAIClient("[]"))
    prepared = engine.ensure_hook_thumbnails(
        [{"start": 10.0, "end": 40.0, "theme": "V1", "thumbnail_url": "/assets/sources/Versioned_vid/thumb_10.jpg?v=999111"}],
        {"file_path": None, "folder_path": str(source_dir), "folder_name": "Versioned_vid"},
        persist=False,
    )
    assert prepared[0]["thumbnail_url"] == "/assets/sources/Versioned_vid/thumb_10.jpg?v=999111"


@pytest.mark.parametrize("invalid_duration", [0.0, None, -1.0, float("nan")])
def test_sanitize_hooks_treats_invalid_duration_as_unbounded_without_segments(
    tmp_path, fake_transcoder, invalid_duration
):
    video_dir = tmp_path / "video_invalid_dur"
    video_dir.mkdir()
    engine = HookDiscoveryEngine(media_transcoder=fake_transcoder)
    video_info = {
        "folder_path": str(video_dir),
        "folder_name": "video_invalid_dur",
        "duration": invalid_duration,
    }
    raw_hooks = [{"start": 10.0, "end": 50.0, "theme": "Valid Hook"}]

    sanitized = engine.sanitize_hooks(raw_hooks, video_info)
    assert len(sanitized) == 1
    assert sanitized[0]["start"] == 10.0
    assert sanitized[0]["end"] == 50.0


@pytest.mark.parametrize("invalid_duration", [0.0, None, -1.0, float("nan")])
def test_sanitize_hooks_uses_grouped_segments_span_when_duration_invalid(
    tmp_path, fake_transcoder, invalid_duration
):
    video_dir = tmp_path / "video_invalid_dur_span"
    video_dir.mkdir()
    engine = HookDiscoveryEngine(media_transcoder=fake_transcoder)
    video_info = {
        "folder_path": str(video_dir),
        "folder_name": "video_invalid_dur_span",
        "duration": invalid_duration,
    }
    raw_hooks = [
        {"start": 10.0, "end": 50.0, "theme": "Valid Hook"},
        {"start": 130.0, "end": 160.0, "theme": "Beyond Transcript Span"},
    ]
    grouped_segments = [
        {"start": 0.0, "duration": 60.0, "text": "Opening segment."},
        {"start": 60.0, "duration": 60.0, "text": "Closing segment."},
    ]

    sanitized = engine.sanitize_hooks(
        raw_hooks,
        video_info,
        grouped_segments=grouped_segments,
    )
    assert len(sanitized) == 1
    assert sanitized[0]["start"] == 10.0
    assert sanitized[0]["end"] == 50.0


def test_load_cached_hooks_preserves_hooks_when_duration_is_zero_or_none(tmp_path, fake_transcoder):
    video_dir = tmp_path / "video_zero_dur"
    video_dir.mkdir()
    cached_hooks = [
        {"start": 10.0, "end": 30.0, "duration": 20.0, "theme": "Hook One"},
        {"start": 40.0, "end": 75.0, "duration": 35.0, "theme": "Hook Two"},
    ]
    (video_dir / "hooks.json").write_text(json.dumps(cached_hooks), encoding="utf-8")

    engine = HookDiscoveryEngine(media_transcoder=fake_transcoder)
    for bad_duration in (0.0, None):
        result = engine.load_cached_hooks(
            {
                "folder_path": str(video_dir),
                "folder_name": "video_zero_dur",
                "duration": bad_duration,
            }
        )
        assert result is not None
        assert len(result) == 2
        assert [h["theme"] for h in result] == ["Hook One", "Hook Two"]


def test_load_cached_hooks_preserves_creator_adjusted_short_and_long_bounds(tmp_path, fake_transcoder):
    video_dir = tmp_path / "video_adjusted_bounds"
    video_dir.mkdir()
    cached_hooks = [
        {
            "start": 2620.0,
            "end": 2629.0,
            "duration": 9.0,
            "duration_seconds": 131.35,
            "originalStart": 2574.25,
            "originalEnd": 2705.6,
            "theme": "Short Edited 11s Effective",
        },
        {
            "start": 2620.0,
            "end": 2620.0,
            "duration": 0.0,
            "originalStart": 2610.0,
            "originalEnd": 2640.0,
            "theme": "Very Short 2s Effective",
        },
        {
            "start": 2620.0,
            "end": 2619.0,
            "duration": 0.0,
            "originalStart": 2610.0,
            "originalEnd": 2640.0,
            "theme": "Very Short 1s Effective",
        },
        {
            "start": 100.0,
            "end": 310.0,
            "duration": 210.0,
            "originalStart": 100.0,
            "originalEnd": 160.0,
            "theme": "Long Edited 210s",
        },
        {
            "start": 3595.0,
            "end": 3604.0,
            "theme": "Clamped To Video End",
        },
        {"start": 20.0, "end": 15.0, "theme": "Inverted Invalid"},
        {"start": -5.0, "end": 20.0, "theme": "Negative Start"},
        {"start": 4000.0, "end": 4020.0, "theme": "Past Video End"},
    ]
    (video_dir / "hooks.json").write_text(json.dumps(cached_hooks), encoding="utf-8")

    engine = HookDiscoveryEngine(media_transcoder=fake_transcoder)
    result = engine.load_cached_hooks(
        {
            "folder_path": str(video_dir),
            "folder_name": "video_adjusted_bounds",
            "duration": 3600.0,
        }
    )
    assert result is not None
    by_theme = {h["theme"]: h for h in result}
    assert set(by_theme.keys()) == {
        "Short Edited 11s Effective",
        "Very Short 2s Effective",
        "Very Short 1s Effective",
        "Long Edited 210s",
        "Clamped To Video End",
    }
    assert by_theme["Short Edited 11s Effective"]["start"] == 2620.0
    assert by_theme["Short Edited 11s Effective"]["end"] == 2629.0
    assert by_theme["Short Edited 11s Effective"]["duration"] == 9.0
    assert by_theme["Short Edited 11s Effective"]["duration_seconds"] == 9.0
    assert by_theme["Very Short 2s Effective"]["start"] == 2620.0
    assert by_theme["Very Short 2s Effective"]["end"] == 2620.0
    assert by_theme["Very Short 1s Effective"]["start"] == 2620.0
    assert by_theme["Very Short 1s Effective"]["end"] == 2619.0
    assert by_theme["Long Edited 210s"]["start"] == 100.0
    assert by_theme["Long Edited 210s"]["end"] == 310.0
    assert by_theme["Long Edited 210s"]["duration"] == 210.0
    assert by_theme["Long Edited 210s"]["duration_seconds"] == 210.0
    assert by_theme["Clamped To Video End"]["end"] == 3600.0


def test_finalize_discovered_hooks_respects_5s_gaming_min_duration(tmp_path, fake_transcoder):
    from core.hook_discovery_engine import HookDiscoveryOptions

    video_dir = tmp_path / "gaming_5s"
    video_dir.mkdir(parents=True, exist_ok=True)
    video_info = {
        "video_id": "gam5s123456",
        "folder_name": "gaming_5s",
        "folder_path": str(video_dir),
        "duration": 120.0,
        "file_path": None,
    }
    engine = HookDiscoveryEngine(media_transcoder=fake_transcoder)
    raw_hooks = [
        {"theme": "Quick Clutch", "start": 10.0, "end": 16.0, "virality_score": 92, "virality_reason": "Clean ace"},
        {"theme": "Micro Fail", "start": 40.0, "end": 43.0, "virality_score": 85, "virality_reason": "Instant karma"},
    ]
    opts = HookDiscoveryOptions(
        preset_id="gaming_all",
        content_mode="gaming",
        min_duration=5,
        max_duration=60,
    )
    finalized = engine.finalize_discovered_hooks(raw_hooks, video_info, options=opts)
    by_theme = {h["theme"]: h for h in finalized}
    assert by_theme["Quick Clutch"]["end"] - by_theme["Quick Clutch"]["start"] == 6.0
    assert by_theme["Micro Fail"]["end"] - by_theme["Micro Fail"]["start"] == 5.0


def test_discover_from_transcript_forwards_content_mode_to_prompt_builder(fake_transcoder):
    from core.hook_discovery_engine import HookDiscoveryOptions
    from unittest.mock import MagicMock

    captured = {}

    class StubBuilder:
        def build_prompt(self, **kwargs):
            captured.update(kwargs)
            return "stub prompt"

    fake_genai = MagicMock()
    fake_genai.generate_json.return_value = json.dumps(
        [{"theme": "Ace", "start_id": 0, "end_id": 1, "virality_score": 95, "virality_reason": "Huge play"}]
    )

    from typing import Any, cast

    engine = HookDiscoveryEngine(
        media_transcoder=fake_transcoder,
        genai_client=fake_genai,
        modular_builder=cast(Any, StubBuilder()),
        config_store={"GEMINI_API_KEY": "fake-key"},
    )
    segments = [
        {"start": 0.0, "duration": 4.0, "text": "watch this"},
        {"start": 4.0, "duration": 3.0, "text": "no way"},
    ]
    opts = HookDiscoveryOptions(
        preset_id="gaming_clutch",
        content_mode="gaming",
        min_duration=5,
        max_duration=60,
    )
    engine.discover_from_transcript(segments, video_info={"duration": 120.0}, options=opts)
    assert captured["content_mode"] == "gaming"
    assert captured["preset_id"] == "gaming_clutch"
    assert captured["min_duration"] == 5
    assert captured["max_duration"] == 60


def test_captionless_and_captioned_gaming_discovery_fuse_signals_and_attach_badges(tmp_path, fake_transcoder):
    signals = {
        "content_mode": "gaming",
        "heatmap": [
            {"start_time": 0.0, "end_time": 10.0, "value": 0.2},
            {"start_time": 10.0, "end_time": 20.0, "value": 0.25},
            {"start_time": 20.0, "end_time": 30.0, "value": 0.25},
            {"start_time": 30.0, "end_time": 45.0, "value": 0.96},
        ],
        "chapters": [
            {"start_time": 28.0, "end_time": 60.0, "title": "Final Clutch"},
        ],
        "audio_peaks": [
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
        ],
        "audio_analyzed": True,
        "transcript_checked": True,
    }

    # 1. Captionless gaming discovery with 5s floor
    mock_ai_captionless = MockGenAIClient(
        json.dumps([
            {
                "theme": "Insane Silence-to-Spike Clutch",
                "start_id": 0,
                "end_id": 0,
                "virality_score": 96,
                "virality_reason": "Massive audio eruption during the Most Replayed chapter.",
            }
        ])
    )
    engine = HookDiscoveryEngine(
        media_transcoder=fake_transcoder,
        genai_client=mock_ai_captionless,
        config_store={"GEMINI_API_KEY": "fake-key"},
    )
    opts = HookDiscoveryOptions(
        preset_id="gaming_all",
        content_mode="gaming",
        min_duration=5,
        max_duration=60,
    )
    video_dir = tmp_path / "captionless_gaming"
    video_dir.mkdir(parents=True, exist_ok=True)
    video_info = {
        "video_id": "capless1234",
        "folder_name": "captionless_gaming",
        "folder_path": str(video_dir),
        "duration": 120.0,
        "file_path": None,
    }

    hooks = engine.get_or_discover_hooks(
        video_info,
        transcript_segments=[],
        options=opts,
        force_reanalyze=True,
        discovery_signals=signals,
    )
    assert mock_ai_captionless.last_prompt is not None
    assert "AUDIO_PEAK 0.94" in mock_ai_captionless.last_prompt
    assert "MOST_REPLAYED 0.96" in mock_ai_captionless.last_prompt
    assert "CHAPTER [28.00s-60.00s]: Final Clutch" in mock_ai_captionless.last_prompt
    assert len(hooks) == 1
    assert hooks[0]["transcript_quote"] == ""
    assert hooks[0]["signal_badges"] == ["audio_peak", "most_replayed", "chapter"]
    assert hooks[0]["end"] - hooks[0]["start"] >= 5.0

    # hooks.json round-trip preserves signal_badges and empty transcript_quote
    reloaded = engine.load_cached_hooks(video_info)
    assert reloaded is not None
    assert len(reloaded) == 1
    assert reloaded[0]["transcript_quote"] == ""
    assert reloaded[0]["signal_badges"] == ["audio_peak", "most_replayed", "chapter"]

    # 2. Captioned gaming discovery keeps verbatim quote slicing with no [AUDIO_PEAK] leakage
    mock_ai_captioned = MockGenAIClient(
        json.dumps([
            {
                "theme": "Final Round Pop Off",
                "start_id": 0,
                "end_id": 0,
                "virality_score": 93,
                "virality_reason": "Loud scream over winning shot.",
            }
        ])
    )
    engine_captioned = HookDiscoveryEngine(
        media_transcoder=fake_transcoder,
        genai_client=mock_ai_captioned,
        config_store={"GEMINI_API_KEY": "fake-key"},
    )
    speech_segments = [
        {"start": 32.0, "duration": 7.0, "text": "Oh no way I actually hit that shot!"}
    ]
    captioned_hooks = engine_captioned.discover_from_transcript(
        speech_segments,
        video_info={"duration": 120.0},
        options=opts,
        discovery_signals=signals,
    )
    assert len(captioned_hooks) == 1
    assert captioned_hooks[0]["transcript_quote"] == "Oh no way I actually hit that shot!"
    assert "AUDIO_PEAK" not in captioned_hooks[0]["transcript_quote"]
    assert captioned_hooks[0]["signal_badges"] == ["audio_peak", "most_replayed"]

    # 3. Podcast mode remains unchanged without signal_badges
    mock_ai_podcast = MockGenAIClient(
        json.dumps([
            {
                "theme": "Podcast Story",
                "start_id": 0,
                "end_id": 0,
                "virality_score": 88,
                "virality_reason": "Great takeaway.",
            }
        ])
    )
    engine_podcast = HookDiscoveryEngine(
        media_transcoder=fake_transcoder,
        genai_client=mock_ai_podcast,
        config_store={"GEMINI_API_KEY": "fake-key"},
    )
    podcast_hooks = engine_podcast.discover_from_transcript(
        [{"start": 0.0, "duration": 35.0, "text": "This is a full podcast story about building tools."}],
        video_info={"duration": 120.0},
        options=HookDiscoveryOptions(preset_id="auto", content_mode="podcast", min_duration=30, max_duration=180),
    )
    assert len(podcast_hooks) == 1
    assert "signal_badges" not in podcast_hooks[0]
    assert mock_ai_podcast.last_prompt is not None
    assert "MULTI-SIGNAL TIMELINE GUIDE" not in mock_ai_podcast.last_prompt


def test_gaming_discovery_with_no_signals_and_no_transcript_skips_llm_call(fake_transcoder):
    mock_ai = MockGenAIClient("[]")
    engine = HookDiscoveryEngine(
        media_transcoder=fake_transcoder,
        genai_client=mock_ai,
        config_store={"GEMINI_API_KEY": "fake-key"},
    )
    opts = HookDiscoveryOptions(preset_id="gaming_all", content_mode="gaming", min_duration=5, max_duration=60)
    res = engine.discover_from_transcript([], video_info={"duration": 60.0}, options=opts, discovery_signals=None)
    assert res == []
    assert mock_ai.last_prompt is None


def test_gaming_vod_over_90m_scans_overlapping_windows_and_dedups_seams_deterministically(fake_transcoder):
    from core.discovery_signals import deduplicate_windowed_hooks

    # 3-hour (10800s) VOD -> 4 windows: [0,3000], [2700,5700], [5400,8400], [8100,10800]
    signals = {
        "content_mode": "gaming",
        "audio_peaks": [
            {"time": 400.0, "start": 385.0, "end": 415.0, "score": 0.90, "energy": 0.9, "onset": 0.8, "silence_to_spike": 0.7, "kind": "sudden_spike"},
            # Seam 1 ([2700, 3000]): near right cut of W1 (30s margin), interior in W2 (210s margin)
            {"time": 2940.0, "start": 2925.0, "end": 2955.0, "score": 0.88, "energy": 0.88, "onset": 0.8, "silence_to_spike": 0.7, "kind": "sudden_spike"},
            {"time": 6000.0, "start": 5985.0, "end": 6015.0, "score": 0.91, "energy": 0.91, "onset": 0.8, "silence_to_spike": 0.8, "kind": "silence_to_spike"},
            # Seam 3 ([8100, 8400]): higher score in W3 should beat lower score in W4
            {"time": 8250.0, "start": 8235.0, "end": 8265.0, "score": 0.87, "energy": 0.87, "onset": 0.8, "silence_to_spike": 0.7, "kind": "sustained_peak"},
            {"time": 10200.0, "start": 10185.0, "end": 10215.0, "score": 0.93, "energy": 0.93, "onset": 0.9, "silence_to_spike": 0.8, "kind": "sudden_spike"},
        ],
        "audio_analyzed": True,
        "transcript_checked": True,
    }
    responses = [
        # W1 entries: #0=400s, #1=2940s
        json.dumps([
            {"theme": "Early Play", "start_id": 0, "end_id": 0, "virality_score": 90, "virality_reason": "Early highlight."},
            {"theme": "Seam 1 Edge Clip", "start_id": 1, "end_id": 1, "virality_score": 85, "virality_reason": "Near window edge."},
        ]),
        # W2 entries: #0=2940s
        json.dumps([
            {"theme": "Seam 1 Interior Win", "start_id": 0, "end_id": 0, "virality_score": 85, "virality_reason": "Better interior context."},
        ]),
        # W3 entries: #0=6000s, #1=8250s
        json.dumps([
            {"theme": "Mid Clutch", "start_id": 0, "end_id": 0, "virality_score": 91, "virality_reason": "Mid VOD standout."},
            {"theme": "Seam 3 High Score", "start_id": 1, "end_id": 1, "virality_score": 92, "virality_reason": "Higher score wins."},
        ]),
        # W4 entries: #0=8250s, #1=10200s
        json.dumps([
            {"theme": "Seam 3 Low Score", "start_id": 0, "end_id": 0, "virality_score": 80, "virality_reason": "Lower duplicate."},
            {"theme": "Late Finale", "start_id": 1, "end_id": 1, "virality_score": 94, "virality_reason": "Late VOD win."},
        ]),
    ]
    mock_ai = MockGenAIClient(responses=responses)
    engine = HookDiscoveryEngine(
        media_transcoder=fake_transcoder,
        genai_client=mock_ai,
        config_store={"GEMINI_API_KEY": "fake-key"},
    )
    opts = HookDiscoveryOptions(preset_id="gaming_all", content_mode="gaming", min_duration=5, max_duration=60)
    hooks = engine.discover_from_transcript(
        [],
        video_info={"duration": 10800.0},
        options=opts,
        discovery_signals=signals,
    )

    assert len(mock_ai.calls) == 4
    for idx in range(1, 5):
        assert f"SCAN WINDOW ({idx}/4)" in mock_ai.calls[idx - 1]["prompt"]
        assert "[#0 |" in mock_ai.calls[idx - 1]["prompt"]

    themes = [h["theme"] for h in hooks]
    assert themes == [
        "Late Finale",
        "Seam 3 High Score",
        "Mid Clutch",
        "Early Play",
        "Seam 1 Interior Win",
    ]
    for hook in hooks:
        assert "_window_start" not in hook
        assert "_window_end" not in hook
        assert "_seam_margin" not in hook

    # Direct determinism check: reversed window order produces identical output
    sample_candidates = [
        ({"theme": "Seam 1 Edge Clip", "start": 2925.0, "end": 2955.0, "virality_score": 85}, 0.0, 3000.0),
        ({"theme": "Seam 1 Interior Win", "start": 2925.0, "end": 2955.0, "virality_score": 85}, 2700.0, 5700.0),
        ({"theme": "Seam 3 High Score", "start": 8235.0, "end": 8265.0, "virality_score": 92}, 5400.0, 8400.0),
        ({"theme": "Seam 3 Low Score", "start": 8235.0, "end": 8265.0, "virality_score": 80}, 8100.0, 10800.0),
    ]
    forward = deduplicate_windowed_hooks(sample_candidates, total_duration=10800.0)
    reversed_out = deduplicate_windowed_hooks(list(reversed(sample_candidates)), total_duration=10800.0)
    assert forward == reversed_out


def test_gaming_90m_exact_and_podcast_over_90m_stay_single_pass(fake_transcoder):
    signals_90m = {
        "content_mode": "gaming",
        "audio_peaks": [
            {"time": 120.0, "start": 105.0, "end": 135.0, "score": 0.9, "energy": 0.9, "onset": 0.8, "silence_to_spike": 0.7, "kind": "sudden_spike"}
        ],
        "audio_analyzed": True,
        "transcript_checked": True,
    }
    mock_gaming = MockGenAIClient(
        json.dumps([{"theme": "Exact 90m", "start_id": 0, "end_id": 0, "virality_score": 88, "virality_reason": "Single pass."}])
    )
    engine_gaming = HookDiscoveryEngine(
        media_transcoder=fake_transcoder,
        genai_client=mock_gaming,
        config_store={"GEMINI_API_KEY": "fake-key"},
    )
    hooks = engine_gaming.discover_from_transcript(
        [],
        video_info={"duration": 5400.0},
        options=HookDiscoveryOptions(preset_id="gaming_all", content_mode="gaming", min_duration=5, max_duration=60),
        discovery_signals=signals_90m,
    )
    assert len(mock_gaming.calls) == 1
    assert "SCAN WINDOW" not in mock_gaming.calls[0]["prompt"]
    assert len(hooks) == 1

    # >90m Podcast / Talk stays single-pass text discovery
    mock_podcast = MockGenAIClient(
        json.dumps([{"theme": "Long Podcast Hook", "start_id": 0, "end_id": 0, "virality_score": 90, "virality_reason": "Great story."}])
    )
    engine_podcast = HookDiscoveryEngine(
        media_transcoder=fake_transcoder,
        genai_client=mock_podcast,
        config_store={"GEMINI_API_KEY": "fake-key"},
    )
    pod_hooks = engine_podcast.discover_from_transcript(
        [{"start": 0.0, "duration": 40.0, "text": "Opening story from a three hour podcast episode."}],
        video_info={"duration": 10800.0},
        options=HookDiscoveryOptions(preset_id="auto", content_mode="podcast", min_duration=30, max_duration=180),
    )
    assert len(mock_podcast.calls) == 1
    assert "SCAN WINDOW" not in mock_podcast.calls[0]["prompt"]
    assert len(pod_hooks) == 1


def _make_storyboard_spec_and_fetcher(duration_s: float = 200.0):
    import io
    from PIL import Image

    canvas = Image.new("RGB", (160, 90), (20, 120, 220))
    buf = io.BytesIO()
    canvas.save(buf, format="JPEG", quality=90)
    sheet_bytes = buf.getvalue()
    storyboards = [
        {
            "format_id": "sb0",
            "width": 80,
            "height": 45,
            "rows": 2,
            "columns": 2,
            "fps": 4.0 / max(duration_s, 4.0),
            "fragments": [{"url": "https://sb.invalid/mm_sheet.jpg", "duration": max(duration_s, 4.0)}],
        }
    ]
    return storyboards, (lambda _url: sheet_bytes)


def test_gaming_multimodal_peeks_trigger_on_captionless_and_sparse_but_skip_rich_captions(tmp_path):
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder
    from core.storyboard_extractor import StoryboardExtractor

    audio_file = tmp_path / "analysis_audio.m4a"
    audio_file.write_bytes(b"low-bitrate-audio")
    storyboards, sb_fetch = _make_storyboard_spec_and_fetcher(240.0)

    adapter = FakeMediaAdapter()
    transcoder = MediaTranscoder(adapter=adapter)
    sb_extractor = StoryboardExtractor(fetch_bytes=sb_fetch)
    opts = HookDiscoveryOptions(preset_id="gaming_all", content_mode="gaming", min_duration=5, max_duration=60)

    # 1. Captionless gaming video attaches [text label, audio/wav, image/jpeg]
    captionless_signals = {
        "content_mode": "gaming",
        "audio_peaks": [
            {"time": 36.0, "start": 34.0, "end": 39.0, "score": 0.95, "energy": 0.95, "onset": 0.9, "silence_to_spike": 0.9, "kind": "silence_to_spike"}
        ],
        "audio_analyzed": True,
        "transcript_checked": True,
    }
    mock_cap = MockGenAIClient(
        json.dumps([{"theme": "Verified Scream Clutch", "start_id": 0, "end_id": 0, "virality_score": 96, "virality_reason": "Audio erupts into screaming over final kill frame."}])
    )
    engine_cap = HookDiscoveryEngine(
        media_transcoder=transcoder,
        genai_client=mock_cap,
        storyboard_extractor=sb_extractor,
        config_store={"GEMINI_API_KEY": "fake-key"},
    )
    hooks = engine_cap.discover_from_transcript(
        [],
        video_info={"duration": 240.0, "storyboards": storyboards},
        options=opts,
        discovery_signals=captionless_signals,
        analysis_audio_path=str(audio_file),
    )
    assert len(hooks) == 1
    assert hooks[0]["virality_reason"] == "Audio erupts into screaming over final kill frame."
    assert "MULTIMODAL PEEK EVIDENCE" in (mock_cap.last_prompt or "")
    parts = mock_cap.last_content_parts
    assert parts is not None
    assert parts[0].text is not None and "#0" in parts[0].text
    assert any(p.mime_type == "audio/wav" for p in parts)
    assert any(p.mime_type == "image/jpeg" for p in parts)

    # 2. Mixed captions: sparse spike ("bro! [Music]") IS peeked, dense spike (>=6 spoken words) is NOT
    adapter.calls.clear()
    mixed_signals = {
        "content_mode": "gaming",
        "audio_peaks": [
            {"time": 30.0, "start": 28.0, "end": 32.0, "score": 0.92, "energy": 0.9, "onset": 0.85, "silence_to_spike": 0.8, "kind": "sudden_spike"},
            {"time": 120.0, "start": 118.0, "end": 122.0, "score": 0.90, "energy": 0.9, "onset": 0.8, "silence_to_spike": 0.7, "kind": "sudden_spike"},
        ],
        "audio_analyzed": True,
        "transcript_checked": False,
    }
    mixed_transcript = [
        {"start": 29.0, "duration": 2.0, "text": "bro! [Music]"},
        {"start": 115.0, "duration": 10.0, "text": "Wait right here I am flanking behind the enemy team now."},
    ]
    mock_mixed = MockGenAIClient("[]")
    engine_mixed = HookDiscoveryEngine(
        media_transcoder=transcoder,
        genai_client=mock_mixed,
        storyboard_extractor=sb_extractor,
        config_store={"GEMINI_API_KEY": "fake-key"},
    )
    engine_mixed.discover_from_transcript(
        mixed_transcript,
        video_info={"duration": 240.0, "storyboards": storyboards},
        options=opts,
        discovery_signals=mixed_signals,
        analysis_audio_path=str(audio_file),
    )
    mixed_parts = mock_mixed.last_content_parts
    assert mixed_parts is not None
    label_texts = [p.text for p in mixed_parts if p.text is not None]
    assert len(label_texts) == 1
    assert "#0" in label_texts[0]
    assert "#1" not in label_texts[0]
    assert len([c for c in adapter.calls if c[0] == "run_ffmpeg"]) == 1

    # 3. Richly captioned gaming video skips peeks completely
    adapter.calls.clear()
    rich_transcript = [
        {"start": 25.0, "duration": 10.0, "text": "Look at this insane smoke push I am setting up right now."},
        {"start": 115.0, "duration": 10.0, "text": "Wait right here I am flanking behind the enemy team now."},
    ]
    mock_rich = MockGenAIClient("[]")
    engine_rich = HookDiscoveryEngine(
        media_transcoder=transcoder,
        genai_client=mock_rich,
        storyboard_extractor=sb_extractor,
        config_store={"GEMINI_API_KEY": "fake-key"},
    )
    engine_rich.discover_from_transcript(
        rich_transcript,
        video_info={"duration": 240.0, "storyboards": storyboards},
        options=opts,
        discovery_signals=mixed_signals,
        analysis_audio_path=str(audio_file),
    )
    assert mock_rich.last_content_parts is None
    assert adapter.calls == []


def test_gaming_multimodal_peeks_cap_at_18_across_single_and_multi_window_scans(tmp_path):
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder
    from core.storyboard_extractor import StoryboardExtractor

    audio_file = tmp_path / "analysis_audio.m4a"
    audio_file.write_bytes(b"low-bitrate-audio")
    storyboards, sb_fetch = _make_storyboard_spec_and_fetcher(10800.0)
    opts = HookDiscoveryOptions(preset_id="gaming_all", content_mode="gaming", min_duration=5, max_duration=60)

    # 1. Single-window with 35 spikes -> capped at 18 highest-salience spikes chronologically
    single_peaks = [
        {
            "time": float(40 + i * 50),
            "start": float(35 + i * 50),
            "end": float(45 + i * 50),
            "score": round(0.50 + (i * 0.014), 4),
            "energy": 0.8,
            "onset": 0.8,
            "silence_to_spike": 0.8,
            "kind": "sudden_spike",
        }
        for i in range(35)
    ]
    adapter_single = FakeMediaAdapter()
    mock_single = MockGenAIClient("[]")
    engine_single = HookDiscoveryEngine(
        media_transcoder=MediaTranscoder(adapter=adapter_single),
        genai_client=mock_single,
        storyboard_extractor=StoryboardExtractor(fetch_bytes=sb_fetch),
        config_store={"GEMINI_API_KEY": "fake-key"},
    )
    engine_single.discover_from_transcript(
        [],
        video_info={"duration": 2000.0, "storyboards": storyboards},
        options=opts,
        discovery_signals={"content_mode": "gaming", "audio_peaks": single_peaks, "audio_analyzed": True},
        analysis_audio_path=str(audio_file),
    )
    single_labels = [p.text for p in (mock_single.last_content_parts or []) if p.text is not None]
    assert len(single_labels) == 18
    assert len([c for c in adapter_single.calls if c[0] == "run_ffmpeg"]) == 18
    # Highest-salience 18 spikes are indices 17..34 (#17..#34 chronologically)
    assert "#17" in single_labels[0]
    assert "#34" in single_labels[-1]

    # 2. Multi-window (3h = 10800s) with 45 spikes including overlap seams -> <= 18 total, no overlap duplicate peeks
    multi_peaks = []
    for i in range(42):
        t = 120.0 + i * 240.0
        multi_peaks.append({
            "time": t,
            "start": t - 5.0,
            "end": t + 5.0,
            "score": round(0.50 + (i % 15) * 0.03, 4),
            "energy": 0.8,
            "onset": 0.8,
            "silence_to_spike": 0.8,
            "kind": "sudden_spike",
        })
    # Add 3 high-salience spikes strictly inside overlap seams
    for seam_t in (2850.0, 5550.0, 8250.0):
        multi_peaks.append({
            "time": seam_t,
            "start": seam_t - 5.0,
            "end": seam_t + 5.0,
            "score": 0.99,
            "energy": 0.99,
            "onset": 0.99,
            "silence_to_spike": 0.99,
            "kind": "silence_to_spike",
        })

    multi_fetch_calls = []

    def counting_sb_fetch(url: str) -> bytes:
        multi_fetch_calls.append(url)
        return sb_fetch(url)

    adapter_multi = FakeMediaAdapter()
    mock_multi = MockGenAIClient("[]")
    engine_multi = HookDiscoveryEngine(
        media_transcoder=MediaTranscoder(adapter=adapter_multi),
        genai_client=mock_multi,
        storyboard_extractor=StoryboardExtractor(fetch_bytes=counting_sb_fetch),
        config_store={"GEMINI_API_KEY": "fake-key"},
    )
    engine_multi.discover_from_transcript(
        [],
        video_info={"duration": 10800.0, "storyboards": storyboards},
        options=opts,
        discovery_signals={"content_mode": "gaming", "audio_peaks": multi_peaks, "audio_analyzed": True},
        analysis_audio_path=str(audio_file),
    )
    assert len(mock_multi.calls) == 4
    assert multi_fetch_calls == ["https://sb.invalid/mm_sheet.jpg"]
    import re

    total_peeks = 0
    seen_timestamps = set()
    for call in mock_multi.calls:
        call_labels = [p.text for p in (call["content_parts"] or []) if p.text is not None]
        total_peeks += len(call_labels)
        for lbl in call_labels:
            # Verify cited local #ID exists in this window's prompt
            m_id = re.search(r"#(\d+)", lbl)
            assert m_id is not None
            assert f"[#{m_id.group(1)} |" in call["prompt"]
            m_ts = re.search(r"@\s*(\d+\.\d+)s", lbl)
            assert m_ts is not None
            assert m_ts.group(1) not in seen_timestamps
            seen_timestamps.add(m_ts.group(1))
    assert total_peeks == 18
    assert len([c for c in adapter_multi.calls if c[0] == "run_ffmpeg"]) == 18


def test_gaming_multimodal_peeks_degrade_gracefully_and_preserve_retry_and_cancel(tmp_path):
    from core.gemini_errors import HookDiscoveryCancelledError
    from core.media_transcoder import FakeMediaAdapter, MediaTranscoder
    from core.storyboard_extractor import StoryboardExtractor

    audio_file = tmp_path / "analysis_audio.m4a"
    audio_file.write_bytes(b"low-bitrate-audio")
    storyboards, sb_fetch = _make_storyboard_spec_and_fetcher(120.0)
    signals = {
        "content_mode": "gaming",
        "audio_peaks": [
            {"time": 30.0, "start": 25.0, "end": 35.0, "score": 0.94, "energy": 0.9, "onset": 0.9, "silence_to_spike": 0.8, "kind": "sudden_spike"}
        ],
        "audio_analyzed": True,
    }
    opts = HookDiscoveryOptions(preset_id="gaming_all", content_mode="gaming", min_duration=5, max_duration=60)
    transcoder = MediaTranscoder(adapter=FakeMediaAdapter())
    sb_extractor = StoryboardExtractor(fetch_bytes=sb_fetch)

    # Audio-only
    mock_audio = MockGenAIClient("[]")
    HookDiscoveryEngine(
        media_transcoder=transcoder,
        genai_client=mock_audio,
        storyboard_extractor=sb_extractor,
        config_store={"GEMINI_API_KEY": "fake-key"},
    ).discover_from_transcript([], video_info={"duration": 120.0}, options=opts, discovery_signals=signals, analysis_audio_path=str(audio_file))
    assert mock_audio.last_content_parts is not None
    assert {p.mime_type for p in mock_audio.last_content_parts if p.mime_type} == {"audio/wav"}

    # Storyboard-only
    mock_sb = MockGenAIClient("[]")
    HookDiscoveryEngine(
        media_transcoder=transcoder,
        genai_client=mock_sb,
        storyboard_extractor=sb_extractor,
        config_store={"GEMINI_API_KEY": "fake-key"},
    ).discover_from_transcript([], video_info={"duration": 120.0, "storyboards": storyboards}, options=opts, discovery_signals=signals)
    assert mock_sb.last_content_parts is not None
    assert {p.mime_type for p in mock_sb.last_content_parts if p.mime_type} == {"image/jpeg"}

    # Neither available -> text-only
    mock_none = MockGenAIClient("[]")
    HookDiscoveryEngine(
        media_transcoder=transcoder,
        genai_client=mock_none,
        storyboard_extractor=sb_extractor,
        config_store={"GEMINI_API_KEY": "fake-key"},
    ).discover_from_transcript([], video_info={"duration": 120.0}, options=opts, discovery_signals=signals)
    assert mock_none.last_content_parts is None

    # 504 timeout on multimodal gaming scan still steps down MEDIUM -> LOW (max 2 attempts) with same parts
    class StepDownMMClient(GenAIClient):
        def __init__(self):
            self.calls = []

        def generate_json(self, prompt, model_name, response_schema=None, temperature=None, thinking_level=None, cancel_event=None, content_parts=None):
            self.calls.append((thinking_level, content_parts))
            if len(self.calls) == 1:
                raise MockAPIError("504 DEADLINE_EXCEEDED", 504)
            return json.dumps([{"theme": "Recovered MM", "start_id": 0, "end_id": 0, "virality_score": 90, "virality_reason": "Recovered after step-down."}])

    mm_retry_client = StepDownMMClient()
    hooks = HookDiscoveryEngine(
        media_transcoder=transcoder,
        genai_client=mm_retry_client,
        storyboard_extractor=sb_extractor,
        model_name="gemini-4-hydrogen",
        sleep_fn=lambda _: None,
        config_store={"GEMINI_API_KEY": "fake-key"},
    ).discover_from_transcript(
        [],
        video_info={"duration": 120.0, "storyboards": storyboards},
        options=opts,
        discovery_signals=signals,
        analysis_audio_path=str(audio_file),
    )
    assert len(hooks) == 1
    assert [c[0] for c in mm_retry_client.calls] == ["MEDIUM", "LOW"]
    assert mm_retry_client.calls[0][1] is not None
    assert mm_retry_client.calls[0][1] == mm_retry_client.calls[1][1]

    # Cancel event during peek extraction raises HookDiscoveryCancelledError before calling Gemini
    import threading

    cancel_ev = threading.Event()
    def cancel_on_ffmpeg(_args):
        cancel_ev.set()

    mock_cancelled = MockGenAIClient("[]")
    with pytest.raises(HookDiscoveryCancelledError):
        HookDiscoveryEngine(
            media_transcoder=MediaTranscoder(adapter=FakeMediaAdapter(ffmpeg_side_effect=cancel_on_ffmpeg)),
            genai_client=mock_cancelled,
            storyboard_extractor=sb_extractor,
            config_store={"GEMINI_API_KEY": "fake-key"},
        ).discover_from_transcript(
            [],
            video_info={"duration": 120.0, "storyboards": storyboards},
            options=opts,
            discovery_signals=signals,
            analysis_audio_path=str(audio_file),
            cancel_event=cancel_ev,
        )
    assert mock_cancelled.calls == []


def test_spans_exceed_overlap_ratio_boundaries():
    from core.discovery_signals import spans_exceed_overlap_ratio

    assert spans_exceed_overlap_ratio(0.0, 10.0, 8.0, 18.0, max_overlap_ratio=0.20) is False
    assert spans_exceed_overlap_ratio(0.0, 10.0, 7.9, 18.0, max_overlap_ratio=0.20) is True
    assert spans_exceed_overlap_ratio(0.0, 10.0, 12.0, 20.0, max_overlap_ratio=0.20) is False
    assert spans_exceed_overlap_ratio(5.0, 5.0, 0.0, 10.0, max_overlap_ratio=0.20) is False
    assert spans_exceed_overlap_ratio(10.0, 5.0, 0.0, 10.0, max_overlap_ratio=0.20) is False


def test_partition_fused_gaming_timeline_merges_short_tail():
    from core.discovery_signals import build_fused_gaming_timeline, partition_fused_gaming_timeline

    # 145-min VOD (8700s): 5-min tail merges into window 3
    fused_145 = build_fused_gaming_timeline(
        [],
        {
            "content_mode": "gaming",
            "audio_peaks": [
                {"time": 8600.0, "start": 8590.0, "end": 8610.0, "score": 0.9, "energy": 0.9, "onset": 0.8, "silence_to_spike": 0.8, "kind": "sudden_spike"},
            ],
            "audio_analyzed": True,
        },
        video_duration=8700.0,
    )
    windows_145 = partition_fused_gaming_timeline(fused_145, video_duration=8700.0)
    assert [(w.start, w.end) for w in windows_145] == [
        (0.0, 3000.0),
        (2700.0, 5700.0),
        (5400.0, 8700.0),
    ]
    assert windows_145[2].index == 3 and windows_145[2].total == 3
    assert len(windows_145[2].entries) == 1
    assert windows_145[2].entries[0]["start"] >= 8550.0

    # 155-min VOD (9300s): 15-min tail gets its own 4th window
    fused_155 = build_fused_gaming_timeline([], None, video_duration=9300.0)
    windows_155 = partition_fused_gaming_timeline(fused_155, video_duration=9300.0)
    assert [(w.start, w.end) for w in windows_155] == [
        (0.0, 3000.0),
        (2700.0, 5700.0),
        (5400.0, 8400.0),
        (8100.0, 9300.0),
    ]


def test_select_multimodal_peek_candidates_centers_on_apex_and_checks_own_speech():
    from core.discovery_signals import FusedGamingTimeline
    from core.gaming_multimodal_peeks import select_multimodal_peek_candidates

    entries = [
        # Wide signal cluster: speech at [2, 10] is far from apex=50 -> MUST peek
        {
            "kind": "signal",
            "start": 0.0,
            "end": 55.0,
            "duration": 55.0,
            "text": "",
            "audio_peak": {"time": 50.0, "score": 0.90, "kind": "sudden_spike"},
            "heatmap_hotspot": None,
        },
        # Wide signal cluster: speech at [105, 112] is within +-8s of apex=110 -> MUST skip
        {
            "kind": "signal",
            "start": 60.0,
            "end": 115.0,
            "duration": 55.0,
            "text": "",
            "audio_peak": {"time": 110.0, "score": 0.91, "kind": "sudden_spike"},
            "heatmap_hotspot": None,
        },
        # Speech entry with >= 6 own spoken words -> MUST skip
        {
            "kind": "speech",
            "start": 200.0,
            "end": 206.0,
            "duration": 6.0,
            "text": "This is already plenty of spoken commentary here",
            "audio_peak": {"time": 203.0, "score": 0.92, "kind": "sudden_spike"},
            "heatmap_hotspot": None,
        },
        # Speech entry with sparse own text + non-speech tag -> MUST peek
        {
            "kind": "speech",
            "start": 300.0,
            "end": 302.0,
            "duration": 2.0,
            "text": "bro! [Music]",
            "audio_peak": {"time": 301.0, "score": 0.93, "kind": "sudden_spike"},
            "heatmap_hotspot": None,
        },
    ]
    grouped_speech = [
        {"start": 2.0, "duration": 8.0, "text": "Early chatter far away from the big fight."},
        {"start": 105.0, "duration": 7.0, "text": "Callout happening right as the spike hits."},
        {"start": 300.0, "duration": 2.0, "text": "bro! [Music]"},
    ]
    fused = FusedGamingTimeline(
        entries=entries,
        timeline_text="",
        signal_summary="",
        has_transcript=True,
        effective_duration=400.0,
    )
    selected = select_multimodal_peek_candidates(fused, grouped_speech)
    assert [c.global_entry_index for c in selected] == [0, 3]
    assert selected[0].nearby_word_count == 0
    assert selected[1].nearby_word_count == 1


def test_gaming_multimodal_peek_builder_enforces_payload_byte_budget(tmp_path):
    from core.gaming_multimodal_peeks import (
        GamingMultimodalPeekBuilder,
        MAX_MULTIMODAL_PAYLOAD_BYTES,
        MultimodalPeekCandidate,
    )
    from core.media_transcoder import MediaTranscoder
    from core.storyboard_extractor import StoryboardExtractor

    assert MAX_MULTIMODAL_PAYLOAD_BYTES == 6 * 1024 * 1024

    audio_file = tmp_path / "audio.m4a"
    audio_file.write_bytes(b"src")

    class StubTranscoder(MediaTranscoder):
        def extract_audio_snippet_bytes(self, media_path, start_time, duration=5.0, *, sample_rate=8000, max_bytes=256 * 1024):
            return b"A" * 100

    class StubStoryboard(StoryboardExtractor):
        def extract_frame_bytes(self, storyboards, timestamps, *, prefetched_sheets=None, cancel_event=None, quality=75, max_bytes_per_frame=64 * 1024, update_prefetched=False):
            return {float(ts): b"J" * 40 for ts in timestamps}

    default_builder = GamingMultimodalPeekBuilder(StubTranscoder(), StubStoryboard())
    assert default_builder.max_payload_bytes == MAX_MULTIMODAL_PAYLOAD_BYTES

    tight_builder = GamingMultimodalPeekBuilder(
        StubTranscoder(),
        StubStoryboard(),
        max_payload_bytes=320,
    )
    assigned = [
        (
            idx,
            MultimodalPeekCandidate(
                global_entry_index=idx,
                start=float(idx * 20),
                end=float(idx * 20 + 10),
                apex=float(idx * 20 + 5),
                salience=0.95 - idx * 0.01,
                audio_peak={"time": float(idx * 20 + 5), "score": 0.9, "kind": "sudden_spike"},
                heatmap_hotspot=None,
                nearby_word_count=0,
            ),
        )
        for idx in range(5)
    ]
    res = tight_builder.build_window_peeks(
        assigned,
        audio_source_path=str(audio_file),
        storyboards=[{"width": 80, "height": 45, "rows": 1, "columns": 1, "fps": 1.0, "fragments": [{"url": "https://sb.invalid/x.jpg"}]}],
    )
    binary_parts = [p for p in res.content_parts if p.data is not None]
    text_parts = [p for p in res.content_parts if p.text is not None]
    total_bytes = sum(len(p.data) for p in binary_parts if p.data is not None)
    assert total_bytes <= 320
    assert total_bytes == 320
    assert res.peek_count == len(text_parts) == 3
    for i, part in enumerate(res.content_parts):
        if part.text is not None:
            assert i + 1 < len(res.content_parts)
            assert res.content_parts[i + 1].data is not None


def test_gaming_on_window_progress_multi_and_single_window(fake_transcoder):
    multi_signals = {
        "content_mode": "gaming",
        "audio_peaks": [
            {"time": 400.0, "start": 385.0, "end": 415.0, "score": 0.9, "energy": 0.9, "onset": 0.8, "silence_to_spike": 0.7, "kind": "sudden_spike"},
            {"time": 3500.0, "start": 3485.0, "end": 3515.0, "score": 0.9, "energy": 0.9, "onset": 0.8, "silence_to_spike": 0.7, "kind": "sudden_spike"},
            {"time": 6500.0, "start": 6485.0, "end": 6515.0, "score": 0.9, "energy": 0.9, "onset": 0.8, "silence_to_spike": 0.7, "kind": "sudden_spike"},
            {"time": 9500.0, "start": 9485.0, "end": 9515.0, "score": 0.9, "energy": 0.9, "onset": 0.8, "silence_to_spike": 0.7, "kind": "sudden_spike"},
        ],
        "audio_analyzed": True,
    }
    opts = HookDiscoveryOptions(preset_id="gaming_all", content_mode="gaming", min_duration=5, max_duration=60)
    multi_events = []
    HookDiscoveryEngine(
        media_transcoder=fake_transcoder,
        genai_client=MockGenAIClient("[]"),
        config_store={"GEMINI_API_KEY": "fake-key"},
    ).discover_from_transcript(
        [],
        video_info={"duration": 10800.0},
        options=opts,
        discovery_signals=multi_signals,
        on_window_progress=lambda idx, total, state: multi_events.append((idx, total, state)),
    )
    assert multi_events == [
        (1, 4, "running"),
        (1, 4, "completed"),
        (2, 4, "running"),
        (2, 4, "completed"),
        (3, 4, "running"),
        (3, 4, "completed"),
        (4, 4, "running"),
        (4, 4, "completed"),
    ]

    single_events = []
    HookDiscoveryEngine(
        media_transcoder=fake_transcoder,
        genai_client=MockGenAIClient("[]"),
        config_store={"GEMINI_API_KEY": "fake-key"},
    ).discover_from_transcript(
        [],
        video_info={"duration": 5400.0},
        options=opts,
        discovery_signals=multi_signals,
        on_window_progress=lambda idx, total, state: single_events.append((idx, total, state)),
    )
    assert single_events == []








