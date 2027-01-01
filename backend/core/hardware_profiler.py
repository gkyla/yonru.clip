from abc import ABC, abstractmethod
import ctypes
from dataclasses import dataclass
import os
import platform
import shutil
import subprocess
import sys
import threading
from typing import Callable, Optional, Dict, Any, List, Tuple


_MIN_CUDA_COMPUTE_CAP = 6.1
_TENSOR_CORE_COMPUTE_CAP = 7.0


def _probe_cuda12_runtime() -> Tuple[bool, Optional[str]]:
    """Fast (<5ms) probe verifying CTranslate2 CUDA visibility and CUDA 12 cuBLAS availability."""
    try:
        import ctranslate2  # type: ignore

        cuda_count = int(ctranslate2.get_cuda_device_count())
    except Exception:
        return (
            False,
            "CUDA runtime is not available to CTranslate2. Install NVIDIA CUDA 12 Toolkit to enable GPU acceleration.",
        )

    if cuda_count <= 0:
        return (
            False,
            "CUDA runtime is not available to CTranslate2. Install NVIDIA CUDA 12 Toolkit to enable GPU acceleration.",
        )

    if sys.platform == "win32":
        try:
            win_dll = getattr(ctypes, "WinDLL", None)
            if win_dll is None:
                return (
                    False,
                    "CUDA 12 runtime (cublas64_12.dll) was not detected. Install NVIDIA CUDA 12 Toolkit to enable GPU acceleration for Whisper.",
                )
            # Python 3.8+ restricts ctypes.CDLL search paths; winmode=0 searches PATH like CTranslate2.
            win_dll("cublas64_12.dll", winmode=0)
        except OSError:
            return (
                False,
                "CUDA 12 runtime (cublas64_12.dll) was not detected. Install NVIDIA CUDA 12 Toolkit to enable GPU acceleration for Whisper.",
            )
    elif sys.platform.startswith("linux"):
        try:
            ctypes.CDLL("libcublas.so.12")
        except OSError:
            return (
                False,
                "CUDA 12 runtime (libcublas.so.12) was not detected. Install NVIDIA CUDA 12 Toolkit to enable GPU acceleration for Whisper.",
            )

    return (True, None)


def _compute_cap_unsupported_reason(compute_cap: float) -> str:
    return (
        f"GPU compute capability {compute_cap:.1f} is below the minimum 6.1 "
        "(GTX 10-series) required for Whisper CUDA acceleration."
    )


@dataclass
class CPUMetrics:
    """CPU telemetry specifications."""
    brand: str
    arch: str
    cores: int
    system_os: str
    performance_cores: Optional[int] = None


@dataclass
class GPUMetrics:
    """GPU acceleration specifications."""
    type: str  # 'apple_silicon' | 'cuda' | 'cpu'
    name: str
    vram_gb: Optional[float] = None
    compute_cap: Optional[float] = None
    cuda_available: bool = False
    cuda_unavailable_reason: Optional[str] = None


@dataclass
class HostHardwareMetrics:
    """Aggregated raw hardware telemetry probed from host operating system."""
    cpu: CPUMetrics
    total_ram_gb: float
    gpu: GPUMetrics


class HardwareMetricsSource(ABC):
    """Abstract seam providing host hardware metrics."""

    @abstractmethod
    def probe_metrics(self) -> HostHardwareMetrics:
        """Probe and return the host hardware specifications."""
        pass


class PlatformHardwareMetricsSource(HardwareMetricsSource):
    """Probes the live operating system (Darwin, Linux, Windows, NVIDIA CUDA) for host hardware metrics."""

    def __init__(
        self,
        cuda_probe: Optional[Callable[[], Tuple[bool, Optional[str]]]] = None,
    ):
        self._cuda_probe = cuda_probe or _probe_cuda12_runtime

    def probe_metrics(self) -> HostHardwareMetrics:
        # 1. CPU detection
        cpu_arch = platform.machine().lower()
        system_os = platform.system()
        cpu_cores = os.cpu_count() or 4
        cpu_brand = platform.processor() or cpu_arch
        performance_cores: Optional[int] = None

        if system_os == "Darwin":
            try:
                res = subprocess.run(
                    ["sysctl", "-n", "machdep.cpu.brand_string"],
                    capture_output=True,
                    text=True,
                    timeout=2,
                )
                if res.returncode == 0 and res.stdout.strip():
                    cpu_brand = res.stdout.strip()
                elif cpu_arch in ["arm64", "aarch64"]:
                    cpu_brand = "Apple Silicon"
            except Exception:
                if cpu_arch in ["arm64", "aarch64"]:
                    cpu_brand = "Apple Silicon"
            if cpu_arch in ["arm64", "aarch64"]:
                try:
                    p_res = subprocess.run(
                        ["sysctl", "-n", "hw.perflevel0.physicalcpu"],
                        capture_output=True,
                        text=True,
                        timeout=2,
                    )
                    if p_res.returncode == 0 and p_res.stdout.strip():
                        parsed_p = int(p_res.stdout.strip())
                        if 0 < parsed_p <= cpu_cores:
                            performance_cores = parsed_p
                except Exception:
                    pass
        elif system_os == "Linux":
            try:
                with open("/proc/cpuinfo", "r") as f:
                    for line in f:
                        if "model name" in line:
                            cpu_brand = line.split(":", 1)[1].strip()
                            break
            except Exception:
                pass

        # 2. Total RAM detection (in GB)
        total_ram_gb = 8.0
        try:
            sysconf_names = getattr(os, "sysconf_names", None)
            sysconf = getattr(os, "sysconf", None)
            if system_os == "Darwin":
                res = subprocess.run(
                    ["sysctl", "-n", "hw.memsize"],
                    capture_output=True,
                    text=True,
                    timeout=2,
                )
                if res.returncode == 0 and res.stdout.strip():
                    total_ram_gb = round(int(res.stdout.strip()) / (1024 ** 3), 1)
                elif sysconf_names and sysconf and "SC_PAGE_SIZE" in sysconf_names and "SC_PHYS_PAGES" in sysconf_names:
                    total_bytes = sysconf("SC_PAGE_SIZE") * sysconf("SC_PHYS_PAGES")
                    total_ram_gb = round(total_bytes / (1024 ** 3), 1)
            elif sysconf_names and sysconf and "SC_PAGE_SIZE" in sysconf_names and "SC_PHYS_PAGES" in sysconf_names:
                total_bytes = sysconf("SC_PAGE_SIZE") * sysconf("SC_PHYS_PAGES")
                total_ram_gb = round(total_bytes / (1024 ** 3), 1)
            elif system_os == "Windows":
                import ctypes

                class MEMORYSTATUSEX(ctypes.Structure):
                    _fields_ = [
                        ("dwLength", ctypes.c_ulong),
                        ("dwMemoryLoad", ctypes.c_ulong),
                        ("ullTotalPhys", ctypes.c_ulonglong),
                        ("ullAvailPhys", ctypes.c_ulonglong),
                        ("ullTotalPageFile", ctypes.c_ulonglong),
                        ("ullAvailPageFile", ctypes.c_ulonglong),
                        ("ullTotalVirtual", ctypes.c_ulonglong),
                        ("ullAvailVirtual", ctypes.c_ulonglong),
                        ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
                    ]

                stat = MEMORYSTATUSEX()
                stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
                windll = getattr(ctypes, "windll", None)
                if windll and windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                    total_ram_gb = round(stat.ullTotalPhys / (1024 ** 3), 1)
        except Exception:
            pass

        # 3. GPU / Acceleration Detection
        gpu_info = GPUMetrics(
            type="cpu",
            name="Standard CPU / Integrated Graphics",
            vram_gb=None,
        )

        is_apple_silicon = (system_os == "Darwin" and cpu_arch in ["arm64", "aarch64"])
        if is_apple_silicon:
            gpu_info = GPUMetrics(
                type="apple_silicon",
                name=f"{cpu_brand} (Unified Memory)",
                vram_gb=total_ram_gb,
            )
        else:
            nvidia_smi = shutil.which("nvidia-smi")
            if nvidia_smi:
                try:
                    res = subprocess.run(
                        [
                            nvidia_smi,
                            "--query-gpu=name,memory.total,compute_cap",
                            "--format=csv,noheader,nounits",
                        ],
                        capture_output=True,
                        text=True,
                        timeout=3,
                    )
                    if res.returncode == 0 and res.stdout.strip():
                        first_line = res.stdout.strip().splitlines()[0]
                        parts = first_line.split(",")
                        gpu_name = parts[0].strip()
                        vram_mb = float(parts[1].strip()) if len(parts) > 1 else 0.0
                        vram_gb = round(vram_mb / 1024.0, 1)
                        compute_cap: Optional[float] = None
                        if len(parts) > 2:
                            raw_cc = parts[2].strip()
                            try:
                                compute_cap = float(raw_cc)
                            except ValueError:
                                compute_cap = None

                        if compute_cap is None:
                            cuda_available = False
                            cuda_unavailable_reason: Optional[str] = (
                                "Could not verify GPU compute capability (minimum 6.1 required for Whisper CUDA)."
                            )
                        elif compute_cap < _MIN_CUDA_COMPUTE_CAP:
                            cuda_available = False
                            cuda_unavailable_reason = _compute_cap_unsupported_reason(
                                compute_cap
                            )
                        else:
                            cuda_available, cuda_unavailable_reason = self._cuda_probe()

                        gpu_info = GPUMetrics(
                            type="cuda",
                            name=gpu_name,
                            vram_gb=vram_gb,
                            compute_cap=compute_cap,
                            cuda_available=cuda_available,
                            cuda_unavailable_reason=cuda_unavailable_reason,
                        )
                except Exception:
                    pass

        return HostHardwareMetrics(
            cpu=CPUMetrics(
                brand=cpu_brand,
                arch=cpu_arch,
                cores=cpu_cores,
                system_os=system_os,
                performance_cores=performance_cores,
            ),
            total_ram_gb=total_ram_gb,
            gpu=gpu_info,
        )


class FakeHardwareMetricsSource(HardwareMetricsSource):
    """In-memory deterministic metrics source for matrix testing across simulated hardware architectures."""

    def __init__(
        self,
        cpu_brand: str = "Mock CPU",
        cpu_arch: str = "x86_64",
        cpu_cores: int = 8,
        system_os: str = "Linux",
        total_ram_gb: float = 16.0,
        gpu_type: str = "cpu",
        gpu_name: str = "Mock Integrated Graphics",
        gpu_vram_gb: Optional[float] = None,
        performance_cores: Optional[int] = None,
        gpu_compute_cap: Optional[float] = None,
        gpu_cuda_available: Optional[bool] = None,
        gpu_cuda_unavailable_reason: Optional[str] = None,
    ):
        effective_cc = gpu_compute_cap
        effective_cuda = bool(gpu_cuda_available) if gpu_cuda_available is not None else False
        effective_reason = gpu_cuda_unavailable_reason

        if gpu_type == "cuda":
            if effective_cc is None:
                effective_cc = 7.5
            if gpu_cuda_available is None:
                effective_cuda = effective_cc >= _MIN_CUDA_COMPUTE_CAP
            if not effective_cuda and effective_reason is None:
                if effective_cc < _MIN_CUDA_COMPUTE_CAP:
                    effective_reason = _compute_cap_unsupported_reason(effective_cc)
                else:
                    effective_reason = (
                        "CUDA 12 runtime was not detected. Install NVIDIA CUDA 12 Toolkit "
                        "to enable GPU acceleration for Whisper."
                    )

        self.metrics = HostHardwareMetrics(
            cpu=CPUMetrics(
                brand=cpu_brand,
                arch=cpu_arch,
                cores=cpu_cores,
                system_os=system_os,
                performance_cores=performance_cores,
            ),
            total_ram_gb=total_ram_gb,
            gpu=GPUMetrics(
                type=gpu_type,
                name=gpu_name,
                vram_gb=gpu_vram_gb,
                compute_cap=effective_cc,
                cuda_available=effective_cuda,
                cuda_unavailable_reason=effective_reason,
            ),
        )

    def probe_metrics(self) -> HostHardwareMetrics:
        return self.metrics


def _fallback_host_metrics() -> HostHardwareMetrics:
    """Build safe CPU-only fallback telemetry if live host probing fails."""
    system_os = (
        "Darwin"
        if sys.platform == "darwin"
        else ("Windows" if sys.platform == "win32" else "Linux")
    )
    return HostHardwareMetrics(
        cpu=CPUMetrics(
            brand="unknown",
            arch="unknown",
            cores=os.cpu_count() or 4,
            system_os=system_os,
        ),
        total_ram_gb=8.0,
        gpu=GPUMetrics(type="cpu", name="Fallback CPU", vram_gb=None),
    )


class HardwareProfiler:
    """Evaluates and caches host hardware metrics for model, codec, and render policies."""

    MODEL_KEYS: List[str] = ["medium", "large-v3"]

    def __init__(self, metrics_source: Optional[HardwareMetricsSource] = None):
        self._metrics_source = metrics_source or PlatformHardwareMetricsSource()
        self._metrics_lock = threading.Lock()
        self._cached_metrics: Optional[HostHardwareMetrics] = None

    def get_metrics(self, *, refresh: bool = False) -> HostHardwareMetrics:
        """Return cached host hardware metrics, probing lazily once or re-probing when refresh=True."""
        with self._metrics_lock:
            if not refresh and self._cached_metrics is not None:
                return self._cached_metrics

            try:
                metrics = self._metrics_source.probe_metrics()
            except Exception as exc:
                print(f"[hardware-profiler] Warning: Failed to probe hardware metrics: {exc}")
                metrics = _fallback_host_metrics()

            self._cached_metrics = metrics
            return metrics

    def detect(self, *, refresh: bool = False) -> Dict[str, Any]:
        """Detect local CPU, physical RAM, and GPU/CUDA 12 capability for TinyASR and optional Whisper tiers."""
        metrics = self.get_metrics(refresh=refresh)

        cpu_brand = metrics.cpu.brand
        cpu_arch = metrics.cpu.arch
        cpu_cores = metrics.cpu.cores
        system_os = metrics.cpu.system_os
        total_ram_gb = metrics.total_ram_gb
        gpu_type = metrics.gpu.type
        gpu_name = metrics.gpu.name
        cuda_vram = metrics.gpu.vram_gb or 0.0
        compute_cap = metrics.gpu.compute_cap
        cuda_available = bool(metrics.gpu.cuda_available)
        cuda_unavailable_reason = metrics.gpu.cuda_unavailable_reason

        is_apple_silicon = gpu_type == "apple_silicon"
        has_nvidia_gpu = gpu_type == "cuda"
        can_use_cuda = (
            has_nvidia_gpu
            and cuda_available
            and compute_cap is not None
            and compute_cap >= _MIN_CUDA_COMPUTE_CAP
        )
        is_modern_cuda = can_use_cuda and (
            compute_cap is not None and compute_cap >= _TENSOR_CORE_COMPUTE_CAP
        )

        # 1. Calibrated Duration Estimates per 60-Second Video Clip
        if is_apple_silicon:
            tinyasr_sec = 4
            medium_sec = 22 if total_ram_gb >= 16.0 else 30
            large_sec = 45 if total_ram_gb >= 24.0 else 65
        elif is_modern_cuda:
            tinyasr_sec = 5 if (cpu_cores >= 6 and total_ram_gb >= 8.0) else 6
            if cuda_vram >= 6.0:
                medium_sec = 4
                large_sec = 9
            elif cuda_vram >= 4.0:
                medium_sec = 5
                large_sec = 18
            else:
                medium_sec = 12
                large_sec = 35
        elif can_use_cuda:
            # Pascal GTX 10-series (compute capability 6.1): int8 / int8_float32 only
            tinyasr_sec = 5 if (cpu_cores >= 6 and total_ram_gb >= 8.0) else 6
            if cuda_vram >= 8.0:
                medium_sec = 8
                large_sec = 16
            elif cuda_vram >= 4.0:
                medium_sec = 8
                large_sec = 28
            else:
                medium_sec = 14
                large_sec = 28
        else:
            if cpu_cores < 4 or total_ram_gb < 8.0:
                tinyasr_sec = 8
                medium_sec = 90
                large_sec = 200
            elif cpu_cores >= 8:
                tinyasr_sec = 5
                medium_sec = 45
                large_sec = 110
            elif cpu_cores >= 6:
                tinyasr_sec = 5
                medium_sec = 60
                large_sec = 140
            else:
                tinyasr_sec = 6
                medium_sec = 60
                large_sec = 140

        model_estimates: Dict[str, Dict[str, Any]] = {
            "medium": {
                "estimated_seconds": medium_sec,
                "display_text": f"~{medium_sec}s / 60s clip",
            },
            "large-v3": {
                "estimated_seconds": large_sec,
                "display_text": f"~{large_sec}s / 60s clip",
            },
        }

        engine_estimates = {
            "tinyasr": {
                "estimated_seconds": tinyasr_sec,
                "display_text": f"~{tinyasr_sec}s / 60s clip",
            },
        }

        # 2. Classification & Safety Capacities (Q2 + Q10)
        recommended_option = "tinyasr"
        recommended_engine = "tinyasr"
        recommended_model = "medium"
        recommendation_reason = (
            "TinyASR is active by default for fast CPU transcription with minimal disk and memory use."
        )
        model_capacities: Dict[str, Dict[str, Any]] = {}

        if can_use_cuda and cuda_vram < 4.0:
            recommended_option = "tinyasr"
            recommended_engine = "tinyasr"
            recommended_model = "medium"
            recommendation_reason = (
                f"{gpu_name} has {cuda_vram} GB VRAM (< 4 GB). TinyASR is recommended for fast, "
                "reliable transcription."
            )
            model_capacities["medium"] = {
                "status": "heavy",
                "warning": "Needs at least 4 GB dedicated VRAM for smooth GPU acceleration.",
            }
            model_capacities["large-v3"] = {
                "status": "heavy",
                "warning": (
                    "Needs at least 6 GB dedicated VRAM for practical GPU speed."
                    if is_modern_cuda
                    else (
                        "Pascal GPUs (GTX 10-series) lack native float16 Tensor Cores and need "
                        "at least 8 GB VRAM for smooth Large-v3 runs."
                    )
                ),
            }
        elif is_modern_cuda:
            if cuda_vram >= 6.0:
                recommended_option = "large-v3"
                recommended_engine = "faster-whisper"
                recommended_model = "large-v3"
                recommendation_reason = (
                    f"{gpu_name} ({cuda_vram} GB VRAM, CUDA 12) supports optional Whisper Large-v3 "
                    "for maximum accuracy while TinyASR remains default."
                )
                model_capacities["medium"] = {"status": "supported", "warning": None}
                model_capacities["large-v3"] = {"status": "optimal", "warning": None}
            else:
                recommended_option = "medium"
                recommended_engine = "faster-whisper"
                recommended_model = "medium"
                recommendation_reason = (
                    f"{gpu_name} ({cuda_vram} GB VRAM, CUDA 12) supports optional Whisper Medium "
                    "smoothly while TinyASR remains default."
                )
                model_capacities["medium"] = {"status": "optimal", "warning": None}
                model_capacities["large-v3"] = {
                    "status": "heavy",
                    "warning": (
                        "Requires ~6 GB dedicated VRAM for fast GPU runs; may spill to system RAM "
                        "and slow down on 4-5 GB GPUs."
                    ),
                }
        elif can_use_cuda:
            # Pascal GTX 10-series (CC 6.1) with >= 4 GB VRAM
            recommended_option = "medium"
            recommended_engine = "faster-whisper"
            recommended_model = "medium"
            recommendation_reason = (
                f"{gpu_name} ({cuda_vram} GB VRAM, CUDA 12) supports optional Whisper Medium. "
                "TinyASR remains default."
            )
            model_capacities["medium"] = {"status": "optimal", "warning": None}
            if cuda_vram >= 8.0:
                model_capacities["large-v3"] = {"status": "supported", "warning": None}
            else:
                model_capacities["large-v3"] = {
                    "status": "heavy",
                    "warning": (
                        "Pascal GPUs (GTX 10-series) lack native float16 Tensor Cores and need "
                        "at least 8 GB VRAM for smooth Large-v3 runs."
                    ),
                }
        elif is_apple_silicon:
            recommended_option = "tinyasr"
            recommended_engine = "tinyasr"
            recommended_model = "medium"
            recommendation_reason = (
                f"TinyASR is recommended on {cpu_brand} for fast local CPU transcription. "
                "Optional Whisper models run on CPU when downloaded."
            )
            model_capacities["medium"] = (
                {"status": "supported", "warning": None}
                if total_ram_gb >= 16.0
                else {
                    "status": "heavy",
                    "warning": "May run slowly without CUDA GPU acceleration or 16+ GB RAM.",
                }
            )
            model_capacities["large-v3"] = (
                {"status": "supported", "warning": None}
                if total_ram_gb >= 24.0
                else {
                    "status": "heavy",
                    "warning": "Requires substantial memory and runs slower than TinyASR on CPU.",
                }
            )
        else:
            recommended_option = "tinyasr"
            recommended_engine = "tinyasr"
            recommended_model = "medium"
            if has_nvidia_gpu and cuda_unavailable_reason:
                recommendation_reason = (
                    f"TinyASR is recommended because GPU acceleration is unavailable: "
                    f"{cuda_unavailable_reason}"
                )
            else:
                recommendation_reason = (
                    f"No CUDA 12 NVIDIA GPU detected ({total_ram_gb} GB RAM, {cpu_cores} cores). "
                    "TinyASR is recommended for fast CPU transcription."
                )
            model_capacities["medium"] = (
                {"status": "supported", "warning": None}
                if (total_ram_gb >= 16.0 and cpu_cores >= 8)
                else {
                    "status": "heavy",
                    "warning": (
                        "Without CUDA 12 GPU acceleration, Medium runs on CPU and takes "
                        "significantly longer than TinyASR."
                    ),
                }
            )
            model_capacities["large-v3"] = {
                "status": "heavy",
                "warning": (
                    "Requires an NVIDIA GPU with CUDA 12 and 6+ GB VRAM for practical speed; "
                    "very slow on CPU."
                ),
            }

        engine_estimates["faster-whisper"] = model_estimates[recommended_model]
        engine_recommendation_reason = recommendation_reason

        top_intents = {
            "fastest": {
                "model": "medium",
                "label": "Medium",
                "tag": "Balanced",
                "estimated_seconds": model_estimates["medium"]["estimated_seconds"],
                "display_time": model_estimates["medium"]["display_text"],
                "desc": "Strong multilingual accuracy with modest VRAM use",
            },
            "balanced": {
                "model": recommended_model,
                "label": "Large-v3" if recommended_model == "large-v3" else "Medium",
                "tag": "Recommended",
                "estimated_seconds": model_estimates[recommended_model]["estimated_seconds"],
                "display_time": model_estimates[recommended_model]["display_text"],
                "desc": "Best optional Whisper tier for your hardware",
            },
            "accurate": {
                "model": "large-v3",
                "label": "Large-v3",
                "tag": "Accurate",
                "estimated_seconds": model_estimates["large-v3"]["estimated_seconds"],
                "display_time": model_estimates["large-v3"]["display_text"],
                "desc": "Maximum precision for accents and complex dialogue",
            },
        }

        return {
            "cpu": {
                "brand": cpu_brand,
                "arch": cpu_arch,
                "cores": cpu_cores,
                "os": system_os,
            },
            "memory": {
                "total_gb": total_ram_gb,
            },
            "gpu": {
                "type": gpu_type,
                "name": gpu_name,
                "vram_gb": metrics.gpu.vram_gb,
                "compute_cap": compute_cap,
                "cuda_available": cuda_available,
                "cuda_unavailable_reason": cuda_unavailable_reason,
            },
            "recommended_option": recommended_option,
            "recommended_model": recommended_model,
            "recommendation_reason": recommendation_reason,
            "recommended_engine": recommended_engine,
            "engine_recommendation_reason": engine_recommendation_reason,
            "engine_estimates": engine_estimates,
            "top_intents": top_intents,
            "model_estimates": model_estimates,
            "model_capacities": model_capacities,
        }
