from __future__ import annotations

import os
import re
import threading
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Sequence, Tuple

from core.discovery_signals import (
    FusedGamingTimeline,
    GamingScanWindow,
    compute_window_seam_margin,
)
from core.genai_client import GenAIContentPart
from core.gemini_errors import HookDiscoveryCancelledError
from core.media_transcoder import MediaTranscoder
from core.storyboard_extractor import StoryboardExtractor

MAX_MULTIMODAL_PEEKS_PER_SCAN = 18
HARD_MAX_MULTIMODAL_PEEKS_PER_SCAN = 20
SPARSE_CAPTION_MIN_WORDS = 6
SPARSE_CAPTION_NEIGHBORHOOD_SECONDS = 8.0
AUDIO_PEEK_DURATION_SECONDS = 5.0
AUDIO_PEEK_SAMPLE_RATE = 8000
MAX_AUDIO_PEEK_BYTES = 256 * 1024
MAX_IMAGE_PEEK_BYTES = 64 * 1024
MAX_MULTIMODAL_PAYLOAD_BYTES = 6 * 1024 * 1024

_RE_NON_SPEECH_TAG = re.compile(r"\[[^\]]*\]|\([^\)]*\)")


@dataclass(frozen=True)
class MultimodalPeekCandidate:
    global_entry_index: int
    start: float
    end: float
    apex: float
    salience: float
    audio_peak: Optional[Dict[str, Any]]
    heatmap_hotspot: Optional[Dict[str, Any]]
    nearby_word_count: int


@dataclass(frozen=True)
class WindowMultimodalPeeks:
    content_parts: List[GenAIContentPart]
    peek_count: int
    peeked_global_indices: Tuple[int, ...]


def _count_spoken_words(text: str) -> int:
    cleaned = _RE_NON_SPEECH_TAG.sub(" ", text)
    return sum(1 for tok in cleaned.split() if any(ch.isalnum() for ch in tok))


def _count_nearby_speech_words(
    grouped_speech_segments: Sequence[Dict[str, Any]],
    window_start: float,
    window_end: float,
) -> int:
    total = 0
    for seg in grouped_speech_segments:
        if not isinstance(seg, dict):
            continue
        raw_start = seg.get("start")
        if isinstance(raw_start, bool) or not isinstance(raw_start, (int, float)):
            continue
        seg_start = float(raw_start)
        raw_dur = seg.get("duration")
        seg_dur = (
            max(0.0, float(raw_dur))
            if not isinstance(raw_dur, bool) and isinstance(raw_dur, (int, float))
            else 0.0
        )
        seg_end = seg_start + seg_dur
        if seg_end < window_start or seg_start > window_end:
            continue
        text = str(seg.get("text", "")).strip()
        if text:
            total += _count_spoken_words(text)
    return total


def select_multimodal_peek_candidates(
    fused: FusedGamingTimeline,
    grouped_speech_segments: Sequence[Dict[str, Any]],
    *,
    max_peeks: int = MAX_MULTIMODAL_PEEKS_PER_SCAN,
    sparse_min_words: int = SPARSE_CAPTION_MIN_WORDS,
    neighborhood_seconds: float = SPARSE_CAPTION_NEIGHBORHOOD_SECONDS,
) -> List[MultimodalPeekCandidate]:
    """Select up to ~15-20 highest-salience spikes with missing or sparse captions."""
    cap = min(HARD_MAX_MULTIMODAL_PEEKS_PER_SCAN, max(0, int(max_peeks)))
    if cap == 0 or not fused.entries:
        return []

    candidates: List[MultimodalPeekCandidate] = []
    for global_idx, entry in enumerate(fused.entries):
        audio_peak = entry.get("audio_peak")
        heatmap_hotspot = entry.get("heatmap_hotspot")
        has_audio = isinstance(audio_peak, dict)
        has_heatmap = isinstance(heatmap_hotspot, dict)
        if not has_audio and not has_heatmap:
            continue

        start = float(entry.get("start", 0.0))
        end = max(start, float(entry.get("end", start)))
        if has_audio:
            apex = float(audio_peak.get("time", (start + end) * 0.5))
            a_score = float(audio_peak.get("score", 0.0))
        else:
            apex = float(heatmap_hotspot.get("peak_time", (start + end) * 0.5)) if has_heatmap else (start + end) * 0.5
            a_score = 0.0
        h_score = float(heatmap_hotspot.get("value", 0.0)) if has_heatmap else 0.0

        salience = max(a_score, h_score) + (0.15 * min(a_score, h_score))
        clamped_apex = max(0.0, apex)
        pad_start = max(0.0, clamped_apex - neighborhood_seconds)
        pad_end = clamped_apex + neighborhood_seconds
        word_count = _count_nearby_speech_words(grouped_speech_segments, pad_start, pad_end)
        if entry.get("kind") == "speech":
            own_text = str(entry.get("text", "")).strip()
            if own_text:
                word_count = max(word_count, _count_spoken_words(own_text))
        if word_count >= sparse_min_words:
            continue

        candidates.append(
            MultimodalPeekCandidate(
                global_entry_index=global_idx,
                start=round(start, 2),
                end=round(end, 2),
                apex=round(clamped_apex, 2),
                salience=round(salience, 6),
                audio_peak=audio_peak if has_audio else None,
                heatmap_hotspot=heatmap_hotspot if has_heatmap else None,
                nearby_word_count=word_count,
            )
        )

    candidates.sort(key=lambda c: (-c.salience, c.apex, c.global_entry_index))
    selected: List[MultimodalPeekCandidate] = []
    seen_spikes: set[Tuple[str, float]] = set()
    for cand in candidates:
        if cand.audio_peak is not None:
            spike_key = ("audio", round(float(cand.audio_peak.get("time", cand.apex)), 2))
        elif cand.heatmap_hotspot is not None:
            spike_key = (
                "heatmap",
                round(float(cand.heatmap_hotspot.get("peak_time", cand.apex)), 2),
            )
        else:
            spike_key = ("entry", cand.apex)
        if spike_key in seen_spikes:
            continue
        seen_spikes.add(spike_key)
        selected.append(cand)
        if len(selected) >= cap:
            break
    selected.sort(key=lambda c: (c.apex, c.global_entry_index))
    return selected


def assign_peeks_to_windows(
    candidates: Sequence[MultimodalPeekCandidate],
    windows: Sequence[GamingScanWindow],
    *,
    total_duration: Optional[float] = None,
) -> Dict[int, List[Tuple[int, MultimodalPeekCandidate]]]:
    """Assign each peek candidate to the single most-interior scan window with its local #ID."""
    assigned: Dict[int, List[Tuple[int, MultimodalPeekCandidate]]] = {
        win.index: [] for win in windows
    }
    if not candidates or not windows:
        return assigned

    for cand in candidates:
        best_win: Optional[GamingScanWindow] = None
        best_local_id: int = -1
        best_rank: Optional[Tuple[float, int]] = None
        for win in windows:
            if not win.entries:
                continue
            try:
                local_id = win.entry_global_indices.index(cand.global_entry_index)
            except ValueError:
                continue
            seam_margin = compute_window_seam_margin(
                cand.apex,
                cand.apex,
                win.start,
                win.end,
                total_duration=total_duration,
            )
            rank = (seam_margin, -win.index)
            if best_rank is None or rank > best_rank:
                best_rank = rank
                best_win = win
                best_local_id = local_id
        if best_win is not None:
            assigned[best_win.index].append((best_local_id, cand))

    for win_items in assigned.values():
        win_items.sort(key=lambda pair: (pair[1].apex, pair[0]))
    return assigned


class GamingMultimodalPeekBuilder:
    """Builds bounded inline audio + storyboard JPEG content parts for sparse-caption gaming spikes."""

    def __init__(
        self,
        transcoder: MediaTranscoder,
        storyboard_extractor: StoryboardExtractor,
        *,
        max_peeks: int = MAX_MULTIMODAL_PEEKS_PER_SCAN,
        audio_duration_seconds: float = AUDIO_PEEK_DURATION_SECONDS,
        sample_rate: int = AUDIO_PEEK_SAMPLE_RATE,
        max_audio_bytes: int = MAX_AUDIO_PEEK_BYTES,
        max_image_bytes: int = MAX_IMAGE_PEEK_BYTES,
        max_payload_bytes: int = MAX_MULTIMODAL_PAYLOAD_BYTES,
    ) -> None:
        self.transcoder = transcoder
        self.storyboard_extractor = storyboard_extractor
        self.max_peeks = min(HARD_MAX_MULTIMODAL_PEEKS_PER_SCAN, max(0, int(max_peeks)))
        self.audio_duration_seconds = audio_duration_seconds
        self.sample_rate = sample_rate
        self.max_audio_bytes = max_audio_bytes
        self.max_image_bytes = max_image_bytes
        self.max_payload_bytes = max_payload_bytes

    def prefetch_frame_bytes(
        self,
        candidates: Sequence[MultimodalPeekCandidate],
        *,
        storyboards: Optional[Sequence[dict]] = None,
        prefetched_storyboard_sheets: Optional[Dict[str, bytes]] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> Dict[float, bytes]:
        """Extract storyboard JPEG bytes once for all selected peek candidates across windows."""
        if cancel_event is not None and cancel_event.is_set():
            raise HookDiscoveryCancelledError("Hook discovery cancelled.")
        valid_storyboards = (
            list(storyboards)
            if isinstance(storyboards, Sequence) and not isinstance(storyboards, (str, bytes)) and len(storyboards) > 0
            else []
        )
        if not candidates or not valid_storyboards or self.max_peeks == 0:
            return {}
        apex_timestamps = [cand.apex for cand in candidates[: self.max_peeks]]
        frames = self.storyboard_extractor.extract_frame_bytes(
            valid_storyboards,
            apex_timestamps,
            prefetched_sheets=prefetched_storyboard_sheets,
            cancel_event=cancel_event,
            max_bytes_per_frame=self.max_image_bytes,
            update_prefetched=prefetched_storyboard_sheets is not None,
        )
        if cancel_event is not None and cancel_event.is_set():
            raise HookDiscoveryCancelledError("Hook discovery cancelled.")
        return frames

    def build_window_peeks(
        self,
        assigned_peeks: Sequence[Tuple[int, MultimodalPeekCandidate]],
        *,
        audio_source_path: Optional[str] = None,
        storyboards: Optional[Sequence[dict]] = None,
        prefetched_storyboard_sheets: Optional[Dict[str, bytes]] = None,
        preextracted_frame_bytes: Optional[Dict[float, bytes]] = None,
        video_duration: Optional[float] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> WindowMultimodalPeeks:
        if cancel_event is not None and cancel_event.is_set():
            raise HookDiscoveryCancelledError("Hook discovery cancelled.")

        has_audio = bool(
            isinstance(audio_source_path, str)
            and audio_source_path
            and os.path.isfile(audio_source_path)
        )
        valid_storyboards = (
            list(storyboards)
            if isinstance(storyboards, Sequence) and not isinstance(storyboards, (str, bytes)) and len(storyboards) > 0
            else []
        )
        if (
            not assigned_peeks
            or self.max_peeks == 0
            or (not has_audio and not valid_storyboards and preextracted_frame_bytes is None)
        ):
            return WindowMultimodalPeeks(content_parts=[], peek_count=0, peeked_global_indices=())

        bounded_peeks = list(assigned_peeks[: self.max_peeks])
        if preextracted_frame_bytes is not None:
            frame_bytes_by_ts = preextracted_frame_bytes
        elif valid_storyboards:
            apex_timestamps = [cand.apex for _, cand in bounded_peeks]
            frame_bytes_by_ts = self.storyboard_extractor.extract_frame_bytes(
                valid_storyboards,
                apex_timestamps,
                prefetched_sheets=prefetched_storyboard_sheets,
                cancel_event=cancel_event,
                max_bytes_per_frame=self.max_image_bytes,
                update_prefetched=prefetched_storyboard_sheets is not None,
            )
            if cancel_event is not None and cancel_event.is_set():
                raise HookDiscoveryCancelledError("Hook discovery cancelled.")
        else:
            frame_bytes_by_ts = {}

        content_parts: List[GenAIContentPart] = []
        peeked_global_indices: List[int] = []
        used_bytes = 0

        for local_id, cand in bounded_peeks:
            if cancel_event is not None and cancel_event.is_set():
                raise HookDiscoveryCancelledError("Hook discovery cancelled.")

            spike_media_parts: List[GenAIContentPart] = []
            spike_bytes = 0

            if has_audio and audio_source_path is not None:
                lead = self.audio_duration_seconds * 0.5
                snippet_start = max(0.0, cand.apex - lead)
                if video_duration is not None and video_duration > self.audio_duration_seconds:
                    snippet_start = min(snippet_start, video_duration - self.audio_duration_seconds)
                audio_bytes = self.transcoder.extract_audio_snippet_bytes(
                    audio_source_path,
                    snippet_start,
                    duration=self.audio_duration_seconds,
                    sample_rate=self.sample_rate,
                    max_bytes=self.max_audio_bytes,
                )
                if cancel_event is not None and cancel_event.is_set():
                    raise HookDiscoveryCancelledError("Hook discovery cancelled.")
                if (
                    audio_bytes
                    and used_bytes + spike_bytes + len(audio_bytes) <= self.max_payload_bytes
                ):
                    spike_media_parts.append(GenAIContentPart.from_bytes(audio_bytes, "audio/wav"))
                    spike_bytes += len(audio_bytes)

            frame_bytes = frame_bytes_by_ts.get(cand.apex)
            if (
                frame_bytes
                and used_bytes + spike_bytes + len(frame_bytes) <= self.max_payload_bytes
            ):
                spike_media_parts.append(GenAIContentPart.from_bytes(frame_bytes, "image/jpeg"))
                spike_bytes += len(frame_bytes)

            if not spike_media_parts:
                continue

            kind_note = (
                f" ({cand.audio_peak['kind'].replace('_', ' ')})"
                if isinstance(cand.audio_peak, dict) and cand.audio_peak.get("kind")
                else " (most replayed)"
                if isinstance(cand.heatmap_hotspot, dict)
                else ""
            )
            label = (
                f"Multimodal peek for [#{local_id} | {cand.start:.2f}s-{cand.end:.2f}s @ {cand.apex:.2f}s]"
                f"{kind_note}:"
            )
            content_parts.append(GenAIContentPart.from_text(label))
            content_parts.extend(spike_media_parts)
            peeked_global_indices.append(cand.global_entry_index)
            used_bytes += spike_bytes

        return WindowMultimodalPeeks(
            content_parts=content_parts,
            peek_count=len(peeked_global_indices),
            peeked_global_indices=tuple(peeked_global_indices),
        )
