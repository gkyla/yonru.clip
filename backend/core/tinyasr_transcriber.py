from __future__ import annotations

from abc import ABC, abstractmethod
from collections import deque
from dataclasses import dataclass, field
import json
import os
import subprocess
import threading
from typing import Any, Deque, Dict, List, Optional

from core.speech_transcriber import SpeechTranscriber
from core.transcription_engines import (
    TINYASR_HF_BASE_URL,
    TINYASR_PINNED_HF_REVISION,
    get_tinyasr_cache_dir,
)


@dataclass
class TinyASRTranscriptionResult:
    """Normalized output returned by a TinyASR worker client."""

    words: List[Dict[str, Any]] = field(default_factory=list)
    detected_language: Optional[str] = None
    confidence: float = 0.0
    model_file: Optional[str] = None
    zero_speech: bool = False


class TinyASRWorkerClient(ABC):
    """Abstract seam for invoking a TinyASR worker runtime."""

    @abstractmethod
    def transcribe(
        self,
        audio_path: str,
        *,
        language_hint: Optional[str] = None,
    ) -> TinyASRTranscriptionResult:
        """Transcribe a 16 kHz mono WAV file and return word timestamps."""

    @abstractmethod
    def is_running(self) -> bool:
        """Return True when a warm worker process is currently resident."""

    @abstractmethod
    def close(self) -> None:
        """Shut down the worker process and release all resident memory."""


class MockTinyASRWorkerClient(TinyASRWorkerClient):
    """In-memory mock worker client for deterministic unit tests."""

    def __init__(
        self,
        scripted_results: Optional[List[TinyASRTranscriptionResult]] = None,
        error: Optional[Exception] = None,
    ):
        self.scripted_results = list(scripted_results or [])
        self.error = error
        self.calls: List[Dict[str, Optional[str]]] = []
        self.close_calls = 0
        self._running = False

    def transcribe(
        self,
        audio_path: str,
        *,
        language_hint: Optional[str] = None,
    ) -> TinyASRTranscriptionResult:
        self._running = True
        self.calls.append({"audio_path": audio_path, "language_hint": language_hint})
        if self.error is not None:
            raise self.error
        if self.scripted_results:
            return self.scripted_results.pop(0)
        return TinyASRTranscriptionResult(words=[], zero_speech=True)

    def is_running(self) -> bool:
        return self._running

    def close(self) -> None:
        self.close_calls += 1
        self._running = False


class NodeTinyASRWorkerClient(TinyASRWorkerClient):
    """Manages a lazy, idle-unloading warm Node.js TinyASR WASM subprocess."""

    def __init__(
        self,
        *,
        tool_runtime_resolver: Any = None,
        worker_script: Optional[str] = None,
        wasm_dir: Optional[str] = None,
        cache_dir: Optional[str] = None,
        hf_rev: str = TINYASR_PINNED_HF_REVISION,
        hf_base_url: str = TINYASR_HF_BASE_URL,
        node_bin_override: Optional[str] = None,
        idle_timeout_seconds: float = 300.0,
    ):
        core_dir = os.path.dirname(os.path.abspath(__file__))
        self._tool_runtime_resolver = tool_runtime_resolver
        self._worker_script = os.path.abspath(
            worker_script or os.path.join(core_dir, "tinyasr_worker.mjs")
        )
        self._wasm_dir = os.path.abspath(
            wasm_dir or os.path.join(core_dir, "..", "vendor", "tinyasr")
        )
        self._cache_dir = cache_dir
        self._hf_rev = hf_rev
        self._hf_base_url = hf_base_url
        self._node_bin_override = node_bin_override
        self._idle_timeout_seconds = max(0.0, float(idle_timeout_seconds))

        self._lock = threading.Lock()
        self._process: Optional[subprocess.Popen[str]] = None
        self._idle_timer: Optional[threading.Timer] = None
        self._timer_generation = 0
        self._req_seq = 0
        self._stderr_tail: Deque[str] = deque(maxlen=20)

    def _resolve_node_bin(self) -> str:
        if self._node_bin_override:
            return self._node_bin_override
        if self._tool_runtime_resolver is not None:
            resolved = self._tool_runtime_resolver.resolve_binary("node", refresh=True)
            if resolved:
                return resolved
        raise RuntimeError(
            "Node.js runtime was not found. Configure NODE_PATH in Settings or use Faster-Whisper."
        )

    def _cancel_idle_timer_locked(self) -> None:
        self._timer_generation += 1
        if self._idle_timer is not None:
            self._idle_timer.cancel()
            self._idle_timer = None

    def _close_if_idle_generation(self, expected_generation: int) -> None:
        with self._lock:
            if expected_generation != self._timer_generation:
                return
            self._idle_timer = None
            self._terminate_process_locked(send_shutdown=True)

    def _schedule_idle_timer_locked(self) -> None:
        self._cancel_idle_timer_locked()
        if self._idle_timeout_seconds <= 0:
            return
        gen = self._timer_generation
        timer = threading.Timer(self._idle_timeout_seconds, self._close_if_idle_generation, args=(gen,))
        timer.daemon = True
        self._idle_timer = timer
        timer.start()

    def _drain_stderr(self, pipe: Any) -> None:
        if pipe is None:
            return
        try:
            for line in pipe:
                text = line.strip()
                if text:
                    self._stderr_tail.append(text)
        except Exception:
            pass

    def _spawn_locked(self) -> subprocess.Popen[str]:
        node_bin = self._resolve_node_bin()
        if not os.path.isfile(self._worker_script):
            raise FileNotFoundError(f"TinyASR worker script missing: {self._worker_script}")

        resolved_cache = get_tinyasr_cache_dir(self._cache_dir)
        cmd = [
            node_bin,
            self._worker_script,
            "--wasm-dir",
            self._wasm_dir,
            "--cache-dir",
            resolved_cache,
            "--hf-rev",
            self._hf_rev,
            "--hf-base-url",
            self._hf_base_url,
        ]
        self._stderr_tail.clear()
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
        t = threading.Thread(target=self._drain_stderr, args=(proc.stderr,), daemon=True)
        t.start()
        self._process = proc
        return proc

    def _ensure_process_locked(self) -> subprocess.Popen[str]:
        if self._process is not None and self._process.poll() is None:
            return self._process
        if self._process is not None:
            self._terminate_process_locked()
        return self._spawn_locked()

    def _terminate_process_locked(self, *, send_shutdown: bool = False) -> None:
        proc = self._process
        self._process = None
        if proc is None:
            return

        if send_shutdown and proc.poll() is None and proc.stdin is not None:
            try:
                self._req_seq += 1
                payload = json.dumps({"id": self._req_seq, "cmd": "shutdown"}) + "\n"
                proc.stdin.write(payload)
                proc.stdin.flush()
            except Exception:
                pass

        for stream in (proc.stdin, proc.stdout):
            if stream is not None:
                try:
                    stream.close()
                except Exception:
                    pass

        if proc.poll() is None:
            try:
                proc.wait(timeout=1.0)
            except Exception:
                try:
                    proc.terminate()
                    proc.wait(timeout=1.5)
                except Exception:
                    try:
                        proc.kill()
                        proc.wait(timeout=1.0)
                    except Exception:
                        pass

        if proc.stderr is not None:
            try:
                proc.stderr.close()
            except Exception:
                pass

    def is_running(self) -> bool:
        with self._lock:
            return self._process is not None and self._process.poll() is None

    def transcribe(
        self,
        audio_path: str,
        *,
        language_hint: Optional[str] = None,
    ) -> TinyASRTranscriptionResult:
        with self._lock:
            self._cancel_idle_timer_locked()
            proc = self._ensure_process_locked()
            self._req_seq += 1
            req_id = self._req_seq
            request = {
                "id": req_id,
                "cmd": "transcribe",
                "audio_path": os.path.abspath(audio_path),
                "language_hint": language_hint,
            }
            try:
                if proc.stdin is None or proc.stdout is None:
                    raise RuntimeError("TinyASR worker stdio pipes are unavailable.")
                proc.stdin.write(json.dumps(request) + "\n")
                proc.stdin.flush()

                raw_line = proc.stdout.readline()
                if not raw_line:
                    detail = " | ".join(self._stderr_tail)
                    raise RuntimeError(
                        f"TinyASR worker exited unexpectedly.{f' ({detail})' if detail else ''}"
                    )
                response = json.loads(raw_line)
            except Exception:
                self._terminate_process_locked(send_shutdown=False)
                raise

            if not response.get("ok"):
                err_msg = str(response.get("error") or "TinyASR worker returned an error.")
                self._schedule_idle_timer_locked()
                raise RuntimeError(err_msg)

            self._schedule_idle_timer_locked()
            raw_words = response.get("words")
            words = raw_words if isinstance(raw_words, list) else []
            return TinyASRTranscriptionResult(
                words=words,
                detected_language=response.get("detected_language"),
                confidence=float(response.get("confidence") or 0.0),
                model_file=response.get("model_file"),
                zero_speech=bool(response.get("zero_speech", len(words) == 0)),
            )

    def close(self) -> None:
        with self._lock:
            self._cancel_idle_timer_locked()
            self._terminate_process_locked(send_shutdown=True)


class TinyASRSpeechTranscriber(SpeechTranscriber):
    """SpeechTranscriber adapter backed by a warm TinyASR WASM worker."""

    def __init__(
        self,
        *,
        worker_client: Optional[TinyASRWorkerClient] = None,
        tool_runtime_resolver: Any = None,
        cache_dir: Optional[str] = None,
        idle_timeout_seconds: float = 300.0,
    ):
        super().__init__()
        self._worker_client = worker_client or NodeTinyASRWorkerClient(
            tool_runtime_resolver=tool_runtime_resolver,
            cache_dir=cache_dir,
            idle_timeout_seconds=idle_timeout_seconds,
        )

    def _normalize_language_hint(self, language: Optional[str]) -> Optional[str]:
        if not isinstance(language, str):
            return None
        cleaned = language.strip()
        if not cleaned or cleaned.lower() == "auto":
            return None
        return cleaned

    def _transcribe(
        self,
        audio_path: str,
        model_size: Optional[str] = None,
        language: Optional[str] = None,
    ) -> List[Any]:
        result = self._worker_client.transcribe(
            audio_path,
            language_hint=self._normalize_language_hint(language),
        )
        if result.zero_speech or not result.words:
            return []
        return [{"words": result.words}]

    def unload_all(self) -> None:
        self._worker_client.close()
