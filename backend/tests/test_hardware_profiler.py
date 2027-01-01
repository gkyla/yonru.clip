from core.hardware_profiler import (
    HardwareProfiler,
    PlatformHardwareMetricsSource,
    FakeHardwareMetricsSource,
    HostHardwareMetrics,
    CPUMetrics,
    GPUMetrics,
)


def test_platform_hardware_metrics_source_real():
    """Verify live OS hardware metrics probing succeeds without throwing."""
    source = PlatformHardwareMetricsSource()
    metrics = source.probe_metrics()

    assert isinstance(metrics, HostHardwareMetrics)
    assert metrics.cpu.brand
    assert metrics.cpu.arch
    assert metrics.cpu.cores >= 1
    assert metrics.cpu.system_os in ["Darwin", "Linux", "Windows"]
    assert metrics.total_ram_gb > 0.0
    assert metrics.gpu.type in ["apple_silicon", "cuda", "cpu"]
    assert metrics.gpu.name


def test_hardware_profiler_real_detect():
    """Verify HardwareProfiler produces the simplified catalog on the local host."""
    profiler = HardwareProfiler()
    profile = profiler.detect()

    assert "cpu" in profile
    assert "memory" in profile
    assert "gpu" in profile
    assert "compute_cap" in profile["gpu"]
    assert "cuda_available" in profile["gpu"]
    assert "cuda_unavailable_reason" in profile["gpu"]
    assert profile["recommended_option"] in ["tinyasr", "medium", "large-v3"]
    assert profile["recommended_model"] in ["medium", "large-v3"]
    assert profile["recommended_engine"] in ["tinyasr", "faster-whisper"]
    assert "recommendation_reason" in profile
    assert "top_intents" in profile
    assert set(profile["model_estimates"].keys()) == {"medium", "large-v3"}
    assert set(profile["model_capacities"].keys()) == {"medium", "large-v3"}
    assert "tinyasr" in profile["engine_estimates"]

    for m in ["medium", "large-v3"]:
        assert profile["model_capacities"][m]["status"] in ["optimal", "supported", "heavy"]
        assert profile["model_estimates"][m]["estimated_seconds"] >= 1
        assert "display_text" in profile["model_estimates"][m]


def test_fake_metrics_apple_silicon_recommends_tinyasr():
    """Apple Silicon recommends TinyASR by default (no CUDA 12)."""
    for ram_gb, expected_med_status, expected_large_status in [
        (36.0, "supported", "supported"),
        (16.0, "supported", "heavy"),
        (8.0, "heavy", "heavy"),
    ]:
        profiler = HardwareProfiler(
            metrics_source=FakeHardwareMetricsSource(
                cpu_brand="Apple M3",
                cpu_arch="arm64",
                cpu_cores=10,
                system_os="Darwin",
                total_ram_gb=ram_gb,
                gpu_type="apple_silicon",
                gpu_name="Apple M3 (Unified Memory)",
                gpu_vram_gb=ram_gb,
            )
        )
        profile = profiler.detect()
        assert profile["gpu"]["type"] == "apple_silicon"
        assert profile["recommended_option"] == "tinyasr"
        assert profile["recommended_engine"] == "tinyasr"
        assert profile["engine_estimates"]["tinyasr"]["estimated_seconds"] == 4
        assert profile["model_capacities"]["medium"]["status"] == expected_med_status
        assert profile["model_capacities"]["large-v3"]["status"] == expected_large_status


def test_fake_metrics_nvidia_turing_and_rtx_matrix():
    """Test CC >= 7.0 NVIDIA GPUs with CUDA 12 installed."""
    # RTX 2060 / 3060 6GB -> recommends large-v3, medium supported
    rtx_6gb = HardwareProfiler(
        FakeHardwareMetricsSource(
            cpu_brand="Intel Core i7-12700K",
            cpu_cores=12,
            system_os="Windows",
            total_ram_gb=16.0,
            gpu_type="cuda",
            gpu_name="NVIDIA GeForce RTX 2060",
            gpu_vram_gb=6.0,
            gpu_compute_cap=7.5,
            gpu_cuda_available=True,
        )
    ).detect()
    assert rtx_6gb["gpu"]["cuda_available"] is True
    assert rtx_6gb["recommended_option"] == "large-v3"
    assert rtx_6gb["recommended_engine"] == "faster-whisper"
    assert rtx_6gb["recommended_model"] == "large-v3"
    assert rtx_6gb["model_capacities"]["medium"]["status"] == "supported"
    assert rtx_6gb["model_capacities"]["large-v3"]["status"] == "optimal"
    assert rtx_6gb["model_estimates"]["medium"]["estimated_seconds"] == 4
    assert rtx_6gb["model_estimates"]["large-v3"]["estimated_seconds"] == 9
    assert rtx_6gb["engine_estimates"]["tinyasr"]["estimated_seconds"] == 5

    # GTX 1650 4GB (CC 7.5) -> recommends medium, large-v3 heavy
    gtx_1650 = HardwareProfiler(
        FakeHardwareMetricsSource(
            cpu_brand="Intel Core i5-11400",
            cpu_cores=6,
            system_os="Windows",
            total_ram_gb=16.0,
            gpu_type="cuda",
            gpu_name="NVIDIA GeForce GTX 1650",
            gpu_vram_gb=4.0,
            gpu_compute_cap=7.5,
            gpu_cuda_available=True,
        )
    ).detect()
    assert gtx_1650["recommended_option"] == "medium"
    assert gtx_1650["recommended_engine"] == "faster-whisper"
    assert gtx_1650["recommended_model"] == "medium"
    assert gtx_1650["model_capacities"]["medium"]["status"] == "optimal"
    assert gtx_1650["model_capacities"]["large-v3"]["status"] == "heavy"

    # MX250 2GB (CC 6.1/7.x < 4GB) -> recommends tinyasr
    low_vram = HardwareProfiler(
        FakeHardwareMetricsSource(
            cpu_brand="Intel Core i5-8250U",
            cpu_cores=4,
            system_os="Windows",
            total_ram_gb=8.0,
            gpu_type="cuda",
            gpu_name="NVIDIA GeForce MX250",
            gpu_vram_gb=2.0,
            gpu_compute_cap=7.5,
            gpu_cuda_available=True,
        )
    ).detect()
    assert low_vram["recommended_option"] == "tinyasr"
    assert low_vram["recommended_engine"] == "tinyasr"
    assert low_vram["model_capacities"]["medium"]["status"] == "heavy"
    assert low_vram["model_capacities"]["large-v3"]["status"] == "heavy"


def test_fake_metrics_nvidia_pascal_compute_cap_6_1_and_unsupported():
    """Test Pascal GTX 10-series (CC 6.1), pre-Pascal (CC 5.2), and missing CUDA 12 runtime."""
    # GTX 1060 6GB (CC 6.1) -> recommends medium, large-v3 heavy (< 8GB)
    gtx_1060 = HardwareProfiler(
        FakeHardwareMetricsSource(
            cpu_brand="Intel i5",
            cpu_cores=6,
            total_ram_gb=16.0,
            gpu_type="cuda",
            gpu_name="NVIDIA GeForce GTX 1060 6GB",
            gpu_vram_gb=6.0,
            gpu_compute_cap=6.1,
            gpu_cuda_available=True,
        )
    ).detect()
    assert gtx_1060["recommended_option"] == "medium"
    assert gtx_1060["model_capacities"]["medium"]["status"] == "optimal"
    assert gtx_1060["model_capacities"]["large-v3"]["status"] == "heavy"
    assert "Pascal" in (gtx_1060["model_capacities"]["large-v3"]["warning"] or "")

    # GTX 1080 8GB (CC 6.1) -> recommends medium, large-v3 supported
    gtx_1080 = HardwareProfiler(
        FakeHardwareMetricsSource(
            cpu_brand="Intel i7",
            cpu_cores=8,
            total_ram_gb=16.0,
            gpu_type="cuda",
            gpu_name="NVIDIA GeForce GTX 1080",
            gpu_vram_gb=8.0,
            gpu_compute_cap=6.1,
            gpu_cuda_available=True,
        )
    ).detect()
    assert gtx_1080["recommended_option"] == "medium"
    assert gtx_1080["model_capacities"]["medium"]["status"] == "optimal"
    assert gtx_1080["model_capacities"]["large-v3"]["status"] == "supported"

    # GTX 1050 2GB (CC 6.1) -> recommends tinyasr
    gtx_1050 = HardwareProfiler(
        FakeHardwareMetricsSource(
            cpu_brand="Intel i5",
            cpu_cores=4,
            total_ram_gb=8.0,
            gpu_type="cuda",
            gpu_name="NVIDIA GeForce GTX 1050",
            gpu_vram_gb=2.0,
            gpu_compute_cap=6.1,
            gpu_cuda_available=True,
        )
    ).detect()
    assert gtx_1050["recommended_option"] == "tinyasr"

    # GTX 970 (CC 5.2) -> cuda_available False, recommends tinyasr with CC reason
    gtx_970 = HardwareProfiler(
        FakeHardwareMetricsSource(
            cpu_brand="Intel i5",
            cpu_cores=4,
            total_ram_gb=16.0,
            gpu_type="cuda",
            gpu_name="NVIDIA GeForce GTX 970",
            gpu_vram_gb=4.0,
            gpu_compute_cap=5.2,
        )
    ).detect()
    assert gtx_970["gpu"]["cuda_available"] is False
    assert gtx_970["recommended_option"] == "tinyasr"
    assert "6.1" in (gtx_970["gpu"]["cuda_unavailable_reason"] or "")

    # RTX 2060 with CUDA 12 missing -> recommends tinyasr with CUDA 12 reason
    no_cuda12 = HardwareProfiler(
        FakeHardwareMetricsSource(
            cpu_brand="Intel i7",
            cpu_cores=8,
            total_ram_gb=16.0,
            gpu_type="cuda",
            gpu_name="NVIDIA GeForce RTX 2060",
            gpu_vram_gb=6.0,
            gpu_compute_cap=7.5,
            gpu_cuda_available=False,
            gpu_cuda_unavailable_reason="CUDA 12 runtime (cublas64_12.dll) was not detected.",
        )
    ).detect()
    assert no_cuda12["gpu"]["cuda_available"] is False
    assert no_cuda12["recommended_option"] == "tinyasr"
    assert "CUDA 12" in (no_cuda12["gpu"]["cuda_unavailable_reason"] or "")
    assert "CUDA 12" in no_cuda12["recommendation_reason"]


def test_fake_metrics_cpu_only_all_tiers_recommend_tinyasr():
    """All CPU-only hosts recommend TinyASR with calibrated estimates."""
    low = HardwareProfiler(
        FakeHardwareMetricsSource(
            cpu_brand="Intel Celeron N4020",
            cpu_cores=2,
            total_ram_gb=4.0,
            gpu_type="cpu",
        )
    ).detect()
    assert low["recommended_option"] == "tinyasr"
    assert low["recommended_engine"] == "tinyasr"
    assert low["engine_estimates"]["tinyasr"]["estimated_seconds"] == 8
    assert low["model_capacities"]["medium"]["status"] == "heavy"
    assert low["model_capacities"]["large-v3"]["status"] == "heavy"

    high = HardwareProfiler(
        FakeHardwareMetricsSource(
            cpu_brand="AMD Ryzen 7 5800X",
            cpu_cores=8,
            total_ram_gb=32.0,
            gpu_type="cpu",
        )
    ).detect()
    assert high["recommended_option"] == "tinyasr"
    assert high["recommended_engine"] == "tinyasr"
    assert high["engine_estimates"]["tinyasr"]["estimated_seconds"] == 5
    assert high["model_capacities"]["medium"]["status"] == "supported"
    assert high["model_capacities"]["large-v3"]["status"] == "heavy"


def test_hardware_profiler_memoizes_probes_thread_safely_and_supports_refresh():
    """Verify lazy single-probe memoization, thread safety, refresh=True, fallback recovery, and encapsulated metrics source."""
    import threading
    from core.hardware_profiler import HardwareMetricsSource

    class SequenceMetricsSource(HardwareMetricsSource):
        def __init__(self):
            self.calls = 0
            self.fail_next = False
            self.ram_gb = 16.0
            self.lock = threading.Lock()
            self.probe_started = threading.Event()
            self.release_probe = threading.Event()
            self.block_first = False

        def probe_metrics(self) -> HostHardwareMetrics:
            with self.lock:
                self.calls += 1
                call_num = self.calls
                should_fail = self.fail_next
                self.fail_next = False
                should_block = self.block_first and call_num == 1
                ram = self.ram_gb

            if should_block:
                self.probe_started.set()
                self.release_probe.wait(timeout=2.0)

            if should_fail:
                raise RuntimeError("sysctl transient failure")

            return HostHardwareMetrics(
                cpu=CPUMetrics(brand="Sequence CPU", arch="x86_64", cores=8, system_os="Linux"),
                total_ram_gb=ram,
                gpu=GPUMetrics(type="cpu", name="Standard CPU", vram_gb=None),
            )

    source = SequenceMetricsSource()
    source.block_first = True
    profiler = HardwareProfiler(metrics_source=source)

    assert source.calls == 0

    results = []
    errors = []

    def worker():
        try:
            results.append(profiler.get_metrics())
        except BaseException as exc:
            errors.append(exc)

    threads = [threading.Thread(target=worker) for _ in range(6)]
    for t in threads:
        t.start()
    assert source.probe_started.wait(timeout=2.0)
    source.release_probe.set()
    for t in threads:
        t.join(timeout=2.0)

    assert errors == []
    assert source.calls == 1
    assert len(results) == 6
    assert all(r is results[0] for r in results)

    source.ram_gb = 32.0
    profiler.detect()
    assert source.calls == 1
    assert profiler.get_metrics().total_ram_gb == 16.0

    refreshed = profiler.detect(refresh=True)
    assert source.calls == 2
    assert refreshed["memory"]["total_gb"] == 32.0
    assert profiler.get_metrics().total_ram_gb == 32.0

    failing_source = SequenceMetricsSource()
    failing_source.fail_next = True
    fallback_profiler = HardwareProfiler(metrics_source=failing_source)
    fallback_metrics = fallback_profiler.get_metrics()
    assert fallback_metrics.gpu.type == "cpu"
    assert fallback_metrics.cpu.arch == "unknown"
    assert failing_source.calls == 1

    recovered = fallback_profiler.get_metrics(refresh=True)
    assert failing_source.calls == 2
    assert recovered.cpu.brand == "Sequence CPU"


def test_platform_hardware_metrics_source_probes_apple_silicon_performance_cores(monkeypatch):
    """Verify PlatformHardwareMetricsSource probes P-cores on Darwin arm64 and falls back to None elsewhere."""
    import os
    import platform
    import subprocess
    from types import SimpleNamespace

    def make_fake_run(*, perflevel_rc: int, perflevel_stdout: str):
        def _fake_run(cmd, **_kwargs):
            key = cmd[-1] if isinstance(cmd, list) and cmd else ""
            if key == "machdep.cpu.brand_string":
                return SimpleNamespace(returncode=0, stdout="Apple M3\n")
            if key == "hw.perflevel0.physicalcpu":
                return SimpleNamespace(returncode=perflevel_rc, stdout=perflevel_stdout)
            if key == "hw.memsize":
                return SimpleNamespace(returncode=0, stdout=f"{8 * (1024 ** 3)}\n")
            return SimpleNamespace(returncode=1, stdout="")

        return _fake_run

    monkeypatch.setattr(platform, "system", lambda: "Darwin")
    monkeypatch.setattr(platform, "machine", lambda: "arm64")
    monkeypatch.setattr(os, "cpu_count", lambda: 8)
    monkeypatch.setattr(subprocess, "run", make_fake_run(perflevel_rc=0, perflevel_stdout="4\n"))

    darwin_metrics = PlatformHardwareMetricsSource().probe_metrics()
    assert darwin_metrics.cpu.performance_cores == 4

    monkeypatch.setattr(subprocess, "run", make_fake_run(perflevel_rc=1, perflevel_stdout=""))
    fallback_metrics = PlatformHardwareMetricsSource().probe_metrics()
    assert fallback_metrics.cpu.performance_cores is None

    monkeypatch.setattr(platform, "system", lambda: "Linux")
    monkeypatch.setattr(platform, "machine", lambda: "x86_64")
    monkeypatch.setattr("shutil.which", lambda _cmd: None)
    linux_metrics = PlatformHardwareMetricsSource().probe_metrics()
    assert linux_metrics.cpu.performance_cores is None


def test_platform_hardware_metrics_source_nvidia_compute_cap_probe(monkeypatch):
    """Verify nvidia-smi parses compute_cap and gates CUDA 12 probe."""
    import os
    import platform
    import subprocess
    from types import SimpleNamespace

    probe_calls = []

    def fake_cuda_probe():
        probe_calls.append(True)
        return (True, None)

    monkeypatch.setattr(platform, "system", lambda: "Linux")
    monkeypatch.setattr(platform, "machine", lambda: "x86_64")
    monkeypatch.setattr(os, "cpu_count", lambda: 8)
    monkeypatch.setattr("shutil.which", lambda _cmd: "/usr/bin/nvidia-smi")

    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *_a, **_kw: SimpleNamespace(
            returncode=0,
            stdout="NVIDIA GeForce RTX 2060, 6144, 7.5\n",
        ),
    )
    metrics_ok = PlatformHardwareMetricsSource(cuda_probe=fake_cuda_probe).probe_metrics()
    assert metrics_ok.gpu.compute_cap == 7.5
    assert metrics_ok.gpu.cuda_available is True
    assert len(probe_calls) == 1

    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *_a, **_kw: SimpleNamespace(
            returncode=0,
            stdout="NVIDIA GeForce GTX 970, 4096, 5.2\n",
        ),
    )
    metrics_old = PlatformHardwareMetricsSource(cuda_probe=fake_cuda_probe).probe_metrics()
    assert metrics_old.gpu.compute_cap == 5.2
    assert metrics_old.gpu.cuda_available is False
    assert "6.1" in (metrics_old.gpu.cuda_unavailable_reason or "")
    # Does not even invoke CUDA probe when compute cap < 6.1
    assert len(probe_calls) == 1
