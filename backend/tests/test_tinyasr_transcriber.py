import json
import os
import shutil
import subprocess
import sys
import textwrap
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

import pytest

from core.config_store import InMemoryConfigStore
from core.speech_transcriber import CompositeSpeechTranscriber, SpeechTranscriber


class _StubTranscriber(SpeechTranscriber):
    def __init__(
        self,
        *,
        result: Optional[List[Dict[str, Any]]] = None,
        error: Optional[Exception] = None,
    ):
        super().__init__()
        self.result = result if result is not None else []
        self.error = error
        self.calls: List[Dict[str, Any]] = []
        self.unload_calls = 0

    def _transcribe(
        self,
        audio_path: str,
        model_size: Optional[str] = None,
        language: Optional[str] = None,
    ) -> List[Any]:
        self.calls.append(
            {
                "audio_path": audio_path,
                "model_size": model_size,
                "language": language,
            }
        )
        if self.error is not None:
            raise self.error
        return [{"words": self.result}] if self.result else []

    def unload_all(self) -> None:
        self.unload_calls += 1


def test_tinyasr_transcriber_normalizes_words_filters_auto_hint_and_preserves_zero_speech():
    from core.tinyasr_transcriber import (
        MockTinyASRWorkerClient,
        TinyASRSpeechTranscriber,
        TinyASRTranscriptionResult,
    )

    worker = MockTinyASRWorkerClient(
        scripted_results=[
            TinyASRTranscriptionResult(
                words=[
                    {"word": "Halo,", "start": 0.1, "end": 0.4},
                    {"word": "co-", "start": 0.5, "end": 0.6},
                    {"word": "host", "start": 0.6, "end": 0.9},
                ],
                detected_language="id",
                confidence=0.92,
                model_file="id-ms.tzf",
                zero_speech=False,
            ),
            TinyASRTranscriptionResult(
                words=[],
                detected_language=None,
                confidence=0.0,
                model_file=None,
                zero_speech=True,
            ),
        ]
    )
    transcriber = TinyASRSpeechTranscriber(worker_client=worker)

    words = transcriber.transcribe("clip1.wav", language="auto")
    assert words == [
        {"start": 0.1, "duration": pytest.approx(0.3), "text": "Halo"},
        {"start": 0.5, "duration": pytest.approx(0.4), "text": "co-host"},
    ]
    assert worker.calls[0] == {"audio_path": "clip1.wav", "language_hint": None}

    empty_words = transcriber.transcribe("silent.wav", language=" id ")
    assert empty_words == []
    assert worker.calls[1] == {"audio_path": "silent.wav", "language_hint": "id"}

    transcriber.unload_all()
    assert worker.close_calls == 1


def test_composite_speech_transcriber_routing_zero_speech_and_fallback():
    config_store = InMemoryConfigStore({"TRANSCRIPTION_ENGINE": "faster-whisper"})
    whisper = _StubTranscriber(result=[{"word": "from_whisper", "start": 0.0, "end": 0.5}])
    tinyasr = _StubTranscriber(result=[{"word": "from_tinyasr", "start": 0.0, "end": 0.4}])
    cached_models = {"medium"}
    router = CompositeSpeechTranscriber(
        faster_whisper=whisper,
        tinyasr=tinyasr,
        config_store=config_store,
        whisper_cache_checker=lambda m: m in cached_models,
    )

    # Explicit faster-whisper unloads TinyASR immediately
    res_w = router.transcribe("a.wav", model_size="medium")
    assert [w["text"] for w in res_w] == ["from_whisper"]
    assert tinyasr.unload_calls == 1
    assert whisper.calls[-1]["model_size"] == "medium"

    # Switch to tinyasr routes to TinyASR and forwards language_hint
    config_store.set("TRANSCRIPTION_ENGINE", "tinyasr")
    res_t = router.transcribe("b.wav", model_size="medium", language_hint="id")
    assert [w["text"] for w in res_t] == ["from_tinyasr"]
    assert tinyasr.calls[-1]["language"] == "id"
    assert len(whisper.calls) == 1

    # Confirmed zero-speech [] does NOT trigger Faster-Whisper fallback
    tinyasr.result = []
    res_zero = router.transcribe("silence.wav", model_size="medium")
    assert res_zero == []
    assert len(whisper.calls) == 1

    # Runtime/download failure falls back to LOCALLY CACHED Faster-Whisper model
    tinyasr.error = RuntimeError("offline HF download failed")
    res_fb = router.transcribe("c.wav", model_size="medium", language_hint="id")
    assert [w["text"] for w in res_fb] == ["from_whisper"]
    assert whisper.calls[-1]["model_size"] == "medium"
    assert whisper.calls[-1]["language"] is None
    assert tinyasr.unload_calls == 2

    # When NO Whisper model is cached locally, skip Whisper fallback and re-raise
    cached_models.clear()
    whisper_calls_before = len(whisper.calls)
    with pytest.raises(RuntimeError, match="offline HF download failed"):
        router.transcribe("d.wav", model_size="medium", language_hint="id")
    assert len(whisper.calls) == whisper_calls_before
    assert tinyasr.unload_calls == 3

    # unload_all isolates failures across engines
    def _boom():
        raise RuntimeError("cleanup boom")

    tinyasr.unload_all = _boom  # type: ignore[method-assign]
    router.unload_all()
    assert whisper.unload_calls == 1


def test_node_tinyasr_worker_client_idle_unload_and_restart(tmp_path):
    from core.tinyasr_transcriber import NodeTinyASRWorkerClient

    fake_worker = tmp_path / "fake_worker.py"
    fake_worker.write_text(
        textwrap.dedent(
            """
            import json, os, sys
            for line in sys.stdin:
                req = json.loads(line)
                if req.get("cmd") == "shutdown":
                    sys.stdout.write(json.dumps({"id": req["id"], "ok": True}) + "\\n")
                    sys.stdout.flush()
                    break
                if req.get("cmd") == "transcribe":
                    sys.stdout.write(json.dumps({
                        "id": req["id"],
                        "ok": True,
                        "words": [{"word": f"pid-{os.getpid()}", "start": 0.0, "end": 0.25}],
                        "detected_language": "en",
                        "confidence": 0.95,
                        "model_file": "en-ru-uk.tzf",
                        "zero_speech": False,
                    }) + "\\n")
                    sys.stdout.flush()
            """
        ).strip()
        + "\n",
        encoding="utf-8",
    )

    client = NodeTinyASRWorkerClient(
        worker_script=str(fake_worker),
        wasm_dir=str(tmp_path),
        cache_dir=str(tmp_path / "cache"),
        node_bin_override=sys.executable,
        idle_timeout_seconds=0.15,
    )

    first = client.transcribe("one.wav", language_hint="en")
    second = client.transcribe("two.wav", language_hint=None)
    assert first.words[0]["word"] == second.words[0]["word"]
    assert client.is_running() is True

    # Wait for idle auto-unload timer
    deadline = time.monotonic() + 3.0
    while client.is_running() and time.monotonic() < deadline:
        time.sleep(0.02)
    assert client.is_running() is False

    # Next call transparently restarts worker
    third = client.transcribe("three.wav", language_hint=None)
    assert third.words[0]["word"].startswith("pid-")
    assert client.is_running() is True

    client.close()
    assert client.is_running() is False


def test_node_tinyasr_worker_client_stale_idle_timer_does_not_kill_active_worker(tmp_path):
    from core.tinyasr_transcriber import NodeTinyASRWorkerClient

    fake_worker = tmp_path / "fake_worker_gen.py"
    fake_worker.write_text(
        textwrap.dedent(
            """
            import json, os, sys
            for line in sys.stdin:
                req = json.loads(line)
                if req.get("cmd") == "shutdown":
                    sys.stdout.write(json.dumps({"id": req["id"], "ok": True}) + "\\n")
                    sys.stdout.flush()
                    break
                if req.get("cmd") == "transcribe":
                    sys.stdout.write(json.dumps({
                        "id": req["id"],
                        "ok": True,
                        "words": [{"word": f"pid-{os.getpid()}", "start": 0.0, "end": 0.25}],
                        "detected_language": "en",
                        "confidence": 0.95,
                        "model_file": "en-ru-uk.tzf",
                        "zero_speech": False,
                    }) + "\\n")
                    sys.stdout.flush()
            """
        ).strip()
        + "\n",
        encoding="utf-8",
    )

    client = NodeTinyASRWorkerClient(
        worker_script=str(fake_worker),
        wasm_dir=str(tmp_path),
        cache_dir=str(tmp_path / "cache"),
        node_bin_override=sys.executable,
        idle_timeout_seconds=60.0,
    )

    client.transcribe("one.wav", language_hint="en")
    stale_gen = client._timer_generation
    client.transcribe("two.wav", language_hint="en")

    # Simulates an older timer callback acquiring the lock after a new transcribe started
    client._close_if_idle_generation(stale_gen)
    assert client.is_running() is True

    client.close()
    assert client.is_running() is False


def test_workflow_coordinator_tinyasr_zero_speech_and_fallback_chain(tmp_path):
    from unittest.mock import MagicMock
    from core.clip_session_store import ClipSessionStore
    from core.job_store import InMemoryJobStore
    from core.workflow_coordinator import ClipWorkflowCoordinator

    source_dir = tmp_path / "source"
    source_dir.mkdir()
    video_path = source_dir / "full.mp4"
    video_path.write_bytes(b"mp4")
    global_transcript = source_dir / "youtube-transcript.json"
    global_transcript.write_text(
        json.dumps([{"start": 10.0, "duration": 2.0, "text": "fallback global text"}]),
        encoding="utf-8",
    )

    clip_dir = tmp_path / "clips" / "source" / "clip_10_15"
    clip_dir.mkdir(parents=True)
    clip_video = clip_dir / "video.mp4"
    clip_video.write_bytes(b"clip")
    clip_audio = clip_dir / "audio.wav"
    clip_audio.write_bytes(b"wav")

    saved_transcripts: List[List[Dict[str, Any]]] = []

    class FakeClipSessionStore:
        def derive_clip_id(self, start, end, theme=None):
            return "clip_10_15"

        def create_clip(self, full_path, start, end, **kwargs):
            return {
                "file_path": str(clip_video),
                "asset_url": "/assets/clips/source/clip_10_15/video.mp4",
                "thumbnail_url": "/assets/clips/source/clip_10_15/thumbnail.jpg",
                "duration": end - start,
                "clip_id": "clip_10_15",
                "folder_name": "source",
                "start": start,
                "end": end,
                "theme": kwargs.get("theme"),
                "audio_path": str(clip_audio),
            }

        def inspect_clip(self, folder_name, clip_id, **kwargs):
            return MagicMock(has_video=True, has_valid_transcript=False, transcript_path=None)

        def ensure_clip_defaults(self, folder_name, clip_id, **kwargs):
            return None

        def ensure_crop_map(self, folder_name, clip_id, **kwargs):
            return None

        def extract_clip_audio(self, video_p):
            return str(clip_audio)

        def save_clip_session(self, folder_name, clip_id, updates):
            if "transcript" in updates:
                saved_transcripts.append(updates["transcript"])

        def resolve_clip_artifacts(self, video_path=None):
            return MagicMock(folder_name="source", clip_id="clip_10_15")

        def resolve_clip_dir(self, folder_name, clip_id):
            return str(clip_dir)

    jobs = InMemoryJobStore()
    config_store = InMemoryConfigStore({"TRANSCRIPTION_ENGINE": "tinyasr"})
    whisper_stub = _StubTranscriber(error=RuntimeError("whisper failed"))
    tinyasr_stub = _StubTranscriber(result=[])  # confirmed zero-speech
    router = CompositeSpeechTranscriber(
        faster_whisper=whisper_stub,
        tinyasr=tinyasr_stub,
        config_store=config_store,
        whisper_cache_checker=lambda m: m == "medium",
    )

    coordinator = ClipWorkflowCoordinator(
        job_store=jobs,
        asset_repository=MagicMock(),
        youtube_client=MagicMock(),
        speech_transcriber=router,
        prompt_repository=MagicMock(),
        config_store=config_store,
        clip_session_store=FakeClipSessionStore(),
        hook_discovery_engine=MagicMock(),
    )

    # 1. Valid zero-speech from TinyASR saves [] without falling back to Whisper or YouTube transcript
    jobs.create_job(
        "job-zero",
        {
            "status": "cutting",
            "full_video_path": str(video_path),
            "source_language": "id",
            "video_info": {"folder_name": "source", "file_path": str(video_path)},
        },
    )
    coordinator.run_local_cut("job-zero", 10.0, 15.0, whisper_model="medium", transcription_engine="tinyasr")
    assert saved_transcripts[-1] == []
    assert tinyasr_stub.calls[-1]["language"] == "id"
    assert whisper_stub.calls == []

    # 2. TinyASR fails AND cached Faster-Whisper fails -> falls back to youtube-transcript.json
    tinyasr_stub.error = RuntimeError("tinyasr worker crashed")
    jobs.create_job(
        "job-fb",
        {
            "status": "cutting",
            "full_video_path": str(video_path),
            "source_language": "auto",
            "video_info": {"folder_name": "source", "file_path": str(video_path)},
        },
    )
    coordinator.run_local_cut("job-fb", 10.0, 15.0, whisper_model="medium", transcription_engine="tinyasr")
    assert len(whisper_stub.calls) == 1
    assert whisper_stub.calls[0]["model_size"] == "medium"
    assert saved_transcripts[-1][0]["text"] == "fallback global text"


def _run_worker_postprocess(
    raw_tokens: List[Dict[str, Any]],
    audio_duration_sec: float = 0.0,
) -> List[Dict[str, Any]]:
    node_bin = shutil.which("node")
    if not node_bin:
        pytest.skip("node executable not available")
    worker_path = Path(__file__).resolve().parents[1] / "core" / "tinyasr_worker.mjs"
    worker_url = worker_path.as_uri()
    script = (
        f"import {{ postProcessTinyASRWords }} from {json.dumps(worker_url)};\n"
        f"const rawTokens = {json.dumps(raw_tokens)};\n"
        f"const result = postProcessTinyASRWords(rawTokens, {json.dumps(audio_duration_sec)});\n"
        "process.stdout.write(JSON.stringify(result));\n"
    )
    proc = subprocess.run(
        [node_bin, "--input-type=module", "-e", script],
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=15,
        check=False,
    )
    assert proc.returncode == 0, f"node failed: {proc.stderr or proc.stdout}"
    return json.loads(proc.stdout)


def test_tinyasr_worker_filters_hallucination_bursts_without_dropping_real_speech():
    # Indonesian 4-word burst "Terima kasih telah menonton." (25 non-ws chars in 0.16s = 156.25 cps)
    id_tokens = [
        {"text": "cabut.", "start": 10.50, "end": 10.82},
        {"text": "Terima", "start": 16.00, "end": 16.04},
        {"text": "kasih", "start": 16.04, "end": 16.08},
        {"text": "telah", "start": 16.08, "end": 16.12},
        {"text": "menonton.", "start": 16.12, "end": 16.16},
        {"text": "Vi", "start": 18.00, "end": 18.24},
    ]
    id_words = _run_worker_postprocess(id_tokens, 20.0)
    assert [w["word"] for w in id_words] == ["cabut.", "Vi"]

    # English 3-word burst "Thanks for watching." (18 non-ws chars in 0.12s)
    en_tokens = [
        {"text": "Hello", "start": 1.00, "end": 1.28},
        {"text": "Thanks", "start": 5.00, "end": 5.04},
        {"text": "for", "start": 5.04, "end": 5.08},
        {"text": "watching.", "start": 5.08, "end": 5.12},
    ]
    en_words = _run_worker_postprocess(en_tokens, 6.0)
    assert [w["word"] for w in en_words] == ["Hello"]

    # Real 2-word fast speech "tahu guys." preserved (len < 3)
    two_word_tokens = [
        {"text": "tahu", "start": 2.00, "end": 2.04},
        {"text": "guys.", "start": 2.04, "end": 2.08},
    ]
    two_words = _run_worker_postprocess(two_word_tokens, 3.0)
    assert [w["word"] for w in two_words] == ["tahu", "guys."]

    # Real 3-word short interjection "ha ha ha" preserved (6 chars < 10)
    short_interjection = [
        {"text": "ha", "start": 2.00, "end": 2.04},
        {"text": "ha", "start": 2.04, "end": 2.08},
        {"text": "ha", "start": 2.08, "end": 2.12},
    ]
    ha_words = _run_worker_postprocess(short_interjection, 3.0)
    assert [w["word"] for w in ha_words] == ["ha", "ha", "ha"]

    # Normal multi-word speech preserved
    normal_tokens = [
        {"text": "Aku", "start": 1.00, "end": 1.16},
        {"text": "mau", "start": 1.16, "end": 1.32},
        {"text": "makan", "start": 1.32, "end": 1.60},
    ]
    normal_words = _run_worker_postprocess(normal_tokens, 2.0)
    assert [w["word"] for w in normal_words] == ["Aku", "mau", "makan"]

    # tok.join subword tokens merged BEFORE burst detection
    joined_burst = [
        {"text": "Ter", "start": 16.00, "end": 16.02},
        {"text": "ima", "start": 16.02, "end": 16.04, "join": True},
        {"text": "kasih", "start": 16.04, "end": 16.08},
        {"text": "telah", "start": 16.08, "end": 16.12},
        {"text": "menonton.", "start": 16.12, "end": 16.16},
    ]
    assert _run_worker_postprocess(joined_burst, 20.0) == []


def test_tinyasr_worker_extends_short_words_conditionally_without_overlap():
    # 40ms word "bawah" (raw 2.24-2.28 -> clamped 1.74-1.78) before next at 2.06 (raw 2.56)
    words = _run_worker_postprocess(
        [
            {"text": "Ke", "start": 2.08, "end": 2.24},  # 160ms healthy -> untouched
            {"text": "bawah", "start": 2.24, "end": 2.28},  # 40ms before gap -> extended
            {"text": "sumpah.", "start": 2.56, "end": 3.04},  # 480ms healthy -> untouched
            {"text": "trot", "start": 5.00, "end": 5.08},  # 80ms capped at next (4.78)
            {"text": "aja", "start": 5.28, "end": 5.60},  # 320ms healthy -> untouched
            {"text": "end", "start": 10.36, "end": 10.40},  # 40ms at EOF -> capped at 10.0
        ],
        audio_duration_sec=10.0,
    )
    assert words[0] == {"word": "Ke", "start": 1.58, "end": 1.74}
    assert words[1] == {"word": "bawah", "start": 1.74, "end": 2.045}
    assert words[2] == {"word": "sumpah.", "start": 2.06, "end": 2.54}
    assert words[3] == {"word": "trot", "start": 4.5, "end": 4.78}
    assert words[4] == {"word": "aja", "start": 4.78, "end": 5.1}
    assert words[5] == {"word": "end", "start": 9.86, "end": 10.0}

    # Touching 40ms word with zero trailing gap cannot overlap next word
    touching = _run_worker_postprocess(
        [
            {"text": "ya", "start": 1.50, "end": 1.54},
            {"text": "deh", "start": 1.54, "end": 1.84},
        ],
        audio_duration_sec=3.0,
    )
    assert touching[0] == {"word": "ya", "start": 1.0, "end": 1.04}
    assert touching[1] == {"word": "deh", "start": 1.04, "end": 1.34}


def test_tinyasr_worker_repairs_zero_duration_clamped_start_words():
    # Repro of Windah 2637: 'Nggak' and 'tahu' both clamp to start=0.0 before 'gue' at 0.30
    words = _run_worker_postprocess(
        [
            {"text": "Nggak", "start": 0.38, "end": 0.46},
            {"text": "tahu", "start": 0.46, "end": 0.52},
            {"text": "gue", "start": 0.80, "end": 0.96},
        ],
        audio_duration_sec=5.0,
    )
    assert [w["word"] for w in words] == ["Nggak", "tahu", "gue"]
    assert words[0]["start"] == 0.0
    assert words[0]["end"] > words[0]["start"]
    assert words[1]["start"] >= words[0]["end"]
    assert words[1]["end"] > words[1]["start"]
    assert words[1]["end"] <= 0.30
    assert words[2] == {"word": "gue", "start": 0.3, "end": 0.46}

    # Single 0ms word at t=0 with audioDurationSec=0.0 still gets positive duration
    single = _run_worker_postprocess(
        [{"text": "Hai", "start": 0.20, "end": 0.30}],
        audio_duration_sec=0.0,
    )
    assert single[0]["start"] == 0.0
    assert single[0]["end"] > single[0]["start"]


def test_tinyasr_worker_cli_ping_and_shutdown():
    node_bin = shutil.which("node")
    if not node_bin:
        pytest.skip("node executable not available")
    backend_dir = Path(__file__).resolve().parents[1]
    worker_path = backend_dir / "core" / "tinyasr_worker.mjs"
    wasm_dir = backend_dir / "vendor" / "tinyasr"

    proc = subprocess.run(
        [node_bin, str(worker_path), "--wasm-dir", str(wasm_dir)],
        input='{"id":1,"cmd":"ping"}\n{"id":2,"cmd":"shutdown"}\n',
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=20,
        check=False,
    )
    assert proc.returncode == 0, f"worker failed: {proc.stderr or proc.stdout}"
    lines = [json.loads(line) for line in proc.stdout.strip().splitlines() if line.strip()]
    assert len(lines) == 2
    assert lines[0]["id"] == 1 and lines[0]["ok"] is True
    assert lines[1]["id"] == 2 and lines[1]["ok"] is True
