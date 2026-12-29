from abc import ABC, abstractmethod
import base64
from collections import OrderedDict
from concurrent.futures import CancelledError, ThreadPoolExecutor, as_completed
import math
import os
import re
import sys
import subprocess
import tempfile
import threading
import uuid
import json
from urllib.parse import urlparse
from typing import Optional, Dict, Any, List, Literal, Tuple, Callable, Set, Sequence, TypeGuard, Union
from dataclasses import dataclass

from core.hardware_profiler import (
    FakeHardwareMetricsSource,
    HardwareProfiler,
    HostHardwareMetrics,
)
from core.tool_runtime_resolver import ToolRuntimeResolver


@dataclass(frozen=True)
class MediaSpecs:
    """Immutable data DTO representing media container and stream properties."""
    duration: float = 0.0
    width: int = 0
    height: int = 0
    fps: float = 30.0
    has_audio: bool = True

    def is_valid_probe(self) -> bool:
        """Return True if this DTO holds finite, non-empty stream bounds."""
        return (
            not isinstance(self.duration, bool)
            and not isinstance(self.width, bool)
            and not isinstance(self.height, bool)
            and not isinstance(self.fps, bool)
            and isinstance(self.has_audio, bool)
            and math.isfinite(self.duration)
            and math.isfinite(self.fps)
            and self.duration >= 0.0
            and self.width >= 0
            and self.height >= 0
            and self.fps > 0.0
            and (self.duration > 0.0 or (self.width > 0 and self.height > 0))
        )

    def to_persisted_dict(
        self,
        *,
        filename: str,
        mtime_ns: int,
        size: int,
    ) -> Dict[str, Any]:
        """Serialize MediaSpecs with its file fingerprint for sidecar persistence."""
        return {
            "filename": filename,
            "mtime_ns": int(mtime_ns),
            "size": int(size),
            "duration": round(float(self.duration), 3),
            "width": int(self.width),
            "height": int(self.height),
            "fps": round(float(self.fps), 2),
            "has_audio": bool(self.has_audio),
        }

    @classmethod
    def from_persisted_dict(
        cls,
        raw: Any,
        *,
        filename: str,
        mtime_ns: int,
        size: int,
    ) -> Optional["MediaSpecs"]:
        """
        Validate a persisted media_specs payload against the target file fingerprint.
        Returns None when stale, corrupt, missing strict boolean `has_audio`, or invalid.
        """
        if not isinstance(raw, dict):
            return None

        raw_filename = raw.get("filename")
        raw_mtime_ns = raw.get("mtime_ns")
        raw_size = raw.get("size")
        if (
            not isinstance(raw_filename, str)
            or raw_filename != filename
            or isinstance(raw_mtime_ns, bool)
            or not isinstance(raw_mtime_ns, int)
            or raw_mtime_ns != mtime_ns
            or isinstance(raw_size, bool)
            or not isinstance(raw_size, int)
            or raw_size != size
        ):
            return None

        raw_dur = raw.get("duration")
        raw_w = raw.get("width")
        raw_h = raw.get("height")
        raw_fps = raw.get("fps")
        raw_has_audio = raw.get("has_audio")
        if (
            not isinstance(raw_has_audio, bool)
            or isinstance(raw_dur, bool)
            or isinstance(raw_w, bool)
            or isinstance(raw_h, bool)
            or isinstance(raw_fps, bool)
            or not isinstance(raw_dur, (int, float, str))
            or not isinstance(raw_w, (int, float, str))
            or not isinstance(raw_h, (int, float, str))
            or not isinstance(raw_fps, (int, float, str))
        ):
            return None

        try:
            dur = float(raw_dur)
            width = int(raw_w)
            height = int(raw_h)
            fps = float(raw_fps)
        except (TypeError, ValueError, OverflowError):
            return None

        if not (math.isfinite(dur) and math.isfinite(fps)):
            return None

        candidate = cls(
            duration=round(dur, 3),
            width=width,
            height=height,
            fps=round(fps, 2),
            has_audio=raw_has_audio,
        )
        return candidate if candidate.is_valid_probe() else None


CENSORED_MERGE_TOLERANCE_SEC = 0.005
CENSORED_FADE_SEC = 0.015
PREMIX_SAMPLE_RATE = 48000
PREMIX_FRAME_SAMPLES = 48

_DATA_AUDIO_URI_RE = re.compile(r"^data:audio/([a-zA-Z0-9.+-]+);base64,(.+)$", re.DOTALL)
_DATA_AUDIO_EXTENSIONS: Dict[str, str] = {
    "mpeg": ".mp3",
    "mp3": ".mp3",
    "wav": ".wav",
    "wave": ".wav",
    "x-wav": ".wav",
    "ogg": ".ogg",
    "aac": ".aac",
    "mp4": ".m4a",
    "x-m4a": ".m4a",
    "m4a": ".m4a",
    "flac": ".flac",
}


def parse_data_audio_uri(raw_uri: str) -> Optional[Tuple[bytes, str]]:
    """Decode a base64 `data:audio/...` URI into `(audio_bytes, extension)` or return None."""
    if not isinstance(raw_uri, str):
        return None
    match = _DATA_AUDIO_URI_RE.match(raw_uri.strip())
    if not match:
        return None
    subtype, b64_payload = match.group(1).lower(), match.group(2)
    ext = _DATA_AUDIO_EXTENSIONS.get(subtype, ".mp3")
    try:
        return base64.b64decode(b64_payload), ext
    except Exception:
        return None


@dataclass(frozen=True)
class CensoredAudioMixPlan:
    """Deterministic FFmpeg filtergraph plan for single-pass censored audio mixdown."""

    mode: Literal["premixed", "silent"]
    input_args: Tuple[str, ...]
    filter_script: str
    output_map: str
    merged_segments: Tuple[Tuple[float, float], ...]
    bleep_windows: Tuple[Tuple[float, float], ...]


@dataclass(frozen=True)
class CensoredAudioMixResult:
    """Result DTO from executing or skipping single-pass censored audio pre-mixing."""

    mode: Literal["premixed", "silent", "fallback"]
    output_path: Optional[str] = None
    reason: Optional[str] = None


def _is_finite_positive_number(val: Any) -> TypeGuard[Union[int, float]]:
    return (
        not isinstance(val, bool)
        and isinstance(val, (int, float))
        and math.isfinite(val)
        and val > 0.0
    )


def _is_finite_number(val: Any) -> TypeGuard[Union[int, float]]:
    return not isinstance(val, bool) and isinstance(val, (int, float)) and math.isfinite(val)


def clamp_unit_volume(val: Any, default: float = 1.0) -> float:
    """Normalize a numeric volume scalar into clamped [0.0, 1.0], falling back to default."""
    safe_default = round(max(0.0, min(1.0, float(default))), 6) if _is_finite_number(default) else 1.0
    if not _is_finite_number(val):
        return safe_default
    return round(max(0.0, min(1.0, float(val))), 6)


def normalize_censored_segments(
    segments: Optional[Sequence[Dict[str, Any]]],
) -> List[Tuple[float, float]]:
    """
    Normalize, clamp negative starts to 0, sort, and merge overlapping or contiguous
    censored intervals within 5ms to match TimelineFramingIndex.mergeCensoredSegments.
    """
    if not segments:
        return []

    valid: List[Tuple[float, float]] = []
    for seg in segments:
        if not isinstance(seg, dict):
            continue
        raw_start = seg.get("start")
        raw_dur = seg.get("duration")
        if not _is_finite_number(raw_start) or not _is_finite_positive_number(raw_dur):
            continue
        clamped_start = max(0.0, float(raw_start))
        clamped_dur = float(raw_dur) + float(raw_start) if raw_start < 0.0 else float(raw_dur)
        start = round(clamped_start * 1000.0) / 1000.0
        duration = round(clamped_dur * 1000.0) / 1000.0
        if duration > 0.0:
            valid.append((start, duration))

    if not valid:
        return []

    valid.sort(key=lambda pair: pair[0])
    merged: List[Tuple[float, float]] = [valid[0]]
    for start, duration in valid[1:]:
        cur_start, cur_dur = merged[-1]
        cur_end = round((cur_start + cur_dur) * 1000.0) / 1000.0
        if start <= cur_end + CENSORED_MERGE_TOLERANCE_SEC:
            next_end = round((start + duration) * 1000.0) / 1000.0
            new_end = max(cur_end, next_end)
            merged[-1] = (cur_start, round((new_end - cur_start) * 1000.0) / 1000.0)
        else:
            merged.append((start, duration))
    return merged


def coalesce_video_segments(
    timeline_video_items: Optional[Sequence[Dict[str, Any]]],
    fps: float,
    contiguity_epsilon: float = 0.005,
    default_volume: float = 1.0,
) -> Tuple[bool, List[Tuple[float, float, float, float]]]:
    """
    Coalesce contiguous Timeline Video Segments with matching volume and snap windows to frames
    matching TimelineFramingIndex semantics while preserving per-segment volume boundaries.
    """
    has_raw_items = bool(timeline_video_items)
    if not timeline_video_items:
        return False, []

    safe_default_vol = clamp_unit_volume(default_volume, 1.0)
    valid = [
        {
            "start": float(item["start"]),
            "duration": float(item["duration"]),
            "mediaStart": float(item["mediaStart"]) if _is_finite_number(item.get("mediaStart")) else 0.0,
            "volume": clamp_unit_volume(item.get("volume"), safe_default_vol),
        }
        for item in timeline_video_items
        if isinstance(item, dict)
        and _is_finite_number(item.get("start"))
        and _is_finite_positive_number(item.get("duration"))
    ]
    if not valid:
        return True, []

    valid.sort(key=lambda entry: entry["start"])
    coalesced: List[Dict[str, float]] = [dict(valid[0])]
    for nxt in valid[1:]:
        prev = coalesced[-1]
        prev_timeline_end = prev["start"] + prev["duration"]
        prev_media_end = prev["mediaStart"] + prev["duration"]
        if (
            abs(nxt["start"] - prev_timeline_end) <= contiguity_epsilon
            and abs(nxt["mediaStart"] - prev_media_end) <= contiguity_epsilon
            and abs(nxt["volume"] - prev["volume"]) <= 1e-6
        ):
            merged_end = max(prev_timeline_end, nxt["start"] + nxt["duration"])
            prev["duration"] = merged_end - prev["start"]
        else:
            coalesced.append(dict(nxt))

    safe_fps = fps if _is_finite_positive_number(fps) else 30.0
    snapped: List[Tuple[float, float, float, float]] = []
    for seg in coalesced:
        start_frame = round(seg["start"] * safe_fps)
        end_frame = round((seg["start"] + seg["duration"]) * safe_fps)
        duration_frames = max(0, end_frame - start_frame)
        media_start_frame = round(seg["mediaStart"] * safe_fps)
        if start_frame < 0:
            shift = -start_frame
            start_frame = 0
            media_start_frame += shift
            duration_frames = max(0, duration_frames - shift)
        if duration_frames <= 0:
            continue
        snapped.append(
            (
                start_frame / safe_fps,
                duration_frames / safe_fps,
                max(0, media_start_frame) / safe_fps,
                seg["volume"],
            )
        )
    return True, snapped


def _sum_balanced(terms: Sequence[str]) -> str:
    """Fold expression terms as a balanced binary tree so FFmpeg eval AST depth stays O(log N)."""
    if not terms:
        return "0"
    nodes = list(terms)
    while len(nodes) > 1:
        next_level: List[str] = []
        for idx in range(0, len(nodes), 2):
            if idx + 1 < len(nodes):
                next_level.append(f"({nodes[idx]}+{nodes[idx + 1]})")
            else:
                next_level.append(nodes[idx])
        nodes = next_level
    return nodes[0]


def _append_delayed_slices(
    filters: List[str],
    *,
    source_chain: str,
    split_prefix: str,
    out_prefix: str,
    slices: Sequence[Tuple[float, float, float, float]],
) -> List[str]:
    """Emit split + trim + per-slice gain + sample-accurate adelay filter chains."""
    if len(slices) == 1:
        filters.append(f"{source_chain}[{split_prefix}0]")
    else:
        split_labels = "".join(f"[{split_prefix}{i}]" for i in range(len(slices)))
        filters.append(f"{source_chain},asplit={len(slices)}{split_labels}")

    pads: List[str] = []
    for idx, (out_start, seg_dur, trim_start, gain) in enumerate(slices):
        start_samples = round(out_start * PREMIX_SAMPLE_RATE)
        delay_clause = f",adelay={start_samples}S|{start_samples}S" if start_samples > 0 else ""
        gain_clause = f",volume={gain:.6f}" if abs(gain - 1.0) > 1e-6 else ""
        trim_clause = (
            f"atrim=start={trim_start:.6f}:duration={seg_dur:.6f}"
            if trim_start > 0.0
            else f"atrim=0:{seg_dur:.6f}"
        )
        filters.append(
            f"[{split_prefix}{idx}]{trim_clause},asetpts=PTS-STARTPTS{gain_clause}{delay_clause}[{out_prefix}{idx}]"
        )
        pads.append(f"[{out_prefix}{idx}]")
    return pads


def _build_scaled_bleep_slices(
    bleep_windows: Sequence[Tuple[float, float]],
    video_segments: Sequence[Tuple[float, float, float, float]],
    *,
    has_raw_video: bool,
    fallback_volume: float,
) -> List[Tuple[float, float, float, float]]:
    """Scale each bleep window proportionally to its active video segment(s), omitting 0%-volume spans."""
    if not has_raw_video:
        if fallback_volume <= 0.0:
            return []
        return [(w_start, w_dur, 0.0, fallback_volume) for w_start, w_dur in bleep_windows]

    slices: List[Tuple[float, float, float, float]] = []
    for w_start, w_dur in bleep_windows:
        w_end = w_start + w_dur
        covered_until = w_start
        for v_start, v_dur, _, v_vol in video_segments:
            v_end = v_start + v_dur
            ov_start = max(w_start, v_start, covered_until)
            ov_end = min(w_end, v_end)
            ov_dur = ov_end - ov_start
            if ov_dur <= 1e-6:
                continue
            covered_until = ov_end
            if v_vol <= 0.0:
                continue
            slices.append((
                round(ov_start, 6),
                round(ov_dur, 6),
                round(max(0.0, ov_start - w_start), 6),
                v_vol,
            ))
    return slices


def build_censored_audio_mix_plan(
    *,
    video_path: str,
    total_duration_sec: float,
    fps: float,
    base_volume: float = 1.0,
    censored_segments: Sequence[Dict[str, Any]],
    timeline_video_items: Optional[Sequence[Dict[str, Any]]] = None,
    bleep_path: Optional[str] = None,
    has_source_audio: bool = True,
    video_track_muted: bool = False,
) -> CensoredAudioMixPlan:
    """
    Build a deterministic single-pass FFmpeg filtergraph plan combining jump-cut
    MainVideo audio, per-segment volume levels, 15ms-faded censorship ducking,
    and proportionally scaled sample-locked looped bleeps.
    """
    safe_total_dur = max(0.01, float(total_duration_sec) if _is_finite_positive_number(total_duration_sec) else 0.01)
    safe_fps = float(fps) if _is_finite_positive_number(fps) else 30.0
    safe_base_vol = clamp_unit_volume(base_volume, 1.0)

    merged_segments = normalize_censored_segments(censored_segments)
    bleep_windows: List[Tuple[float, float]] = []
    for seg_start, seg_dur in merged_segments:
        seg_end = round((seg_start + seg_dur) * 1000.0) / 1000.0
        start_frame = max(0, round(seg_start * safe_fps))
        end_frame = round(seg_end * safe_fps)
        dur_frames = max(1, end_frame - start_frame)
        win_start = start_frame / safe_fps
        win_dur = dur_frames / safe_fps
        if win_start >= safe_total_dur:
            continue
        if win_start + win_dur > safe_total_dur:
            win_dur = max(1.0 / safe_fps, safe_total_dur - win_start)
        bleep_windows.append((round(win_start, 6), round(win_dur, 6)))

    if video_track_muted:
        return CensoredAudioMixPlan(
            mode="silent",
            input_args=(),
            filter_script="",
            output_map="",
            merged_segments=tuple(merged_segments),
            bleep_windows=tuple(bleep_windows),
        )

    has_raw_video, raw_video_segments = coalesce_video_segments(
        timeline_video_items, safe_fps, default_volume=safe_base_vol
    )
    video_segments: List[Tuple[float, float, float, float]] = []
    for t_start, seg_dur, m_start, seg_vol in raw_video_segments:
        if t_start >= safe_total_dur:
            continue
        clipped_dur = min(seg_dur, safe_total_dur - t_start)
        if clipped_dur > 0.0:
            video_segments.append((round(t_start, 6), round(clipped_dur, 6), round(m_start, 6), seg_vol))

    audible_video_segments = [seg for seg in video_segments if seg[3] > 0.0]
    bleep_slices = (
        _build_scaled_bleep_slices(
            bleep_windows,
            video_segments,
            has_raw_video=has_raw_video,
            fallback_volume=safe_base_vol,
        )
        if bleep_path and len(bleep_windows) > 0
        else []
    )

    include_main_audio = bool(
        has_source_audio
        and (len(audible_video_segments) > 0 if has_raw_video else safe_base_vol > 0.0)
    )
    include_bleeps = bool(bleep_path and len(bleep_slices) > 0)

    if not include_main_audio and not include_bleeps:
        return CensoredAudioMixPlan(
            mode="silent",
            input_args=(),
            filter_script="",
            output_map="",
            merged_segments=tuple(merged_segments),
            bleep_windows=tuple(bleep_windows),
        )

    inputs: List[str] = []
    filters: List[str] = []

    if include_main_audio:
        inputs.extend(["-i", video_path])
        if not has_raw_video:
            filters.append(
                f"[0:a]aformat=sample_fmts=fltp:sample_rates={PREMIX_SAMPLE_RATE}:channel_layouts=stereo,"
                f"apad=whole_dur={safe_total_dur:.6f},atrim=0:{safe_total_dur:.6f},asetpts=PTS-STARTPTS[main_assembled]"
            )
            vol_prefix = f"{safe_base_vol:.6f}*"
            flat_vol = f"{safe_base_vol:.6f}"
        else:
            filters.append(
                f"anullsrc=channel_layout=stereo:sample_rate={PREMIX_SAMPLE_RATE},"
                f"atrim=0:{safe_total_dur:.6f},asetpts=PTS-STARTPTS[bed]"
            )
            seg_pads = _append_delayed_slices(
                filters,
                source_chain=(
                    f"[0:a]aformat=sample_fmts=fltp:sample_rates={PREMIX_SAMPLE_RATE}:channel_layouts=stereo"
                ),
                split_prefix="ms",
                out_prefix="v",
                slices=audible_video_segments,
            )
            filters.append(
                f"[bed]{''.join(seg_pads)}amix=inputs={len(seg_pads) + 1}:"
                f"duration=first:dropout_transition=0:normalize=0[main_assembled]"
            )
            vol_prefix = ""
            flat_vol = "1.000000"

        if merged_segments:
            terms: List[str] = []
            for seg_start, seg_dur in merged_segments:
                seg_end = round((seg_start + seg_dur) * 1000.0) / 1000.0
                fade = min(CENSORED_FADE_SEC, (seg_end - seg_start) / 2.0)
                if fade <= 0.0:
                    terms.append(f"between(t,{seg_start:.6f},{seg_end:.6f})")
                else:
                    terms.append(
                        f"if(between(t,{seg_start:.6f},{seg_end:.6f}),"
                        f"min(1,min((t-{seg_start:.6f})/{fade:.6f},({seg_end:.6f}-t)/{fade:.6f})),0)"
                    )
            vol_expr = f"{vol_prefix}(1-min(1,({_sum_balanced(terms)})))"
        else:
            vol_expr = flat_vol

        filters.append(
            f"[main_assembled]asetnsamples=n={PREMIX_FRAME_SAMPLES},"
            f"volume='{vol_expr}':eval=frame[main_ducked]"
        )

    if include_bleeps:
        assert bleep_path is not None
        bleep_input_idx = len(inputs) // 2
        inputs.extend(["-i", bleep_path])
        max_win_dur = max(dur for _, dur in bleep_windows)
        bleep_pads = _append_delayed_slices(
            filters,
            source_chain=(
                f"[{bleep_input_idx}:a]aformat=sample_fmts=fltp:sample_rates={PREMIX_SAMPLE_RATE}:channel_layouts=stereo,"
                f"aloop=loop=-1:size=2147483647,atrim=0:{max_win_dur + 0.05:.6f},asetpts=PTS-STARTPTS"
            ),
            split_prefix="bs",
            out_prefix="b",
            slices=bleep_slices,
        )

        if include_main_audio:
            filters.append(
                f"[main_ducked]{''.join(bleep_pads)}amix=inputs={len(bleep_pads) + 1}:"
                f"duration=first:dropout_transition=0:normalize=0[out_a]"
            )
        else:
            filters.append(
                f"anullsrc=channel_layout=stereo:sample_rate={PREMIX_SAMPLE_RATE},"
                f"atrim=0:{safe_total_dur:.6f},asetpts=PTS-STARTPTS[bed]"
            )
            filters.append(
                f"[bed]{''.join(bleep_pads)}amix=inputs={len(bleep_pads) + 1}:"
                f"duration=first:dropout_transition=0:normalize=0[out_a]"
            )
        output_map = "[out_a]"
    else:
        output_map = "[main_ducked]"

    return CensoredAudioMixPlan(
        mode="premixed",
        input_args=tuple(inputs),
        filter_script=";\n".join(filters),
        output_map=output_map,
        merged_segments=tuple(merged_segments),
        bleep_windows=tuple(bleep_windows),
    )


@dataclass(frozen=True)
class FrameExtractionRequest:
    """Immutable specification for extracting a single video frame to disk."""
    timestamp: float
    output_path: str


@dataclass(frozen=True)
class VideoEncoderSpec:
    """Immutable specification describing an H.264 encoder and its FFmpeg flags."""
    codec: str
    args: Tuple[str, ...]
    is_hardware: bool = False


@dataclass(frozen=True)
class ClipExtractionResult:
    """Result DTO returned by single-pass clip media extraction."""
    video_path: str
    thumbnail_path: Optional[str] = None
    audio_path: Optional[str] = None
    encoder: str = "libx264"


SOFTWARE_H264_ENCODER = VideoEncoderSpec(
    codec="libx264",
    args=("-c:v", "libx264", "-preset", "superfast", "-crf", "23", "-bf", "0", "-pix_fmt", "yuv420p"),
    is_hardware=False,
)

VIDEOTOOLBOX_H264_ENCODER = VideoEncoderSpec(
    codec="h264_videotoolbox",
    args=("-c:v", "h264_videotoolbox", "-q:v", "65", "-bf", "0", "-pix_fmt", "yuv420p"),
    is_hardware=True,
)

NVENC_H264_ENCODER = VideoEncoderSpec(
    codec="h264_nvenc",
    args=("-c:v", "h264_nvenc", "-preset", "p4", "-cq", "23", "-pix_fmt", "yuv420p"),
    is_hardware=True,
)

_HARDWARE_DISABLE_TOKENS = frozenset({"disable", "false", "0", "off", "software", "libx264"})
_VIDEOTOOLBOX_OVERRIDE_TOKENS = frozenset({"videotoolbox", "h264_videotoolbox"})
_NVENC_OVERRIDE_TOKENS = frozenset({"nvenc", "h264_nvenc"})
_HARDWARE_FORCE_TOKENS = frozenset({"force", "hardware", "require", "required"})
_MISSING_AUDIO_STREAM_ERROR_TOKENS = (
    "matches no streams",
    "does not contain any stream",
)


def _is_missing_audio_stream_error(message: str) -> bool:
    lowered = (message or "").lower()
    return any(token in lowered for token in _MISSING_AUDIO_STREAM_ERROR_TOKENS)


# Explicit non-zero threshold disables FFmpeg 8.1+ HTTP soft-seeking full-stream drains
# when servers respond with HTTP/1.1 keep-alive (no Connection: close header).
_HTTP_SHORT_SEEK_SIZE_BYTES = "32768"


def _format_ffmpeg_headers(headers: Optional[Dict[str, str]]) -> Optional[str]:
    """Serialize HTTP headers for FFmpeg `-headers`, stripping CR/LF characters."""
    if not headers:
        return None
    lines: List[str] = []
    for raw_key, raw_val in headers.items():
        if raw_key is None or raw_val is None:
            continue
        clean_key = str(raw_key).replace("\r", "").replace("\n", "").strip()
        if not clean_key:
            continue
        clean_val = str(raw_val).replace("\r", "").replace("\n", "").strip()
        lines.append(f"{clean_key}: {clean_val}")
    if not lines:
        return None
    return "\r\n".join(lines) + "\r\n"


def _is_valid_http_url(url: Optional[str]) -> bool:
    if not isinstance(url, str) or not url.strip():
        return False
    parsed = urlparse(url.strip())
    return parsed.scheme.lower() in {"http", "https"} and bool(parsed.netloc)


class StreamAuthError(RuntimeError):
    """Raised when remote FFmpeg stream access fails with HTTP 403 or 410."""


_STREAM_AUTH_ERROR_RE = re.compile(
    r"(?:"
    r"http\s+error\s+(?:403|410)"
    r"|server\s+returned\s+(?:403|410)"
    r"|\bhttp\s+(?:403|410)\b"
    r"|\b403\s+forbidden\b"
    r"|\b410\s+gone\b"
    r"|\bstatus\s*(?:code)?\s*[:=]?\s*(?:403|410)\b"
    r"|\bforbidden\b"
    r")",
    re.IGNORECASE,
)


def is_stream_auth_error(exc_or_msg: Union[Exception, str]) -> bool:
    """Return True when an error indicates expired or forbidden HTTP 403/410 stream access."""
    msg = str(exc_or_msg) if exc_or_msg is not None else ""
    return _STREAM_AUTH_ERROR_RE.search(msg) is not None


def _parse_ffmpeg_out_time_line(line: str) -> Optional[float]:
    stripped = line.strip()
    if stripped.startswith("out_time_us="):
        raw = stripped.split("=", 1)[1].strip()
        if raw.isdigit():
            return int(raw) / 1_000_000.0
    elif stripped.startswith("out_time_ms="):
        raw = stripped.split("=", 1)[1].strip()
        if raw.isdigit():
            return int(raw) / 1_000_000.0
    elif stripped.startswith("out_time="):
        raw = stripped.split("=", 1)[1].strip()
        parts = raw.split(":")
        if len(parts) == 3:
            try:
                return int(parts[0]) * 3600.0 + int(parts[1]) * 60.0 + float(parts[2])
            except ValueError:
                return None
    return None


def resolve_video_encoder(
    metrics: HostHardwareMetrics,
    *,
    hardware_acceleration_override: Optional[str] = None,
) -> VideoEncoderSpec:
    """
    Pick the fastest reliable H.264 encoder for standalone clip cutting.

    On Apple Silicon Macs, multicore NEON libx264 with B-frames disabled (-bf 0)
    is faster than Apple's single Media Engine h264_videotoolbox, so it is used by
    default unless the user opts in via FFMPEG_HARDWARE_ACCELERATION=videotoolbox.
    """
    raw_override = (hardware_acceleration_override or "").strip().lower()
    system_os = (metrics.cpu.system_os or "").strip().lower()
    cpu_arch = (metrics.cpu.arch or "").strip().lower()
    gpu_type = (metrics.gpu.type or "").strip().lower()
    is_apple_silicon = gpu_type == "apple_silicon" or (
        system_os == "darwin" and cpu_arch in {"arm64", "aarch64"}
    )

    if raw_override in _HARDWARE_DISABLE_TOKENS:
        return SOFTWARE_H264_ENCODER
    if raw_override in _VIDEOTOOLBOX_OVERRIDE_TOKENS:
        return VIDEOTOOLBOX_H264_ENCODER
    if raw_override in _NVENC_OVERRIDE_TOKENS:
        return NVENC_H264_ENCODER
    if raw_override in _HARDWARE_FORCE_TOKENS:
        if system_os == "darwin":
            return VIDEOTOOLBOX_H264_ENCODER
        if gpu_type == "cuda":
            return NVENC_H264_ENCODER
        return SOFTWARE_H264_ENCODER

    if gpu_type == "cuda":
        return NVENC_H264_ENCODER
    if system_os == "darwin" and not is_apple_silicon:
        return VIDEOTOOLBOX_H264_ENCODER

    return SOFTWARE_H264_ENCODER


class MediaProcessAdapter(ABC):
    """
    Seam for low-level process execution and probing.
    Permits local-substitutability via SubprocessMediaAdapter (prod) and FakeMediaAdapter (test).
    """

    @abstractmethod
    def run_ffmpeg(self, args: List[str]) -> bool:
        """Executes ffmpeg arguments, returning True on success or raising RuntimeError."""
        pass

    def run_ffmpeg_with_progress(
        self,
        args: List[str],
        *,
        duration: float = 0.0,
        progress_callback: Optional[Callable[[float], None]] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> bool:
        """Executes ffmpeg with optional progress updates and cancellation support."""
        if cancel_event is not None and cancel_event.is_set():
            raise RuntimeError("FFmpeg cancelled")
        ok = self.run_ffmpeg(args)
        if progress_callback is not None:
            try:
                progress_callback(99.0)
            except Exception:
                pass
        return ok

    @abstractmethod
    def ffprobe_info(self, file_path: str) -> Dict[str, Any]:
        """Inspects media file via ffprobe and returns raw parsed dictionary."""
        pass

    def resolve_ffmpeg_path(self) -> Optional[str]:
        """Resolve an available ffmpeg executable path, or return None if unavailable."""
        return None


class SubprocessMediaAdapter(MediaProcessAdapter):
    """Production adapter executing ffmpeg and ffprobe via OS subprocess."""

    def __init__(
        self,
        config_store: Optional[Any] = None,
        tool_runtime_resolver: Optional[ToolRuntimeResolver] = None,
    ):
        self.config_store = config_store
        self.tool_runtime_resolver = tool_runtime_resolver or ToolRuntimeResolver(
            config_store=config_store
        )

    @property
    def _env(self) -> Dict[str, str]:
        return self._build_env()

    def _build_env(self) -> Dict[str, str]:
        return self.tool_runtime_resolver.resolve_env()

    def resolve_ffmpeg_path(self) -> Optional[str]:
        return self.tool_runtime_resolver.resolve_binary("ffmpeg")

    def run_ffmpeg(self, args: List[str]) -> bool:
        clean_args = list(args)
        if clean_args and clean_args[0] == "ffmpeg":
            clean_args = clean_args[1:]
        cmd = ["ffmpeg"] + clean_args
        print(f"[ffmpeg] Running: {' '.join(cmd)}")
        env = self._build_env()
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            env=env,
            encoding="utf-8"
        )
        if result.returncode != 0:
            error_msg = result.stderr.strip()[-500:] or f"ffmpeg failed with code {result.returncode}"
            print(f"[ffmpeg] Error: {error_msg}")
            raise RuntimeError(f"FFmpeg Error: {error_msg}")
        return True

    def run_ffmpeg_with_progress(
        self,
        args: List[str],
        *,
        duration: float = 0.0,
        progress_callback: Optional[Callable[[float], None]] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> bool:
        if cancel_event is not None and cancel_event.is_set():
            raise RuntimeError("FFmpeg cancelled")

        clean_args = list(args)
        if clean_args and clean_args[0] == "ffmpeg":
            clean_args = clean_args[1:]

        progress_prefix: List[str] = []
        if "-progress" not in clean_args:
            progress_prefix.extend(["-progress", "pipe:1"])
        if "-nostats" not in clean_args:
            progress_prefix.append("-nostats")
        cmd = ["ffmpeg"] + progress_prefix + clean_args
        env = self._build_env()

        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
        )

        stderr_chunks: List[str] = []
        stop_watcher = threading.Event()
        terminate_lock = threading.Lock()
        terminate_done = threading.Event()
        terminate_started = False

        def _terminate_and_escalate() -> None:
            nonlocal terminate_started
            with terminate_lock:
                if terminate_started:
                    should_run = False
                else:
                    terminate_started = True
                    should_run = True
            if not should_run:
                terminate_done.wait(timeout=5.0)
                return
            try:
                if proc.poll() is not None:
                    return
                try:
                    proc.terminate()
                except Exception:
                    pass
                try:
                    proc.wait(timeout=2.0)
                except subprocess.TimeoutExpired:
                    if proc.poll() is None:
                        try:
                            proc.kill()
                        except Exception:
                            pass
                        try:
                            proc.wait(timeout=2.0)
                        except subprocess.TimeoutExpired:
                            pass
                except Exception:
                    pass
            finally:
                terminate_done.set()

        def _drain_stderr() -> None:
            if proc.stderr is None:
                return
            try:
                for chunk in proc.stderr:
                    stderr_chunks.append(chunk)
                    if len(stderr_chunks) > 200:
                        del stderr_chunks[:100]
            except Exception:
                pass

        def _watch_cancel() -> None:
            if cancel_event is None:
                return
            while not stop_watcher.is_set():
                if cancel_event.wait(0.1):
                    _terminate_and_escalate()
                    break

        stderr_thread = threading.Thread(target=_drain_stderr, daemon=True)
        stderr_thread.start()
        watcher_thread = (
            threading.Thread(target=_watch_cancel, daemon=True)
            if cancel_event is not None
            else None
        )
        if watcher_thread is not None:
            watcher_thread.start()

        last_pct = -1.0

        def _emit(pct: float) -> None:
            nonlocal last_pct
            if progress_callback is None or pct <= last_pct:
                return
            last_pct = pct
            try:
                progress_callback(pct)
            except Exception as exc:
                print(f"[ffmpeg] Progress callback error: {exc}")

        try:
            if proc.stdout is not None:
                for line in proc.stdout:
                    if cancel_event is not None and cancel_event.is_set():
                        _terminate_and_escalate()
                        break
                    stripped = line.strip()
                    elapsed = _parse_ffmpeg_out_time_line(stripped)
                    if elapsed is not None and duration > 0.0 and math.isfinite(elapsed):
                        pct = round(min(99.0, max(0.0, (elapsed / duration) * 100.0)), 1)
                        if last_pct < 0.0 or pct - last_pct >= 0.5 or pct == 99.0:
                            _emit(pct)
                    elif stripped == "progress=end":
                        _emit(99.0)
            if cancel_event is not None and cancel_event.is_set():
                _terminate_and_escalate()
            else:
                proc.wait()
        finally:
            stop_watcher.set()
            stderr_thread.join(timeout=2.0)
            if watcher_thread is not None:
                watcher_thread.join(timeout=1.0)

        if cancel_event is not None and cancel_event.is_set():
            raise RuntimeError("FFmpeg cancelled")
        if proc.returncode != 0:
            stderr_text = "".join(stderr_chunks).strip()[-500:]
            error_msg = stderr_text or f"ffmpeg failed with code {proc.returncode}"
            print(f"[ffmpeg] Error: {error_msg}")
            raise RuntimeError(f"FFmpeg Error: {error_msg}")
        return True

    def ffprobe_info(self, file_path: str) -> Dict[str, Any]:
        cmd = [
            "ffprobe", "-v", "quiet", "-print_format", "json",
            "-show_format", "-show_streams", file_path
        ]
        env = self._build_env()
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            env=env,
            encoding="utf-8"
        )
        if result.returncode != 0:
            return {}
        try:
            return json.loads(result.stdout)
        except Exception:
            return {}


class FakeMediaAdapter(MediaProcessAdapter):
    """
    In-memory fake adapter for lightning-fast testing without spawning OS subprocesses.
    Records executed calls and returns configured or synthetic metadata.
    """

    def __init__(
        self,
        default_duration: float = 60.0,
        default_width: int = 1920,
        default_height: int = 1080,
        default_fps: float = 30.0,
        ffmpeg_available: bool = True,
        ffmpeg_path: str = "/fake/bin/ffmpeg",
        fail_codecs: Optional[Set[str]] = None,
        ffmpeg_side_effect: Optional[Callable[[List[str]], None]] = None,
    ):
        self.default_duration = default_duration
        self.default_width = default_width
        self.default_height = default_height
        self.default_fps = default_fps
        self.ffmpeg_available = ffmpeg_available
        self.ffmpeg_path = ffmpeg_path
        self._lock = threading.Lock()
        self.calls: List[Tuple[str, Any]] = []
        self.captured_filter_scripts: List[str] = []
        self.probe_overrides: Dict[str, Dict[str, Any]] = {}
        self.simulate_output_creation: bool = True
        self.fail_codecs: Set[str] = set(fail_codecs or ())
        self.ffmpeg_side_effect = ffmpeg_side_effect

    _FFMPEG_BOOL_FLAGS = frozenset({
        "-y", "-n", "-vn", "-an", "-sn", "-dn", "-accurate_seek", "-nostdin", "-stats", "-nostats",
    })

    @classmethod
    def _extract_output_paths(cls, args: List[str]) -> List[str]:
        """Collect all output file paths from single- or multi-output FFmpeg arguments."""
        outputs: List[str] = []
        idx = 1 if (args and args[0] == "ffmpeg") else 0
        while idx < len(args):
            token = args[idx]
            if token in cls._FFMPEG_BOOL_FLAGS:
                idx += 1
            elif token.startswith("-"):
                idx += 2
            else:
                if token and "." in os.path.basename(token):
                    outputs.append(token)
                idx += 1
        return outputs

    def resolve_ffmpeg_path(self) -> Optional[str]:
        return self.ffmpeg_path if self.ffmpeg_available else None

    def run_ffmpeg(self, args: List[str]) -> bool:
        captured_script: Optional[str] = None
        if "-filter_complex_script" in args:
            script_idx = args.index("-filter_complex_script") + 1
            if script_idx < len(args) and os.path.isfile(args[script_idx]):
                try:
                    with open(args[script_idx], "r", encoding="utf-8") as sf:
                        captured_script = sf.read()
                except OSError:
                    captured_script = None
        with self._lock:
            self.calls.append(("run_ffmpeg", list(args)))
            if captured_script is not None:
                self.captured_filter_scripts.append(captured_script)
        if self.ffmpeg_side_effect is not None:
            self.ffmpeg_side_effect(list(args))

        if self.fail_codecs:
            for idx, token in enumerate(args):
                if token in {"-c:v", "-vcodec"} and idx + 1 < len(args):
                    codec = args[idx + 1]
                    if codec in self.fail_codecs:
                        raise RuntimeError(f"FFmpeg Error: simulated hardware encoder failure for {codec}")

        # Create dummy files for every output path in single- or multi-output invocations
        if self.simulate_output_creation and args:
            with self._lock:
                for out_path in self._extract_output_paths(args):
                    try:
                        os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
                        if not os.path.exists(out_path):
                            ext = os.path.splitext(out_path)[1].lower()
                            payload = (
                                b"\xff\xd8\xff\xe0\x00\x10JFIF"
                                if ext in {".jpg", ".jpeg"}
                                else b"mock-media-output"
                            )
                            with open(out_path, "wb") as f:
                                f.write(payload)
                    except Exception:
                        pass
        return True

    def run_ffmpeg_with_progress(
        self,
        args: List[str],
        *,
        duration: float = 0.0,
        progress_callback: Optional[Callable[[float], None]] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> bool:
        if cancel_event is not None and cancel_event.is_set():
            raise RuntimeError("FFmpeg cancelled")
        ok = self.run_ffmpeg(args)
        if progress_callback is not None:
            for pct in (50.0, 99.0):
                try:
                    progress_callback(pct)
                except Exception:
                    pass
        return ok

    def ffprobe_info(self, file_path: str) -> Dict[str, Any]:
        with self._lock:
            self.calls.append(("ffprobe_info", file_path))
        if file_path in self.probe_overrides:
            return self.probe_overrides[file_path]

        return {
            "format": {
                "duration": str(self.default_duration),
                "size": "1048576"
            },
            "streams": [
                {
                    "codec_type": "video",
                    "width": self.default_width,
                    "height": self.default_height,
                    "r_frame_rate": f"{int(self.default_fps)}/1",
                    "duration": str(self.default_duration)
                },
                {
                    "codec_type": "audio",
                    "sample_rate": "44100",
                    "channels": 2
                }
            ]
        }


class MediaTranscoder:
    """
    Deep media transcoding module encapsulating FFmpeg execution, probing,
    screenshot extraction, video cutting, and audio extraction behind a single cohesive seam.
    """

    _PROBE_CACHE_MAX_SIZE = 2048

    def __init__(
        self,
        adapter: Optional[MediaProcessAdapter] = None,
        config_store: Optional[Any] = None,
        hardware_profiler: Optional[HardwareProfiler] = None,
        tool_runtime_resolver: Optional[ToolRuntimeResolver] = None,
    ):
        if adapter is not None:
            self.adapter = adapter
        else:
            self.adapter = SubprocessMediaAdapter(
                config_store=config_store,
                tool_runtime_resolver=tool_runtime_resolver,
            )
        self.config_store = config_store
        if hardware_profiler is not None:
            self.hardware_profiler: HardwareProfiler = hardware_profiler
        elif isinstance(self.adapter, SubprocessMediaAdapter):
            self.hardware_profiler = HardwareProfiler()
        else:
            # Non-subprocess test adapters default to CPU unless a profiler is injected.
            self.hardware_profiler = HardwareProfiler(
                metrics_source=FakeHardwareMetricsSource(
                    cpu_brand="cpu",
                    cpu_arch="generic",
                    cpu_cores=os.cpu_count() or 4,
                    system_os="Linux",
                    total_ram_gb=8.0,
                    gpu_type="cpu",
                    gpu_name="Software CPU",
                    gpu_vram_gb=None,
                )
            )
        self._probe_lock = threading.RLock()
        self._probe_cache: OrderedDict[Tuple[str, int, int], MediaSpecs] = OrderedDict()

    def _get_config_value(self, key: str) -> Optional[str]:
        raw = self.config_store.get(key) if self.config_store is not None else os.environ.get(key)
        if raw is None:
            return None
        val = str(raw).strip()
        return val or None

    def _resolve_video_encoder(self) -> VideoEncoderSpec:
        return resolve_video_encoder(
            self.hardware_profiler.get_metrics(),
            hardware_acceleration_override=self._get_config_value("FFMPEG_HARDWARE_ACCELERATION"),
        )

    def invalidate_probe_cache(self, file_path: Optional[str] = None) -> None:
        """Invalidate cached probe results for one path or clear the entire cache."""
        with self._probe_lock:
            if file_path is None:
                self._probe_cache.clear()
                return
            abs_path = os.path.abspath(file_path)
            stale_keys = [k for k in self._probe_cache if k[0] == abs_path]
            for k in stale_keys:
                del self._probe_cache[k]

    def seed_probe_cache(
        self,
        file_path: str,
        specs: MediaSpecs,
        *,
        mtime_ns: Optional[int] = None,
        size: Optional[int] = None,
    ) -> None:
        """Seed the in-memory probe cache from persisted fingerprinted MediaSpecs."""
        if not file_path:
            return
        if mtime_ns is None or size is None:
            try:
                st = os.stat(file_path)
                mtime_ns = st.st_mtime_ns
                size = st.st_size
            except OSError:
                return

        cache_key = (os.path.abspath(file_path), int(mtime_ns), int(size))
        with self._probe_lock:
            self._probe_cache[cache_key] = specs
            self._probe_cache.move_to_end(cache_key)
            while len(self._probe_cache) > self._PROBE_CACHE_MAX_SIZE:
                self._probe_cache.popitem(last=False)

    @staticmethod
    def _parse_fps(raw_fps: Any) -> Optional[float]:
        """Parse an ffprobe rational or numeric frame-rate value."""
        if not raw_fps:
            return None
        fps_str = str(raw_fps).strip()
        if "/" in fps_str:
            try:
                num_s, den_s = fps_str.split("/", 1)
                den = float(den_s)
                if den > 0:
                    val = float(num_s) / den
                    return val if val > 0 else None
            except Exception:
                return None
            return None
        try:
            val = float(fps_str)
            return val if val > 0 else None
        except Exception:
            return None

    def run_ffmpeg(self, args: List[str]) -> bool:
        """Executes raw FFmpeg argument list with unified error sanitization."""
        return self.adapter.run_ffmpeg(args)

    def resolve_ffmpeg_path(self) -> Optional[str]:
        """Resolve an available FFmpeg binary path via the configured process adapter."""
        return self.adapter.resolve_ffmpeg_path()

    def is_ffmpeg_available(self) -> bool:
        """Return True if an FFmpeg binary can be resolved for rendering or transcoding."""
        return bool(self.resolve_ffmpeg_path())

    def probe_video(self, file_path: str) -> MediaSpecs:
        """
        Inspects video file via ffprobe and returns typed MediaSpecs DTO
        containing duration, resolution width/height, and fps.
        Caches results in memory keyed by (abspath, mtime_ns, size) when stat succeeds.
        """
        if not file_path:
            return MediaSpecs()

        cache_key: Optional[Tuple[str, int, int]] = None
        try:
            st = os.stat(file_path)
            cache_key = (os.path.abspath(file_path), st.st_mtime_ns, st.st_size)
        except OSError:
            cache_key = None

        if cache_key is not None:
            with self._probe_lock:
                cached = self._probe_cache.get(cache_key)
                if cached is not None:
                    self._probe_cache.move_to_end(cache_key)
                    return cached

        info = self.adapter.ffprobe_info(file_path)
        duration = 0.0
        width = 0
        height = 0
        fps = 30.0
        streams = info.get("streams", [])
        video_found = False
        audio_found = False

        for stream in streams:
            codec_type = stream.get("codec_type")
            if codec_type == "video" and not video_found:
                video_found = True
                width = int(stream.get("width") or 0)
                height = int(stream.get("height") or 0)
                parsed_fps = (
                    self._parse_fps(stream.get("r_frame_rate"))
                    or self._parse_fps(stream.get("avg_frame_rate"))
                )
                if parsed_fps is not None:
                    fps = parsed_fps

                s_dur = stream.get("duration")
                if s_dur:
                    try:
                        duration = float(s_dur)
                    except Exception:
                        pass
            elif codec_type == "audio":
                audio_found = True

        if duration <= 0:
            fmt_dur = info.get("format", {}).get("duration")
            if fmt_dur:
                try:
                    duration = float(fmt_dur)
                except Exception:
                    pass

        specs = MediaSpecs(
            duration=round(duration, 3),
            width=width,
            height=height,
            fps=round(fps, 2),
            has_audio=audio_found if streams else True,
        )

        if cache_key is not None:
            with self._probe_lock:
                self._probe_cache[cache_key] = specs
                self._probe_cache.move_to_end(cache_key)
                while len(self._probe_cache) > self._PROBE_CACHE_MAX_SIZE:
                    self._probe_cache.popitem(last=False)

        return specs

    def get_video_duration(self, file_path: str) -> float:
        """Returns video duration in seconds."""
        return self.probe_video(file_path).duration

    def get_video_resolution(self, file_path: str) -> Tuple[int, int]:
        """Returns video resolution as a (width, height) tuple."""
        specs = self.probe_video(file_path)
        return (specs.width, specs.height)

    @staticmethod
    def _clamp_frame_timestamp(requested_ts: float, duration: float) -> float:
        """Clamp requested frame timestamp inside valid video duration bounds."""
        if requested_ts <= 0.0:
            return 0.0
        if duration > 0.0:
            return max(0.0, min(requested_ts, max(0.0, duration - 0.1)))
        return max(0.0, requested_ts)

    @staticmethod
    def _build_extract_frame_cmd(
        video_path: str,
        clamped_ts: float,
        output_path: str,
        quality: int,
    ) -> List[str]:
        """Build fast input-seek FFmpeg arguments for single-frame JPEG extraction."""
        return [
            "-y",
            "-ss", str(round(clamped_ts, 3)),
            "-i", video_path,
            "-vframes", "1",
            "-q:v", str(quality),
            output_path,
        ]

    @staticmethod
    def _normalize_frame_requests(
        requests: Sequence[Union[FrameExtractionRequest, Tuple[float, str]]],
    ) -> List[Tuple[float, str]]:
        normalized: List[Tuple[float, str]] = []
        for req in requests:
            if isinstance(req, FrameExtractionRequest):
                normalized.append((float(req.timestamp), str(req.output_path)))
            else:
                normalized.append((float(req[0]), str(req[1])))
        return normalized

    @staticmethod
    def _build_stream_extract_frame_cmd(
        video_url: str,
        clamped_ts: float,
        output_path: str,
        *,
        video_headers: Optional[Dict[str, str]] = None,
        quality: int = 2,
    ) -> List[str]:
        """Build fast HTTP Range input-seek FFmpeg arguments for single-frame JPEG extraction."""
        cmd: List[str] = [
            "-y",
            "-rw_timeout", "10000000",
            "-short_seek_size", _HTTP_SHORT_SEEK_SIZE_BYTES,
            "-reconnect", "1",
            "-reconnect_streamed", "1",
            "-reconnect_delay_max", "2",
        ]
        formatted_headers = _format_ffmpeg_headers(video_headers)
        if formatted_headers:
            cmd.extend(["-headers", formatted_headers])
        cmd.extend([
            "-ss", str(round(clamped_ts, 3)),
            "-i", video_url,
            "-frames:v", "1",
            "-q:v", str(quality),
            output_path,
        ])
        return cmd

    def extract_frame(
        self,
        video_path: str,
        timestamp: float,
        output_path: str,
        quality: int = 2
    ) -> bool:
        """
        Extracts a single frame from video at timestamp with bounds clamping
        and ensures output directory exists.
        """
        if not video_path or not os.path.exists(video_path):
            return False

        requested_ts = float(timestamp)
        # Frame 0 never needs an ffprobe duration lookup.
        dur = 0.0 if requested_ts <= 0.0 else self.get_video_duration(video_path)
        ts = self._clamp_frame_timestamp(requested_ts, dur)

        os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
        cmd = self._build_extract_frame_cmd(video_path, ts, output_path, quality)
        try:
            self.run_ffmpeg(cmd)
            return os.path.exists(output_path)
        except Exception as e:
            print(f"[media_transcoder] Failed to extract frame at {ts}s: {e}")
            return False

    @staticmethod
    def _parse_finite_positive_duration(video_duration: Optional[float]) -> float:
        if video_duration is None or isinstance(video_duration, bool):
            return 0.0
        try:
            parsed = float(video_duration)
            return parsed if (math.isfinite(parsed) and parsed > 0.0) else 0.0
        except (TypeError, ValueError):
            return 0.0

    @staticmethod
    def _dedup_frame_requests(
        normalized: Sequence[Tuple[float, str]],
        *,
        overwrite: bool,
    ) -> Tuple[Dict[str, List[str]], Dict[str, bool], List[Tuple[float, str, str]]]:
        abs_to_caller_keys: Dict[str, List[str]] = {}
        seen_abs: Set[str] = set()
        abs_results: Dict[str, bool] = {}
        pending: List[Tuple[float, str, str]] = []
        for req_ts, out_path in normalized:
            abs_out = os.path.abspath(out_path)
            abs_to_caller_keys.setdefault(abs_out, []).append(out_path)
            if abs_out in seen_abs:
                continue
            seen_abs.add(abs_out)
            if not overwrite and os.path.exists(abs_out):
                abs_results[abs_out] = True
            else:
                pending.append((req_ts, abs_out, out_path))
        return abs_to_caller_keys, abs_results, pending

    def _clamp_and_ensure_dirs(
        self,
        pending: Sequence[Tuple[float, str, str]],
        duration: float,
    ) -> List[Tuple[float, str, str]]:
        tasks: List[Tuple[float, str, str]] = []
        parent_dirs: Set[str] = set()
        for req_ts, abs_out, target_path in pending:
            parent_dir = os.path.dirname(abs_out)
            if parent_dir:
                parent_dirs.add(parent_dir)
            tasks.append((self._clamp_frame_timestamp(req_ts, duration), abs_out, target_path))
        for parent_dir in parent_dirs:
            os.makedirs(parent_dir, exist_ok=True)
        return tasks

    @staticmethod
    def _map_caller_results(
        abs_to_caller_keys: Dict[str, List[str]],
        abs_results: Dict[str, bool],
    ) -> Dict[str, bool]:
        return {
            caller_key: abs_results.get(abs_out, False)
            for abs_out, keys in abs_to_caller_keys.items()
            for caller_key in keys
        }

    def extract_frames(
        self,
        video_path: str,
        requests: Sequence[Union[FrameExtractionRequest, Tuple[float, str]]],
        *,
        quality: int = 2,
        video_duration: Optional[float] = None,
        overwrite: bool = False,
        max_workers: Optional[int] = None,
        on_frame_complete: Optional[Callable[[int, int], None]] = None,
    ) -> Dict[str, bool]:
        """
        Batch-extract multiple frames with single duration clamping, target deduplication,
        skip-if-exists optimization, and bounded parallel FFmpeg execution.
        """
        normalized = self._normalize_frame_requests(requests)

        if not normalized:
            return {}

        if not video_path or not os.path.exists(video_path):
            return {out_path: False for _, out_path in normalized}

        abs_to_caller_keys, abs_results, pending = self._dedup_frame_requests(
            normalized,
            overwrite=overwrite,
        )

        total_frames = len(abs_to_caller_keys)
        completed_count = len(abs_results)

        def _notify_progress(done: int) -> None:
            if on_frame_complete is None:
                return
            try:
                on_frame_complete(done, total_frames)
            except Exception as exc:
                print(f"[media_transcoder] Frame progress callback error: {exc}")

        if completed_count > 0:
            _notify_progress(completed_count)

        if pending:
            dur = self._parse_finite_positive_duration(video_duration)
            if dur <= 0.0 and any(ts > 0.0 for ts, _, _ in pending):
                dur = self.get_video_duration(video_path)

            tasks = self._clamp_and_ensure_dirs(pending, dur)

            def _extract_one(task: Tuple[float, str, str]) -> Tuple[str, bool]:
                clamped_ts, abs_out_path, target_path = task
                cmd = self._build_extract_frame_cmd(video_path, clamped_ts, target_path, quality)
                try:
                    self.run_ffmpeg(cmd)
                    return abs_out_path, os.path.exists(abs_out_path)
                except Exception as e:
                    print(f"[media_transcoder] Failed to extract frame at {clamped_ts}s: {e}")
                    return abs_out_path, False

            default_workers = min(4, os.cpu_count() or 1)
            requested_workers = (
                int(max_workers)
                if (max_workers is not None and max_workers > 0)
                else default_workers
            )
            workers = max(1, min(len(tasks), requested_workers))

            if workers == 1 or len(tasks) == 1:
                for task in tasks:
                    abs_out_path, ok = _extract_one(task)
                    abs_results[abs_out_path] = ok
                    completed_count += 1
                    _notify_progress(completed_count)
            else:
                with ThreadPoolExecutor(max_workers=workers) as executor:
                    futures = [executor.submit(_extract_one, task) for task in tasks]
                    for fut in as_completed(futures):
                        abs_out_path, ok = fut.result()
                        abs_results[abs_out_path] = ok
                        completed_count += 1
                        _notify_progress(completed_count)

        return self._map_caller_results(abs_to_caller_keys, abs_results)

    def extract_frames_from_stream(
        self,
        video_url: str,
        requests: Sequence[Union[FrameExtractionRequest, Tuple[float, str]]],
        *,
        video_headers: Optional[Dict[str, str]] = None,
        quality: int = 2,
        video_duration: Optional[float] = None,
        max_workers: int = 3,
        abort_on_auth_error: bool = False,
        on_frame_complete: Optional[Callable[[str, bool], None]] = None,
    ) -> Dict[str, bool]:
        """Extract single JPEG keyframes directly from an HTTP(S) stream with atomic writes."""
        normalized = self._normalize_frame_requests(requests)
        if not normalized:
            return {}
        if not _is_valid_http_url(video_url):
            return {out_path: False for _, out_path in normalized}

        dur = self._parse_finite_positive_duration(video_duration)
        abs_to_caller_keys, abs_results, pending = self._dedup_frame_requests(
            normalized,
            overwrite=True,
        )
        tasks = self._clamp_and_ensure_dirs(pending, dur)

        def _notify_caller_keys(abs_out_path: str, ok: bool) -> None:
            if on_frame_complete is None:
                return
            for caller_key in abs_to_caller_keys.get(abs_out_path, ()):
                try:
                    on_frame_complete(caller_key, ok)
                except Exception as exc:
                    print(f"[media_transcoder] Stream frame progress callback error: {exc}")

        abort_event = threading.Event()

        def _extract_one(task: Tuple[float, str, str]) -> Tuple[str, bool]:
            clamped_ts, abs_out_path, _ = task
            if abort_on_auth_error and abort_event.is_set():
                return abs_out_path, False
            # Sibling temp name must keep .jpg suffix so FFmpeg infers image2 JPEG output.
            tmp_path = f"{abs_out_path}.{uuid.uuid4().hex[:8]}.tmp.jpg"
            cmd = self._build_stream_extract_frame_cmd(
                video_url,
                clamped_ts,
                tmp_path,
                video_headers=video_headers,
                quality=quality,
            )
            try:
                self.run_ffmpeg(cmd)
                if not os.path.exists(tmp_path) or os.path.getsize(tmp_path) <= 0:
                    return abs_out_path, False
                os.replace(tmp_path, abs_out_path)
                return abs_out_path, True
            except Exception as exc:
                if abort_on_auth_error and is_stream_auth_error(exc):
                    abort_event.set()
                    raise StreamAuthError(str(exc)) from exc
                print(f"[media_transcoder] Failed to extract stream frame at {clamped_ts}s: {exc}")
                return abs_out_path, False
            finally:
                if os.path.exists(tmp_path):
                    try:
                        os.remove(tmp_path)
                    except OSError:
                        pass

        auth_error: Optional[StreamAuthError] = None
        worker_cap = max_workers if max_workers > 0 else 3
        workers = max(1, min(len(tasks), worker_cap))

        if workers == 1 or len(tasks) == 1:
            for task in tasks:
                try:
                    abs_out_path, ok = _extract_one(task)
                except StreamAuthError as exc:
                    auth_error = exc
                    break
                abs_results[abs_out_path] = ok
                _notify_caller_keys(abs_out_path, ok)
        else:
            with ThreadPoolExecutor(max_workers=workers) as executor:
                futures = [executor.submit(_extract_one, task) for task in tasks]
                for fut in as_completed(futures):
                    if fut.cancelled():
                        continue
                    try:
                        abs_out_path, ok = fut.result()
                    except CancelledError:
                        continue
                    except StreamAuthError as exc:
                        if auth_error is None:
                            auth_error = exc
                        abort_event.set()
                        for pending_fut in futures:
                            pending_fut.cancel()
                        continue
                    abs_results[abs_out_path] = ok
                    if ok or not abort_event.is_set():
                        _notify_caller_keys(abs_out_path, ok)

        if auth_error is not None:
            raise auth_error

        return self._map_caller_results(abs_to_caller_keys, abs_results)

    def capture_screenshot(
        self,
        video_path: str,
        timestamp: float,
        output_path: str,
        quality: int = 2
    ) -> bool:
        """Convenience alias for extract_frame."""
        return self.extract_frame(video_path, timestamp, output_path, quality)

    @staticmethod
    def _cleanup_partial_outputs(paths: List[Optional[str]]) -> None:
        for path in paths:
            if path and os.path.exists(path):
                try:
                    os.remove(path)
                except OSError:
                    pass

    @staticmethod
    def _append_clip_bundle_outputs(
        cmd: List[str],
        *,
        duration: float,
        output_video_path: str,
        encoder: VideoEncoderSpec,
        audio_map_optional: str = "0:a?",
        audio_map_required: str = "0:a:0",
        output_thumbnail_path: Optional[str] = None,
        output_audio_path: Optional[str] = None,
        thumbnail_quality: int = 2,
        audio_sample_rate: int = 16000,
    ) -> List[str]:
        cmd.extend([
            "-map", "0:v:0",
            "-map", audio_map_optional,
            "-t", str(duration),
            *encoder.args,
            "-c:a", "aac",
            "-avoid_negative_ts", "auto",
            "-movflags", "+faststart",
            output_video_path,
        ])
        if output_thumbnail_path:
            cmd.extend([
                "-map", "0:v:0",
                "-frames:v", "1",
                "-q:v", str(thumbnail_quality),
                "-update", "1",
                output_thumbnail_path,
            ])
        if output_audio_path:
            cmd.extend([
                "-map", audio_map_required,
                "-t", str(duration),
                "-vn",
                "-acodec", "pcm_s16le",
                "-ar", str(audio_sample_rate),
                "-ac", "1",
                output_audio_path,
            ])
        return cmd

    @classmethod
    def _build_clip_bundle_cmd(
        cls,
        video_path: str,
        start_time: float,
        duration: float,
        output_video_path: str,
        encoder: VideoEncoderSpec,
        *,
        output_thumbnail_path: Optional[str] = None,
        output_audio_path: Optional[str] = None,
        thumbnail_quality: int = 2,
        audio_sample_rate: int = 16000,
    ) -> List[str]:
        cmd = [
            "-y",
            "-accurate_seek",
            "-ss", str(start_time),
            "-i", video_path,
        ]
        return cls._append_clip_bundle_outputs(
            cmd,
            duration=duration,
            output_video_path=output_video_path,
            encoder=encoder,
            output_thumbnail_path=output_thumbnail_path,
            output_audio_path=output_audio_path,
            thumbnail_quality=thumbnail_quality,
            audio_sample_rate=audio_sample_rate,
        )

    @classmethod
    def _build_stream_clip_bundle_cmd(
        cls,
        video_url: str,
        start_time: float,
        duration: float,
        output_video_path: str,
        encoder: VideoEncoderSpec,
        *,
        audio_url: Optional[str] = None,
        video_headers: Optional[Dict[str, str]] = None,
        audio_headers: Optional[Dict[str, str]] = None,
        output_thumbnail_path: Optional[str] = None,
        output_audio_path: Optional[str] = None,
        thumbnail_quality: int = 2,
        audio_sample_rate: int = 16000,
    ) -> List[str]:
        cmd: List[str] = ["-y"]

        def _append_http_input(url: str, headers: Optional[Dict[str, str]]) -> None:
            cmd.extend([
                "-rw_timeout", "15000000",
                "-short_seek_size", _HTTP_SHORT_SEEK_SIZE_BYTES,
                "-reconnect", "1",
                "-reconnect_streamed", "1",
                "-reconnect_delay_max", "5",
            ])
            formatted_headers = _format_ffmpeg_headers(headers)
            if formatted_headers:
                cmd.extend(["-headers", formatted_headers])
            cmd.extend([
                "-accurate_seek",
                "-ss", str(start_time),
                "-i", url,
            ])

        _append_http_input(video_url, video_headers)
        if audio_url:
            _append_http_input(audio_url, audio_headers)
            audio_map_optional = "1:a:0"
            audio_map_required = "1:a:0"
        else:
            audio_map_optional = "0:a?"
            audio_map_required = "0:a:0"

        return cls._append_clip_bundle_outputs(
            cmd,
            duration=duration,
            output_video_path=output_video_path,
            encoder=encoder,
            audio_map_optional=audio_map_optional,
            audio_map_required=audio_map_required,
            output_thumbnail_path=output_thumbnail_path,
            output_audio_path=output_audio_path,
            thumbnail_quality=thumbnail_quality,
            audio_sample_rate=audio_sample_rate,
        )

    def _run_clip_extraction_retries(
        self,
        build_cmd: Callable[[VideoEncoderSpec, Optional[str], Optional[str]], List[str]],
        output_video_path: str,
        output_thumbnail_path: Optional[str],
        output_audio_path: Optional[str],
        *,
        initial_audio_url: Optional[str] = None,
        duration: float = 0.0,
        progress_callback: Optional[Callable[[float], None]] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> ClipExtractionResult:
        for target in (output_video_path, output_thumbnail_path, output_audio_path):
            if target:
                os.makedirs(os.path.dirname(os.path.abspath(target)), exist_ok=True)

        active_encoder = self._resolve_video_encoder()
        active_audio_path = output_audio_path
        active_audio_url = initial_audio_url

        for _ in range(3):
            cmd = build_cmd(active_encoder, active_audio_path, active_audio_url)
            try:
                self.adapter.run_ffmpeg_with_progress(
                    cmd,
                    duration=duration,
                    progress_callback=progress_callback,
                    cancel_event=cancel_event,
                )
                break
            except RuntimeError as err:
                self._cleanup_partial_outputs([
                    output_video_path,
                    output_thumbnail_path,
                    active_audio_path,
                ])
                if cancel_event is not None and cancel_event.is_set():
                    raise
                if (
                    initial_audio_url is None
                    and _is_missing_audio_stream_error(str(err))
                    and active_audio_path is not None
                ):
                    print(f"[media_transcoder] Source has no audio stream; retrying clip extraction without audio: {err}")
                    active_audio_path = None
                    active_audio_url = None
                    continue
                if active_encoder.is_hardware:
                    print(f"[media_transcoder] Hardware encoder '{active_encoder.codec}' failed; falling back to libx264: {err}")
                    active_encoder = SOFTWARE_H264_ENCODER
                    continue
                raise

        self.invalidate_probe_cache(output_video_path)
        return ClipExtractionResult(
            video_path=output_video_path,
            thumbnail_path=(
                output_thumbnail_path
                if (output_thumbnail_path and os.path.exists(output_thumbnail_path))
                else None
            ),
            audio_path=(
                active_audio_path
                if (active_audio_path and os.path.exists(active_audio_path))
                else None
            ),
            encoder=active_encoder.codec,
        )

    def extract_clip_bundle(
        self,
        video_path: str,
        start_time: float,
        end_time: float,
        output_video_path: str,
        *,
        output_thumbnail_path: Optional[str] = None,
        output_audio_path: Optional[str] = None,
        thumbnail_quality: int = 2,
        audio_sample_rate: int = 16000,
    ) -> ClipExtractionResult:
        """
        Extracts a clip video plus optional frame-0 thumbnail and transcription WAV
        in a single FFmpeg pass, with one-shot hardware-to-software and silent-video fallbacks.
        """
        if not video_path or not os.path.exists(video_path):
            raise FileNotFoundError(f"Source video not found: {video_path}")
        if start_time < 0 or end_time <= start_time:
            raise ValueError(f"Invalid clip boundaries: start={start_time}, end={end_time}")

        duration = round(end_time - start_time, 2)
        return self._run_clip_extraction_retries(
            lambda enc, aud_path, _aud_url: self._build_clip_bundle_cmd(
                video_path,
                start_time,
                duration,
                output_video_path,
                enc,
                output_thumbnail_path=output_thumbnail_path,
                output_audio_path=aud_path,
                thumbnail_quality=thumbnail_quality,
                audio_sample_rate=audio_sample_rate,
            ),
            output_video_path,
            output_thumbnail_path,
            output_audio_path,
            duration=duration,
        )

    def extract_clip_bundle_from_streams(
        self,
        video_url: str,
        start_time: float,
        end_time: float,
        output_video_path: str,
        *,
        audio_url: Optional[str] = None,
        video_headers: Optional[Dict[str, str]] = None,
        audio_headers: Optional[Dict[str, str]] = None,
        output_thumbnail_path: Optional[str] = None,
        output_audio_path: Optional[str] = None,
        thumbnail_quality: int = 2,
        audio_sample_rate: int = 16000,
        progress_callback: Optional[Callable[[float], None]] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> ClipExtractionResult:
        """
        Extracts a [start_time, end_time] clip directly from remote HTTP(S) DASH or
        muxed streams in one FFmpeg pass without downloading the full source file.
        """
        if not _is_valid_http_url(video_url):
            raise ValueError(f"Invalid stream video URL: {video_url!r}")
        if audio_url is not None and not _is_valid_http_url(audio_url):
            raise ValueError(f"Invalid stream audio URL: {audio_url!r}")
        if start_time < 0 or end_time <= start_time:
            raise ValueError(f"Invalid clip boundaries: start={start_time}, end={end_time}")
        if cancel_event is not None and cancel_event.is_set():
            raise RuntimeError("FFmpeg cancelled")

        duration = round(end_time - start_time, 2)
        return self._run_clip_extraction_retries(
            lambda enc, aud_path, aud_url: self._build_stream_clip_bundle_cmd(
                video_url,
                start_time,
                duration,
                output_video_path,
                enc,
                audio_url=aud_url,
                video_headers=video_headers,
                audio_headers=audio_headers,
                output_thumbnail_path=output_thumbnail_path,
                output_audio_path=aud_path,
                thumbnail_quality=thumbnail_quality,
                audio_sample_rate=audio_sample_rate,
            ),
            output_video_path,
            output_thumbnail_path,
            output_audio_path,
            initial_audio_url=audio_url,
            duration=duration,
            progress_callback=progress_callback,
            cancel_event=cancel_event,
        )

    def slice_video(
        self,
        video_path: str,
        start_time: float,
        end_time: float,
        output_path: str
    ) -> bool:
        """
        Accurately cuts video interval [start_time, end_time] using two-pass seek
        and hardware-guided H.264 re-encoding with software fallback.
        """
        result = self.extract_clip_bundle(video_path, start_time, end_time, output_path)
        return os.path.exists(result.video_path)

    def extract_audio(
        self,
        video_path: str,
        output_wav_path: str,
        sample_rate: int = 16000,
        *,
        overwrite: bool = False,
    ) -> str:
        """
        Extracts high-stability mono PCM WAV audio from video required for speech transcription.
        """
        if not video_path or not os.path.exists(video_path):
            raise FileNotFoundError(f"Video file not found at: {video_path}")

        if not overwrite and os.path.exists(output_wav_path):
            return output_wav_path

        os.makedirs(os.path.dirname(os.path.abspath(output_wav_path)), exist_ok=True)
        self.run_ffmpeg([
            "-i", video_path,
            "-vn",
            "-acodec", "pcm_s16le",
            "-ar", str(sample_rate),
            "-ac", "1",
            "-y", output_wav_path
        ])
        return output_wav_path

    def extract_audio_snippet_bytes(
        self,
        media_path: str,
        start_time: float,
        duration: float = 5.0,
        *,
        sample_rate: int = 8000,
        max_bytes: int = 256 * 1024,
    ) -> Optional[bytes]:
        """Extract a bounded mono PCM WAV snippet around start_time and return raw bytes."""
        if not isinstance(media_path, str) or not media_path or not os.path.isfile(media_path):
            return None
        if isinstance(start_time, bool) or not isinstance(start_time, (int, float)) or not math.isfinite(start_time):
            return None
        if isinstance(duration, bool) or not isinstance(duration, (int, float)) or not math.isfinite(duration) or duration <= 0.0:
            return None
        if sample_rate <= 0 or max_bytes <= 0:
            return None

        safe_start = max(0.0, float(start_time))
        safe_dur = max(0.5, min(12.0, float(duration)))
        try:
            with tempfile.TemporaryDirectory(prefix="yonru_audio_peek_") as tmpdir:
                out_wav = os.path.join(tmpdir, "snippet.wav")
                self.run_ffmpeg([
                    "-y",
                    "-nostdin",
                    "-ss", f"{safe_start:.3f}",
                    "-i", media_path,
                    "-t", f"{safe_dur:.3f}",
                    "-vn",
                    "-acodec", "pcm_s16le",
                    "-ar", str(int(sample_rate)),
                    "-ac", "1",
                    out_wav,
                ])
                if not os.path.isfile(out_wav):
                    return None
                with open(out_wav, "rb") as f:
                    data = f.read()
                if 0 < len(data) <= max_bytes:
                    return data
                return None
        except Exception:
            return None

    @staticmethod
    def _decode_data_audio_uri_to_temp(data_uri: str) -> Optional[str]:
        parsed = parse_data_audio_uri(data_uri)
        if parsed is None:
            return None
        raw_bytes, ext = parsed
        fd, temp_path = tempfile.mkstemp(prefix="yonru_bleep_", suffix=ext)
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(raw_bytes)
            return temp_path
        except Exception:
            try:
                os.remove(temp_path)
            except OSError:
                pass
            return None

    def render_censored_audio_track(
        self,
        video_path: str,
        output_wav_path: str,
        *,
        total_duration_sec: float,
        fps: float = 30.0,
        base_volume: float = 1.0,
        censored_segments: Sequence[Dict[str, Any]],
        timeline_video_items: Optional[Sequence[Dict[str, Any]]] = None,
        bleep_path: Optional[str] = None,
        bleep_data_uri: Optional[str] = None,
        has_source_audio: Optional[bool] = None,
        video_track_muted: bool = False,
    ) -> CensoredAudioMixResult:
        """
        Render MainVideo audio + 15ms censorship envelopes + looped bleeps into one
        48kHz stereo PCM WAV file in a single FFmpeg invocation, retrying once without
        source audio when needed and falling back safely on unrecoverable errors.
        """
        if not normalize_censored_segments(censored_segments):
            return CensoredAudioMixResult(mode="fallback", reason="no active censored segments")

        temp_bleep_path: Optional[str] = None
        script_path: Optional[str] = None
        effective_bleep_path = bleep_path

        try:
            if not effective_bleep_path and bleep_data_uri:
                temp_bleep_path = self._decode_data_audio_uri_to_temp(bleep_data_uri)
                if temp_bleep_path is None:
                    print("[media_transcoder] Warning: Could not decode bleep data URI; proceeding without custom bleep.")
                else:
                    effective_bleep_path = temp_bleep_path

            source_has_audio = (
                bool(has_source_audio)
                if has_source_audio is not None
                else self.probe_video(video_path).has_audio
            )

            for _ in range(2):
                plan = build_censored_audio_mix_plan(
                    video_path=video_path,
                    total_duration_sec=total_duration_sec,
                    fps=fps,
                    base_volume=base_volume,
                    censored_segments=censored_segments,
                    timeline_video_items=timeline_video_items,
                    bleep_path=effective_bleep_path,
                    has_source_audio=source_has_audio,
                    video_track_muted=video_track_muted,
                )
                if plan.mode == "silent":
                    return CensoredAudioMixResult(mode="silent")

                os.makedirs(os.path.dirname(os.path.abspath(output_wav_path)), exist_ok=True)
                fd, script_path = tempfile.mkstemp(prefix="yonru_censor_", suffix=".ffscript")
                try:
                    with os.fdopen(fd, "w", encoding="utf-8") as sf:
                        sf.write(plan.filter_script)
                    cmd = [
                        "-y",
                        "-nostdin",
                        *plan.input_args,
                        "-filter_complex_script",
                        script_path,
                        "-map",
                        plan.output_map,
                        "-vn",
                        "-c:a",
                        "pcm_s16le",
                        "-ar",
                        str(PREMIX_SAMPLE_RATE),
                        "-ac",
                        "2",
                        output_wav_path,
                    ]
                    self.run_ffmpeg(cmd)
                    if os.path.isfile(output_wav_path):
                        return CensoredAudioMixResult(mode="premixed", output_path=output_wav_path)
                    return CensoredAudioMixResult(mode="fallback", reason="pre-mixed audio output missing")
                except RuntimeError as err:
                    self._cleanup_partial_outputs([output_wav_path])
                    if source_has_audio and _is_missing_audio_stream_error(str(err)):
                        print(f"[media_transcoder] Source lacks audio stream during pre-mix; retrying over silence: {err}")
                        source_has_audio = False
                        continue
                    print(f"[media_transcoder] Censored audio pre-mix failed; falling back to Remotion audio path: {err}")
                    return CensoredAudioMixResult(mode="fallback", reason=str(err))
                finally:
                    if script_path and os.path.lexists(script_path):
                        try:
                            os.remove(script_path)
                        except OSError:
                            pass
                        script_path = None

            return CensoredAudioMixResult(mode="fallback", reason="pre-mix retry exhausted")
        except Exception as exc:
            self._cleanup_partial_outputs([output_wav_path])
            print(f"[media_transcoder] Unexpected error during censored audio pre-mix; falling back: {exc}")
            return CensoredAudioMixResult(mode="fallback", reason=str(exc))
        finally:
            if temp_bleep_path and os.path.lexists(temp_bleep_path):
                try:
                    os.remove(temp_bleep_path)
                except OSError:
                    pass
