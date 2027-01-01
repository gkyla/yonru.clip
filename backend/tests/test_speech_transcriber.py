import os
import subprocess
import sys
import threading
import time
import types
from typing import Any, List

import pytest

# Dynamic path resolution to backend root
BACKEND_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, BACKEND_ROOT)

from core.config_store import InMemoryConfigStore
from core.hardware_profiler import FakeHardwareMetricsSource, HardwareMetricsSource, HardwareProfiler
from core.speech_transcriber import (
    CTranslate2DeviceProbe,
    CompositeSpeechTranscriber,
    FasterWhisperModelFactory,
    FasterWhisperSpeechTranscriber,
    MockSegment,
    MockSpeechTranscriber,
    MockTranscriptionDeviceProbe,
    MockWhisperModel,
    MockWhisperModelFactory,
    MockWord,
    WhisperRuntimeSpec,
    compute_whisper_cpu_threads,
    resolve_whisper_runtime,
    resolve_whisper_vad_filter,
)


def test_clean_text():
    """Verify that clean_text removes commas and trims whitespace."""
    transcriber = MockSpeechTranscriber()
    
    assert transcriber.clean_text("Hello, world!") == "Hello world!"
    assert transcriber.clean_text("   text, with, commas   ") == "text with commas"
    assert transcriber.clean_text(",,,,,,") == ""


def test_transcribe_with_word_timestamps():
    """Verify transcription parses word-level timestamps when present."""
    mock_words = [
        MockWord(word="Hello,", start=0.0, end=0.5),
        MockWord(word="world!", start=0.6, end=1.2)
    ]
    mock_segments = [
        MockSegment(text="Hello, world!", start=0.0, end=1.5, words=mock_words)
    ]
    
    mock_client = MockSpeechTranscriber(mock_segments=mock_segments)
    results = mock_client.transcribe("dummy_audio.wav", language="en")
    
    assert mock_client.last_audio_path == "dummy_audio.wav"
    assert len(results) == 2
    
    assert results[0] == {
        "start": 0.0,
        "duration": pytest.approx(0.5),
        "text": "Hello"
    }
    assert results[1] == {
        "start": 0.6,
        "duration": pytest.approx(0.6),
        "text": "world!"
    }


def test_transcribe_fallback_to_segment_text():
    """Verify transcription falls back to segment text when word timestamps are absent."""
    mock_segments = [
        MockSegment(text="Segment one,", start=1.0, end=3.5, words=[]),
        MockSegment(text="Segment two", start=4.0, end=6.0, words=None)
    ]
    
    mock_client = MockSpeechTranscriber(mock_segments=mock_segments)
    results = mock_client.transcribe("dummy_audio.wav")
    
    assert len(results) == 2
    assert results[0] == {
        "start": 1.0,
        "duration": pytest.approx(2.5),
        "text": "Segment one"
    }
    assert results[1] == {
        "start": 4.0,
        "duration": pytest.approx(2.0),
        "text": "Segment two"
    }


def test_transcribe_skips_empty_cleaned_text():
    """Verify that segments or words with only commas/whitespace are skipped."""
    mock_words = [
        MockWord(word=", , ,", start=0.0, end=0.5),
        MockWord(word="Valid", start=0.6, end=1.2)
    ]
    mock_segments = [
        # Segment 1 has valid and invalid words
        MockSegment(text="Valid", start=0.0, end=1.5, words=mock_words),
        # Segment 2 has no words and invalid segment text
        MockSegment(text=",,,,", start=2.0, end=3.0, words=[])
    ]
    
    mock_client = MockSpeechTranscriber(mock_segments=mock_segments)
    results = mock_client.transcribe("dummy_audio.wav")
    
    assert len(results) == 1
    assert results[0] == {
        "start": 0.6,
        "duration": pytest.approx(0.6),
        "text": "Valid"
    }


def test_transcribe_merges_hyphenated_words():
    """Verify that transcribe merges words split by hyphens and computes timings correctly."""
    mock_words = [
        MockWord(word="paru-", start=0.0, end=0.5),
        MockWord(word="paru", start=0.5, end=1.0),
        MockWord(word="dan", start=1.2, end=1.5),
        MockWord(word="laba", start=1.6, end=2.0),
        MockWord(word="-laba", start=2.0, end=2.5),
        MockWord(word="serta", start=2.7, end=3.0),
        MockWord(word="anak", start=3.1, end=3.5),
        MockWord(word="-", start=3.5, end=3.7),
        MockWord(word="anak", start=3.7, end=4.1)
    ]
    mock_segments = [
        MockSegment(text="paru- paru dan laba -laba serta anak - anak", start=0.0, end=4.5, words=mock_words)
    ]
    
    mock_client = MockSpeechTranscriber(mock_segments=mock_segments)
    results = mock_client.transcribe("dummy_audio.wav")
    
    assert len(results) == 5
    
    assert results[0] == {
        "start": 0.0,
        "duration": pytest.approx(1.0),
        "text": "paru-paru"
    }
    assert results[1] == {
        "start": 1.2,
        "duration": pytest.approx(0.3),
        "text": "dan"
    }
    assert results[2] == {
        "start": 1.6,
        "duration": pytest.approx(0.9),
        "text": "laba-laba"
    }
    assert results[3] == {
        "start": 2.7,
        "duration": pytest.approx(0.3),
        "text": "serta"
    }
    assert results[4] == {
        "start": 3.1,
        "duration": pytest.approx(1.0),
        "text": "anak-anak"
    }


class _CountingHardwareMetricsSource(HardwareMetricsSource):
    def __init__(self, inner: FakeHardwareMetricsSource):
        self._inner = inner
        self.probe_calls = 0

    def probe_metrics(self):
        self.probe_calls += 1
        return self._inner.probe_metrics()


# --- Slice 1: Zero startup latency & constructor validation (ADR-0011) ---


def test_import_and_init_are_lazy_without_ml_runtimes():
    """Importing core.speech_transcriber and instantiating FasterWhisperSpeechTranscriber must not load ML runtimes."""
    script = (
        "import sys; "
        "import core.speech_transcriber as st; "
        "t = st.FasterWhisperSpeechTranscriber(); "
        "assert 'faster_whisper' not in sys.modules, 'faster_whisper imported eagerly'; "
        "assert 'ctranslate2' not in sys.modules, 'ctranslate2 imported eagerly'; "
        "assert 'torch' not in sys.modules, 'torch imported eagerly'"
    )
    proc = subprocess.run(
        [sys.executable, "-c", script],
        cwd=BACKEND_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr or proc.stdout


def test_production_adapters_probe_and_lazy_load_cleanly(monkeypatch):
    """CTranslate2DeviceProbe and FasterWhisperModelFactory behave safely across prod interfaces."""
    probe = CTranslate2DeviceProbe()
    assert probe.cuda_device_count() >= 0
    assert "int8" in probe.supported_compute_types("cpu")
    assert probe.supported_compute_types("nonexistent-device") == set()

    recorded = {}

    class FakeCTranslateModel:
        def __init__(self):
            self.unloaded_with = []

        def unload_model(self, to_cpu: bool = False) -> None:
            self.unloaded_with.append(to_cpu)

    class FakeFasterWhisperModel:
        def __init__(self, model_size: str, device: str, compute_type: str, cpu_threads: int = 0):
            recorded["init"] = (model_size, device, compute_type, cpu_threads)
            self.model = FakeCTranslateModel()

    fake_module = types.SimpleNamespace(WhisperModel=FakeFasterWhisperModel)
    monkeypatch.setitem(sys.modules, "faster_whisper", fake_module)

    factory = FasterWhisperModelFactory()
    loaded = factory.load("small", device="cpu", compute_type="int8", cpu_threads=7)
    assert recorded["init"] == ("small", "cpu", "int8", 7)
    factory.unload(loaded)
    assert loaded.model.unloaded_with == [False]


def test_faster_whisper_model_factory_forwards_local_files_only(monkeypatch):
    recorded = {}

    class FakeLocalWhisperModel:
        def __init__(self, model_size: str, **kwargs: Any):
            recorded["model_size"] = model_size
            recorded["kwargs"] = kwargs

    fake_module = types.SimpleNamespace(WhisperModel=FakeLocalWhisperModel)
    monkeypatch.setitem(sys.modules, "faster_whisper", fake_module)

    factory = FasterWhisperModelFactory()
    factory.load("medium", device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
    assert recorded["model_size"] == "medium"
    assert recorded["kwargs"] == {
        "device": "cpu",
        "compute_type": "int8",
        "cpu_threads": 4,
        "local_files_only": True,
    }


def test_composite_fallback_uses_local_files_only_and_caches_manager(monkeypatch):
    factory = MockWhisperModelFactory()
    fw = FasterWhisperSpeechTranscriber(
        model_size="medium",
        device="cpu",
        compute_type="int8",
        config_store=InMemoryConfigStore(),
        device_probe=MockTranscriptionDeviceProbe(cuda_count=0),
        model_factory=factory,
    )

    class _FailingTinyASR(MockSpeechTranscriber):
        def _transcribe(self, audio_path: str, model_size=None, language=None):
            raise RuntimeError("tinyasr unavailable")

    created_managers: List[Any] = []

    class _FakeManager:
        def __init__(self):
            created_managers.append(self)

        def is_model_downloaded(self, model_id: str) -> bool:
            return model_id == "medium"

    monkeypatch.setattr("core.whisper_model_manager.WhisperModelManager", _FakeManager)

    config_store = InMemoryConfigStore({"TRANSCRIPTION_ENGINE": "tinyasr"})
    composite = CompositeSpeechTranscriber(
        faster_whisper=fw,
        tinyasr=_FailingTinyASR(),
        config_store=config_store,
    )

    composite.transcribe("fallback.wav", model_size="medium")
    composite.transcribe("fallback2.wav", model_size="medium")
    assert factory.local_files_only_calls == [True]
    assert len(created_managers) == 1

    # Direct faster-whisper mode loads normally (local_files_only=False)
    config_store.set("TRANSCRIPTION_ENGINE", "faster-whisper")
    composite.transcribe("direct.wav", model_size="large-v3")
    assert factory.local_files_only_calls == [True, False]


def test_constructor_performs_zero_hardware_or_model_probing():
    """Constructor defers hardware profiling, device probing, and model loading until first transcription."""
    metrics_source = _CountingHardwareMetricsSource(FakeHardwareMetricsSource())
    profiler = HardwareProfiler(metrics_source=metrics_source)
    probe = MockTranscriptionDeviceProbe(cuda_count=1)
    factory = MockWhisperModelFactory()

    FasterWhisperSpeechTranscriber(
        model_size="base",
        hardware_profiler=profiler,
        config_store=InMemoryConfigStore(),
        device_probe=probe,
        model_factory=factory,
    )

    assert metrics_source.probe_calls == 0
    assert probe.cuda_count_calls == 0
    assert probe.supported_calls == []
    assert factory.load_calls == []


def test_invalid_max_loaded_models_raises_value_error():
    """Configuring max_loaded_models < 1 is rejected eagerly at construction."""
    with pytest.raises(ValueError, match="max_loaded_models"):
        FasterWhisperSpeechTranscriber(
            max_loaded_models=0,
            device_probe=MockTranscriptionDeviceProbe(),
            model_factory=MockWhisperModelFactory(),
        )


# --- Slice 2: Single-slot cache, LRU eviction, and unload_all() ---


def test_reuses_same_model_across_consecutive_transcriptions():
    """Repeated transcriptions with the same preset reuse the loaded model."""
    factory = MockWhisperModelFactory()
    transcriber = FasterWhisperSpeechTranscriber(
        model_size="base",
        config_store=InMemoryConfigStore(),
        device_probe=MockTranscriptionDeviceProbe(cuda_count=0),
        model_factory=factory,
    )

    first = transcriber.transcribe("a.wav")
    second = transcriber.transcribe("b.wav", model_size="base")

    assert first == [{"start": 0.0, "duration": pytest.approx(0.5), "text": "hello"}]
    assert second == first
    assert len(factory.load_calls) == 1
    assert factory.load_calls[0][0] == "base"


def test_single_slot_evicts_and_unloads_previous_model_before_loading_new_one():
    """Default max_loaded_models=1 calls unload_model(to_cpu=False) before loading a replacement preset."""
    factory = MockWhisperModelFactory()
    transcriber = FasterWhisperSpeechTranscriber(
        model_size="base",
        config_store=InMemoryConfigStore(),
        device_probe=MockTranscriptionDeviceProbe(cuda_count=0),
        model_factory=factory,
    )

    transcriber.transcribe("a.wav", model_size="base")
    transcriber.transcribe("b.wav", model_size="small")

    assert factory.event_log == [
        "load:base:cpu:int8",
        "transcribe:base:cpu",
        "unload:base:cpu:to_cpu=False",
        "load:small:cpu:int8",
        "transcribe:small:cpu",
    ]


def test_multi_slot_lru_evicts_least_recently_used_model():
    """With max_loaded_models=2, re-using a cached model keeps it hot and evicts the LRU preset."""
    factory = MockWhisperModelFactory()
    transcriber = FasterWhisperSpeechTranscriber(
        model_size="base",
        max_loaded_models=2,
        config_store=InMemoryConfigStore(),
        device_probe=MockTranscriptionDeviceProbe(cuda_count=0),
        model_factory=factory,
    )

    transcriber.transcribe("1.wav", model_size="base")
    transcriber.transcribe("2.wav", model_size="small")
    transcriber.transcribe("3.wav", model_size="base")  # promotes "base" to MRU
    transcriber.transcribe("4.wav", model_size="medium")  # must evict "small"
    transcriber.transcribe("5.wav", model_size="base")  # still cached

    assert [c[0] for c in factory.load_calls] == ["base", "small", "medium"]
    assert "unload:small:cpu:to_cpu=False" in factory.event_log
    assert "unload:base:cpu:to_cpu=False" not in factory.event_log


def test_unload_all_frees_resident_model_and_forces_reload():
    """unload_all releases weights with to_cpu=False and subsequent calls reload cleanly."""
    factory = MockWhisperModelFactory()
    transcriber = FasterWhisperSpeechTranscriber(
        model_size="base",
        config_store=InMemoryConfigStore(),
        device_probe=MockTranscriptionDeviceProbe(cuda_count=0),
        model_factory=factory,
    )

    transcriber.transcribe("1.wav")
    transcriber.unload_all()
    transcriber.transcribe("2.wav")

    assert factory.event_log == [
        "load:base:cpu:int8",
        "transcribe:base:cpu",
        "unload:base:cpu:to_cpu=False",
        "load:base:cpu:int8",
        "transcribe:base:cpu",
    ]


# --- Slice 3: Thread safety, single-flight loading, and active-lease protection ---


def test_concurrent_same_model_requests_load_once():
    """Concurrent requests for the same cold model share a single load call."""
    first_load_started = threading.Event()
    allow_load = threading.Event()
    call_counter = {"n": 0}
    counter_lock = threading.Lock()

    def gated_load(model_size: str, device: str, compute_type: str, event_log: List[str]):
        with counter_lock:
            call_counter["n"] += 1
            idx = call_counter["n"]
        if idx == 1:
            first_load_started.set()
            assert allow_load.wait(timeout=2.0)
        return MockWhisperModel(model_size, device, compute_type, event_log)

    factory = MockWhisperModelFactory(load_fn=gated_load)
    transcriber = FasterWhisperSpeechTranscriber(
        model_size="base",
        config_store=InMemoryConfigStore(),
        device_probe=MockTranscriptionDeviceProbe(cuda_count=0),
        model_factory=factory,
    )

    results: List[Any] = [None, None]
    errors: List[BaseException] = []

    def worker(slot: int, audio: str):
        try:
            results[slot] = transcriber.transcribe(audio, model_size="base")
        except BaseException as exc:  # pragma: no cover - surfaced by assert below
            errors.append(exc)

    t1 = threading.Thread(target=worker, args=(0, "a.wav"))
    t1.start()
    assert first_load_started.wait(timeout=2.0)

    t2 = threading.Thread(target=worker, args=(1, "b.wav"))
    t2.start()
    time.sleep(0.05)
    allow_load.set()

    t1.join(timeout=2.0)
    t2.join(timeout=2.0)

    assert not errors
    assert len(factory.load_calls) == 1
    assert len(results[0]) == 1
    assert len(results[1]) == 1


def test_active_lease_blocks_eviction_until_segment_iteration_completes():
    """Eviction waits for an in-flight lazy segments generator to finish before unloading."""
    in_iteration = threading.Event()
    release_iteration = threading.Event()

    def pausing_transcribe(model: MockWhisperModel, audio_path: str, **kwargs: Any):
        if model.model_size == "base":
            def gen():
                yield MockSegment(
                    text="first",
                    start=0.0,
                    end=0.4,
                    words=[MockWord(word="first", start=0.0, end=0.4)],
                )
                in_iteration.set()
                assert release_iteration.wait(timeout=2.0)
                model._event_log.append("segment_done:base")

            return gen(), {"language": "en"}

        return iter(
            [
                MockSegment(
                    text="next",
                    start=0.0,
                    end=0.5,
                    words=[MockWord(word="next", start=0.0, end=0.5)],
                )
            ]
        ), {"language": "en"}

    factory = MockWhisperModelFactory(transcribe_fn=pausing_transcribe)
    transcriber = FasterWhisperSpeechTranscriber(
        model_size="base",
        max_loaded_models=1,
        config_store=InMemoryConfigStore(),
        device_probe=MockTranscriptionDeviceProbe(cuda_count=0),
        model_factory=factory,
    )

    errors: List[BaseException] = []

    def run_worker(model_size: str):
        try:
            transcriber.transcribe(f"{model_size}.wav", model_size=model_size)
        except BaseException as exc:  # pragma: no cover - surfaced by assert below
            errors.append(exc)

    t1 = threading.Thread(target=run_worker, args=("base",))
    t1.start()
    assert in_iteration.wait(timeout=2.0)

    t2 = threading.Thread(target=run_worker, args=("small",))
    t2.start()
    time.sleep(0.05)

    assert "unload:base:cpu:to_cpu=False" not in factory.event_log
    assert "load:small:cpu:int8" not in factory.event_log

    release_iteration.set()
    t1.join(timeout=2.0)
    t2.join(timeout=2.0)

    assert not errors
    done_idx = factory.event_log.index("segment_done:base")
    unload_idx = factory.event_log.index("unload:base:cpu:to_cpu=False")
    load_small_idx = factory.event_log.index("load:small:cpu:int8")
    assert done_idx < unload_idx < load_small_idx


def test_unload_all_defers_active_lease_unload_and_evicts_on_completion():
    """unload_all during active transcription defers unload until lease release and prevents re-caching."""
    in_iteration = threading.Event()
    release_iteration = threading.Event()

    def pausing_transcribe(model: MockWhisperModel, audio_path: str, **kwargs: Any):
        if audio_path == "slow.wav":
            def gen():
                yield MockSegment(
                    text="active",
                    start=0.0,
                    end=0.3,
                    words=[MockWord(word="active", start=0.0, end=0.3)],
                )
                in_iteration.set()
                assert release_iteration.wait(timeout=2.0)
                model._event_log.append("segment_done:slow")

            return gen(), {"language": "en"}

        return iter(
            [
                MockSegment(
                    text="fresh",
                    start=0.0,
                    end=0.3,
                    words=[MockWord(word="fresh", start=0.0, end=0.3)],
                )
            ]
        ), {"language": "en"}

    factory = MockWhisperModelFactory(transcribe_fn=pausing_transcribe)
    transcriber = FasterWhisperSpeechTranscriber(
        model_size="base",
        max_loaded_models=1,
        config_store=InMemoryConfigStore(),
        device_probe=MockTranscriptionDeviceProbe(cuda_count=0),
        model_factory=factory,
    )

    errors: List[BaseException] = []

    def run_slow():
        try:
            transcriber.transcribe("slow.wav", model_size="base")
        except BaseException as exc:  # pragma: no cover - surfaced by assert below
            errors.append(exc)

    t1 = threading.Thread(target=run_slow)
    t1.start()
    assert in_iteration.wait(timeout=2.0)

    transcriber.unload_all()
    assert "unload:base:cpu:to_cpu=False" not in factory.event_log

    release_iteration.set()
    t1.join(timeout=2.0)

    assert not errors
    done_idx = factory.event_log.index("segment_done:slow")
    unload_idx = factory.event_log.index("unload:base:cpu:to_cpu=False")
    assert done_idx < unload_idx

    # Model was removed from cache so next request must load it fresh
    transcriber.transcribe("after.wav", model_size="base")
    assert len(factory.load_calls) == 2


# --- Slice 4: Hardware-guided CUDA auto-selection, Apple Silicon fast-skip, and config overrides ---


def test_cuda_auto_selects_float16_on_high_vram_gpu():
    """CUDA GPU with >= 8 GB VRAM uses cuda/float16 for standard models."""
    profiler = HardwareProfiler(
        FakeHardwareMetricsSource(
            system_os="Linux",
            gpu_type="cuda",
            gpu_name="RTX 3080 Ti",
            gpu_vram_gb=12.0,
        )
    )
    probe = MockTranscriptionDeviceProbe(
        cuda_count=1,
        supported={"cuda": {"float16", "int8_float16", "int8", "float32"}, "cpu": {"int8", "float32"}},
    )
    factory = MockWhisperModelFactory()
    transcriber = FasterWhisperSpeechTranscriber(
        model_size="base",
        hardware_profiler=profiler,
        config_store=InMemoryConfigStore(),
        device_probe=probe,
        model_factory=factory,
    )

    transcriber.transcribe("cuda.wav", model_size="base")
    assert factory.load_calls == [("base", "cuda", "float16")]


def test_cuda_auto_selects_int8_float16_on_low_vram_or_heavy_model():
    """CUDA prefers int8_float16 when VRAM < 8 GB, or < 10 GB on heavy models like large-v3/large-v3-turbo."""
    low_vram_profiler = HardwareProfiler(
        FakeHardwareMetricsSource(system_os="Windows", gpu_type="cuda", gpu_name="RTX 3050", gpu_vram_gb=6.0)
    )
    mid_vram_profiler = HardwareProfiler(
        FakeHardwareMetricsSource(system_os="Linux", gpu_type="cuda", gpu_name="RTX 4060", gpu_vram_gb=8.0)
    )
    probe = MockTranscriptionDeviceProbe(
        cuda_count=1,
        supported={"cuda": {"float16", "int8_float16", "int8", "float32"}},
    )

    low_factory = MockWhisperModelFactory()
    low_transcriber = FasterWhisperSpeechTranscriber(
        hardware_profiler=low_vram_profiler,
        config_store=InMemoryConfigStore(),
        device_probe=probe,
        model_factory=low_factory,
    )
    low_transcriber.transcribe("clip.wav", model_size="base")
    assert low_factory.load_calls == [("base", "cuda", "int8_float16")]

    mid_factory = MockWhisperModelFactory()
    mid_transcriber = FasterWhisperSpeechTranscriber(
        hardware_profiler=mid_vram_profiler,
        config_store=InMemoryConfigStore(),
        device_probe=probe,
        model_factory=mid_factory,
    )
    mid_transcriber.transcribe("clip1.wav", model_size="base")
    mid_transcriber.transcribe("clip2.wav", model_size="large-v3-turbo")
    assert mid_factory.load_calls == [
        ("base", "cuda", "float16"),
        ("large-v3-turbo", "cuda", "int8_float16"),
    ]


def test_cuda_falls_back_to_supported_compute_type_on_older_gpu():
    """Older CUDA GPUs lacking float16/int8_float16 choose supported int8 instead."""
    probe = MockTranscriptionDeviceProbe(
        cuda_count=1,
        supported={"cuda": {"int8", "float32"}},
    )
    factory = MockWhisperModelFactory()
    transcriber = FasterWhisperSpeechTranscriber(
        config_store=InMemoryConfigStore(),
        device_probe=probe,
        model_factory=factory,
    )

    transcriber.transcribe("old_gpu.wav", model_size="base")
    assert factory.load_calls == [("base", "cuda", "int8")]


def test_apple_silicon_skips_cuda_probing_and_uses_cpu_int8():
    """Apple Silicon hardware profiles bypass CUDA device probing completely."""
    profiler = HardwareProfiler(
        FakeHardwareMetricsSource(
            system_os="Darwin",
            cpu_arch="arm64",
            gpu_type="apple_silicon",
            gpu_name="Apple Silicon (M2 Pro)",
        )
    )
    probe = MockTranscriptionDeviceProbe(cuda_count=1, supported={"cpu": {"int8", "int8_float32", "float32"}})
    factory = MockWhisperModelFactory()
    transcriber = FasterWhisperSpeechTranscriber(
        hardware_profiler=profiler,
        config_store=InMemoryConfigStore(),
        device_probe=probe,
        model_factory=factory,
    )

    transcriber.transcribe("mac.wav", model_size="base")
    assert probe.cuda_count_calls == 0
    assert factory.load_calls == [("base", "cpu", "int8")]


def test_cpu_only_picks_first_supported_cpu_compute_type():
    """CPU-only hosts select the highest-priority supported CPU compute type."""
    probe = MockTranscriptionDeviceProbe(cuda_count=0, supported={"cpu": {"int8_float32", "float32"}})
    factory = MockWhisperModelFactory()
    transcriber = FasterWhisperSpeechTranscriber(
        config_store=InMemoryConfigStore(),
        device_probe=probe,
        model_factory=factory,
    )

    transcriber.transcribe("cpu.wav", model_size="base")
    assert factory.load_calls == [("base", "cpu", "int8_float32")]


def test_config_and_constructor_overrides_govern_device_and_compute_type(monkeypatch):
    """Explicit constructor args beat config_store/env overrides, which beat auto-detection."""
    counting_source = _CountingHardwareMetricsSource(
        FakeHardwareMetricsSource(system_os="Linux", gpu_type="cuda", gpu_vram_gb=12.0)
    )
    cuda_profiler = HardwareProfiler(counting_source)
    probe = MockTranscriptionDeviceProbe(
        cuda_count=1,
        supported={"cuda": {"float16", "int8_float16", "float32"}, "cpu": {"int8", "float32"}},
    )

    cpu_override_factory = MockWhisperModelFactory()
    t_cpu = FasterWhisperSpeechTranscriber(
        hardware_profiler=cuda_profiler,
        config_store=InMemoryConfigStore({"WHISPER_DEVICE": "cpu"}),
        device_probe=probe,
        model_factory=cpu_override_factory,
    )
    t_cpu.transcribe("1.wav")
    assert cpu_override_factory.load_calls == [("medium", "cpu", "int8")]
    # CPU run sizes cpu_threads from shared HardwareProfiler once; subsequent callers reuse cache
    assert counting_source.probe_calls == 1

    compute_override_factory = MockWhisperModelFactory()
    t_fp32 = FasterWhisperSpeechTranscriber(
        hardware_profiler=cuda_profiler,
        config_store=InMemoryConfigStore({"WHISPER_COMPUTE_TYPE": "float32"}),
        device_probe=probe,
        model_factory=compute_override_factory,
    )
    t_fp32.transcribe("2.wav")
    assert compute_override_factory.load_calls == [("medium", "cuda", "float32")]

    explicit_factory = MockWhisperModelFactory()
    t_explicit = FasterWhisperSpeechTranscriber(
        device="cpu",
        compute_type="int8",
        hardware_profiler=cuda_profiler,
        config_store=InMemoryConfigStore({"WHISPER_DEVICE": "cuda", "WHISPER_COMPUTE_TYPE": "float16"}),
        device_probe=probe,
        model_factory=explicit_factory,
    )
    t_explicit.transcribe("3.wav")
    assert explicit_factory.load_calls == [("medium", "cpu", "int8")]

    monkeypatch.setenv("WHISPER_DEVICE", "cpu")
    env_factory = MockWhisperModelFactory()
    t_env = FasterWhisperSpeechTranscriber(
        hardware_profiler=cuda_profiler,
        device_probe=probe,
        model_factory=env_factory,
    )
    t_env.transcribe("4.wav")
    assert env_factory.load_calls == [("medium", "cpu", "int8")]


# --- Slice 5: Two-stage CUDA -> CPU fallback and error isolation ---


def test_load_time_cuda_oom_falls_back_per_model_without_disabling_cuda():
    """Load-time CUDA OOM falls back to CPU for that model while keeping CUDA active for smaller models."""
    def oom_on_large_load(model_size: str, device: str, compute_type: str, event_log: List[str]):
        if model_size == "large-v3" and device == "cuda":
            raise RuntimeError("CUDA failed with error out of memory")
        return MockWhisperModel(model_size, device, compute_type, event_log)

    profiler = HardwareProfiler(
        FakeHardwareMetricsSource(system_os="Linux", gpu_type="cuda", gpu_vram_gb=8.0)
    )
    probe = MockTranscriptionDeviceProbe(
        cuda_count=1,
        supported={"cuda": {"float16", "int8_float16"}, "cpu": {"int8", "float32"}},
    )
    factory = MockWhisperModelFactory(load_fn=oom_on_large_load)
    transcriber = FasterWhisperSpeechTranscriber(
        hardware_profiler=profiler,
        config_store=InMemoryConfigStore(),
        device_probe=probe,
        model_factory=factory,
    )

    large_res = transcriber.transcribe("heavy.wav", model_size="large-v3")
    base_res = transcriber.transcribe("light.wav", model_size="base")

    assert large_res[0]["text"] == "hello"
    assert base_res[0]["text"] == "hello"
    assert factory.load_calls == [
        ("large-v3", "cuda", "int8_float16"),
        ("large-v3", "cpu", "int8"),
        ("base", "cuda", "float16"),
    ]


def test_transcribe_time_cuda_oom_unloads_and_retries_on_cpu_per_model():
    """Lazy generator CUDA OOM during transcription unloads the GPU model and retries on CPU."""
    def oom_during_segments(model: MockWhisperModel, audio_path: str, **kwargs: Any):
        if model.model_size == "medium" and model.device == "cuda":
            def failing_gen():
                raise RuntimeError("CUBLAS_STATUS_ALLOC_FAILED while decoding")
                yield  # pragma: no cover - marks generator
            return failing_gen(), {"language": "en"}
        return iter(
            [MockSegment(text="ok", start=0.0, end=0.5, words=[MockWord("ok", 0.0, 0.5)])]
        ), {"language": "en"}

    profiler = HardwareProfiler(
        FakeHardwareMetricsSource(system_os="Linux", gpu_type="cuda", gpu_vram_gb=8.0)
    )
    probe = MockTranscriptionDeviceProbe(
        cuda_count=1,
        supported={"cuda": {"float16", "int8_float16"}, "cpu": {"int8", "float32"}},
    )
    factory = MockWhisperModelFactory(transcribe_fn=oom_during_segments)
    transcriber = FasterWhisperSpeechTranscriber(
        hardware_profiler=profiler,
        config_store=InMemoryConfigStore(),
        device_probe=probe,
        model_factory=factory,
    )

    res = transcriber.transcribe("med.wav", model_size="medium")
    small_res = transcriber.transcribe("small.wav", model_size="small")

    assert res[0]["text"] == "ok"
    assert small_res[0]["text"] == "ok"
    assert factory.event_log == [
        "load:medium:cuda:int8_float16",
        "transcribe:medium:cuda",
        "unload:medium:cuda:to_cpu=False",
        "load:medium:cpu:int8",
        "transcribe:medium:cpu",
        "unload:medium:cpu:to_cpu=False",
        "load:small:cuda:float16",
        "transcribe:small:cuda",
    ]


def test_cuda_runtime_init_errors_disable_cuda_stickily_across_stages():
    """Driver/cuDNN/cuBLAS errors trigger sticky CPU fallback across both load and transcribe stages."""
    # Stage 1: load-time cuDNN failure
    def cudnn_load_fail(model_size: str, device: str, compute_type: str, event_log: List[str]):
        if device == "cuda":
            raise RuntimeError("Library libcudnn_ops.so.9 is not found or cannot be loaded")
        return MockWhisperModel(model_size, device, compute_type, event_log)

    probe = MockTranscriptionDeviceProbe(cuda_count=1)
    load_factory = MockWhisperModelFactory(load_fn=cudnn_load_fail)
    t_load = FasterWhisperSpeechTranscriber(
        config_store=InMemoryConfigStore(),
        device_probe=probe,
        model_factory=load_factory,
    )
    t_load.transcribe("1.wav", model_size="base")
    t_load.transcribe("2.wav", model_size="small")
    assert load_factory.load_calls == [
        ("base", "cuda", "float16"),
        ("base", "cpu", "int8"),
        ("small", "cpu", "int8"),
    ]

    # Stage 2: transcribe-time cuBLAS failure
    def cublas_transcribe_fail(model: MockWhisperModel, audio_path: str, **kwargs: Any):
        if model.device == "cuda":
            def failing_gen():
                raise OSError("Could not load cublas64_12.dll")
                yield  # pragma: no cover - marks generator
            return failing_gen(), {"language": "en"}
        return iter(
            [MockSegment(text="cpu", start=0.0, end=0.5, words=[MockWord("cpu", 0.0, 0.5)])]
        ), {"language": "en"}

    transcribe_factory = MockWhisperModelFactory(transcribe_fn=cublas_transcribe_fail)
    t_transcribe = FasterWhisperSpeechTranscriber(
        config_store=InMemoryConfigStore(),
        device_probe=probe,
        model_factory=transcribe_factory,
    )
    assert t_transcribe.transcribe("1.wav", model_size="base")[0]["text"] == "cpu"
    assert t_transcribe.transcribe("2.wav", model_size="small")[0]["text"] == "cpu"
    assert transcribe_factory.load_calls == [
        ("base", "cuda", "float16"),
        ("base", "cpu", "int8"),
        ("small", "cpu", "int8"),
    ]
    assert "unload:base:cuda:to_cpu=False" in transcribe_factory.event_log


def test_cuda_fallback_switches_cuda_only_compute_type_to_cpu_compatible():
    """Fallback to CPU automatically replaces CUDA-only WHISPER_COMPUTE_TYPE=float16 with CPU int8."""
    def cuda_fail(model_size: str, device: str, compute_type: str, event_log: List[str]):
        if device == "cuda":
            raise RuntimeError("CUDA driver version is insufficient for CUDA runtime version")
        return MockWhisperModel(model_size, device, compute_type, event_log)

    probe = MockTranscriptionDeviceProbe(
        cuda_count=1,
        supported={"cuda": {"float16", "int8"}, "cpu": {"int8", "float32"}},
    )
    factory = MockWhisperModelFactory(load_fn=cuda_fail)
    transcriber = FasterWhisperSpeechTranscriber(
        config_store=InMemoryConfigStore({"WHISPER_COMPUTE_TYPE": "float16"}),
        device_probe=probe,
        model_factory=factory,
    )

    transcriber.transcribe("1.wav", model_size="base")
    assert factory.load_calls == [
        ("base", "cuda", "float16"),
        ("base", "cpu", "int8"),
    ]


def test_non_cuda_errors_and_invalid_compute_type_propagate_without_fallback():
    """IO/decode errors mentioning 'cuda' in audio_path and bogus compute types propagate without CUDA fallback."""
    def io_or_decode_error(model: MockWhisperModel, audio_path: str, **kwargs: Any):
        if "missing" in audio_path:
            raise FileNotFoundError(audio_path)
        if "decode" in audio_path:
            raise OSError(f"Invalid header reading {audio_path}")
        if "bad" in audio_path:
            raise ValueError("corrupt audio container")
        return iter(
            [MockSegment(text="ok", start=0.0, end=0.5, words=[MockWord("ok", 0.0, 0.5)])]
        ), {"language": "en"}

    probe = MockTranscriptionDeviceProbe(cuda_count=1)
    factory = MockWhisperModelFactory(transcribe_fn=io_or_decode_error)
    transcriber = FasterWhisperSpeechTranscriber(
        config_store=InMemoryConfigStore(),
        device_probe=probe,
        model_factory=factory,
    )

    with pytest.raises(FileNotFoundError, match="cuda_missing.wav"):
        transcriber.transcribe("cuda_missing.wav", model_size="base")

    with pytest.raises(OSError, match="cuda_decode.wav"):
        transcriber.transcribe("cuda_decode.wav", model_size="base")

    with pytest.raises(ValueError, match="corrupt audio container"):
        transcriber.transcribe("bad.wav", model_size="base")

    assert transcriber.transcribe("valid.wav", model_size="base")[0]["text"] == "ok"
    assert factory.load_calls == [("base", "cuda", "float16")]

    def bogus_compute_fail(model_size: str, device: str, compute_type: str, event_log: List[str]):
        raise ValueError(f"Unsupported compute type {compute_type}")

    bogus_factory = MockWhisperModelFactory(load_fn=bogus_compute_fail)
    bogus_transcriber = FasterWhisperSpeechTranscriber(
        config_store=InMemoryConfigStore({"WHISPER_COMPUTE_TYPE": "bogus"}),
        device_probe=probe,
        model_factory=bogus_factory,
    )
    with pytest.raises(ValueError, match="Unsupported compute type bogus"):
        bogus_transcriber.transcribe("valid.wav")
    assert bogus_factory.load_calls == [("medium", "cuda", "bogus")]



# --- Slice 6: FastAPI main.py wiring and lifespan cleanup ---


def test_main_wires_transcriber_and_unloads_on_lifespan_exit(monkeypatch):
    """backend/main.py wires hardware_profiler, config_store, single-slot cache, and lifespan unload_all()."""
    from fastapi.testclient import TestClient
    import main

    assert main.speech_transcriber.hardware_profiler is main.system_repository.hardware_profiler
    assert main.speech_transcriber.config_store is main.config_store
    assert main.speech_transcriber.max_loaded_models == 1

    unload_calls = []
    monkeypatch.setattr(
        main.speech_transcriber,
        "unload_all",
        lambda: unload_calls.append("unloaded"),
    )

    with TestClient(main.app):
        pass

    assert unload_calls == ["unloaded"]


def test_whisper_cpu_threads_scaling_overrides_and_cache_key_reloading():
    """Verify CPU thread scaling matrix, CUDA=0, WHISPER_CPU_THREADS clamping, and cache reload semantics."""
    # Core-count scaling matrix
    assert compute_whisper_cpu_threads(1) == 1
    assert compute_whisper_cpu_threads(2) == 2
    assert compute_whisper_cpu_threads(4) == 4
    assert compute_whisper_cpu_threads(6) == 5
    assert compute_whisper_cpu_threads(8) == 7
    assert compute_whisper_cpu_threads(10) == 8
    assert compute_whisper_cpu_threads(16) == 8

    # Override clamping and invalid fallback
    assert compute_whisper_cpu_threads(8, cpu_threads_override="99") == 8
    assert compute_whisper_cpu_threads(8, cpu_threads_override="0") == 1
    assert compute_whisper_cpu_threads(8, cpu_threads_override="3") == 3
    assert compute_whisper_cpu_threads(8, cpu_threads_override="invalid") == 7

    # Hybrid Performance+Efficiency cores favor P-cores while honoring overrides
    assert compute_whisper_cpu_threads(8, performance_cores=4) == 4
    assert compute_whisper_cpu_threads(10, performance_cores=4) == 4
    assert compute_whisper_cpu_threads(12, performance_cores=6) == 6
    assert compute_whisper_cpu_threads(14, performance_cores=10) == 8
    assert compute_whisper_cpu_threads(8, performance_cores=8) == 7
    assert compute_whisper_cpu_threads(8, performance_cores=4, cpu_threads_override="6") == 6

    # CUDA keeps cpu_threads=0, CPU uses scaled core budget
    probe = MockTranscriptionDeviceProbe(cuda_count=1)
    cuda_metrics = FakeHardwareMetricsSource(
        cpu_cores=10, system_os="Linux", gpu_type="cuda", gpu_vram_gb=12.0
    ).probe_metrics()
    cpu_metrics = FakeHardwareMetricsSource(
        cpu_cores=10, system_os="Darwin", cpu_arch="arm64", gpu_type="apple_silicon", gpu_vram_gb=16.0
    ).probe_metrics()

    cuda_spec = resolve_whisper_runtime(
        "base",
        requested_device="auto",
        requested_compute_type="auto",
        hardware_metrics=cuda_metrics,
        cuda_device_count_fn=probe.cuda_device_count,
        supported_compute_types_fn=probe.supported_compute_types,
    )
    assert cuda_spec == WhisperRuntimeSpec(
        device="cuda", compute_type="float16", cpu_threads=0, vad_filter=True
    )

    cpu_spec = resolve_whisper_runtime(
        "base",
        requested_device="auto",
        requested_compute_type="auto",
        hardware_metrics=cpu_metrics,
        cuda_device_count_fn=probe.cuda_device_count,
        supported_compute_types_fn=probe.supported_compute_types,
    )
    assert cpu_spec == WhisperRuntimeSpec(
        device="cpu", compute_type="int8", cpu_threads=8, vad_filter=True
    )

    hybrid_m3_metrics = FakeHardwareMetricsSource(
        cpu_cores=8,
        performance_cores=4,
        system_os="Darwin",
        cpu_arch="arm64",
        gpu_type="apple_silicon",
        gpu_vram_gb=8.0,
    ).probe_metrics()
    hybrid_spec = resolve_whisper_runtime(
        "base",
        requested_device="auto",
        requested_compute_type="auto",
        hardware_metrics=hybrid_m3_metrics,
        cuda_device_count_fn=probe.cuda_device_count,
        supported_compute_types_fn=probe.supported_compute_types,
    )
    assert hybrid_spec == WhisperRuntimeSpec(
        device="cpu", compute_type="int8", cpu_threads=4, vad_filter=True
    )

    # Transcriber passes cpu_threads into model factory and reloads when WHISPER_CPU_THREADS changes
    cfg = InMemoryConfigStore({"WHISPER_DEVICE": "cpu"})
    profiler = HardwareProfiler(FakeHardwareMetricsSource(cpu_cores=10, system_os="Linux", gpu_type="cpu"))
    factory = MockWhisperModelFactory()
    transcriber = FasterWhisperSpeechTranscriber(
        hardware_profiler=profiler,
        config_store=cfg,
        device_probe=MockTranscriptionDeviceProbe(cuda_count=0),
        model_factory=factory,
    )

    transcriber.transcribe("a.wav", model_size="base")
    assert factory.load_specs == [("base", "cpu", "int8", 8)]

    # Changing VAD toggle alone reuses cached weights without reloading AND takes effect immediately
    assert factory.created_models[0].transcribe_calls[-1][1]["vad_filter"] is True
    cfg.set("WHISPER_VAD_FILTER", "false")
    transcriber.transcribe("b.wav", model_size="base")
    assert factory.load_specs == [("base", "cpu", "int8", 8)]
    assert factory.created_models[0].transcribe_calls[-1][1]["vad_filter"] is False

    # Changing cpu_threads triggers a cache miss and reloads with new thread count
    cfg.set("WHISPER_CPU_THREADS", "4")
    transcriber.transcribe("c.wav", model_size="base")
    assert factory.load_specs == [
        ("base", "cpu", "int8", 8),
        ("base", "cpu", "int8", 4),
    ]


def test_whisper_silero_vad_defaults_override_and_one_shot_fallback():
    """Verify Silero VAD defaults preserve Acoustic Word Map edges and fall back once on VAD/ONNX error."""
    assert resolve_whisper_vad_filter(None) is True
    assert resolve_whisper_vad_filter("true") is True
    assert resolve_whisper_vad_filter("false") is False
    assert resolve_whisper_vad_filter("0") is False
    assert resolve_whisper_vad_filter("off") is False
    assert resolve_whisper_vad_filter("unexpected") is True

    # Default transcribe enables Silero VAD with conservative silence & speech_pad_ms
    profiler = HardwareProfiler(FakeHardwareMetricsSource(cpu_cores=8, system_os="Linux", gpu_type="cpu"))
    factory = MockWhisperModelFactory()
    transcriber = FasterWhisperSpeechTranscriber(
        hardware_profiler=profiler,
        config_store=InMemoryConfigStore(),
        device_probe=MockTranscriptionDeviceProbe(cuda_count=0),
        model_factory=factory,
    )
    transcriber.transcribe("speech.wav", model_size="base")
    call_path, call_kwargs = factory.created_models[0].transcribe_calls[0]
    assert call_path == "speech.wav"
    assert call_kwargs["vad_filter"] is True
    assert call_kwargs["vad_parameters"] == {
        "min_silence_duration_ms": 500,
        "speech_pad_ms": 400,
    }

    # Explicit disable omits vad_parameters and sets vad_filter=False
    off_factory = MockWhisperModelFactory()
    off_transcriber = FasterWhisperSpeechTranscriber(
        hardware_profiler=profiler,
        config_store=InMemoryConfigStore({"WHISPER_VAD_FILTER": "false"}),
        device_probe=MockTranscriptionDeviceProbe(cuda_count=0),
        model_factory=off_factory,
    )
    off_transcriber.transcribe("music.wav", model_size="base")
    _, off_kwargs = off_factory.created_models[0].transcribe_calls[0]
    assert off_kwargs["vad_filter"] is False
    assert "vad_parameters" not in off_kwargs

    # Simulate Silero/ONNX failure: retries once on SAME leased model with vad_filter=False (no reload/CUDA fallback)
    def vad_boom(model: MockWhisperModel, audio_path: str, **kwargs: Any):
        if kwargs.get("vad_filter", False):
            raise RuntimeError("onnxruntime failed loading silero_vad_v6.onnx")
        return iter(
            [MockSegment(text="recovered", start=0.0, end=0.5, words=[MockWord("recovered", 0.0, 0.5)])]
        ), {"language": "en"}

    vad_fail_factory = MockWhisperModelFactory(transcribe_fn=vad_boom)
    vad_fail_transcriber = FasterWhisperSpeechTranscriber(
        hardware_profiler=HardwareProfiler(
            FakeHardwareMetricsSource(cpu_cores=8, system_os="Linux", gpu_type="cuda", gpu_vram_gb=12.0)
        ),
        config_store=InMemoryConfigStore(),
        device_probe=MockTranscriptionDeviceProbe(cuda_count=1),
        model_factory=vad_fail_factory,
    )
    res1 = vad_fail_transcriber.transcribe("1.wav", model_size="base")
    res2 = vad_fail_transcriber.transcribe("2.wav", model_size="base")
    assert res1[0]["text"] == "recovered"
    assert res2[0]["text"] == "recovered"
    assert vad_fail_factory.load_calls == [("base", "cuda", "float16")]
    assert [c[1]["vad_filter"] for c in vad_fail_factory.created_models[0].transcribe_calls] == [
        True,
        False,
        False,
    ]







