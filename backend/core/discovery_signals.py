from __future__ import annotations

import math
import statistics
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple

from core.content_modes import DEFAULT_CONTENT_MODE, normalize_content_mode

CANONICAL_SIGNAL_BADGES: Tuple[str, ...] = ("audio_peak", "most_replayed", "chapter")
VALID_PEAK_KINDS: frozenset[str] = frozenset(
    {"silence_to_spike", "sudden_spike", "sustained_peak"}
)
LONG_VOD_WINDOW_THRESHOLD_SECONDS: float = 90.0 * 60.0
LONG_VOD_WINDOW_DURATION_SECONDS: float = 50.0 * 60.0
LONG_VOD_WINDOW_OVERLAP_SECONDS: float = 5.0 * 60.0
SEAM_INTERIOR_MARGIN_CAP_SECONDS: float = 300.0


def compute_window_seam_margin(
    span_start: float,
    span_end: float,
    win_start: float,
    win_end: float,
    *,
    total_duration: Optional[float] = None,
) -> float:
    """Return distance (capped at SEAM_INTERIOR_MARGIN_CAP_SECONDS) from nearest internal window seam."""
    left_margin = (
        SEAM_INTERIOR_MARGIN_CAP_SECONDS
        if win_start <= 0.0
        else min(SEAM_INTERIOR_MARGIN_CAP_SECONDS, max(0.0, span_start - win_start))
    )
    right_margin = (
        SEAM_INTERIOR_MARGIN_CAP_SECONDS
        if (total_duration is not None and win_end >= total_duration - 1e-3)
        else min(SEAM_INTERIOR_MARGIN_CAP_SECONDS, max(0.0, win_end - span_end))
    )
    return min(left_margin, right_margin)


@dataclass(frozen=True)
class FusedGamingTimeline:
    entries: List[Dict[str, Any]]
    timeline_text: str
    signal_summary: str
    has_transcript: bool
    effective_duration: Optional[float]
    chapters: List[Dict[str, Any]] = field(default_factory=list)


@dataclass(frozen=True)
class GamingScanWindow:
    index: int
    total: int
    start: float
    end: float
    entries: List[Dict[str, Any]]
    entry_global_indices: Tuple[int, ...]
    timeline_text: str


def _finite_float(value: Any) -> Optional[float]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    parsed = float(value)
    return parsed if math.isfinite(parsed) else None


def _clamp_unit(value: Any) -> float:
    parsed = _finite_float(value)
    if parsed is None:
        return 0.0
    return max(0.0, min(1.0, parsed))


def normalize_heatmap(raw_heatmap: Any) -> List[Dict[str, Any]]:
    """Normalize YouTube Most Replayed heatmap buckets into sorted [0..1] intervals."""
    if not isinstance(raw_heatmap, list):
        return []

    parsed: List[Tuple[float, float, float]] = []
    for item in raw_heatmap:
        if not isinstance(item, dict):
            continue
        start = _finite_float(
            item.get("start_time") if "start_time" in item else item.get("start")
        )
        end = _finite_float(
            item.get("end_time") if "end_time" in item else item.get("end")
        )
        raw_val = (
            item.get("value")
            if "value" in item
            else item.get("score")
            if "score" in item
            else item.get("intensity")
        )
        val = _finite_float(raw_val)
        if start is None or end is None or val is None:
            continue
        if start < 0.0 or end <= start:
            continue
        parsed.append((start, end, max(0.0, val)))

    if not parsed:
        return []

    max_val = max(entry[2] for entry in parsed)
    scale = max_val if max_val > 1.0 else 1.0
    normalized = [
        {
            "start_time": round(start, 3),
            "end_time": round(end, 3),
            "value": round(max(0.0, min(1.0, val / scale)), 4),
        }
        for start, end, val in parsed
    ]
    normalized.sort(key=lambda entry: (entry["start_time"], entry["end_time"]))
    return normalized


def normalize_chapters(raw_chapters: Any) -> List[Dict[str, Any]]:
    """Normalize YouTube chapter entries into sorted intervals with non-empty titles."""
    if not isinstance(raw_chapters, list):
        return []

    prelim: List[Tuple[float, Optional[float], str]] = []
    for item in raw_chapters:
        if not isinstance(item, dict):
            continue
        raw_title = item.get("title")
        if not isinstance(raw_title, str):
            continue
        title = " ".join(raw_title.split())
        if not title:
            continue
        start = _finite_float(
            item.get("start_time") if "start_time" in item else item.get("start")
        )
        if start is None or start < 0.0:
            continue
        raw_end = item.get("end_time") if "end_time" in item else item.get("end")
        end = _finite_float(raw_end)
        if end is not None and end < start:
            continue
        prelim.append((start, end, title))

    if not prelim:
        return []

    prelim.sort(key=lambda entry: entry[0])
    normalized: List[Dict[str, Any]] = []
    for idx, (start, end, title) in enumerate(prelim):
        if end is None:
            if idx + 1 < len(prelim) and prelim[idx + 1][0] >= start:
                resolved_end = prelim[idx + 1][0]
            else:
                resolved_end = start
        else:
            resolved_end = max(start, end)
        normalized.append(
            {
                "start_time": round(start, 3),
                "end_time": round(resolved_end, 3),
                "title": title,
            }
        )
    return normalized


def normalize_audio_peaks(raw_peaks: Any) -> List[Dict[str, Any]]:
    """Normalize compact acoustic peak descriptors into sorted [0..1] scored entries."""
    if not isinstance(raw_peaks, list):
        return []

    normalized: List[Dict[str, Any]] = []
    for item in raw_peaks:
        if not isinstance(item, dict):
            continue
        peak_time = _finite_float(item.get("time"))
        start = _finite_float(item.get("start"))
        end = _finite_float(item.get("end"))

        if peak_time is None:
            if start is not None and end is not None and end >= start >= 0.0:
                peak_time = (start + end) * 0.5
            elif start is not None and start >= 0.0:
                peak_time = start
            else:
                continue
        if peak_time < 0.0:
            continue

        resolved_start = peak_time if start is None else start
        resolved_end = peak_time if end is None else end
        if resolved_start < 0.0 or resolved_end < resolved_start:
            continue

        raw_kind = item.get("kind")
        kind = (
            raw_kind.strip().lower()
            if isinstance(raw_kind, str) and raw_kind.strip().lower() in VALID_PEAK_KINDS
            else "sustained_peak"
        )
        normalized.append(
            {
                "time": round(peak_time, 3),
                "start": round(resolved_start, 3),
                "end": round(resolved_end, 3),
                "score": round(_clamp_unit(item.get("score")), 4),
                "energy": round(_clamp_unit(item.get("energy")), 4),
                "onset": round(_clamp_unit(item.get("onset")), 4),
                "silence_to_spike": round(_clamp_unit(item.get("silence_to_spike")), 4),
                "kind": kind,
            }
        )

    normalized.sort(key=lambda entry: (entry["start"], entry["time"]))
    return normalized


def normalize_signal_badges(raw_badges: Any) -> List[str]:
    """Deduplicate and normalize signal badge slugs while preserving order."""
    if not isinstance(raw_badges, list):
        return []

    seen: set[str] = set()
    result: List[str] = []
    for raw in raw_badges:
        if not isinstance(raw, str):
            continue
        slug = "_".join(raw.strip().lower().split())
        if not slug or slug in seen:
            continue
        seen.add(slug)
        result.append(slug)
    return result


def normalize_discovery_signals(
    raw: Any,
    *,
    default_content_mode: str = DEFAULT_CONTENT_MODE,
) -> Dict[str, Any]:
    """Normalize persisted or transient discovery signal payloads."""
    source = raw if isinstance(raw, dict) else {}
    return {
        "schema_version": 1,
        "content_mode": normalize_content_mode(
            source.get("content_mode") or default_content_mode
        ),
        "heatmap": normalize_heatmap(source.get("heatmap")),
        "chapters": normalize_chapters(source.get("chapters")),
        "audio_peaks": normalize_audio_peaks(source.get("audio_peaks")),
        "audio_analyzed": bool(source.get("audio_analyzed", False)),
        "transcript_checked": bool(source.get("transcript_checked", False)),
    }


def extract_heatmap_hotspots(
    heatmap: Sequence[Dict[str, Any]],
    *,
    min_value: float = 0.60,
    max_hotspots: int = 30,
) -> List[Dict[str, Any]]:
    """Merge contiguous high-value Most Replayed buckets into top chronological hotspots."""
    normalized = normalize_heatmap(list(heatmap))
    if not normalized or max_hotspots <= 0:
        return []

    values = [entry["value"] for entry in normalized]
    if len(values) >= 4:
        median_val = float(statistics.median(values))
        effective_threshold = max(float(min_value), median_val + 0.20)
    else:
        effective_threshold = float(min_value)

    runs: List[List[Dict[str, Any]]] = []
    for entry in normalized:
        if entry["value"] < effective_threshold:
            continue
        if runs and entry["start_time"] <= runs[-1][-1]["end_time"] + 1.0:
            runs[-1].append(entry)
        else:
            runs.append([entry])

    hotspots: List[Dict[str, Any]] = []
    for run in runs:
        peak_bucket = max(run, key=lambda bucket: bucket["value"])
        hotspots.append(
            {
                "start": round(run[0]["start_time"], 3),
                "end": round(run[-1]["end_time"], 3),
                "peak_time": round(
                    (peak_bucket["start_time"] + peak_bucket["end_time"]) * 0.5, 3
                ),
                "value": round(peak_bucket["value"], 4),
            }
        )

    hotspots.sort(key=lambda item: (-item["value"], item["start"]))
    selected = hotspots[:max_hotspots]
    selected.sort(key=lambda item: (item["start"], item["end"]))
    return selected


def _best_overlapping(
    items: Sequence[Dict[str, Any]],
    start: float,
    end: float,
    *,
    score_key: str,
    pad: float = 1.0,
) -> Optional[Dict[str, Any]]:
    overlapping = [
        item
        for item in items
        if item["end"] >= (start - pad) and item["start"] <= (end + pad)
    ]
    if not overlapping:
        return None
    return max(overlapping, key=lambda item: item[score_key])


def _clamp_window(
    apex: float,
    raw_start: float,
    raw_end: float,
    *,
    min_span: float,
    max_span: float,
    effective_duration: Optional[float],
) -> Tuple[float, float]:
    span_start = max(0.0, raw_start)
    span_end = max(span_start, raw_end)
    if effective_duration is not None and effective_duration > 0.0:
        span_end = min(effective_duration, span_end)
        span_start = min(span_start, span_end)

    target_min = (
        min(min_span, effective_duration)
        if effective_duration is not None and effective_duration > 0.0
        else min_span
    )
    if (span_end - span_start) < target_min:
        lead = target_min * 0.60
        tail = target_min * 0.40
        span_start = max(0.0, apex - lead)
        span_end = span_start + target_min
        if effective_duration is not None and effective_duration > 0.0:
            if span_end > effective_duration:
                span_end = effective_duration
                span_start = max(0.0, span_end - target_min)
        elif (span_end - span_start) < target_min:
            span_end = span_start + target_min
        if apex < span_start:
            span_start = max(0.0, apex)
            span_end = span_start + target_min
        elif apex > span_end:
            span_end = apex + tail
            if effective_duration is not None and effective_duration > 0.0:
                span_end = min(effective_duration, span_end)
            span_start = max(0.0, span_end - target_min)

    if (span_end - span_start) > max_span:
        lead = max_span * 0.60
        span_start = max(0.0, apex - lead)
        span_end = span_start + max_span
        if effective_duration is not None and effective_duration > 0.0:
            if span_end > effective_duration:
                span_end = effective_duration
                span_start = max(0.0, span_end - max_span)

    return (round(span_start, 2), round(span_end, 2))


def build_fused_gaming_timeline(
    grouped_segments: Sequence[Dict[str, Any]],
    discovery_signals: Optional[Dict[str, Any]],
    *,
    video_duration: Optional[float] = None,
    min_duration: int = 15,
    max_duration: int = 60,
) -> FusedGamingTimeline:
    """Fuse speech segments, audio peaks, heatmap hotspots, and chapters chronologically."""
    signals = normalize_discovery_signals(discovery_signals, default_content_mode="gaming")
    heatmap = signals["heatmap"]
    chapters = signals["chapters"]
    audio_peaks = signals["audio_peaks"]
    hotspots = extract_heatmap_hotspots(heatmap)

    speech_spans: List[Dict[str, Any]] = []
    for seg in grouped_segments:
        if not isinstance(seg, dict):
            continue
        start = _finite_float(seg.get("start"))
        dur = _finite_float(seg.get("duration"))
        text = str(seg.get("text", "")).strip()
        if start is None or start < 0.0 or not text:
            continue
        safe_dur = max(0.0, dur if dur is not None else 0.0)
        end = start + safe_dur
        speech_spans.append(
            {
                "kind": "speech",
                "start": round(start, 2),
                "end": round(end, 2),
                "duration": round(safe_dur, 2),
                "text": text,
                "audio_peak": _best_overlapping(audio_peaks, start, end, score_key="score"),
                "heatmap_hotspot": _best_overlapping(hotspots, start, end, score_key="value"),
            }
        )

    effective_duration = _finite_float(video_duration)
    if effective_duration is None or effective_duration <= 0.0:
        candidates: List[float] = []
        candidates.extend(entry["end"] for entry in speech_spans)
        candidates.extend(bucket["end_time"] for bucket in heatmap)
        candidates.extend(chap["end_time"] for chap in chapters)
        candidates.extend(peak["end"] for peak in audio_peaks)
        max_end = max(candidates) if candidates else 0.0
        effective_duration = round(max_end, 3) if max_end > 0.0 else None

    if chapters:
        resolved_chapters: List[Dict[str, Any]] = []
        for idx, chap in enumerate(chapters):
            c_start = chap["start_time"]
            c_end = chap["end_time"]
            if c_end <= c_start:
                if idx + 1 < len(chapters) and chapters[idx + 1]["start_time"] > c_start:
                    c_end = chapters[idx + 1]["start_time"]
                elif effective_duration is not None and effective_duration > c_start:
                    c_end = effective_duration
            resolved_chapters.append(
                {
                    "start_time": c_start,
                    "end_time": round(c_end, 3),
                    "title": chap["title"],
                }
            )
        chapters = resolved_chapters

    def _covered_by_speech(start: float, end: float) -> bool:
        return any(
            sp["end"] >= (start - 1.5) and sp["start"] <= (end + 1.5)
            for sp in speech_spans
        )

    uncovered_items: List[Dict[str, Any]] = []
    for peak in audio_peaks:
        if not _covered_by_speech(peak["start"], peak["end"]):
            uncovered_items.append(
                {
                    "start": peak["start"],
                    "end": peak["end"],
                    "apex": peak["time"],
                    "peak": peak,
                    "hotspot": None,
                }
            )
    for hotspot in hotspots:
        if not _covered_by_speech(hotspot["start"], hotspot["end"]):
            uncovered_items.append(
                {
                    "start": hotspot["start"],
                    "end": hotspot["end"],
                    "apex": hotspot["peak_time"],
                    "peak": None,
                    "hotspot": hotspot,
                }
            )

    uncovered_items.sort(key=lambda item: (item["start"], item["end"]))
    clusters: List[List[Dict[str, Any]]] = []
    for item in uncovered_items:
        if clusters and item["start"] <= max(x["end"] for x in clusters[-1]) + 3.0:
            clusters[-1].append(item)
        else:
            clusters.append([item])

    min_span = max(1.0, float(min_duration))
    max_span = max(min_span, float(max_duration))
    non_speech_entries: List[Dict[str, Any]] = []
    for cluster in clusters:
        c_start = min(item["start"] for item in cluster)
        c_end = max(item["end"] for item in cluster)
        cluster_peaks = [item["peak"] for item in cluster if item["peak"] is not None]
        cluster_hotspots = [
            item["hotspot"] for item in cluster if item["hotspot"] is not None
        ]
        best_peak = (
            max(cluster_peaks, key=lambda p: p["score"]) if cluster_peaks else None
        )
        best_hotspot = (
            max(cluster_hotspots, key=lambda h: h["value"])
            if cluster_hotspots
            else None
        )
        if best_peak is not None:
            apex = best_peak["time"]
        elif best_hotspot is not None:
            apex = best_hotspot["peak_time"]
        else:
            apex = (c_start + c_end) * 0.5

        w_start, w_end = _clamp_window(
            apex,
            c_start,
            c_end,
            min_span=min_span,
            max_span=max_span,
            effective_duration=effective_duration,
        )
        non_speech_entries.append(
            {
                "kind": "signal",
                "start": w_start,
                "end": w_end,
                "duration": round(max(0.0, w_end - w_start), 2),
                "text": "",
                "audio_peak": best_peak,
                "heatmap_hotspot": best_hotspot,
            }
        )

    entries: List[Dict[str, Any]] = [*speech_spans, *non_speech_entries]
    if not entries and chapters:
        for chap in chapters:
            c_start = chap["start_time"]
            c_end = chap["end_time"] if chap["end_time"] > c_start else c_start + min_span
            w_start, w_end = _clamp_window(
                c_start + min(min_span * 0.5, max(0.0, (c_end - c_start) * 0.5)),
                c_start,
                c_end,
                min_span=min_span,
                max_span=max_span,
                effective_duration=effective_duration,
            )
            entries.append(
                {
                    "kind": "chapter",
                    "start": w_start,
                    "end": w_end,
                    "duration": round(max(0.0, w_end - w_start), 2),
                    "text": "",
                    "chapter_title": chap["title"],
                    "audio_peak": None,
                    "heatmap_hotspot": None,
                }
            )

    entries.sort(key=lambda entry: (entry["start"], entry["end"]))

    timeline_text = _format_fused_timeline_text(entries, chapters)
    summary_parts = [
        f"Speech captions: {len(speech_spans)} segments"
        if speech_spans
        else "Speech captions: none (captionless video)",
        f"Audio peaks: {len(audio_peaks)}",
        f"Most Replayed hotspots: {len(hotspots)}",
        f"Chapters: {len(chapters)}",
    ]
    return FusedGamingTimeline(
        entries=entries,
        timeline_text=timeline_text,
        signal_summary="; ".join(summary_parts),
        has_transcript=bool(speech_spans),
        effective_duration=effective_duration,
        chapters=chapters,
    )


def _format_fused_timeline_text(
    entries: Sequence[Dict[str, Any]],
    chapters: Sequence[Dict[str, Any]],
) -> str:
    lines: List[str] = []
    chapter_idx = 0
    for idx, entry in enumerate(entries):
        while (
            chapter_idx < len(chapters)
            and chapters[chapter_idx]["start_time"] <= entry["start"]
        ):
            chap = chapters[chapter_idx]
            lines.append(
                f"--- CHAPTER [{chap['start_time']:.2f}s-{chap['end_time']:.2f}s]: {chap['title']} ---"
            )
            chapter_idx += 1

        tags: List[str] = []
        if entry["kind"] == "speech":
            tags.append("SPEECH")
        peak = entry.get("audio_peak")
        if isinstance(peak, dict):
            tags.append(
                f"AUDIO_PEAK {peak['score']:.2f} ({peak['kind']}, "
                f"energy={peak['energy']:.2f}, onset={peak['onset']:.2f}, "
                f"spike={peak['silence_to_spike']:.2f})"
            )
        hotspot = entry.get("heatmap_hotspot")
        if isinstance(hotspot, dict):
            tags.append(f"MOST_REPLAYED {hotspot['value']:.2f}")

        tag_prefix = f"[{' | '.join(tags)}] " if tags else ""
        if entry["kind"] == "speech":
            lines.append(
                f"[#{idx} | {entry['start']:.2f}s-{entry['end']:.2f}s] {tag_prefix}{entry['text']}"
            )
        elif entry["kind"] == "chapter":
            lines.append(
                f"[#{idx} | {entry['start']:.2f}s-{entry['end']:.2f}s] [CHAPTER] {entry.get('chapter_title', '')} (no captions)"
            )
        else:
            desc_parts: List[str] = []
            if isinstance(peak, dict):
                desc_parts.append(f"{peak['kind'].replace('_', ' ')} peak")
            if isinstance(hotspot, dict):
                desc_parts.append("Most Replayed spike")
            description = " + ".join(desc_parts) if desc_parts else "Non-speech highlight"
            lines.append(
                f"[#{idx} | {entry['start']:.2f}s-{entry['end']:.2f}s] {tag_prefix}{description} (no captions)"
            )

    while chapter_idx < len(chapters):
        chap = chapters[chapter_idx]
        lines.append(
            f"--- CHAPTER [{chap['start_time']:.2f}s-{chap['end_time']:.2f}s]: {chap['title']} ---"
        )
        chapter_idx += 1

    return ("\n".join(lines) + "\n") if lines else ""


def partition_fused_gaming_timeline(
    fused: FusedGamingTimeline,
    *,
    video_duration: Optional[float] = None,
    max_hook_duration: float = 60.0,
    threshold_seconds: float = LONG_VOD_WINDOW_THRESHOLD_SECONDS,
    window_duration_seconds: float = LONG_VOD_WINDOW_DURATION_SECONDS,
    overlap_seconds: float = LONG_VOD_WINDOW_OVERLAP_SECONDS,
) -> List[GamingScanWindow]:
    """Return a single window for <=90m VODs or overlapping chronological windows for >90m VODs."""
    resolved_duration = _finite_float(video_duration)
    if resolved_duration is None or resolved_duration <= 0.0:
        resolved_duration = fused.effective_duration

    if resolved_duration is None or resolved_duration <= float(threshold_seconds):
        return [
            GamingScanWindow(
                index=1,
                total=1,
                start=0.0,
                end=round(resolved_duration, 3) if resolved_duration is not None else 0.0,
                entries=list(fused.entries),
                entry_global_indices=tuple(range(len(fused.entries))),
                timeline_text=fused.timeline_text,
            )
        ]

    win_len = max(60.0, float(window_duration_seconds))
    effective_overlap = min(
        win_len * 0.4,
        max(float(overlap_seconds), float(max_hook_duration) * 2.0),
    )
    step = max(60.0, win_len - effective_overlap)
    min_tail = max(effective_overlap * 2.0, 600.0)

    bounds: List[Tuple[float, float]] = []
    cursor = 0.0
    while cursor < resolved_duration:
        w_start = cursor
        w_end = min(resolved_duration, w_start + win_len)
        if 0.0 < (resolved_duration - w_end) < min_tail:
            w_end = resolved_duration
            bounds.append((round(w_start, 3), round(w_end, 3)))
            break
        bounds.append((round(w_start, 3), round(w_end, 3)))
        if w_end >= resolved_duration:
            break
        cursor += step

    total = len(bounds)
    windows: List[GamingScanWindow] = []
    for idx, (w_start, w_end) in enumerate(bounds, start=1):
        win_entries: List[Dict[str, Any]] = []
        global_indices: List[int] = []
        for g_idx, entry in enumerate(fused.entries):
            e_start = float(entry["start"])
            e_end = float(entry["end"])
            overlaps = (
                (e_end > w_start and e_start < w_end)
                if e_end > e_start
                else (w_start <= e_start <= w_end)
            )
            if overlaps:
                win_entries.append(entry)
                global_indices.append(g_idx)

        win_chapters = [
            chap
            for chap in fused.chapters
            if (
                (chap["end_time"] > w_start and chap["start_time"] < w_end)
                if chap["end_time"] > chap["start_time"]
                else (w_start <= chap["start_time"] <= w_end)
            )
        ]
        windows.append(
            GamingScanWindow(
                index=idx,
                total=total,
                start=w_start,
                end=w_end,
                entries=win_entries,
                entry_global_indices=tuple(global_indices),
                timeline_text=_format_fused_timeline_text(win_entries, win_chapters),
            )
        )
    return windows


def spans_exceed_overlap_ratio(
    start_a: float,
    end_a: float,
    start_b: float,
    end_b: float,
    *,
    max_overlap_ratio: float = 0.20,
) -> bool:
    """Return True when two valid [start, end] spans overlap by more than max_overlap_ratio of the shorter span."""
    if end_a <= start_a or end_b <= start_b:
        return False
    overlap = min(end_a, end_b) - max(start_a, start_b)
    if overlap <= 0.0:
        return False
    shorter = min(end_a - start_a, end_b - start_b)
    return shorter > 0.0 and (overlap / shorter) > max_overlap_ratio


def deduplicate_windowed_hooks(
    windowed_candidates: Sequence[Tuple[Dict[str, Any], float, float]],
    *,
    total_duration: Optional[float] = None,
    max_overlap_ratio: float = 0.20,
) -> List[Dict[str, Any]]:
    """Deterministically deduplicate overlapping hooks across scan window seams."""
    scored: List[Tuple[Tuple[Any, ...], Dict[str, Any], float, float]] = []
    for hook, raw_win_start, raw_win_end in windowed_candidates:
        h_start = _finite_float(hook.get("start"))
        h_end = _finite_float(hook.get("end"))
        if h_start is None or h_end is None or h_end <= h_start:
            continue
        dur = h_end - h_start
        win_start = float(raw_win_start)
        win_end = float(raw_win_end)
        seam_margin = compute_window_seam_margin(
            h_start,
            h_end,
            win_start,
            win_end,
            total_duration=total_duration,
        )
        score = int(round(_finite_float(hook.get("virality_score")) or 0.0))
        sort_key = (
            -score,
            -round(seam_margin, 2),
            -round(dur, 2),
            round(h_start, 2),
            round(h_end, 2),
            str(hook.get("theme", "")),
        )
        scored.append((sort_key, dict(hook), h_start, h_end))

    scored.sort(key=lambda item: item[0])

    kept: List[Tuple[Dict[str, Any], float, float]] = []
    for _, candidate, cand_start, cand_end in scored:
        is_duplicate = False
        for _, ex_start, ex_end in kept:
            if spans_exceed_overlap_ratio(
                cand_start,
                cand_end,
                ex_start,
                ex_end,
                max_overlap_ratio=max_overlap_ratio,
            ):
                is_duplicate = True
                break
        if not is_duplicate:
            kept.append((candidate, cand_start, cand_end))

    kept.sort(
        key=lambda item: (
            -int(round(_finite_float(item[0].get("virality_score")) or 0.0)),
            item[1],
            item[2],
        )
    )
    return [item[0] for item in kept]


def compute_signal_badges(
    start: float,
    end: float,
    discovery_signals: Optional[Dict[str, Any]],
) -> List[str]:
    """Compute canonical Discovery Signal badges overlapping [start, end]."""
    if not isinstance(discovery_signals, dict):
        return []
    signals = normalize_discovery_signals(discovery_signals, default_content_mode="gaming")
    badges: List[str] = []

    if any(
        peak["end"] >= (start - 1.0) and peak["start"] <= (end + 1.0)
        for peak in signals["audio_peaks"]
    ):
        badges.append("audio_peak")

    hotspots = extract_heatmap_hotspots(signals["heatmap"])
    if any(
        hotspot["end"] >= (start - 1.0) and hotspot["start"] <= (end + 1.0)
        for hotspot in hotspots
    ):
        badges.append("most_replayed")

    if any(
        (start - 3.0) <= chap["start_time"] <= end
        and (chap["start_time"] > 0.0 or start <= 3.0)
        for chap in signals["chapters"]
    ):
        badges.append("chapter")

    return [badge for badge in CANONICAL_SIGNAL_BADGES if badge in badges]
