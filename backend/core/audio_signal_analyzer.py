from __future__ import annotations

import math
import os
import subprocess
from abc import ABC, abstractmethod
from typing import TYPE_CHECKING, Any, Dict, Iterable, Iterator, List, Optional, Tuple

from core.tool_runtime_resolver import ToolRuntimeResolver

if TYPE_CHECKING:
    import numpy as np


class AudioWaveformReader(ABC):
    @abstractmethod
    def iter_mono_chunks(
        self,
        audio_path: str,
        *,
        sample_rate: int = 8000,
        chunk_seconds: float = 60.0,
    ) -> Iterator[np.ndarray]:
        """Yield mono float32 waveform chunks scaled to [-1.0, 1.0]."""


class FFmpegAudioWaveformReader(AudioWaveformReader):
    """Stream mono float32 PCM samples from an audio/media file via FFmpeg pipe."""

    def __init__(
        self,
        tool_runtime_resolver: Optional[ToolRuntimeResolver] = None,
        config_store: Optional[Any] = None,
    ) -> None:
        self.tool_runtime_resolver = tool_runtime_resolver or ToolRuntimeResolver(
            config_store=config_store
        )

    def iter_mono_chunks(
        self,
        audio_path: str,
        *,
        sample_rate: int = 8000,
        chunk_seconds: float = 60.0,
    ) -> Iterator[np.ndarray]:
        if not audio_path or not os.path.isfile(audio_path):
            raise FileNotFoundError(f"Audio file not found: {audio_path}")

        ffmpeg_bin = self.tool_runtime_resolver.resolve_binary("ffmpeg")
        if not ffmpeg_bin:
            raise RuntimeError("FFmpeg binary not found for audio signal analysis.")

        env = self.tool_runtime_resolver.resolve_env()
        safe_sr = max(1000, int(sample_rate))
        chunk_samples = max(safe_sr, int(round(safe_sr * max(1.0, float(chunk_seconds)))))
        chunk_bytes = chunk_samples * 2

        cmd = [
            ffmpeg_bin,
            "-v",
            "error",
            "-i",
            audio_path,
            "-vn",
            "-ac",
            "1",
            "-ar",
            str(safe_sr),
            "-f",
            "s16le",
            "pipe:1",
        ]
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
        )
        stdout = proc.stdout
        stderr = proc.stderr
        errored = False
        remainder = b""
        try:
            import numpy as np

            assert stdout is not None
            while True:
                raw = stdout.read(chunk_bytes)
                if not raw:
                    break
                buf = remainder + raw
                usable = (len(buf) // 2) * 2
                remainder = buf[usable:]
                if usable > 0:
                    pcm = np.frombuffer(buf[:usable], dtype="<i2").astype(np.float32)
                    yield pcm / 32768.0
        except BaseException:
            errored = True
            proc.kill()
            raise
        finally:
            if stdout is not None:
                stdout.close()
            stderr_text = ""
            if stderr is not None:
                try:
                    stderr_bytes = stderr.read()
                    if isinstance(stderr_bytes, (bytes, bytearray)):
                        stderr_text = stderr_bytes.decode("utf-8", errors="replace").strip()
                finally:
                    stderr.close()
            returncode = proc.wait()
            if not errored and returncode != 0:
                detail = f": {stderr_text}" if stderr_text else ""
                raise RuntimeError(
                    f"FFmpeg audio decode failed (exit {returncode}){detail}"
                )


class SyntheticWaveformReader(AudioWaveformReader):
    """In-memory waveform reader for deterministic unit tests without FFmpeg."""

    def __init__(self, samples: np.ndarray, *, chunk_seconds: float = 60.0) -> None:
        import numpy as np

        self._samples = np.asarray(samples, dtype=np.float32).reshape(-1)
        self._chunk_seconds = max(0.25, float(chunk_seconds))

    def iter_mono_chunks(
        self,
        audio_path: str,
        *,
        sample_rate: int = 8000,
        chunk_seconds: float = 60.0,
    ) -> Iterator[np.ndarray]:
        del audio_path, chunk_seconds
        step = max(1, int(round(max(1, int(sample_rate)) * self._chunk_seconds)))
        for start in range(0, len(self._samples), step):
            yield self._samples[start : start + step]


class AbstractAudioSignalAnalyzer(ABC):
    @abstractmethod
    def analyze_file(
        self,
        audio_path: str,
        *,
        duration: Optional[float] = None,
    ) -> List[Dict[str, Any]]:
        """Analyze an audio or media file and return compact timestamped peaks."""


class AudioSignalAnalyzer(AbstractAudioSignalAnalyzer):
    """Streaming detector for acoustic energy, sharp onset, and silence-to-spike peaks."""

    def __init__(
        self,
        waveform_reader: Optional[AudioWaveformReader] = None,
        *,
        sample_rate: int = 8000,
        frame_duration: float = 0.25,
        min_peak_score: float = 0.35,
        merge_gap_seconds: float = 1.5,
        min_separation_seconds: float = 4.0,
        max_peaks: Optional[int] = None,
    ) -> None:
        self.waveform_reader = waveform_reader or FFmpegAudioWaveformReader()
        self.sample_rate = max(1000, int(sample_rate))
        self.frame_duration = max(0.05, float(frame_duration))
        self.min_peak_score = max(0.0, min(1.0, float(min_peak_score)))
        self.merge_gap_seconds = max(0.0, float(merge_gap_seconds))
        self.min_separation_seconds = max(0.0, float(min_separation_seconds))
        self.max_peaks = max_peaks

    def _analyze_chunks(
        self,
        chunks: Iterable[np.ndarray],
        *,
        sample_rate: int,
        duration: Optional[float],
    ) -> List[Dict[str, Any]]:
        import numpy as np

        safe_sr = max(1, int(sample_rate))
        bin_samples = max(1, int(round(safe_sr * self.frame_duration)))
        rms_bins: List[np.ndarray] = []
        carry = np.empty(0, dtype=np.float32)

        for raw_chunk in chunks:
            chunk = np.asarray(raw_chunk, dtype=np.float32).reshape(-1)
            if chunk.size == 0:
                continue
            combined = np.concatenate((carry, chunk)) if carry.size > 0 else chunk
            full_bins = combined.size // bin_samples
            if full_bins > 0:
                usable = full_bins * bin_samples
                matrix = combined[:usable].reshape(full_bins, bin_samples)
                rms_bins.append(np.sqrt(np.mean(matrix * matrix, axis=1, dtype=np.float64)))
                carry = combined[usable:]
            else:
                carry = combined

        if carry.size > 0:
            tail_rms = float(np.sqrt(np.mean(carry * carry, dtype=np.float64)))
            rms_bins.append(np.array([tail_rms], dtype=np.float64))

        if not rms_bins:
            return []

        return self._detect_peaks_from_rms_bins(
            np.concatenate(rms_bins),
            frame_duration=self.frame_duration,
            duration=duration,
        )

    def analyze_file(
        self,
        audio_path: str,
        *,
        duration: Optional[float] = None,
    ) -> List[Dict[str, Any]]:
        return self._analyze_chunks(
            self.waveform_reader.iter_mono_chunks(
                audio_path,
                sample_rate=self.sample_rate,
                chunk_seconds=60.0,
            ),
            sample_rate=self.sample_rate,
            duration=duration,
        )

    def analyze_samples(
        self,
        samples: np.ndarray,
        sample_rate: int,
        *,
        duration: Optional[float] = None,
    ) -> List[Dict[str, Any]]:
        return self._analyze_chunks((samples,), sample_rate=sample_rate, duration=duration)

    def _detect_peaks_from_rms_bins(
        self,
        rms: np.ndarray,
        *,
        frame_duration: float,
        duration: Optional[float],
    ) -> List[Dict[str, Any]]:
        import numpy as np

        count = int(rms.size)
        if count == 0 or float(np.max(rms)) < 1e-4:
            return []

        db = 20.0 * np.log10(np.maximum(rms, 1e-3))
        p50_db = float(np.percentile(db, 50))
        p95_db = float(np.percentile(db, 95))
        max_db = float(np.max(db))
        if (p95_db - p50_db) < 1.5 and (max_db - p50_db) < 3.0:
            return []

        global_med = float(np.median(db))
        mad = float(np.median(np.abs(db - global_med)))
        scale = max(1.4826 * mad, 3.0)
        energy_denom = max(3.0 * scale, 12.0)

        total_dur = (
            float(duration)
            if isinstance(duration, (int, float))
            and not isinstance(duration, bool)
            and math.isfinite(float(duration))
            and float(duration) > 0.0
            else count * frame_duration
        )

        baseline = np.full(count, global_med, dtype=np.float64)
        if total_dur > 180.0:
            block_bins = max(1, int(round(120.0 / frame_duration)))
            for start_idx in range(0, count, block_bins):
                end_idx = min(count, start_idx + block_bins)
                block_med = float(np.median(db[start_idx:end_idx]))
                baseline[start_idx:end_idx] = 0.5 * global_med + 0.5 * block_med

        energy = np.clip(np.maximum(0.0, db - baseline) / energy_denom, 0.0, 1.0)

        onset = np.zeros(count, dtype=np.float64)
        for i in range(1, count):
            if rms[i] >= 0.02 and db[i] > baseline[i] + 3.0:
                jump = db[i] - db[i - 1]
                if i >= 2:
                    jump = max(jump, 0.85 * (db[i] - db[i - 2]))
                onset[i] = min(1.0, max(0.0, jump / 18.0))

        prior_window_bins = max(1, int(round(2.5 / frame_duration)))
        silence_to_spike = np.zeros(count, dtype=np.float64)
        for i in range(1, count):
            if db[i] <= max(-24.0, baseline[i] + 3.0):
                continue
            p_start = max(0, i - prior_window_bins)
            prior_level = float(np.mean(db[p_start:i]))
            q_abs = min(1.0, max(0.0, (-26.0 - prior_level) / 20.0))
            q_rel = min(1.0, max(0.0, (baseline[i] - prior_level) / 14.0))
            quietness = max(q_abs, q_rel)
            spike_strength = min(1.0, max(0.0, (db[i] - prior_level - 8.0) / 22.0))
            silence_to_spike[i] = quietness * spike_strength

        composite = np.clip(
            np.maximum(
                np.maximum(
                    0.50 * energy + 0.25 * onset + 0.25 * silence_to_spike,
                    0.85 * energy,
                ),
                0.85 * silence_to_spike,
            ),
            0.0,
            1.0,
        )

        active_indices = np.flatnonzero((composite >= self.min_peak_score) & (rms >= 0.02))
        if active_indices.size == 0:
            return []

        max_gap_bins = int(round(self.merge_gap_seconds / frame_duration))
        spans: List[Tuple[int, int]] = []
        span_start = int(active_indices[0])
        span_end = span_start
        for raw_idx in active_indices[1:]:
            idx = int(raw_idx)
            if (idx - span_end - 1) <= max_gap_bins:
                span_end = idx
            else:
                spans.append((span_start, span_end))
                span_start = idx
                span_end = idx
        spans.append((span_start, span_end))

        candidates: List[Dict[str, Any]] = []
        for s_idx, e_idx in spans:
            sub_score = composite[s_idx : e_idx + 1]
            apex_idx = s_idx + int(np.argmax(sub_score))
            peak_energy = float(np.max(energy[s_idx : e_idx + 1]))
            peak_onset = float(np.max(onset[s_idx : e_idx + 1]))
            peak_spike = float(np.max(silence_to_spike[s_idx : e_idx + 1]))
            peak_score = float(np.max(sub_score))

            if peak_spike >= 0.50:
                kind = "silence_to_spike"
            elif peak_onset >= 0.55 and peak_onset >= peak_energy * 0.75:
                kind = "sudden_spike"
            else:
                kind = "sustained_peak"

            start_sec = s_idx * frame_duration
            end_sec = min(total_dur, (e_idx + 1) * frame_duration)
            apex_sec = min(total_dur, (apex_idx + 0.5) * frame_duration)
            candidates.append(
                {
                    "time": round(apex_sec, 3),
                    "start": round(start_sec, 3),
                    "end": round(max(start_sec, end_sec), 3),
                    "score": round(peak_score, 4),
                    "energy": round(peak_energy, 4),
                    "onset": round(peak_onset, 4),
                    "silence_to_spike": round(peak_spike, 4),
                    "kind": kind,
                }
            )

        candidates.sort(key=lambda item: (-item["score"], item["time"]))
        selected: List[Dict[str, Any]] = []
        peak_cap = (
            max(1, int(self.max_peaks))
            if self.max_peaks is not None
            else max(30, min(180, int(max(1.0, total_dur / 60.0) * 3)))
        )
        for cand in candidates:
            if any(
                abs(cand["time"] - kept["time"]) < self.min_separation_seconds
                for kept in selected
            ):
                continue
            selected.append(cand)
            if len(selected) >= peak_cap:
                break

        selected.sort(key=lambda item: (item["start"], item["time"]))
        return selected


class FakeAudioSignalAnalyzer(AbstractAudioSignalAnalyzer):
    """Injectable fake returning preconfigured peaks without audio decoding."""

    def __init__(
        self,
        peaks: Optional[List[Dict[str, Any]]] = None,
        error: Optional[Exception] = None,
    ) -> None:
        self.peaks: List[Dict[str, Any]] = [dict(p) for p in (peaks or [])]
        self.error = error
        self.calls: List[Tuple[str, Optional[float]]] = []

    def analyze_file(
        self,
        audio_path: str,
        *,
        duration: Optional[float] = None,
    ) -> List[Dict[str, Any]]:
        self.calls.append((audio_path, duration))
        if self.error is not None:
            raise self.error
        return [dict(p) for p in self.peaks]
