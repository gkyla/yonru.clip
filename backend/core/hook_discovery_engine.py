import os
import re
import json
import math
import time
import inspect
import threading
import uuid
from typing import Optional, List, Dict, Any, Callable, Sequence, Set, Tuple
from dataclasses import dataclass

from core.content_modes import (
    CONTENT_MODE_GAMING,
    DEFAULT_CONTENT_MODE,
    normalize_content_mode,
)
from core.discovery_signals import (
    build_fused_gaming_timeline,
    compute_signal_badges,
    deduplicate_windowed_hooks,
    normalize_discovery_signals,
    normalize_signal_badges,
    partition_fused_gaming_timeline,
    spans_exceed_overlap_ratio,
)
from core.gaming_multimodal_peeks import (
    GamingMultimodalPeekBuilder,
    assign_peeks_to_windows,
    select_multimodal_peek_candidates,
)
from core.genai_client import (
    GenAIClient,
    GenAIContentPart,
    GeminiGenAIClient,
    extract_valid_gemini_keys,
    get_hook_discovery_response_schema,
    resolve_gemini_thinking_level,
)
from core.gemini_errors import (
    HookDiscoveryCancelledError,
    HookDiscoveryError,
    HookDiscoveryQuotaError,
    InvalidApiKeyFormatError,
    classify_gemini_exception,
    extract_retry_status_code,
    invalid_api_key_format_error,
    invalid_response_error,
    is_deadline_timeout_error,
    missing_api_key_error,
    validate_api_key_characters,
)
from core.gemini_models import (
    ALLOWED_GEMINI_MODELS,
    DEFAULT_GEMINI_MODEL,
    DEFAULT_GEMINI_THINKING_LEVEL,
    HOOK_DISCOVERY_MODELS,
    LEGACY_DEPRECATED_GEMINI_MODELS,
    get_gemini_model_label,
    normalize_gemini_model,
    normalize_gemini_thinking_level,
    validate_gemini_model,
)
from core.prompt_repository import FilePromptRepository, PromptRepository
from core.modular_prompt_builder import ModularCompositePromptBuilder
from core.media_library import probe_static_image_file
from core.media_transcoder import FrameExtractionRequest, MediaTranscoder, StreamAuthError
from core.storyboard_extractor import StoryboardExtractor


HD_THUMBNAIL_MIN_LONG_EDGE = 640


@dataclass(frozen=True)
class HookThumbnailUpgradeCandidate:
    """Candidate hook thumbnail entry requiring an asynchronous 720p upgrade."""
    hook: Dict[str, Any]
    start: float
    local_path: str
    base_url: str


def _positive_dimension(value: Any) -> Optional[int]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    parsed = int(value)
    return parsed if parsed > 0 else None


def is_thumbnail_hd(path: str, min_long_edge: int = HD_THUMBNAIL_MIN_LONG_EDGE) -> bool:
    """Return True when an existing JPEG thumbnail's long edge meets min_long_edge."""
    if not path or not os.path.exists(path):
        return False
    try:
        width, height, _ = probe_static_image_file(path)
        return max(int(width), int(height)) >= min_long_edge
    except Exception:
        return False


def is_source_hd_capable(video_info: dict, min_long_edge: int = HD_THUMBNAIL_MIN_LONG_EDGE) -> bool:
    """Return False only when known video dimensions are strictly below min_long_edge."""
    if not isinstance(video_info, dict):
        return True
    width = _positive_dimension(video_info.get("width"))
    height = _positive_dimension(video_info.get("height"))
    if width is None and height is None:
        return True
    return max(width or 0, height or 0) >= min_long_edge


def _versioned_thumbnail_url(base_url: str, local_path: str) -> str:
    """Append millisecond mtime query parameter so browsers bust cache after atomic overwrite."""
    try:
        mtime_ms = os.stat(local_path).st_mtime_ns // 1_000_000
        return f"{base_url}?v={mtime_ms}"
    except OSError:
        return base_url


def _resolve_existing_thumb_url(base_url: str, prev_url: Any) -> Tuple[str, bool]:
    """Return active thumbnail URL (preserving ?v= tokens) and whether it was already versioned."""
    if isinstance(prev_url, str) and prev_url.startswith(f"{base_url}?v="):
        return prev_url, True
    return base_url, False


@dataclass
class HookDiscoveryOptions:
    num_hooks: int = 10
    auto_hooks: bool = False
    preset_id: str = "auto"
    extraction_mode: str = "preset"
    prompt_file: Optional[str] = None
    focus_topic: Optional[str] = None
    min_duration: int = 30
    max_duration: int = 180
    content_mode: str = DEFAULT_CONTENT_MODE


class HookDiscoveryEngine:
    """
    Unified backend module responsible for AI-assisted hook detection from speech transcripts,
    prompt orchestration, virality scoring, hook boundary and duration sanitization,
    batched thumbnail extraction via MediaTranscoder, and disk cache lifecycle management.
    """

    def __init__(
        self,
        config_store: Optional[Any] = None,
        genai_client: Optional[GenAIClient] = None,
        media_transcoder: Optional[MediaTranscoder] = None,
        prompt_repository: Optional[PromptRepository] = None,
        modular_builder: Optional[ModularCompositePromptBuilder] = None,
        model_name: str = DEFAULT_GEMINI_MODEL,
        sleep_fn: Callable[[float], None] = time.sleep,
        storyboard_extractor: Optional[StoryboardExtractor] = None,
    ):
        self.config_store = config_store
        self.model_name = normalize_gemini_model(model_name)
        self.modular_builder = modular_builder or ModularCompositePromptBuilder()
        self.transcoder = media_transcoder or MediaTranscoder(config_store=self.config_store)
        self.storyboard_extractor = storyboard_extractor or StoryboardExtractor()
        self._sleep = sleep_fn
        self._cache_lock = threading.Lock()

        if prompt_repository is not None:
            self.repository = prompt_repository
        else:
            base_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "prompts")
            self.repository = FilePromptRepository(base_dir)

        self._uses_injected_client = genai_client is not None
        self._cached_raw_api_key: Optional[str] = None
        if genai_client is not None:
            self._client: Optional[GenAIClient] = genai_client
        else:
            self._cached_raw_api_key = self._resolve_raw_api_key()
            self._client = self._build_genai_client(self._cached_raw_api_key)

    def _resolve_raw_api_key(self, fallback_config_store: Any = None) -> Optional[str]:
        store = self.config_store if self.config_store is not None else fallback_config_store
        if store is not None:
            raw_key = store.get("GEMINI_API_KEY")
            if isinstance(raw_key, str):
                return raw_key
            if raw_key is not None:
                return str(raw_key)
        return os.environ.get("GEMINI_API_KEY")

    def ensure_api_key_ready(
        self,
        *,
        fallback_config_store: Any = None,
        model_name: Optional[str] = None,
    ) -> None:
        """Fail fast locally when no usable Gemini API key is configured."""
        if self._uses_injected_client and self._client is not None:
            return

        active_model = normalize_gemini_model(model_name or self.get_active_model_name())
        raw_key = self._resolve_raw_api_key(fallback_config_store=fallback_config_store)
        keys = extract_valid_gemini_keys(raw_key)
        if not keys:
            raise missing_api_key_error(active_model)

        first_format_error: Optional[InvalidApiKeyFormatError] = None
        for key in keys:
            try:
                validate_api_key_characters(key)
                return
            except InvalidApiKeyFormatError as exc:
                if first_format_error is None:
                    first_format_error = exc

        raise invalid_api_key_format_error(
            active_model,
            raw_error=str(first_format_error or ""),
        )

    def _build_genai_client(self, api_key: Optional[str]) -> Optional[GenAIClient]:
        if api_key and extract_valid_gemini_keys(api_key):
            return GeminiGenAIClient(api_key=api_key)
        return None

    @property
    def client(self) -> Optional[GenAIClient]:
        if self._uses_injected_client:
            return self._client
        current_raw_key = self._resolve_raw_api_key()
        if current_raw_key != self._cached_raw_api_key:
            self._cached_raw_api_key = current_raw_key
            self._client = self._build_genai_client(current_raw_key)
        return self._client

    @client.setter
    def client(self, value: Optional[GenAIClient]) -> None:
        self._client = value
        self._uses_injected_client = value is not None
        if value is None:
            self._cached_raw_api_key = None

    def get_active_model_name(self) -> str:
        """Resolve active Hook Discovery Model dynamically from config_store or constructor fallback."""
        if self.config_store is not None:
            configured = self.config_store.get("GEMINI_MODEL")
            if isinstance(configured, str) and configured.strip():
                return normalize_gemini_model(configured)
        return normalize_gemini_model(self.model_name)

    def get_active_thinking_level(self, model_name: Optional[str] = None) -> str:
        """Resolve active Thinking Level dynamically from config_store, normalized against the model."""
        active_model = normalize_gemini_model(model_name or self.get_active_model_name())
        if self.config_store is not None:
            configured = self.config_store.get("GEMINI_THINKING_LEVEL")
            return normalize_gemini_thinking_level(configured, active_model)
        return DEFAULT_GEMINI_THINKING_LEVEL

    _RE_BOUNDARY_PUNCT = re.compile(r"[^\w\s]+", re.UNICODE)
    _BOUNDARY_FILLER_PHRASES = frozenset({
        # Universal hesitations / backchannels
        "hm", "hmm", "hmmm", "mm", "mmm", "mm hmm", "mhm", "uh", "um", "uh huh",
        "ah", "eh", "oh", "ee", "eee",
        # English & Indonesian host transition cues
        "next", "next question", "next one", "moving on", "okay next", "ok next",
        "alright next", "all right next", "oke next", "lanjut", "lanjut ya",
        "oke lanjut", "kita lanjut", "pertanyaan berikutnya", "pertanyaan selanjutnya",
        "pertanyaan terakhir", "soal berikutnya",
        # English backchannels
        "ok", "okay", "alright", "all right", "yeah", "yes", "yep", "yup",
        "right", "true", "sure", "i see", "oh i see", "got it", "gotcha",
        "makes sense", "fair enough", "good point",
        # Indonesian backchannels
        "oke", "okeh", "okey", "ya", "iya", "iya ya", "iya sih", "iya kan",
        "ya kan", "yaudah", "ya sudah", "gitu", "gitu ya", "gitu sih", "oh gitu",
        "oh gitu ya", "begitu", "begitu ya", "oh begitu", "nah", "nah gitu",
        "betul", "betul ya", "bener", "bener banget", "benar", "siap", "sip", "baik",
    })
    _SINGLE_FILLER_TOKENS = frozenset({
        "next", "oke", "ok", "okay", "ya", "iya", "gitu", "oh", "nah",
        "betul", "bener", "benar", "yeah", "yes", "right", "hm", "hmm",
        "uh", "um", "eh", "ee", "lanjut",
    })

    @classmethod
    def _normalize_monotonic_words(cls, segments: list) -> List[Dict[str, Any]]:
        """De-overlap caption runs monotonically while preserving exact word order."""
        raw_words: List[Tuple[float, float, str, int, bool]] = []
        for seg_idx, s in enumerate(segments):
            if not isinstance(s, dict):
                continue
            start = float(s.get("start") or 0.0)
            dur = max(0.0, float(s.get("duration") or 0.0))
            text = str(s.get("text", "")).strip()
            if not text:
                continue
            words = text.split()
            word_dur = dur / len(words)
            is_single = len(words) == 1
            for i, w in enumerate(words):
                raw_words.append((start + (i * word_dur), word_dur, w, seg_idx, is_single))

        if not raw_words:
            return []

        runs: List[List[Tuple[float, float, str, int, bool]]] = [[raw_words[0]]]
        for item in raw_words[1:]:
            prev = runs[-1][-1]
            same_segment = item[3] == prev[3]
            contiguous_caption_word = (
                prev[4]
                and item[4]
                and abs(item[0] - (prev[0] + prev[1])) < 1e-3
                and abs(item[1] - prev[1]) < 1e-3
            )
            if same_segment or contiguous_caption_word:
                runs[-1].append(item)
            else:
                runs.append([item])

        normalized: List[Dict[str, Any]] = []
        cursor = 0.0
        for run_idx, run in enumerate(runs):
            run_start = max(cursor, run[0][0])
            run_raw_end = max(run_start, run[-1][0] + run[-1][1])
            if run_idx + 1 < len(runs):
                next_start = runs[run_idx + 1][0][0]
                run_end = min(run_raw_end, next_start) if next_start >= run_start else run_start
            else:
                run_end = run_raw_end

            word_dur = (run_end - run_start) / len(run)
            for word_idx, (_, _, word_text, _, _) in enumerate(run):
                normalized.append({
                    "start": run_start + (word_idx * word_dur),
                    "duration": word_dur,
                    "text": word_text,
                })
            cursor = run_end

        return normalized

    def group_transcript_segments(self, transcript_segments: list) -> list:
        """Normalize word timings and group transcript segments into sentence windows."""
        return self._group_words_into_sentences(transcript_segments)

    def _group_words_into_sentences(self, segments: list, max_words: int = 15, max_silence: float = 1.5) -> list:
        normalized_words = self._normalize_monotonic_words(segments)
        grouped = []
        current_words = []
        current_start: Optional[float] = None
        current_end: Optional[float] = None

        for w_item in normalized_words:
            w_start = float(w_item["start"])
            w_end = w_start + float(w_item["duration"])
            w = str(w_item["text"])

            if not current_words:
                current_start = w_start
                current_end = w_end
                current_words.append(w)
            else:
                silence = w_start - current_end if current_end is not None else 0.0
                if silence > max_silence or len(current_words) >= max_words:
                    grouped.append({
                        "start": current_start,
                        "duration": max(0.0, float(current_end) - float(current_start)) if current_end is not None and current_start is not None else 0.0,
                        "text": " ".join(current_words),
                    })
                    current_start = w_start
                    current_end = w_end
                    current_words = [w]
                else:
                    current_words.append(w)
                    current_end = w_end

            if w.endswith((".", "?", "!", "\"", "”", ":", ";")):
                grouped.append({
                    "start": current_start,
                    "duration": max(0.0, float(current_end) - float(current_start)) if current_end is not None and current_start is not None else 0.0,
                    "text": " ".join(current_words),
                })
                current_words = []
                current_start = None
                current_end = None

        if current_words:
            grouped.append({
                "start": current_start,
                "duration": max(0.0, float(current_end) - float(current_start)) if current_end is not None and current_start is not None else 0.0,
                "text": " ".join(current_words),
            })

        return grouped

    @staticmethod
    def _safe_int(value: Any) -> Optional[int]:
        """Parse an integer or `#ID`-prefixed string safely, rejecting booleans and floats with fractions."""
        if isinstance(value, bool) or value is None:
            return None
        if isinstance(value, int):
            return value
        if isinstance(value, float):
            return int(value) if math.isfinite(value) and value.is_integer() else None
        if isinstance(value, str):
            cleaned = value.strip()
            if cleaned.startswith("#"):
                cleaned = cleaned[1:].strip()
            if not cleaned:
                return None
            try:
                return int(cleaned)
            except ValueError:
                return None
        return None

    @classmethod
    def _is_boundary_filler_segment(cls, text: str) -> bool:
        """Return True if text is solely a short transition cue or listener backchannel."""
        cleaned = cls._RE_BOUNDARY_PUNCT.sub(" ", text).lower()
        tokens = cleaned.split()
        if not tokens or len(tokens) > 5:
            return False
        if " ".join(tokens) in cls._BOUNDARY_FILLER_PHRASES:
            return True
        return len(tokens) <= 3 and all(tok in cls._SINGLE_FILLER_TOKENS for tok in tokens)

    @classmethod
    def _trim_boundary_fillers(
        cls, grouped_segments: list, start_id: int, end_id: int
    ) -> Tuple[int, int]:
        """Trim standalone transition/backchannel filler speech segments from both hook ends."""
        while (
            start_id < end_id
            and grouped_segments[start_id].get("kind", "speech") == "speech"
            and cls._is_boundary_filler_segment(
                str(grouped_segments[start_id].get("text", ""))
            )
        ):
            start_id += 1
        while (
            end_id > start_id
            and grouped_segments[end_id].get("kind", "speech") == "speech"
            and cls._is_boundary_filler_segment(
                str(grouped_segments[end_id].get("text", ""))
            )
        ):
            end_id -= 1
        return start_id, end_id

    @staticmethod
    def _slice_segments_quote(grouped_segments: list, start_id: int, end_id: int) -> str:
        """Join trimmed verbatim segment text across [start_id, end_id] inclusive."""
        parts = [
            str(seg.get("text", "")).strip()
            for seg in grouped_segments[start_id : end_id + 1]
            if str(seg.get("text", "")).strip()
        ]
        return " ".join(" ".join(parts).split())

    @staticmethod
    def _call_generate_json(
        client: GenAIClient,
        prompt: str,
        model_name: str,
        response_schema: Any,
        temperature: float,
        thinking_level: Optional[str] = None,
        cancel_event: Optional[threading.Event] = None,
        content_parts: Optional[Sequence[GenAIContentPart]] = None,
    ) -> str:
        """Call client.generate_json while staying compatible with 2-arg client doubles."""
        kwargs: Dict[str, Any] = {}
        try:
            params = inspect.signature(client.generate_json).parameters
        except (TypeError, ValueError):
            params = {}
        accepts_kwargs = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values())
        if accepts_kwargs or "response_schema" in params:
            kwargs["response_schema"] = response_schema
        if accepts_kwargs or "temperature" in params:
            kwargs["temperature"] = temperature
        if accepts_kwargs or "thinking_level" in params:
            kwargs["thinking_level"] = thinking_level
        if accepts_kwargs or "cancel_event" in params:
            kwargs["cancel_event"] = cancel_event
        if content_parts and (accepts_kwargs or "content_parts" in params):
            kwargs["content_parts"] = list(content_parts)
        generate_fn: Any = client.generate_json
        return generate_fn(prompt, model_name, **kwargs)

    @staticmethod
    def _safe_float(value: Any) -> Optional[float]:
        """Convert numeric value safely to a finite float, returning None otherwise."""
        if isinstance(value, bool) or value is None:
            return None
        try:
            parsed = float(value)
        except (TypeError, ValueError):
            return None
        return parsed if math.isfinite(parsed) else None

    @classmethod
    def _resolve_effective_duration(
        cls,
        video_info: Optional[dict],
        grouped_segments: Optional[list] = None,
    ) -> Optional[float]:
        """Return positive finite video duration from metadata, falling back to transcript span."""
        meta_duration = cls._safe_float(video_info.get("duration")) if isinstance(video_info, dict) else None
        if meta_duration is not None and meta_duration > 0.0:
            return meta_duration
        if grouped_segments:
            span_end = max(
                (cls._safe_float(s.get("start")) or 0.0)
                + max(0.0, cls._safe_float(s.get("duration")) or 0.0)
                for s in grouped_segments
            )
            if span_end > 0.0:
                return span_end
        return None

    @classmethod
    def _extract_transcript_quote(
        cls, grouped_segments: list, start: Any, end: Any
    ) -> str:
        """Deterministically reconstruct verbatim spoken text from grouped segments in [start, end]."""
        hook_start = cls._safe_float(start)
        hook_end = cls._safe_float(end)
        if hook_start is None or hook_end is None or hook_end <= hook_start:
            return ""

        parts: List[str] = []
        tolerance = 0.15
        for seg in grouped_segments:
            seg_start = cls._safe_float(seg.get("start"))
            seg_dur = cls._safe_float(seg.get("duration"))
            if seg_start is None:
                continue
            seg_dur = max(0.0, seg_dur if seg_dur is not None else 0.0)
            seg_end = seg_start + seg_dur
            text = str(seg.get("text", "")).strip()
            if not text:
                continue

            if seg_dur == 0.0:
                if (hook_start - tolerance) <= seg_start <= (hook_end + tolerance):
                    parts.append(text)
            else:
                overlap = min(seg_end, hook_end) - max(seg_start, hook_start)
                if overlap > 0.0 and (
                    overlap >= (0.5 * seg_dur)
                    or (seg_start >= (hook_start - tolerance) and seg_end <= (hook_end + tolerance))
                ):
                    parts.append(text)

        return " ".join(" ".join(parts).split())

    @classmethod
    def _deduplicate_overlapping_hooks(
        cls, hooks: List[Dict[str, Any]], max_overlap_ratio: float = 0.20
    ) -> List[Dict[str, Any]]:
        """Drop lower-ranked duplicates overlapping an already-kept hook by >20% of the shorter clip."""
        kept: List[Dict[str, Any]] = []
        for candidate in hooks:
            cand_start = cls._safe_float(candidate.get("start"))
            cand_end = cls._safe_float(candidate.get("end"))
            if cand_start is None or cand_end is None or cand_end <= cand_start:
                kept.append(candidate)
                continue

            is_duplicate = False
            for existing in kept:
                ex_start = cls._safe_float(existing.get("start"))
                ex_end = cls._safe_float(existing.get("end"))
                if ex_start is None or ex_end is None or ex_end <= ex_start:
                    continue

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
                kept.append(candidate)
        return kept

    @staticmethod
    def _resolve_source_dir(video_info: Optional[dict]) -> Optional[str]:
        if not isinstance(video_info, dict):
            return None
        folder_path = video_info.get("folder_path")
        if isinstance(folder_path, str) and folder_path:
            return folder_path
        file_path = video_info.get("file_path")
        if isinstance(file_path, str) and file_path:
            return os.path.dirname(file_path)
        return None

    @classmethod
    def _resolve_folder_name(cls, video_info: Optional[dict]) -> str:
        if not isinstance(video_info, dict):
            return ""
        folder_name = video_info.get("folder_name")
        if isinstance(folder_name, str) and folder_name:
            return folder_name
        source_dir = cls._resolve_source_dir(video_info)
        return os.path.basename(source_dir) if source_dir else ""

    def _get_cache_path(self, video_info: dict) -> Optional[str]:
        source_dir = self._resolve_source_dir(video_info)
        if not source_dir:
            return None
        return os.path.join(source_dir, "hooks.json")

    def load_cached_hooks(self, video_info: dict) -> Optional[List[Dict[str, Any]]]:
        """Load and sanitize cached hooks from hooks.json without mutating disk or spawning FFmpeg."""
        cache_path = self._get_cache_path(video_info)
        if not cache_path or not os.path.exists(cache_path):
            return None
        try:
            with open(cache_path, "r", encoding="utf-8") as f:
                raw_hooks = json.load(f)
            if not isinstance(raw_hooks, list):
                return None
            return self.sanitize_hooks(
                raw_hooks,
                video_info,
                enforce_duration_bounds=False,
            )
        except Exception as e:
            print(f"[hook-discovery-engine] Failed to load cached hooks from {cache_path}: {e}")
            return None

    def _resolve_hook_from_segment_ids(
        self,
        hook: Dict[str, Any],
        grouped_segments: list,
        effective_min_dur: float,
        effective_max_dur: float,
        *,
        speech_segments: Optional[list] = None,
        max_video_duration: Optional[float] = None,
    ) -> Optional[Dict[str, Any]]:
        """Resolve integer segment IDs into trimmed boundaries, exact timestamps, and quote text."""
        start_id = self._safe_int(hook.get("start_id"))
        end_id = self._safe_int(hook.get("end_id"))
        if (
            not grouped_segments
            or start_id is None
            or end_id is None
            or start_id < 0
            or start_id >= len(grouped_segments)
            or end_id < start_id
        ):
            return None

        end_id = min(end_id, len(grouped_segments) - 1)
        start_id, end_id = self._trim_boundary_fillers(grouped_segments, start_id, end_id)

        def _seg_start(idx: int) -> float:
            return self._safe_float(grouped_segments[idx].get("start")) or 0.0

        def _seg_end(idx: int) -> float:
            explicit_end = self._safe_float(grouped_segments[idx].get("end"))
            if explicit_end is not None:
                return max(_seg_start(idx), explicit_end)
            return _seg_start(idx) + max(0.0, self._safe_float(grouped_segments[idx].get("duration")) or 0.0)

        span_start = _seg_start(start_id)
        while end_id > start_id and (_seg_end(end_id) - span_start) > effective_max_dur:
            end_id -= 1
        start_id, end_id = self._trim_boundary_fillers(grouped_segments, start_id, end_id)

        h_start = round(_seg_start(start_id), 2)
        h_end = round(max(_seg_end(i) for i in range(start_id, end_id + 1)), 2)
        if max_video_duration is not None and math.isfinite(max_video_duration) and max_video_duration > 0.0:
            h_end = min(h_end, round(max_video_duration, 2))
        if (h_end - h_start) > effective_max_dur:
            h_end = round(h_start + effective_max_dur, 2)
        h_dur = round(h_end - h_start, 2)
        if h_dur <= 0.0 or h_dur < effective_min_dur:
            return None

        resolved = dict(hook)
        resolved["start"] = h_start
        resolved["end"] = h_end
        resolved["duration_seconds"] = h_dur
        if speech_segments is not None:
            resolved["transcript_quote"] = self._extract_transcript_quote(
                speech_segments, h_start, h_end
            )
        else:
            sliced_quote = self._slice_segments_quote(grouped_segments, start_id, end_id)
            if sliced_quote:
                resolved["transcript_quote"] = sliced_quote
            elif "transcript_quote" not in resolved or resolved["transcript_quote"] is None:
                resolved["transcript_quote"] = ""
        resolved.pop("start_id", None)
        resolved.pop("end_id", None)
        return resolved

    def _resolve_hook_from_timestamps(
        self,
        hook: Dict[str, Any],
        grouped_segments: list,
        effective_min_dur: float,
        effective_max_dur: float,
    ) -> Optional[Dict[str, Any]]:
        """Legacy float timestamp fallback preserving min/max enforcement and quote slicing."""
        h_start = self._safe_float(hook.get("start"))
        h_end = self._safe_float(hook.get("end"))
        if h_start is None or h_end is None or h_end <= h_start:
            return None

        if (h_end - h_start) > effective_max_dur:
            h_end = round(h_start + effective_max_dur, 2)

        h_dur = round(h_end - h_start, 2)
        if h_dur <= 0.0 or h_dur < effective_min_dur:
            return None

        resolved = dict(hook)
        resolved["start"] = round(h_start, 2)
        resolved["end"] = round(h_end, 2)
        resolved["duration_seconds"] = h_dur
        sliced_quote = self._extract_transcript_quote(grouped_segments, resolved["start"], resolved["end"])
        if sliced_quote:
            resolved["transcript_quote"] = sliced_quote
        elif "transcript_quote" not in resolved or resolved["transcript_quote"] is None:
            resolved["transcript_quote"] = ""
        return resolved

    def _run_discovery_request(
        self,
        *,
        prompt: str,
        timeline_entries: list,
        grouped_segments: list,
        is_gaming: bool,
        active_model: str,
        client: GenAIClient,
        effective_min_dur: float,
        effective_max_dur: float,
        effective_video_duration: Optional[float],
        discovery_signals: Optional[Dict[str, Any]],
        on_attempt: Optional[Callable[..., None]] = None,
        cancel_event: Optional[threading.Event] = None,
        content_parts: Optional[Sequence[GenAIContentPart]] = None,
    ) -> List[Dict[str, Any]]:
        max_retries = 3
        effective_max_retries = max_retries
        configured_thinking_level = self.get_active_thinking_level(active_model)
        current_thinking_level = resolve_gemini_thinking_level(
            active_model,
            step_down=False,
            configured_level=configured_thinking_level,
        )
        last_error: Optional[HookDiscoveryError] = None
        retry_triggers: List[Dict[str, Any]] = []
        thinking_level_stepped_down = False

        def _callback_accepts_retry_info(callback: Callable[..., Any]) -> bool:
            try:
                sig = inspect.signature(callback)
            except (TypeError, ValueError):
                return False
            positional_count = 0
            for param in sig.parameters.values():
                if param.kind == inspect.Parameter.VAR_POSITIONAL:
                    return True
                if param.kind in (
                    inspect.Parameter.POSITIONAL_ONLY,
                    inspect.Parameter.POSITIONAL_OR_KEYWORD,
                ):
                    positional_count += 1
            return positional_count >= 4

        accepts_retry_info = (
            on_attempt is not None and _callback_accepts_retry_info(on_attempt)
        )

        def _notify_attempt(
            attempt_num: int,
            state: str,
            retry_delay_seconds: Optional[float] = None,
        ) -> None:
            if on_attempt is None:
                return
            if cancel_event is not None and cancel_event.is_set():
                return
            try:
                if accepts_retry_info:
                    retry_info: Dict[str, Any] = {
                        "retry_triggers": [dict(item) for item in retry_triggers],
                        "retry_delay_seconds": (
                            retry_delay_seconds if state == "retrying" else None
                        ),
                        "retry_timeout_capped": effective_max_retries < max_retries,
                        "thinking_level_stepped_down": thinking_level_stepped_down,
                    }
                    on_attempt(
                        attempt_num,
                        effective_max_retries,
                        state,
                        retry_info,
                    )
                else:
                    on_attempt(
                        attempt_num,
                        effective_max_retries,
                        state,
                    )
            except Exception as exc:
                print(f"[hook-discovery-engine] Attempt callback error: {exc}")

        attempt = 0
        while attempt < effective_max_retries:
            if cancel_event is not None and cancel_event.is_set():
                raise HookDiscoveryCancelledError("Hook discovery cancelled.")
            _notify_attempt(attempt + 1, "running")
            print(
                f"[hook-discovery-engine] Requesting text analysis with model={active_model} "
                f"(Attempt {attempt + 1}/{effective_max_retries})..."
            )
            try:
                raw_json = self._call_generate_json(
                    client,
                    prompt,
                    active_model,
                    response_schema=get_hook_discovery_response_schema(),
                    temperature=0.2,
                    thinking_level=current_thinking_level,
                    cancel_event=cancel_event,
                    content_parts=content_parts,
                )
                if cancel_event is not None and cancel_event.is_set():
                    raise HookDiscoveryCancelledError("Hook discovery cancelled.")
                parsed = json.loads(raw_json)
                if not isinstance(parsed, list):
                    raise invalid_response_error(active_model, raw_json)
                if len(parsed) == 0:
                    return []
                resolved_hooks: List[Dict[str, Any]] = []
                for idx, raw_hook in enumerate(parsed):
                    if not isinstance(raw_hook, dict):
                        continue
                    uses_segment_ids = "start_id" in raw_hook or "end_id" in raw_hook
                    if uses_segment_ids:
                        hook = self._resolve_hook_from_segment_ids(
                            raw_hook,
                            timeline_entries,
                            effective_min_dur,
                            effective_max_dur,
                            speech_segments=grouped_segments if is_gaming else None,
                            max_video_duration=effective_video_duration,
                        )
                    else:
                        hook = self._resolve_hook_from_timestamps(
                            raw_hook, grouped_segments, effective_min_dur, effective_max_dur
                        )
                    if hook is None:
                        continue

                    if is_gaming or discovery_signals is not None:
                        hook["signal_badges"] = compute_signal_badges(
                            hook["start"], hook["end"], discovery_signals
                        )

                    v_score = hook.get("virality_score")
                    if not isinstance(v_score, (int, float)) or v_score < 0 or v_score > 100:
                        hook["virality_score"] = 85 - (idx * 2)
                    else:
                        hook["virality_score"] = int(round(v_score))

                    if not hook.get("virality_reason"):
                        hook["virality_reason"] = "Compelling opening hook with natural narrative pacing."
                    resolved_hooks.append(hook)

                resolved_hooks.sort(
                    key=lambda h: (
                        -int(h.get("virality_score", 0)),
                        self._safe_float(h.get("start")) or 0.0,
                    )
                )
                return self._deduplicate_overlapping_hooks(resolved_hooks, max_overlap_ratio=0.20)
            except Exception as e:
                if isinstance(e, HookDiscoveryCancelledError):
                    raise
                if cancel_event is not None and cancel_event.is_set():
                    raise HookDiscoveryCancelledError("Hook discovery cancelled.") from e
                classified = classify_gemini_exception(
                    e,
                    model_name=active_model,
                    model_label=get_gemini_model_label(active_model),
                    thinking_level=configured_thinking_level,
                )
                last_error = classified

                if not classified.detail.retryable or classified.detail.code == "quota_exceeded":
                    print(
                        f"[hook-discovery-engine] Non-retryable error ({classified.detail.origin}/{classified.detail.code}) "
                        f"for {active_model}. Failing fast without retry."
                    )
                    raise classified from e

                if is_deadline_timeout_error(e):
                    if configured_thinking_level == "high":
                        print(
                            f"[hook-discovery-engine] Explicit High Thinking Level timed out for "
                            f"{active_model}. Failing fast without retry."
                        )
                        raise classified from e
                    effective_max_retries = min(effective_max_retries, attempt + 2)
                    if configured_thinking_level == DEFAULT_GEMINI_THINKING_LEVEL:
                        next_thinking_level = resolve_gemini_thinking_level(
                            active_model,
                            step_down=True,
                            configured_level=DEFAULT_GEMINI_THINKING_LEVEL,
                        )
                        if (
                            next_thinking_level != current_thinking_level
                            and next_thinking_level == "LOW"
                        ):
                            thinking_level_stepped_down = True
                        current_thinking_level = next_thinking_level

                print(
                    f"[hook-discovery-engine] Transient error ({classified.detail.origin}/{classified.detail.code}) "
                    f"on attempt {attempt + 1}/{effective_max_retries}: {e}"
                )
                if attempt + 1 < effective_max_retries:
                    retry_triggers.append(
                        {
                            "attempt": attempt + 1,
                            "code": classified.detail.code,
                            "summary": classified.detail.title,
                            "status_code": extract_retry_status_code(e, classified),
                        }
                    )
                    delay = (
                        2.0 * (2 ** attempt)
                        if classified.detail.code in ("high_demand", "provider_error", "network_error")
                        else 1.0
                    )
                    _notify_attempt(
                        attempt + 1,
                        "retrying",
                        retry_delay_seconds=delay,
                    )
                    if cancel_event is not None and self._sleep is time.sleep:
                        if cancel_event.wait(delay):
                            raise HookDiscoveryCancelledError("Hook discovery cancelled.")
                    else:
                        self._sleep(delay)
                        if cancel_event is not None and cancel_event.is_set():
                            raise HookDiscoveryCancelledError("Hook discovery cancelled.")
            attempt += 1

        if last_error is not None:
            raise last_error
        raise invalid_response_error(active_model)

    def discover_from_transcript(
        self,
        transcript_segments: list,
        video_info: Optional[dict] = None,
        options: Optional[HookDiscoveryOptions] = None,
        grouped_segments: Optional[list] = None,
        on_attempt: Optional[Callable[..., None]] = None,
        cancel_event: Optional[threading.Event] = None,
        discovery_signals: Optional[Dict[str, Any]] = None,
        analysis_audio_path: Optional[str] = None,
        prefetched_storyboard_sheets: Optional[Dict[str, bytes]] = None,
        on_window_progress: Optional[Callable[[int, int, str], None]] = None,
    ) -> List[Dict[str, Any]]:
        """Direct AI hook discovery from speech transcripts or fused gaming Discovery Signals."""
        if cancel_event is not None and cancel_event.is_set():
            raise HookDiscoveryCancelledError("Hook discovery cancelled.")

        opts = options or HookDiscoveryOptions()
        resolved_mode = normalize_content_mode(opts.content_mode)
        is_gaming = resolved_mode == CONTENT_MODE_GAMING

        active_model = self.get_active_model_name()
        client = self.client
        if not client:
            print("[hook-discovery-engine] No GenAI client or GEMINI_API_KEY available.")
            raise missing_api_key_error(active_model)

        grouped_segments = (
            grouped_segments
            if grouped_segments is not None
            else self._group_words_into_sentences(transcript_segments)
        )
        effective_video_duration = self._resolve_effective_duration(video_info, grouped_segments)
        signal_summary: Optional[str] = None
        has_transcript = bool(grouped_segments)
        fused = None

        if is_gaming:
            fused = build_fused_gaming_timeline(
                grouped_segments,
                discovery_signals,
                video_duration=effective_video_duration,
                min_duration=opts.min_duration,
                max_duration=opts.max_duration,
            )
            timeline_entries: list = fused.entries
            transcript_text = fused.timeline_text
            signal_summary = fused.signal_summary
            has_transcript = fused.has_transcript
            if effective_video_duration is None:
                effective_video_duration = fused.effective_duration
            if not timeline_entries:
                print("[hook-discovery-engine] No gaming transcript or discovery signals available; skipping LLM call.")
                return []
        else:
            timeline_entries = grouped_segments
            transcript_lines = []
            for idx, s in enumerate(grouped_segments):
                start = float(s["start"])
                dur = float(s["duration"])
                transcript_lines.append(f"[#{idx} | {start:.2f}s-{start + dur:.2f}s] {s['text']}")
            transcript_text = ("\n".join(transcript_lines) + "\n") if transcript_lines else ""

        print(
            f"[hook-discovery-engine] Requesting analysis for {len(transcript_segments)} "
            f"transcript segments into {len(timeline_entries)} timeline entries "
            f"(content_mode={resolved_mode}, mode={opts.extraction_mode}, preset={opts.preset_id}, auto={opts.auto_hooks}, num={opts.num_hooks})..."
        )

        custom_archetype = None
        if opts.extraction_mode == "custom" and opts.prompt_file:
            custom_archetype = self.repository.get_prompt_text(opts.prompt_file)
            if custom_archetype is None:
                print(f"[hook-discovery-engine] Failed to load prompt file {opts.prompt_file} via repository, falling back to preset builder")

        effective_min_dur = (
            0.0
            if (effective_video_duration is not None and effective_video_duration < float(opts.min_duration))
            else float(opts.min_duration)
        )
        effective_max_dur = max(float(opts.max_duration), effective_min_dur)

        try:
            builder_params = inspect.signature(self.modular_builder.build_prompt).parameters
        except (TypeError, ValueError):
            builder_params = {}
        builder_accepts_kwargs = any(
            p.kind == inspect.Parameter.VAR_KEYWORD for p in builder_params.values()
        )

        def _build_prompt_for(
            text: str,
            *,
            scan_window: Optional[Tuple[int, int, float, float]] = None,
            multimodal_peek_count: int = 0,
        ) -> str:
            build_kwargs: Dict[str, Any] = {
                "transcript_text": text,
                "preset_id": opts.preset_id,
                "custom_archetype": custom_archetype,
                "focus_topic": opts.focus_topic,
                "min_duration": opts.min_duration,
                "max_duration": opts.max_duration,
                "num_hooks": opts.num_hooks,
                "auto_hooks": True,
                "video_duration": effective_video_duration,
                "content_mode": resolved_mode,
            }
            if is_gaming:
                if builder_accepts_kwargs or "signal_summary" in builder_params:
                    build_kwargs["signal_summary"] = signal_summary
                if builder_accepts_kwargs or "has_transcript" in builder_params:
                    build_kwargs["has_transcript"] = has_transcript
                if scan_window is not None and (builder_accepts_kwargs or "scan_window" in builder_params):
                    build_kwargs["scan_window"] = scan_window
                if multimodal_peek_count > 0 and (
                    builder_accepts_kwargs or "multimodal_peek_count" in builder_params
                ):
                    build_kwargs["multimodal_peek_count"] = multimodal_peek_count
            return self.modular_builder.build_prompt(**build_kwargs)

        if is_gaming and fused is not None:
            windows = partition_fused_gaming_timeline(
                fused,
                video_duration=effective_video_duration,
                max_hook_duration=effective_max_dur,
            )
            audio_source_path: Optional[str] = None
            if (
                isinstance(analysis_audio_path, str)
                and analysis_audio_path
                and os.path.isfile(analysis_audio_path)
            ):
                audio_source_path = analysis_audio_path
            elif isinstance(video_info, dict):
                local_file = video_info.get("file_path")
                if isinstance(local_file, str) and local_file and os.path.isfile(local_file):
                    audio_source_path = local_file

            raw_storyboards = video_info.get("storyboards") if isinstance(video_info, dict) else None
            storyboards = (
                raw_storyboards
                if isinstance(raw_storyboards, list) and len(raw_storyboards) > 0
                else None
            )
            peek_builder = GamingMultimodalPeekBuilder(
                self.transcoder,
                self.storyboard_extractor,
            )
            peeks_by_window: Dict[int, List[Tuple[int, Any]]] = {}
            preextracted_frame_bytes: Optional[Dict[float, bytes]] = None
            if audio_source_path or storyboards:
                peek_candidates = select_multimodal_peek_candidates(
                    fused,
                    grouped_segments,
                    max_peeks=peek_builder.max_peeks,
                )
                if peek_candidates:
                    peeks_by_window = assign_peeks_to_windows(
                        peek_candidates,
                        windows,
                        total_duration=effective_video_duration,
                    )
                    if storyboards:
                        preextracted_frame_bytes = peek_builder.prefetch_frame_bytes(
                            peek_candidates,
                            storyboards=storyboards,
                            prefetched_storyboard_sheets=prefetched_storyboard_sheets,
                            cancel_event=cancel_event,
                        )

            is_multi_window = len(windows) > 1
            windowed_candidates: List[Tuple[Dict[str, Any], float, float]] = []
            single_window_hooks: List[Dict[str, Any]] = []

            def _notify_window_progress(win_idx: int, win_total: int, state: str) -> None:
                if on_window_progress is None or not is_multi_window:
                    return
                if cancel_event is not None and cancel_event.is_set():
                    return
                try:
                    on_window_progress(win_idx, win_total, state)
                except Exception as exc:
                    print(f"[hook-discovery-engine] Window progress callback error: {exc}")

            for window in windows:
                if not window.entries:
                    _notify_window_progress(window.index, window.total, "completed")
                    continue
                _notify_window_progress(window.index, window.total, "running")
                window_peeks = peek_builder.build_window_peeks(
                    peeks_by_window.get(window.index, ()),
                    audio_source_path=audio_source_path,
                    storyboards=storyboards,
                    preextracted_frame_bytes=preextracted_frame_bytes,
                    video_duration=effective_video_duration,
                    cancel_event=cancel_event,
                )
                window_prompt = _build_prompt_for(
                    window.timeline_text if is_multi_window else transcript_text,
                    scan_window=(
                        (window.index, window.total, window.start, window.end)
                        if is_multi_window
                        else None
                    ),
                    multimodal_peek_count=window_peeks.peek_count,
                )
                window_hooks = self._run_discovery_request(
                    prompt=window_prompt,
                    timeline_entries=window.entries if is_multi_window else timeline_entries,
                    grouped_segments=grouped_segments,
                    is_gaming=True,
                    active_model=active_model,
                    client=client,
                    effective_min_dur=effective_min_dur,
                    effective_max_dur=effective_max_dur,
                    effective_video_duration=effective_video_duration,
                    discovery_signals=discovery_signals,
                    on_attempt=on_attempt,
                    cancel_event=cancel_event,
                    content_parts=window_peeks.content_parts or None,
                )
                _notify_window_progress(window.index, window.total, "completed")
                if is_multi_window:
                    for hook in window_hooks:
                        windowed_candidates.append((hook, window.start, window.end))
                else:
                    single_window_hooks = window_hooks

            if is_multi_window:
                deduped = deduplicate_windowed_hooks(
                    windowed_candidates,
                    total_duration=effective_video_duration,
                    max_overlap_ratio=0.20,
                )
                print(
                    f"[hook-discovery-engine] Successfully discovered {len(deduped)} hooks "
                    f"across {len(windows)} gaming scan windows."
                )
                return deduped

            print(f"[hook-discovery-engine] Successfully discovered {len(single_window_hooks)} hooks from transcript.")
            return single_window_hooks

        prompt = _build_prompt_for(transcript_text)
        deduped_hooks = self._run_discovery_request(
            prompt=prompt,
            timeline_entries=timeline_entries,
            grouped_segments=grouped_segments,
            is_gaming=is_gaming,
            active_model=active_model,
            client=client,
            effective_min_dur=effective_min_dur,
            effective_max_dur=effective_max_dur,
            effective_video_duration=effective_video_duration,
            discovery_signals=discovery_signals,
            on_attempt=on_attempt,
            cancel_event=cancel_event,
        )
        print(f"[hook-discovery-engine] Successfully discovered {len(deduped_hooks)} hooks from transcript.")
        return deduped_hooks

    def finalize_discovered_hooks(
        self,
        raw_hooks: list,
        video_info: dict,
        options: Optional[HookDiscoveryOptions] = None,
        grouped_segments: Optional[list] = None,
        on_frame_progress: Optional[Callable[[int, int], None]] = None,
        prefetched_storyboard_sheets: Optional[Dict[str, bytes]] = None,
        on_hooks_persisted: Optional[Callable[[], None]] = None,
    ) -> List[Dict[str, Any]]:
        """Clamp discovered hooks to video duration, extract thumbnails, and persist hooks.json atomically."""
        if not raw_hooks:
            return []

        opts = options or HookDiscoveryOptions()
        effective_min_duration = (
            min(15.0, float(opts.min_duration)) if options is not None else None
        )
        sanitized = self.sanitize_and_prepare_hooks(
            raw_hooks,
            video_info,
            min_duration=effective_min_duration,
            max_duration=opts.max_duration,
            grouped_segments=grouped_segments,
            on_frame_progress=on_frame_progress,
            prefetched_storyboard_sheets=prefetched_storyboard_sheets,
        )
        if not sanitized:
            return []

        persisted = False
        cache_path = self._get_cache_path(video_info)
        if cache_path:
            tmp_cache = f"{cache_path}.{uuid.uuid4().hex}.tmp"
            try:
                with self._cache_lock:
                    os.makedirs(os.path.dirname(cache_path), exist_ok=True)
                    with open(tmp_cache, "w", encoding="utf-8") as f:
                        json.dump(sanitized, f, ensure_ascii=False, indent=2)
                    os.replace(tmp_cache, cache_path)
                persisted = True
                print(f"[hook-discovery-engine] Saved {len(sanitized)} hooks to cache: {cache_path}")
            except Exception as e:
                if os.path.exists(tmp_cache):
                    try:
                        os.remove(tmp_cache)
                    except OSError:
                        pass
                print(f"[hook-discovery-engine] Failed to save hooks to cache: {e}")

        if persisted and on_hooks_persisted is not None:
            on_hooks_persisted()

        return sanitized

    def get_or_discover_hooks(
        self,
        video_info: dict,
        transcript_segments: Optional[list] = None,
        options: Optional[HookDiscoveryOptions] = None,
        force_reanalyze: bool = False,
        discovery_signals: Optional[Dict[str, Any]] = None,
        analysis_audio_path: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """Primary high-leverage entry point for hook discovery and persistence."""
        cache_path = self._get_cache_path(video_info)

        if not force_reanalyze:
            cached = self.load_cached_hooks(video_info)
            if cached is not None and len(cached) > 0:
                if any(not h.get("thumbnail_url") for h in cached):
                    cached = self.ensure_hook_thumbnails(cached, video_info, persist=True)
                print(f"[hook-discovery-engine] Hooks loaded from cache: {cache_path}")
                return cached

        opts = options or HookDiscoveryOptions()
        is_gaming = normalize_content_mode(opts.content_mode) == CONTENT_MODE_GAMING
        normalized_signals = (
            normalize_discovery_signals(discovery_signals, default_content_mode=CONTENT_MODE_GAMING)
            if discovery_signals is not None
            else None
        )
        has_gaming_signals = bool(
            is_gaming
            and normalized_signals is not None
            and (
                normalized_signals["audio_peaks"]
                or normalized_signals["heatmap"]
                or normalized_signals["chapters"]
            )
        )
        if not transcript_segments and not has_gaming_signals:
            print("[hook-discovery-engine] No transcript segments provided for generation.")
            return []

        segments_list = list(transcript_segments) if transcript_segments else []
        grouped_segments = self.group_transcript_segments(segments_list)
        raw_hooks = self.discover_from_transcript(
            segments_list,
            video_info=video_info,
            options=opts,
            grouped_segments=grouped_segments,
            discovery_signals=discovery_signals,
            analysis_audio_path=analysis_audio_path,
        )
        return self.finalize_discovered_hooks(
            raw_hooks,
            video_info,
            options=opts,
            grouped_segments=grouped_segments,
        )

    def sanitize_hooks(
        self,
        raw_hooks: list,
        video_info: dict,
        min_duration: Optional[float] = None,
        max_duration: Optional[float] = None,
        grouped_segments: Optional[list] = None,
        enforce_duration_bounds: bool = True,
    ) -> List[Dict[str, Any]]:
        """Pure in-memory boundary clamping, quote re-slicing, and disk thumbnail lookup."""
        resolved_duration = self._resolve_effective_duration(video_info, grouped_segments)
        video_duration = resolved_duration if resolved_duration is not None else float("inf")
        target_dir = self._resolve_source_dir(video_info)
        if not target_dir:
            return []

        folder_name = self._resolve_folder_name(video_info)

        min_dur = 15.0 if min_duration is None else float(min_duration)
        max_dur = 180.0 if max_duration is None else float(max_duration)
        filtered: List[Dict[str, Any]] = []
        for raw_h in raw_hooks:
            try:
                h = dict(raw_h)
                h_start = float(h.get("start", 0))
                h_end = float(h.get("end", 0))

                if h_start < 0 or h_start >= video_duration or h_end > (video_duration + 5):
                    continue

                boundaries_changed = False
                if math.isfinite(video_duration) and h_end > video_duration:
                    h_end = video_duration
                    boundaries_changed = True

                if enforce_duration_bounds:
                    if (h_end - h_start) < min_dur:
                        h_end = min(h_start + min_dur, video_duration) if math.isfinite(video_duration) else (h_start + min_dur)
                        boundaries_changed = True

                    if (h_end - h_start) > max_dur:
                        snapped_end = None
                        if grouped_segments:
                            limit_end = h_start + max_dur
                            for seg in grouped_segments:
                                seg_s = self._safe_float(seg.get("start"))
                                seg_d = self._safe_float(seg.get("duration"))
                                if seg_s is None:
                                    continue
                                seg_e = seg_s + max(0.0, seg_d if seg_d is not None else 0.0)
                                if h_start < seg_e <= limit_end and (snapped_end is None or seg_e > snapped_end):
                                    snapped_end = seg_e
                        if snapped_end is not None and (snapped_end - h_start) >= min_dur:
                            h_end = snapped_end
                        else:
                            h_end = h_start + max_dur
                        boundaries_changed = True
                else:
                    effective_start = max(0, math.floor(h_start - 2.0 + 1e-9))
                    effective_end = math.ceil(h_end - 1e-9)
                    if h_end <= 0 or effective_end <= effective_start:
                        continue

                h["start"] = round(h_start, 2)
                h["end"] = round(h_end, 2)
                dur = round(max(0.0, h_end - h_start), 2)
                h["duration"] = dur
                h["duration_seconds"] = dur

                if boundaries_changed and grouped_segments:
                    sliced = self._extract_transcript_quote(grouped_segments, h["start"], h["end"])
                    if sliced:
                        h["transcript_quote"] = sliced

                if "signal_badges" in h:
                    h["signal_badges"] = normalize_signal_badges(h.get("signal_badges"))

                thumb_name = f"thumb_{int(h['start'])}.jpg"
                thumb_local_path = os.path.join(target_dir, thumb_name)
                if os.path.exists(thumb_local_path):
                    base_thumb_url = f"/assets/sources/{folder_name}/{thumb_name}"
                    resolved_url, _ = _resolve_existing_thumb_url(
                        base_thumb_url,
                        h.get("thumbnail_url"),
                    )
                    h["thumbnail_url"] = resolved_url
                else:
                    h["thumbnail_url"] = None
                filtered.append(h)
            except Exception as e:
                print(f"[hook-discovery-engine] Failed to sanitize hook: {e}")

        return filtered

    def _merge_persisted_hook_thumbnails(
        self,
        video_info: dict,
        thumb_by_span: Dict[Tuple[float, float], str],
    ) -> None:
        """Atomically merge newly generated thumbnail_url values into hooks.json without clobbering edits."""
        cache_path = self._get_cache_path(video_info)
        if not cache_path or not os.path.exists(cache_path):
            return

        with self._cache_lock:
            try:
                with open(cache_path, "r", encoding="utf-8") as f:
                    disk_hooks = json.load(f)
                if not isinstance(disk_hooks, list):
                    return

                changed = False
                for item in disk_hooks:
                    if not isinstance(item, dict):
                        continue
                    s_val = self._safe_float(item.get("start"))
                    e_val = self._safe_float(item.get("end"))
                    if s_val is None or e_val is None:
                        continue
                    new_url = thumb_by_span.get((round(s_val, 2), round(e_val, 2)))
                    if new_url and item.get("thumbnail_url") != new_url:
                        item["thumbnail_url"] = new_url
                        changed = True

                if changed:
                    os.makedirs(os.path.dirname(cache_path), exist_ok=True)
                    tmp_cache = f"{cache_path}.{uuid.uuid4().hex}.tmp"
                    with open(tmp_cache, "w", encoding="utf-8") as f:
                        json.dump(disk_hooks, f, ensure_ascii=False, indent=2)
                    os.replace(tmp_cache, cache_path)
            except Exception as e:
                print(f"[hook-discovery-engine] Failed to merge hook thumbnails into {cache_path}: {e}")

    def ensure_hook_thumbnails(
        self,
        hooks: list,
        video_info: dict,
        *,
        persist: bool = False,
        on_frame_progress: Optional[Callable[[int, int], None]] = None,
        prefetched_storyboard_sheets: Optional[Dict[str, bytes]] = None,
    ) -> List[Dict[str, Any]]:
        """Batch-extract missing hook thumbnails via local video or YouTube storyboards, with cover fallback."""
        if not hooks:
            return []

        prepared = [dict(h) for h in hooks]
        target_dir = self._resolve_source_dir(video_info)
        if not target_dir:
            return prepared

        folder_name = self._resolve_folder_name(video_info)
        file_path = video_info.get("file_path")
        has_local_media = bool(isinstance(file_path, str) and file_path and os.path.exists(file_path))
        storyboards = video_info.get("storyboards")
        has_storyboards = isinstance(storyboards, list) and len(storyboards) > 0

        requests: List[FrameExtractionRequest] = []
        hook_thumbs: List[Tuple[Dict[str, Any], str, str]] = []
        for h in prepared:
            start_val = self._safe_float(h.get("start"))
            if start_val is None:
                continue
            thumb_name = f"thumb_{int(start_val)}.jpg"
            thumb_local_path = os.path.join(target_dir, thumb_name)
            thumb_url = f"/assets/sources/{folder_name}/{thumb_name}" if folder_name else thumb_name
            hook_thumbs.append((h, thumb_local_path, thumb_url))
            if not os.path.exists(thumb_local_path):
                requests.append(
                    FrameExtractionRequest(
                        timestamp=start_val,
                        output_path=thumb_local_path,
                    )
                )

        extract_results: Dict[str, bool] = {}
        existing_done = max(0, len(hook_thumbs) - len(requests))
        total_thumbs = len(hook_thumbs)

        def _wrapped_progress(done: int, req_total: int) -> None:
            if on_frame_progress is None:
                return
            try:
                on_frame_progress(
                    min(total_thumbs, existing_done + done),
                    total_thumbs or req_total,
                )
            except Exception as exc:
                print(f"[hook-discovery-engine] Frame progress callback error: {exc}")

        if requests and has_local_media and file_path:
            raw_dur = self._safe_float(video_info.get("duration"))
            finite_duration = raw_dur if (raw_dur is not None and raw_dur > 0.0) else None
            extract_kwargs: Dict[str, Any] = {"video_duration": finite_duration}
            if on_frame_progress is not None:
                extract_kwargs["on_frame_complete"] = _wrapped_progress
            res = self.transcoder.extract_frames(
                file_path,
                requests,
                **extract_kwargs,
            )
            if isinstance(res, dict):
                extract_results = res
        elif requests and has_storyboards and isinstance(storyboards, list):
            sb_requests = [(r.timestamp, r.output_path) for r in requests]
            res = self.storyboard_extractor.extract_frames(
                storyboards,
                sb_requests,
                prefetched_sheets=prefetched_storyboard_sheets,
                on_frame_complete=_wrapped_progress if on_frame_progress is not None else None,
                base_dir=target_dir,
            )
            if isinstance(res, dict):
                extract_results = res
        elif on_frame_progress is not None and hook_thumbs:
            try:
                on_frame_progress(len(hook_thumbs), len(hook_thumbs))
            except Exception as exc:
                print(f"[hook-discovery-engine] Frame progress callback error: {exc}")

        cover_fallback_url: Optional[str] = None
        if folder_name and os.path.exists(os.path.join(target_dir, "thumb.jpg")):
            cover_fallback_url = f"/assets/sources/{folder_name}/thumb.jpg"
        elif isinstance(video_info.get("thumbnail_url"), str) and video_info.get("thumbnail_url"):
            cover_fallback_url = str(video_info["thumbnail_url"])

        newly_populated: Dict[Tuple[float, float], str] = {}
        for h, thumb_local_path, thumb_url in hook_thumbs:
            exists = os.path.exists(thumb_local_path) or bool(extract_results.get(thumb_local_path))
            prev_url = h.get("thumbnail_url")
            if exists:
                active_url, versioned_prev = _resolve_existing_thumb_url(thumb_url, prev_url)
                h["thumbnail_url"] = active_url
                if not prev_url or (prev_url != active_url and not versioned_prev):
                    s_val = self._safe_float(h.get("start"))
                    e_val = self._safe_float(h.get("end"))
                    if s_val is not None and e_val is not None:
                        newly_populated[(round(s_val, 2), round(e_val, 2))] = active_url
            else:
                h["thumbnail_url"] = cover_fallback_url

        if persist and newly_populated:
            self._merge_persisted_hook_thumbnails(video_info, newly_populated)

        return prepared

    def hooks_need_hd_upgrade(
        self,
        hooks: list,
        video_info: dict,
        *,
        skip_spans: Optional[Set[Tuple[float, float]]] = None,
    ) -> List[HookThumbnailUpgradeCandidate]:
        """Return hook entries whose disk thumbnail is missing or below the HD threshold."""
        if not hooks:
            return []

        target_dir = self._resolve_source_dir(video_info)
        if not target_dir or not os.path.isdir(target_dir):
            return []

        file_path = video_info.get("file_path")
        if isinstance(file_path, str) and file_path and os.path.exists(file_path):
            return []

        if not is_source_hd_capable(video_info):
            return []

        folder_name = self._resolve_folder_name(video_info)
        candidates: List[HookThumbnailUpgradeCandidate] = []
        for h in hooks:
            if not isinstance(h, dict):
                continue
            start_val = self._safe_float(h.get("start"))
            if start_val is None:
                continue
            end_val = self._safe_float(h.get("end"))
            if skip_spans and end_val is not None:
                if (round(start_val, 2), round(end_val, 2)) in skip_spans:
                    continue

            thumb_name = f"thumb_{int(start_val)}.jpg"
            thumb_local_path = os.path.join(target_dir, thumb_name)
            if os.path.exists(thumb_local_path) and is_thumbnail_hd(thumb_local_path):
                continue

            base_thumb_url = f"/assets/sources/{folder_name}/{thumb_name}" if folder_name else thumb_name
            candidates.append(
                HookThumbnailUpgradeCandidate(
                    hook=h,
                    start=start_val,
                    local_path=thumb_local_path,
                    base_url=base_thumb_url,
                )
            )

        return candidates

    def upgrade_hook_thumbnails(
        self,
        hooks: list,
        video_info: dict,
        *,
        resolve_stream: Callable[[bool], Optional[Dict[str, Any]]],
        skip_spans: Optional[Set[Tuple[float, float]]] = None,
        max_workers: int = 3,
        persist: bool = True,
        on_hook_upgraded: Optional[Callable[[Tuple[float, float], str], None]] = None,
    ) -> List[Dict[str, Any]]:
        """Upgrade low-res storyboard hook thumbnails to 720p keyframes via HTTP Range seeks."""
        if not hooks:
            return []

        prepared = [dict(h) for h in hooks]
        candidates = self.hooks_need_hd_upgrade(prepared, video_info, skip_spans=skip_spans)
        if not candidates:
            return prepared

        extract_fn = getattr(self.transcoder, "extract_frames_from_stream", None)
        if not callable(extract_fn):
            return prepared

        raw_dur = self._safe_float(video_info.get("duration"))
        finite_duration = raw_dur if (raw_dur is not None and raw_dur > 0.0) else None

        newly_populated: Dict[Tuple[float, float], str] = {}
        entries_by_abs_path: Dict[str, List[Tuple[Dict[str, Any], str, Optional[Tuple[float, float]]]]] = {}
        for item in candidates:
            end_val = self._safe_float(item.hook.get("end"))
            span = (round(item.start, 2), round(end_val, 2)) if end_val is not None else None
            entries_by_abs_path.setdefault(os.path.abspath(item.local_path), []).append(
                (item.hook, item.base_url, span)
            )

        notified_paths: Set[str] = set()

        def _mark_path_upgraded(raw_path: str) -> None:
            abs_path = os.path.abspath(raw_path)
            if abs_path in notified_paths or not os.path.exists(abs_path):
                return
            notified_paths.add(abs_path)
            for h_ref, base_url, span in entries_by_abs_path.get(abs_path, ()):
                versioned_url = _versioned_thumbnail_url(base_url, abs_path)
                h_ref["thumbnail_url"] = versioned_url
                if span is not None:
                    newly_populated[span] = versioned_url
                    if on_hook_upgraded is not None:
                        try:
                            on_hook_upgraded(span, versioned_url)
                        except Exception as exc:
                            print(f"[hook-discovery-engine] HD thumbnail callback error: {exc}")

        def _on_stream_frame(path_key: str, ok: bool) -> None:
            if ok:
                _mark_path_upgraded(path_key)

        def _run_pass(pass_candidates: List[HookThumbnailUpgradeCandidate], *, force_refresh: bool, abort_on_auth: bool) -> None:
            bundle = resolve_stream(force_refresh)
            if not isinstance(bundle, dict):
                return
            video_track = bundle.get("video")
            if not isinstance(video_track, dict):
                return
            video_url = video_track.get("url")
            if not isinstance(video_url, str) or not video_url.startswith(("http://", "https://")):
                return
            stream_w = _positive_dimension(video_track.get("width"))
            stream_h = _positive_dimension(video_track.get("height"))
            if (stream_w is not None or stream_h is not None) and max(stream_w or 0, stream_h or 0) < HD_THUMBNAIL_MIN_LONG_EDGE:
                return

            raw_headers = video_track.get("headers")
            video_headers = raw_headers if isinstance(raw_headers, dict) else None
            reqs: List[FrameExtractionRequest] = []
            seen_req_paths: Set[str] = set()
            for item in pass_candidates:
                abs_path = os.path.abspath(item.local_path)
                if abs_path in seen_req_paths:
                    continue
                seen_req_paths.add(abs_path)
                reqs.append(FrameExtractionRequest(timestamp=item.start, output_path=item.local_path))

            if not reqs:
                return

            results = extract_fn(
                video_url,
                reqs,
                video_headers=video_headers,
                video_duration=finite_duration,
                max_workers=max_workers,
                abort_on_auth_error=abort_on_auth,
                on_frame_complete=_on_stream_frame,
            )
            if isinstance(results, dict):
                for raw_path, ok in results.items():
                    if ok:
                        _mark_path_upgraded(raw_path)

        try:
            _run_pass(candidates, force_refresh=False, abort_on_auth=True)
        except StreamAuthError:
            remaining = [
                item for item in candidates
                if os.path.abspath(item.local_path) not in notified_paths and not is_thumbnail_hd(item.local_path)
            ]
            if remaining:
                try:
                    _run_pass(remaining, force_refresh=True, abort_on_auth=False)
                except Exception as retry_exc:
                    print(f"[hook-discovery-engine] HD thumbnail retry skipped: {retry_exc}")
        except Exception as exc:
            print(f"[hook-discovery-engine] HD thumbnail upgrade skipped: {exc}")

        if persist and newly_populated:
            self._merge_persisted_hook_thumbnails(video_info, newly_populated)

        return prepared

    def sanitize_and_prepare_hooks(
        self,
        raw_hooks: list,
        video_info: dict,
        min_duration: Optional[float] = None,
        max_duration: Optional[float] = None,
        grouped_segments: Optional[list] = None,
        on_frame_progress: Optional[Callable[[int, int], None]] = None,
        prefetched_storyboard_sheets: Optional[Dict[str, bytes]] = None,
    ) -> List[Dict[str, Any]]:
        """Filter, clamp boundaries, re-slice modified quotes, and batch-extract hook thumbnails."""
        sanitized = self.sanitize_hooks(
            raw_hooks,
            video_info,
            min_duration=min_duration,
            max_duration=max_duration,
            grouped_segments=grouped_segments,
        )
        return self.ensure_hook_thumbnails(
            sanitized,
            video_info,
            persist=False,
            on_frame_progress=on_frame_progress,
            prefetched_storyboard_sheets=prefetched_storyboard_sheets,
        )
