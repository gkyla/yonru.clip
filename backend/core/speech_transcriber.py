from __future__ import annotations

from abc import ABC, abstractmethod
from collections import OrderedDict
from dataclasses import dataclass
import os
import threading
from typing import TYPE_CHECKING, Any, Callable, Dict, List, Optional, Set, Tuple

if TYPE_CHECKING:
    from core.config_store import ConfigStore
    from core.hardware_profiler import HardwareProfiler, HostHardwareMetrics

class SpeechTranscriber(ABC):
    def __init__(self):
        pass

    @abstractmethod
    def _transcribe(self, audio_path: str, model_size: Optional[str] = None, language: Optional[str] = None) -> List[Any]:
        """Protected method that concrete transcribers implement to get raw segments."""
        pass

    def clean_text(self, text: str) -> str:
        """Remove commas and trim whitespace."""
        return text.replace(',', '').strip()

    def unload_all(self) -> None:
        """Release any resident transcription model resources during shutdown."""
        pass

    def _normalize_segments(self, segments: List[Any]) -> List[Dict[str, Any]]:
        """Convert raw segments into merged word-level timestamps."""
        word_level = []
        for segment in segments:
            # Support both object attributes and dict-like mappings
            words = getattr(segment, "words", None) or (segment.get("words") if isinstance(segment, dict) else None)
            
            if words:
                for word in words:
                    w_text = getattr(word, "word", None) or (word.get("word") if isinstance(word, dict) else None)
                    w_start = getattr(word, "start", 0.0) or (word.get("start", 0.0) if isinstance(word, dict) else 0.0)
                    w_end = getattr(word, "end", 0.0) or (word.get("end", 0.0) if isinstance(word, dict) else 0.0)
                    
                    cleaned = self.clean_text(w_text or "")
                    if cleaned:
                        word_level.append({
                            "start": w_start,
                            "duration": w_end - w_start,
                            "text": cleaned
                        })
            else:
                # Fallback to segment text if word timestamps are absent
                s_text = getattr(segment, "text", None) or (segment.get("text") if isinstance(segment, dict) else None)
                s_start = getattr(segment, "start", 0.0) or (segment.get("start", 0.0) if isinstance(segment, dict) else 0.0)
                s_end = getattr(segment, "end", 0.0) or (segment.get("end", 0.0) if isinstance(segment, dict) else 0.0)
                
                cleaned = self.clean_text(s_text or "")
                if cleaned:
                    word_level.append({
                        "start": s_start,
                        "duration": s_end - s_start,
                        "text": cleaned
                    })
        
        return self._merge_hyphenated_words(word_level)

    def transcribe(self, audio_path: str, model_size: Optional[str] = None, language: Optional[str] = None) -> List[Dict[str, Any]]:
        """Transcribe audio and return standard word-level timestamps."""
        segments = self._transcribe(audio_path, model_size=model_size, language=language)
        return self._normalize_segments(segments)

    def _merge_hyphenated_words(self, word_level: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        if not word_level:
            return []
            
        merged: List[Dict[str, Any]] = []
        i = 0
        n = len(word_level)
        
        while i < n:
            current: Dict[str, Any] = dict(word_level[i])
            
            # Case C: Next word is exactly '-' and there is a word after it
            if i + 2 < n and str(word_level[i + 1]["text"]) == "-":
                after_word = word_level[i + 2]
                merged_text = f"{str(current['text'])}-{str(after_word['text'])}"
                merged_start = float(current["start"])
                merged_end = float(after_word["start"]) + float(after_word["duration"])
                current = {
                    "start": merged_start,
                    "duration": max(0.0, merged_end - merged_start),
                    "text": merged_text
                }
                i += 3
            # Case A & B: Current ends with '-' or next starts with '-'
            elif i + 1 < n and (str(current["text"]).endswith("-") or str(word_level[i + 1]["text"]).startswith("-")):
                next_word = word_level[i + 1]
                left = str(current["text"])
                right = str(next_word["text"])
                if left.endswith("-") and right.startswith("-"):
                    merged_text = left + right[1:]
                else:
                    merged_text = left + right
                
                merged_start = float(current["start"])
                merged_end = float(next_word["start"]) + float(next_word["duration"])
                current = {
                    "start": merged_start,
                    "duration": max(0.0, merged_end - merged_start),
                    "text": merged_text
                }
                i += 2
            else:
                i += 1
                
            # Recursive check/merge with the last item in merged
            while merged:
                last = merged[-1]
                last_text = str(last["text"])
                curr_text = str(current["text"])
                if last_text.endswith("-") or curr_text.startswith("-") or curr_text == "-":
                    merged_text = last_text + curr_text
                    if last_text.endswith("-") and curr_text.startswith("-"):
                        merged_text = last_text + curr_text[1:]
                    
                    merged_text = merged_text.replace("--", "-")
                    merged_start = float(last["start"])
                    merged_end = float(current["start"]) + float(current["duration"])
                    
                    current = {
                        "start": merged_start,
                        "duration": max(0.0, merged_end - merged_start),
                        "text": merged_text
                    }
                    merged.pop()
                else:
                    break
                    
            merged.append(current)
            
        return merged




class TranscriptionDeviceProbe(ABC):
    """Abstract seam for querying inference device count and supported compute types."""

    @abstractmethod
    def cuda_device_count(self) -> int:
        """Return the number of CUDA-capable inference devices available."""
        pass

    @abstractmethod
    def supported_compute_types(self, device: str) -> Set[str]:
        """Return the set of compute types supported for the given device."""
        pass


class CTranslate2DeviceProbe(TranscriptionDeviceProbe):
    """PyTorch-free device probe backed by lazy ctranslate2 imports."""

    def cuda_device_count(self) -> int:
        try:
            import ctranslate2

            return int(ctranslate2.get_cuda_device_count())
        except Exception:
            return 0

    def supported_compute_types(self, device: str) -> Set[str]:
        try:
            import ctranslate2

            return set(ctranslate2.get_supported_compute_types(device))
        except Exception:
            return set()


class MockTranscriptionDeviceProbe(TranscriptionDeviceProbe):
    """In-memory mock device probe for deterministic unit and concurrency tests."""

    def __init__(
        self,
        cuda_count: int = 0,
        supported: Optional[Dict[str, Set[str]]] = None,
    ):
        self._cuda_count = cuda_count
        self._supported = supported or {
            "cpu": {"int8", "int8_float32", "float32"},
            "cuda": {"float16", "int8_float16", "int8", "float32"},
        }
        self.cuda_count_calls = 0
        self.supported_calls: List[str] = []

    def cuda_device_count(self) -> int:
        self.cuda_count_calls += 1
        return self._cuda_count

    def supported_compute_types(self, device: str) -> Set[str]:
        self.supported_calls.append(device)
        return set(self._supported.get(device, set()))


class WhisperModelFactory(ABC):
    """Abstract seam for loading and unloading Whisper model instances."""

    @abstractmethod
    def load(
        self,
        model_size: str,
        *,
        device: str,
        compute_type: str,
        cpu_threads: int = 0,
        local_files_only: bool = False,
    ) -> Any:
        """Load and return a Whisper model configured for device, compute_type, and CPU threads."""
        pass

    def unload(self, model: Any) -> None:
        """Release model weights completely rather than offloading to CPU."""
        pass


class FasterWhisperModelFactory(WhisperModelFactory):
    """Production model factory importing faster_whisper lazily on first load."""

    def load(
        self,
        model_size: str,
        *,
        device: str,
        compute_type: str,
        cpu_threads: int = 0,
        local_files_only: bool = False,
    ) -> Any:
        from faster_whisper import WhisperModel

        kwargs: Dict[str, Any] = {
            "device": device,
            "compute_type": compute_type,
            "cpu_threads": cpu_threads,
        }
        if local_files_only:
            kwargs["local_files_only"] = True
        return WhisperModel(model_size, **kwargs)

    def unload(self, model: Any) -> None:
        inner = getattr(model, "model", None)
        unload_fn = getattr(inner, "unload_model", None) if inner is not None else getattr(model, "unload_model", None)
        if not callable(unload_fn):
            return
        try:
            unload_fn(to_cpu=False)
        except TypeError:
            try:
                unload_fn()
            except Exception as exc:
                print(f"[whisper-client] Warning: Failed to unload Whisper weights: {exc}")
        except Exception as exc:
            print(f"[whisper-client] Warning: Failed to unload Whisper weights: {exc}")


class MockWhisperModel:
    """In-memory fake WhisperModel compatible with MockWhisperModelFactory."""

    def __init__(
        self,
        model_size: str,
        device: str,
        compute_type: str,
        event_log: Optional[List[str]] = None,
        transcribe_fn: Optional[Callable[..., Any]] = None,
        cpu_threads: int = 0,
    ):
        self.model_size = model_size
        self.device = device
        self.compute_type = compute_type
        self.cpu_threads = cpu_threads
        self._event_log = event_log if event_log is not None else []
        self._transcribe_fn = transcribe_fn
        self.unload_calls: List[bool] = []
        self.transcribe_calls: List[Tuple[str, Dict[str, Any]]] = []

    def unload_model(self, to_cpu: bool = False) -> None:
        self.unload_calls.append(to_cpu)
        self._event_log.append(f"unload:{self.model_size}:{self.device}:to_cpu={to_cpu}")

    def transcribe(self, audio_path: str, **kwargs: Any):
        self._event_log.append(f"transcribe:{self.model_size}:{self.device}")
        self.transcribe_calls.append((audio_path, dict(kwargs)))
        if self._transcribe_fn is not None:
            return self._transcribe_fn(self, audio_path, **kwargs)
        segments = [
            MockSegment(
                text="hello",
                start=0.0,
                end=0.5,
                words=[MockWord(word="hello", start=0.0, end=0.5)],
            )
        ]
        return iter(segments), {"language": kwargs.get("language") or "en"}


class MockWhisperModelFactory(WhisperModelFactory):
    """In-memory mock model factory recording load, transcribe, and unload events."""

    def __init__(
        self,
        load_fn: Optional[Callable[[str, str, str, List[str]], Any]] = None,
        transcribe_fn: Optional[Callable[..., Any]] = None,
    ):
        self.load_calls: List[Tuple[str, str, str]] = []
        self.load_specs: List[Tuple[str, str, str, int]] = []
        self.local_files_only_calls: List[bool] = []
        self.event_log: List[str] = []
        self.created_models: List[MockWhisperModel] = []
        self._load_fn = load_fn
        self._transcribe_fn = transcribe_fn
        self._lock = threading.Lock()

    def load(
        self,
        model_size: str,
        *,
        device: str,
        compute_type: str,
        cpu_threads: int = 0,
        local_files_only: bool = False,
    ) -> Any:
        with self._lock:
            self.load_calls.append((model_size, device, compute_type))
            self.load_specs.append((model_size, device, compute_type, cpu_threads))
            self.local_files_only_calls.append(bool(local_files_only))
            self.event_log.append(f"load:{model_size}:{device}:{compute_type}")
        if self._load_fn is not None:
            return self._load_fn(model_size, device, compute_type, self.event_log)
        model = MockWhisperModel(
            model_size,
            device,
            compute_type,
            self.event_log,
            transcribe_fn=self._transcribe_fn,
            cpu_threads=cpu_threads,
        )
        with self._lock:
            self.created_models.append(model)
        return model

    def unload(self, model: Any) -> None:
        unload_fn = getattr(model, "unload_model", None)
        if callable(unload_fn):
            unload_fn(to_cpu=False)


_VALID_DEVICE_OVERRIDES = frozenset({"auto", "cpu", "cuda"})
_CUDA_ONLY_COMPUTE_TYPES = frozenset({"float16", "int8_float16", "bfloat16", "int8_bfloat16"})
_CUDA_HIGH_VRAM_THRESHOLD_GB = 8.0
_CUDA_HEAVY_MODEL_VRAM_THRESHOLD_GB = 10.0
_CUDA_COMPUTE_PREFERENCE_DEFAULT = ("float16", "int8_float16", "int8", "float32")
_CUDA_COMPUTE_PREFERENCE_CONSTRAINED = ("int8_float16", "float16", "int8", "float32")
_CPU_COMPUTE_PREFERENCE = ("int8", "int8_float32", "float32")

_DEFAULT_VAD_MIN_SILENCE_DURATION_MS = 500
_DEFAULT_VAD_SPEECH_PAD_MS = 400
_TRUTHY_FLAGS = frozenset({"1", "true", "yes", "on"})
_FALSY_FLAGS = frozenset({"0", "false", "no", "off"})
_VAD_RUNTIME_ERROR_TOKENS = (
    "silero",
    "onnx",
    "onnxruntime",
    "vad",
    "speech_timestamps",
)

_NON_CUDA_IO_ERRORS = (
    FileNotFoundError,
    IsADirectoryError,
    PermissionError,
    NotADirectoryError,
)
_CUDA_OOM_ERROR_TOKENS = (
    "out of memory",
    "cublas_status_alloc_failed",
    "cudnn_status_alloc_failed",
    "insufficient memory",
    "cuda oom",
    "gpu oom",
)
_CUDA_RUNTIME_ERROR_TOKENS = (
    "cuda",
    "cudnn",
    "cublas",
    "curand",
    "cufft",
    "nvrtc",
    "nvidia",
    "libcuda",
    "libcudnn",
    "libcublas",
    "cublas64",
    "cudnn64",
    "cudnn_ops",
    "cudnn_cnn",
    "driver version is insufficient",
    "no kernel image is available",
    "do not support efficient",
)


def _is_heavy_whisper_model(model_size: str) -> bool:
    normalized = (model_size or "").strip().lower()
    return normalized.startswith(("medium", "large", "distil-large", "turbo"))


def _iter_exception_chain(exc: BaseException) -> List[BaseException]:
    chain: List[BaseException] = []
    seen: Set[int] = set()
    current: Optional[BaseException] = exc
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        chain.append(current)
        current = current.__cause__ or current.__context__
    return chain


def _is_non_cuda_io_error(exc: BaseException) -> bool:
    return any(isinstance(item, _NON_CUDA_IO_ERRORS) for item in _iter_exception_chain(exc))


def _exception_chain_matches(
    exc: BaseException,
    expected_types: Tuple[type[BaseException], ...],
    tokens: Tuple[str, ...],
    *,
    ignore_text: str = "",
) -> bool:
    if _is_non_cuda_io_error(exc):
        return False
    chain = _iter_exception_chain(exc)
    if not any(isinstance(item, expected_types) for item in chain):
        return False
    message = " ".join(str(item).lower() for item in chain)
    if ignore_text:
        message = message.replace(ignore_text.lower(), "")
    return any(token in message for token in tokens)


def _is_cuda_oom_error(exc: BaseException, *, ignore_text: str = "") -> bool:
    return _exception_chain_matches(
        exc,
        (RuntimeError, OSError, MemoryError),
        _CUDA_OOM_ERROR_TOKENS,
        ignore_text=ignore_text,
    )


def _is_cuda_runtime_error(exc: BaseException, *, ignore_text: str = "") -> bool:
    if _is_cuda_oom_error(exc, ignore_text=ignore_text):
        return False
    return _exception_chain_matches(
        exc,
        (RuntimeError, OSError, ValueError),
        _CUDA_RUNTIME_ERROR_TOKENS,
        ignore_text=ignore_text,
    )


def _is_vad_runtime_error(exc: BaseException, *, ignore_text: str = "") -> bool:
    if (
        _is_non_cuda_io_error(exc)
        or _is_cuda_oom_error(exc, ignore_text=ignore_text)
        or _is_cuda_runtime_error(exc, ignore_text=ignore_text)
    ):
        return False
    return _exception_chain_matches(
        exc,
        (RuntimeError, OSError, ImportError, ModuleNotFoundError, ValueError),
        _VAD_RUNTIME_ERROR_TOKENS,
        ignore_text=ignore_text,
    )


@dataclass(frozen=True)
class WhisperRuntimeSpec:
    """Resolved execution device, compute precision, CPU thread budget, and VAD policy."""

    device: str
    compute_type: str
    cpu_threads: int = 0
    vad_filter: bool = True


@dataclass(frozen=True)
class _ModelCacheKey:
    """Typed key identifying a cached Whisper model runtime configuration."""

    model_size: str
    device: str
    compute_type: str
    cpu_threads: int = 0


def _is_apple_silicon(hardware_metrics: Optional[HostHardwareMetrics]) -> bool:
    if hardware_metrics is None:
        return False
    gpu_type = (hardware_metrics.gpu.type or "").strip().lower()
    system_os = (hardware_metrics.cpu.system_os or "").strip().lower()
    arch = (hardware_metrics.cpu.arch or "").strip().lower()
    return gpu_type == "apple_silicon" or (
        system_os == "darwin" and arch in {"arm64", "aarch64"}
    )


def _pick_supported_compute_type(
    preference: Tuple[str, ...],
    supported: Set[str],
) -> str:
    if not supported:
        return preference[0]
    for candidate in preference:
        if candidate in supported:
            return candidate
    return preference[0]


def compute_whisper_cpu_threads(
    cpu_cores: int,
    *,
    performance_cores: Optional[int] = None,
    cpu_threads_override: Optional[str] = None,
) -> int:
    """Compute CPU intra-op threads, favoring Performance cores on hybrid CPUs and leaving headroom."""
    cores = max(1, int(cpu_cores or 1))
    if cpu_threads_override is not None and cpu_threads_override.strip():
        try:
            parsed = int(cpu_threads_override.strip())
            return max(1, min(cores, parsed))
        except ValueError:
            print(
                f"[whisper-client] Warning: Invalid WHISPER_CPU_THREADS '{cpu_threads_override}'; "
                "using core-scaled default."
            )
    if performance_cores is not None and 0 < performance_cores < cores:
        return max(1, min(8, int(performance_cores)))
    return max(1, min(8, cores - 1 if cores >= 6 else cores))


def resolve_whisper_vad_filter(vad_filter_override: Optional[str] = None) -> bool:
    """Resolve whether Silero VAD filtering should trim silence before decoding."""
    if vad_filter_override is None or not vad_filter_override.strip():
        return True
    normalized = vad_filter_override.strip().lower()
    if normalized in _TRUTHY_FLAGS:
        return True
    if normalized in _FALSY_FLAGS:
        return False
    print(
        f"[whisper-client] Warning: Unknown WHISPER_VAD_FILTER '{vad_filter_override}'; defaulting to True."
    )
    return True


def resolve_whisper_runtime(
    model_size: str,
    *,
    requested_device: str,
    requested_compute_type: str,
    hardware_metrics: Optional[HostHardwareMetrics],
    cuda_device_count_fn: Callable[[], int],
    supported_compute_types_fn: Callable[[str], Set[str]],
    force_cpu: bool = False,
    requested_cpu_threads: Optional[str] = None,
    requested_vad_filter: Optional[str] = None,
) -> WhisperRuntimeSpec:
    """Select Whisper inference device, compute precision, CPU thread budget, and VAD filter."""
    req_device = (requested_device or "auto").strip().lower() or "auto"
    if req_device not in _VALID_DEVICE_OVERRIDES:
        print(f"[whisper-client] Warning: Unknown WHISPER_DEVICE '{requested_device}'; defaulting to auto.")
        req_device = "auto"

    req_compute = (requested_compute_type or "auto").strip().lower() or "auto"

    if force_cpu or req_device == "cpu":
        device = "cpu"
    elif req_device == "cuda":
        device = "cuda"
    elif _is_apple_silicon(hardware_metrics):
        device = "cpu"
    else:
        device = "cuda" if cuda_device_count_fn() > 0 else "cpu"

    supported = supported_compute_types_fn(device)
    if req_compute == "auto":
        if device == "cuda":
            vram_gb = hardware_metrics.gpu.vram_gb if hardware_metrics is not None else None
            constrained = vram_gb is not None and (
                vram_gb < _CUDA_HIGH_VRAM_THRESHOLD_GB
                or (
                    _is_heavy_whisper_model(model_size)
                    and vram_gb < _CUDA_HEAVY_MODEL_VRAM_THRESHOLD_GB
                )
            )
            preference = (
                _CUDA_COMPUTE_PREFERENCE_CONSTRAINED
                if constrained
                else _CUDA_COMPUTE_PREFERENCE_DEFAULT
            )
        else:
            preference = _CPU_COMPUTE_PREFERENCE
        compute_type = _pick_supported_compute_type(preference, supported)
    elif device == "cpu" and force_cpu and req_compute in _CUDA_ONLY_COMPUTE_TYPES:
        compute_type = _pick_supported_compute_type(_CPU_COMPUTE_PREFERENCE, supported)
    else:
        compute_type = req_compute

    if device == "cuda":
        cpu_threads = 0
    else:
        cores = (
            hardware_metrics.cpu.cores
            if hardware_metrics is not None
            else (os.cpu_count() or 4)
        )
        perf_cores = (
            hardware_metrics.cpu.performance_cores
            if hardware_metrics is not None
            else None
        )
        cpu_threads = compute_whisper_cpu_threads(
            cores,
            performance_cores=perf_cores,
            cpu_threads_override=requested_cpu_threads,
        )

    vad_filter = resolve_whisper_vad_filter(requested_vad_filter)
    return WhisperRuntimeSpec(
        device=device,
        compute_type=compute_type,
        cpu_threads=cpu_threads,
        vad_filter=vad_filter,
    )


@dataclass
class _LoadedModelEntry:
    """Cache slot tracking active transcription leases before eviction/unload."""

    cache_key: _ModelCacheKey
    model_size: str
    runtime: WhisperRuntimeSpec
    model: Any
    active_leases: int = 0
    invalidated: bool = False


class FasterWhisperSpeechTranscriber(SpeechTranscriber):
    def __init__(
        self,
        model_size: str = "medium",
        device: str = "auto",
        compute_type: str = "auto",
        *,
        max_loaded_models: int = 1,
        hardware_profiler: Optional[HardwareProfiler] = None,
        config_store: Optional[ConfigStore] = None,
        device_probe: Optional[TranscriptionDeviceProbe] = None,
        model_factory: Optional[WhisperModelFactory] = None,
    ):
        super().__init__()
        if max_loaded_models < 1:
            raise ValueError("max_loaded_models must be at least 1")
        self.default_model_size = model_size
        self.device = device
        self.compute_type = compute_type
        self.max_loaded_models = max_loaded_models
        self.hardware_profiler = hardware_profiler
        self.config_store = config_store
        self._device_probe: TranscriptionDeviceProbe = device_probe or CTranslate2DeviceProbe()
        self._model_factory: WhisperModelFactory = model_factory or FasterWhisperModelFactory()

        # Lazy cached hardware/runtime probe state (zero startup work)
        self._probe_lock = threading.Lock()
        self._cached_cuda_count: Optional[int] = None
        self._cached_supported_compute_types: Dict[str, Set[str]] = {}

        # Thread-safe LRU cache with active-lease ref-counting and single-flight loading
        self._condition = threading.Condition(threading.Lock())
        self._cache: OrderedDict[_ModelCacheKey, _LoadedModelEntry] = OrderedDict()
        self._loading_keys: Set[_ModelCacheKey] = set()
        self._draining_entries: int = 0
        self._unload_epoch: int = 0
        self._cuda_disabled: bool = False
        self._cuda_oom_models: Set[str] = set()
        self._vad_disabled: bool = False

    def _get_config_value(self, key: str) -> Optional[str]:
        raw = self.config_store.get(key) if self.config_store is not None else os.environ.get(key)
        if raw is None:
            return None
        val = str(raw).strip()
        return val or None

    def _resolve_requested_overrides(self) -> Tuple[str, str]:
        ctor_device = (self.device or "auto").strip().lower() or "auto"
        req_device = (
            ctor_device
            if ctor_device != "auto"
            else (self._get_config_value("WHISPER_DEVICE") or "auto")
        )
        ctor_compute = (self.compute_type or "auto").strip().lower() or "auto"
        req_compute = (
            ctor_compute
            if ctor_compute != "auto"
            else (self._get_config_value("WHISPER_COMPUTE_TYPE") or "auto")
        )
        return req_device, req_compute

    def _get_hardware_metrics(self) -> Optional[HostHardwareMetrics]:
        if self.hardware_profiler is None:
            return None
        return self.hardware_profiler.get_metrics()

    def _get_cuda_device_count(self) -> int:
        with self._probe_lock:
            if self._cached_cuda_count is None:
                self._cached_cuda_count = int(self._device_probe.cuda_device_count())
            return self._cached_cuda_count

    def _get_supported_compute_types(self, device: str) -> Set[str]:
        with self._probe_lock:
            cached = self._cached_supported_compute_types.get(device)
            if cached is None:
                cached = set(self._device_probe.supported_compute_types(device))
                self._cached_supported_compute_types[device] = cached
            return set(cached)

    def _resolve_runtime(self, model_size: str, *, force_cpu: bool = False) -> WhisperRuntimeSpec:
        req_device, req_compute = self._resolve_requested_overrides()
        req_cpu_threads = self._get_config_value("WHISPER_CPU_THREADS")
        req_vad_filter = self._get_config_value("WHISPER_VAD_FILTER")
        hardware_metrics = self._get_hardware_metrics()
        return resolve_whisper_runtime(
            model_size,
            requested_device=req_device,
            requested_compute_type=req_compute,
            hardware_metrics=hardware_metrics,
            cuda_device_count_fn=self._get_cuda_device_count,
            supported_compute_types_fn=self._get_supported_compute_types,
            force_cpu=force_cpu,
            requested_cpu_threads=req_cpu_threads,
            requested_vad_filter=req_vad_filter,
        )

    def _is_cpu_forced_locked(self, model_size: str) -> bool:
        return self._cuda_disabled or model_size in self._cuda_oom_models

    def _record_cuda_failure_locked(
        self,
        model_size: str,
        exc: BaseException,
        *,
        ignore_text: str = "",
    ) -> bool:
        if _is_cuda_oom_error(exc, ignore_text=ignore_text):
            self._cuda_oom_models.add(model_size)
            print(
                f"[whisper-client] CUDA out of memory for '{model_size}'; "
                f"falling back to CPU for this model ({exc})."
            )
            return True
        if _is_cuda_runtime_error(exc, ignore_text=ignore_text):
            self._cuda_disabled = True
            print(
                f"[whisper-client] CUDA runtime error encountered; "
                f"disabling CUDA and falling back to CPU ({exc})."
            )
            return True
        return False

    def _find_evictable_lru_entry_locked(self) -> Optional[_LoadedModelEntry]:
        for key, candidate in self._cache.items():
            if candidate.active_leases == 0:
                del self._cache[key]
                candidate.invalidated = True
                return candidate
        return None

    def _finalize_drain(self, entry: _LoadedModelEntry) -> None:
        try:
            print(f"[whisper-client] Unloading Whisper model: {entry.model_size}...")
            self._model_factory.unload(entry.model)
        finally:
            with self._condition:
                self._draining_entries -= 1
                self._condition.notify_all()

    def _acquire_entry(
        self,
        model_size: str,
        *,
        local_files_only: bool = False,
    ) -> _LoadedModelEntry:
        while True:
            with self._condition:
                snapshot_force_cpu = self._is_cpu_forced_locked(model_size)

            # Perform lazy hardware and CTranslate2 probing outside _condition lock
            runtime = self._resolve_runtime(model_size, force_cpu=snapshot_force_cpu)
            cache_key = _ModelCacheKey(
                model_size=model_size,
                device=runtime.device,
                compute_type=runtime.compute_type,
                cpu_threads=runtime.cpu_threads,
            )

            evicted: Optional[_LoadedModelEntry] = None
            with self._condition:
                if self._is_cpu_forced_locked(model_size) != snapshot_force_cpu:
                    continue

                cached = self._cache.get(cache_key)
                if cached is not None:
                    cached.runtime = runtime
                    self._cache.move_to_end(cache_key)
                    cached.active_leases += 1
                    return cached

                if cache_key in self._loading_keys:
                    self._condition.wait()
                    continue

                occupied = len(self._cache) + len(self._loading_keys) + self._draining_entries
                if occupied >= self.max_loaded_models:
                    evicted = self._find_evictable_lru_entry_locked()
                    if evicted is None:
                        self._condition.wait()
                        continue

                self._loading_keys.add(cache_key)
                load_epoch = self._unload_epoch

            # Release evicted weights and drop reference before loading replacement weights
            if evicted is not None:
                try:
                    print(f"[whisper-client] Unloading LRU Whisper model: {evicted.model_size}...")
                    self._model_factory.unload(evicted.model)
                except BaseException:
                    with self._condition:
                        self._loading_keys.discard(cache_key)
                        self._condition.notify_all()
                    raise
                evicted = None

            try:
                print(
                    f"[whisper-client] Loading Whisper model: {model_size} "
                    f"(device={runtime.device}, compute_type={runtime.compute_type}, "
                    f"cpu_threads={runtime.cpu_threads})..."
                )
                loaded_model = self._model_factory.load(
                    model_size,
                    device=runtime.device,
                    compute_type=runtime.compute_type,
                    cpu_threads=runtime.cpu_threads,
                    local_files_only=local_files_only,
                )
            except BaseException as exc:
                retry_cpu = False
                with self._condition:
                    if runtime.device == "cuda":
                        retry_cpu = self._record_cuda_failure_locked(model_size, exc)
                    self._loading_keys.discard(cache_key)
                    self._condition.notify_all()
                if retry_cpu:
                    continue
                raise

            with self._condition:
                self._loading_keys.discard(cache_key)
                entry = _LoadedModelEntry(
                    cache_key=cache_key,
                    model_size=model_size,
                    runtime=runtime,
                    model=loaded_model,
                    active_leases=1,
                )
                if load_epoch == self._unload_epoch:
                    self._cache[cache_key] = entry
                else:
                    entry.invalidated = True
                    self._draining_entries += 1
                self._condition.notify_all()
                return entry

    def _release_entry(self, entry: _LoadedModelEntry, *, invalidate: bool = False) -> None:
        should_unload = False
        with self._condition:
            entry.active_leases -= 1
            if invalidate and not entry.invalidated:
                entry.invalidated = True
                if self._cache.get(entry.cache_key) is entry:
                    del self._cache[entry.cache_key]
                self._draining_entries += 1
            should_unload = entry.invalidated and entry.active_leases == 0
            if not should_unload:
                self._condition.notify_all()

        if should_unload:
            self._finalize_drain(entry)

    def get_model(self, model_size: str) -> Any:
        """Load and return a cached model handle. Prefer transcribe() for lease-protected eviction."""
        entry = self._acquire_entry(model_size)
        try:
            return entry.model
        finally:
            self._release_entry(entry)

    def unload_all(self) -> None:
        """Unload idle Whisper models immediately and mark active ones for unload on lease release."""
        idle_to_unload: List[_LoadedModelEntry] = []
        with self._condition:
            self._unload_epoch += 1
            while self._cache:
                _, entry = self._cache.popitem(last=False)
                entry.invalidated = True
                self._draining_entries += 1
                if entry.active_leases == 0:
                    idle_to_unload.append(entry)

        for entry in idle_to_unload:
            self._finalize_drain(entry)

    def _run_model_transcribe(
        self,
        model: Any,
        audio_path: str,
        *,
        lang_arg: Optional[str],
        use_vad: bool,
    ) -> List[Any]:
        kwargs: Dict[str, Any] = {
            "beam_size": 5,
            "word_timestamps": True,
            "language": lang_arg,
            "vad_filter": use_vad,
        }
        if use_vad:
            kwargs["vad_parameters"] = {
                "min_silence_duration_ms": _DEFAULT_VAD_MIN_SILENCE_DURATION_MS,
                "speech_pad_ms": _DEFAULT_VAD_SPEECH_PAD_MS,
            }
        segments, _info = model.transcribe(audio_path, **kwargs)
        return list(segments)

    def _transcribe(
        self,
        audio_path: str,
        model_size: Optional[str] = None,
        language: Optional[str] = None,
        *,
        local_files_only: bool = False,
    ) -> List[Any]:
        selected_model = model_size or self.default_model_size
        lang_arg = None if (not language or language.lower() == 'auto') else language
        for attempt in range(2):
            entry = self._acquire_entry(selected_model, local_files_only=local_files_only)
            invalidate_entry = False
            try:
                with self._probe_lock:
                    vad_disabled = self._vad_disabled
                use_vad = entry.runtime.vad_filter and not vad_disabled
                print(
                    f"[whisper-client] Transcribing {audio_path} using model {selected_model} "
                    f"(language={lang_arg or 'auto-detect'}, vad={use_vad})..."
                )
                try:
                    return self._run_model_transcribe(
                        entry.model, audio_path, lang_arg=lang_arg, use_vad=use_vad
                    )
                except Exception as vad_exc:
                    if use_vad and _is_vad_runtime_error(vad_exc, ignore_text=audio_path):
                        with self._probe_lock:
                            self._vad_disabled = True
                        print(
                            f"[whisper-client] Silero VAD error encountered; "
                            f"retrying without VAD ({vad_exc})."
                        )
                        return self._run_model_transcribe(
                            entry.model, audio_path, lang_arg=lang_arg, use_vad=False
                        )
                    raise
            except Exception as exc:
                if attempt == 0 and entry.runtime.device == "cuda":
                    with self._condition:
                        retry_cpu = self._record_cuda_failure_locked(
                            selected_model,
                            exc,
                            ignore_text=audio_path,
                        )
                    if retry_cpu:
                        invalidate_entry = True
                        continue
                raise
            finally:
                self._release_entry(entry, invalidate=invalidate_entry)

        raise RuntimeError("Transcription attempts exhausted")

    def transcribe(
        self,
        audio_path: str,
        model_size: Optional[str] = None,
        language: Optional[str] = None,
        *,
        local_files_only: bool = False,
    ) -> List[Dict[str, Any]]:
        """Transcribe audio using Faster-Whisper, optionally restricting loads to local cache."""
        segments = self._transcribe(
            audio_path,
            model_size=model_size,
            language=language,
            local_files_only=local_files_only,
        )
        return self._normalize_segments(segments)


class CompositeSpeechTranscriber(SpeechTranscriber):
    """Routes transcription requests between Faster-Whisper and TinyASR with local-only fallback."""

    def __init__(
        self,
        *,
        faster_whisper: SpeechTranscriber,
        tinyasr: SpeechTranscriber,
        config_store: Optional[ConfigStore] = None,
        whisper_cache_checker: Optional[Callable[[str], bool]] = None,
        whisper_model_manager: Optional[Any] = None,
    ):
        super().__init__()
        self.faster_whisper = faster_whisper
        self.tinyasr = tinyasr
        self.config_store = config_store
        self._whisper_cache_checker = whisper_cache_checker
        self._whisper_model_manager = whisper_model_manager

    def _is_whisper_model_cached(self, model_id: str) -> bool:
        if self._whisper_cache_checker is not None:
            try:
                return bool(self._whisper_cache_checker(model_id))
            except Exception:
                return False
        if self._whisper_model_manager is None:
            from core.whisper_model_manager import WhisperModelManager

            self._whisper_model_manager = WhisperModelManager()
        return bool(self._whisper_model_manager.is_model_downloaded(model_id))

    def _pick_cached_whisper_fallback(self, requested_model: Optional[str]) -> Optional[str]:
        from core.whisper_models import (
            WHISPER_MODELS,
            normalize_whisper_model,
            parse_configured_whisper_model,
        )

        candidates: List[str] = []
        preferred = parse_configured_whisper_model(requested_model)
        if preferred is None and self.config_store is not None:
            preferred = parse_configured_whisper_model(
                self.config_store.get("WHISPER_MODEL", "")
            )
        if preferred is None:
            preferred = normalize_whisper_model(requested_model)
        candidates.append(preferred)
        for m in WHISPER_MODELS:
            if m not in candidates:
                candidates.append(m)

        for candidate in candidates:
            if self._is_whisper_model_cached(candidate):
                return candidate
        return None

    @property
    def hardware_profiler(self) -> Any:
        return getattr(self.faster_whisper, "hardware_profiler", None)

    @property
    def max_loaded_models(self) -> int:
        return int(getattr(self.faster_whisper, "max_loaded_models", 1))

    def _resolve_engine(self, explicit_engine: Optional[str] = None) -> str:
        from core.transcription_engines import (
            normalize_transcription_engine,
            resolve_effective_transcription_config,
        )

        if explicit_engine:
            return normalize_transcription_engine(explicit_engine)
        if self.config_store is None:
            return normalize_transcription_engine("")
        resolved = resolve_effective_transcription_config(
            self.config_store.get("TRANSCRIPTION_ENGINE", ""),
            self.config_store.get("WHISPER_MODEL", ""),
        )
        return str(resolved["engine"])

    def _transcribe(
        self,
        audio_path: str,
        model_size: Optional[str] = None,
        language: Optional[str] = None,
    ) -> List[Any]:
        # Concrete hook for ABC compatibility; callers use transcribe().
        return self.faster_whisper._transcribe(audio_path, model_size=model_size, language=language)

    def transcribe(
        self,
        audio_path: str,
        model_size: Optional[str] = None,
        language: Optional[str] = None,
        *,
        transcription_engine: Optional[str] = None,
        language_hint: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        engine = self._resolve_engine(transcription_engine)
        if engine == "tinyasr":
            try:
                return self.tinyasr.transcribe(
                    audio_path,
                    model_size=model_size,
                    language=language_hint,
                )
            except Exception as exc:
                self.unload_tinyasr()
                cached_fallback = self._pick_cached_whisper_fallback(model_size)
                if cached_fallback is None:
                    print(
                        f"[transcribe] TinyASR failed ({exc}); no local Whisper model cached, "
                        "skipping Whisper fallback so pipeline can use YouTube transcript."
                    )
                    raise
                print(
                    f"[transcribe] TinyASR failed ({exc}); falling back to cached Faster-Whisper ({cached_fallback})."
                )
                if isinstance(self.faster_whisper, FasterWhisperSpeechTranscriber):
                    return self.faster_whisper.transcribe(
                        audio_path,
                        model_size=cached_fallback,
                        language=language,
                        local_files_only=True,
                    )
                return self.faster_whisper.transcribe(
                    audio_path,
                    model_size=cached_fallback,
                    language=language,
                )

        self.unload_tinyasr()
        return self.faster_whisper.transcribe(
            audio_path,
            model_size=model_size,
            language=language,
        )

    def unload_tinyasr(self) -> None:
        try:
            self.tinyasr.unload_all()
        except Exception as exc:
            print(f"[transcribe] Warning: failed to unload TinyASR worker: {exc}")

    def unload_all(self) -> None:
        self.unload_tinyasr()
        try:
            self.faster_whisper.unload_all()
        except Exception as exc:
            print(f"[transcribe] Warning: failed to unload Faster-Whisper models: {exc}")


class MockWord:
    def __init__(self, word: str, start: float, end: float):
        self.word = word
        self.start = start
        self.end = end

    def get(self, key, default=None):
        return getattr(self, key, default)


class MockSegment:
    def __init__(self, text: str, start: float, end: float, words: Optional[List[MockWord]] = None):
        self.text = text
        self.start = start
        self.end = end
        self.words = words or []

    def get(self, key, default=None):
        return getattr(self, key, default)


class MockSpeechTranscriber(SpeechTranscriber):
    def __init__(self, mock_segments: Optional[List[Any]] = None):
        super().__init__()
        self.mock_segments = mock_segments or []
        self.last_audio_path = None
        self.last_model_size = None

    def _transcribe(self, audio_path: str, model_size: Optional[str] = None, language: Optional[str] = None) -> List[Any]:
        self.last_audio_path = audio_path
        self.last_model_size = model_size
        return self.mock_segments
