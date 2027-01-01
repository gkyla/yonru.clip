import inspect
import math
import os
import json
import tempfile
import threading
import time
import uuid
from concurrent.futures import Future, ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from typing import Optional, Dict, Any, List, Callable, Set, Tuple, TypeGuard
from core.clip_session_store import ClipSessionStore, CANONICAL_DEFAULT_STYLE_SETTINGS, CANONICAL_DEFAULT_COVER_CONFIG
from core.content_modes import (
    CONTENT_MODE_GAMING,
    DEFAULT_CONTENT_MODE,
    normalize_content_mode,
    resolve_analysis_config,
)
from core.discovery_signals import (
    normalize_chapters,
    normalize_discovery_signals,
    normalize_heatmap,
)
from core.facecam_region import normalize_facecam_box
from core.gemini_errors import HookDiscoveryCancelledError, HookDiscoveryError, no_hooks_found_error
from core.gemini_models import DEFAULT_GEMINI_MODEL, normalize_gemini_model
from core.hook_discovery_engine import HookDiscoveryOptions
from core.job_store import JobStore
from core.youtube_client import AbstractYouTubeClient
from core.youtube_errors import YouTubeDownloadCancelledError, YouTubeDownloadError


@dataclass(frozen=True)
class _ThumbUpgradePlan:
    needs_missing_backfill: bool = False
    needs_hd_upgrade: bool = False
    video_key: str = ""
    resolved_url: Optional[str] = None
    ready_spans: Set[Tuple[float, float]] = field(default_factory=set)


class _FetchEtaEstimator:
    """EMA-smoothed fetch ETA estimator that suppresses noisy early samples."""

    def __init__(self, *, min_elapsed: float = 1.5, min_percent: float = 5.0, alpha: float = 0.35) -> None:
        self._started_at = time.monotonic()
        self._min_elapsed = min_elapsed
        self._min_percent = min_percent
        self._alpha = alpha
        self._ema_rate: Optional[float] = None
        self._last_time: Optional[float] = None
        self._last_pct: Optional[float] = None

    def update(self, percent: float) -> Optional[float]:
        now = time.monotonic()
        pct = max(0.0, min(100.0, float(percent)))
        elapsed = max(0.0, now - self._started_at)

        if self._last_time is not None and self._last_pct is not None:
            dt = now - self._last_time
            dp = pct - self._last_pct
            if dt >= 0.25 and dp > 0.0:
                inst_rate = dp / dt
                if self._ema_rate is None:
                    self._ema_rate = inst_rate
                else:
                    self._ema_rate = (self._alpha * inst_rate) + ((1.0 - self._alpha) * self._ema_rate)
                self._last_time = now
                self._last_pct = pct
        elif elapsed > 0.0 and pct > 0.0:
            self._last_time = now
            self._last_pct = pct
            if pct >= self._min_percent:
                self._ema_rate = pct / elapsed

        if elapsed < self._min_elapsed or pct < self._min_percent or pct >= 99.0:
            return None
        rate = self._ema_rate
        if rate is None or rate <= 0.01:
            return None
        return round(max(0.0, (100.0 - pct) / rate), 1)


class ClipWorkflowCoordinator:
    def __init__(
        self,
        job_store,
        asset_repository,
        youtube_client,
        speech_transcriber,
        prompt_repository,
        config_store,
        face_tracker=None,
        clip_session_store=None,
        hook_discovery_engine=None,
        stream_proxy=None,
        audio_signal_analyzer=None,
        preview_stream_cache=None,
        facecam_detector=None,
    ):
        self.jobs = job_store
        self.asset_repository = asset_repository
        self.youtube_client = youtube_client
        self.speech_transcriber = speech_transcriber
        self.prompt_repository = prompt_repository
        self.config_store = config_store
        self.face_tracker = face_tracker
        self.facecam_detector = facecam_detector
        self._facecam_detect_locks_guard = threading.Lock()
        self._facecam_detect_locks: Dict[str, threading.Lock] = {}
        self.stream_proxy = stream_proxy
        self.preview_stream_cache = (
            preview_stream_cache
            if preview_stream_cache is not None
            else getattr(stream_proxy, "cache", None)
        )
        self.audio_signal_analyzer = audio_signal_analyzer
        self._active_extractions_lock = threading.Lock()
        self._active_extractions: Set[Tuple[str, str]] = set()
        self._thumb_upgrade_lock = threading.Lock()
        self._thumb_upgrade_attempted_videos: Set[str] = set()
        self._thumb_upgrade_in_flight: Set[str] = set()

        if hook_discovery_engine is not None:
            self.hook_discovery_engine = hook_discovery_engine
        else:
            from core.hook_discovery_engine import HookDiscoveryEngine
            transcoder = getattr(self.asset_repository, "transcoder", None)
            self.hook_discovery_engine = HookDiscoveryEngine(
                config_store=self.config_store,
                prompt_repository=self.prompt_repository,
                media_transcoder=transcoder,
            )

        if clip_session_store is not None:
            self._clip_session_store = clip_session_store
        else:
            raw_out = getattr(self.asset_repository, "output_dir", None)
            output_dir = raw_out if isinstance(raw_out, str) and raw_out else "temp_assets"
            raw_clips = getattr(self.asset_repository, "clips_dir", None)
            clips_dir = raw_clips if isinstance(raw_clips, str) and raw_clips else os.path.join(output_dir, "clips")
            self._clip_session_store = ClipSessionStore(
                clips_dir=clips_dir,
                output_dir=output_dir,
                config_store=self.config_store,
                face_tracker=self.face_tracker,
                media_transcoder=getattr(self.asset_repository, "transcoder", None),
            )

    @property
    def clip_session_store(self) -> ClipSessionStore:
        return self._clip_session_store

    @clip_session_store.setter
    def clip_session_store(self, value: Any) -> None:
        self._clip_session_store = value

    @staticmethod
    def _job_video_info(job: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        if not isinstance(job, dict):
            return {}
        raw = job.get("video_info")
        return raw if isinstance(raw, dict) else {}

    def _resolve_source_dir(
        self,
        video_info: Optional[Dict[str, Any]],
        *,
        full_path: Optional[str] = None,
    ) -> Optional[str]:
        if isinstance(video_info, dict):
            folder_path = video_info.get("folder_path")
            if isinstance(folder_path, str) and folder_path:
                return folder_path
            file_path = video_info.get("file_path")
            if isinstance(file_path, str) and file_path:
                return os.path.dirname(file_path)
        if isinstance(full_path, str) and full_path:
            return os.path.dirname(full_path)
        if isinstance(video_info, dict):
            folder_name = video_info.get("folder_name")
            source_root = getattr(self.asset_repository, "source_dir", None)
            if isinstance(folder_name, str) and folder_name and isinstance(source_root, str) and source_root:
                return os.path.join(source_root, folder_name)
        return None

    def _resolve_folder_name(self, video_info: Optional[Dict[str, Any]]) -> Optional[str]:
        if not isinstance(video_info, dict):
            return None
        folder_name = video_info.get("folder_name")
        if isinstance(folder_name, str) and folder_name:
            return folder_name
        file_path = video_info.get("file_path")
        if isinstance(file_path, str) and file_path:
            return os.path.basename(os.path.dirname(file_path))
        folder_path = video_info.get("folder_path")
        if isinstance(folder_path, str) and folder_path:
            return os.path.basename(folder_path)
        return None

    @staticmethod
    def _is_positive_number(value: Any) -> bool:
        return (
            isinstance(value, (int, float))
            and not isinstance(value, bool)
            and math.isfinite(float(value))
            and float(value) > 0
        )

    @staticmethod
    def _has_local_source_file(file_path: Any) -> TypeGuard[str]:
        return bool(
            isinstance(file_path, str)
            and file_path
            and os.path.basename(file_path) != "preview.mp4"
            and os.path.exists(file_path)
        )

    def _resolve_video_id_from_job(self, job: Optional[Dict[str, Any]], video_info: Dict[str, Any]) -> Optional[str]:
        vid = video_info.get("video_id")
        if isinstance(vid, str) and vid:
            return vid
        url = job.get("url") if isinstance(job, dict) else None
        if isinstance(url, str) and url and hasattr(self.youtube_client, "extract_video_id"):
            try:
                extracted = self.youtube_client.extract_video_id(url)
                if isinstance(extracted, str) and extracted:
                    return extracted
            except Exception:
                pass
        return None

    @staticmethod
    def _build_stage_entry(
        stage_id: str,
        label: str,
        *,
        status: str = "pending",
        percent: float = 0.0,
        eta_seconds: Optional[float] = None,
        estimated_seconds: Optional[float] = None,
        is_estimated: bool = False,
        parallel_group: Optional[str] = None,
        detail: Optional[str] = None,
        started_at: Optional[float] = None,
        completed_at: Optional[float] = None,
        duration_seconds: Optional[float] = None,
    ) -> Dict[str, Any]:
        return {
            "id": stage_id,
            "label": label,
            "status": status,
            "percent": round(max(0.0, min(100.0, float(percent))), 1),
            "eta_seconds": round(max(0.0, float(eta_seconds)), 1) if eta_seconds is not None else None,
            "estimated_seconds": round(max(0.0, float(estimated_seconds)), 1) if estimated_seconds is not None else None,
            "is_estimated": bool(is_estimated),
            "parallel_group": parallel_group,
            "detail": detail,
            "started_at": started_at,
            "completed_at": completed_at,
            "duration_seconds": duration_seconds,
        }

    _ANALYSIS_ETA_BOUNDS_BY_MODEL: Dict[str, Tuple[float, float]] = {
        "gemini-3.5-flash-lite": (12.0, 28.0),
        "gemini-3.6-flash": (16.0, 38.0),
        "gemini-helium": (25.0, 65.0),
        "gemini-4-hydrogen": (25.0, 65.0),
        "gemini-3.8-flash": (25.0, 65.0),
        "gemini-4-neon": (30.0, 75.0),
        "gemini-4-carbon": (40.0, 95.0),
    }

    def _resolve_active_model_name(self) -> str:
        getter = getattr(self.hook_discovery_engine, "get_active_model_name", None)
        if callable(getter):
            try:
                value = getter()
                if isinstance(value, str) and value.strip():
                    return value
            except Exception:
                pass
        return DEFAULT_GEMINI_MODEL

    @classmethod
    def _build_cached_reanalysis_stages(
        cls,
        started_at: float,
        *,
        analysis_estimated_seconds: Optional[float] = None,
    ) -> List[Dict[str, Any]]:
        initial_est = (
            analysis_estimated_seconds
            if analysis_estimated_seconds is not None
            else cls._estimate_analysis_seconds(model_name=DEFAULT_GEMINI_MODEL)
        )
        return [
            cls._build_stage_entry(
                "cache_lookup",
                "Cache Lookup",
                status="active",
                percent=10.0,
                eta_seconds=1.5,
                is_estimated=False,
                detail="Verifying cached video & transcript",
                started_at=started_at,
            ),
            cls._build_stage_entry(
                "analysis",
                "AI Analysis",
                status="pending",
                percent=0.0,
                eta_seconds=None,
                estimated_seconds=initial_est,
                is_estimated=True,
                detail="Waiting",
            ),
            cls._build_stage_entry(
                "previews",
                "Visual Previews",
                status="pending",
                percent=0.0,
                eta_seconds=None,
                is_estimated=False,
                detail="Waiting",
            ),
        ]

    @classmethod
    def _estimate_analysis_seconds(
        cls,
        transcript_segments: Optional[list] = None,
        duration_seconds: Any = None,
        model_name: Optional[str] = None,
    ) -> float:
        normalized = normalize_gemini_model(model_name)
        min_sec, max_sec = cls._ANALYSIS_ETA_BOUNDS_BY_MODEL.get(normalized, (25.0, 65.0))
        if isinstance(duration_seconds, (int, float)) and not isinstance(duration_seconds, bool) and duration_seconds > 0:
            scale = min(1.0, max(0.0, (float(duration_seconds) - 60.0) / 3540.0))
        elif transcript_segments:
            scale = min(1.0, max(0.0, (len(transcript_segments) - 100.0) / 3500.0))
        else:
            scale = 0.25
        return round(min_sec + scale * (max_sec - min_sec), 1)

    @staticmethod
    def _accepts_kwarg(fn: Any, kwarg_name: str, *, allow_var_keyword: bool = True) -> bool:
        target = fn
        side_effect = getattr(fn, "side_effect", None)
        if callable(side_effect):
            target = side_effect
        try:
            sig = inspect.signature(target)
        except (TypeError, ValueError):
            return False
        for param in sig.parameters.values():
            if param.name == kwarg_name:
                return True
            if allow_var_keyword and param.kind == inspect.Parameter.VAR_KEYWORD:
                return True
        return False

    @staticmethod
    def _extract_valid_fast_info(raw: Any) -> Optional[Dict[str, Any]]:
        if not isinstance(raw, dict):
            return None
        title = raw.get("title")
        if not isinstance(title, str) or not title.strip():
            return None
        channel = raw.get("channel")
        if channel is not None and not isinstance(channel, str):
            channel = None
        if title.strip().lower() == "unknown" and (not channel or channel == "Unknown Channel"):
            return None
        dur = raw.get("duration")
        duration = (
            float(dur)
            if isinstance(dur, (int, float)) and not isinstance(dur, bool) and dur > 0
            else None
        )
        vid = raw.get("id")
        return {
            "id": vid if isinstance(vid, str) and vid else None,
            "title": title,
            "channel": channel,
            "duration": duration,
        }

    def _hydrate_early_video_info(
        self,
        job_id: str,
        raw_info: Optional[Dict[str, Any]],
        resolved_video_id: Optional[str],
    ) -> Optional[Dict[str, Any]]:
        valid = self._extract_valid_fast_info(raw_info)
        if valid is None:
            return None
        vid = valid.get("id") or resolved_video_id
        current_job = self.jobs.get_job(job_id) or {}
        existing = self._job_video_info(current_job)
        merged = dict(existing)
        if vid and not merged.get("video_id"):
            merged["video_id"] = vid
        if valid.get("title"):
            merged["title"] = valid["title"]
        if valid.get("channel"):
            merged["channel"] = valid["channel"]
        if valid.get("duration") is not None:
            merged["duration"] = valid["duration"]
        if vid and not merged.get("thumbnail_url"):
            merged["thumbnail_url"] = f"https://img.youtube.com/vi/{vid}/hqdefault.jpg"
        self.jobs.update_job(job_id, video_info=merged)
        return valid

    def _mark_active_stages_error(self, job_id: str, reason: Optional[str] = None) -> None:
        job = self.jobs.get_job(job_id)
        if not job:
            return
        stages = job.get("stages")
        if not isinstance(stages, list):
            return
        for stage in stages:
            if isinstance(stage, dict) and stage.get("status") == "active" and stage.get("id"):
                self.jobs.update_stage(
                    job_id,
                    str(stage["id"]),
                    status="error",
                    detail=reason or stage.get("detail"),
                )

    def get_or_create_crop_map(
        self, folder_name: str, clip_id: str, tracker: Optional[Any] = None
    ) -> Dict[str, Any]:
        """
        Generates, caches, and returns Auto-Reframe crop_map.json for a clip.
        Validates path traversal on folder_name and clip_id.
        """
        inspection = self.clip_session_store.inspect_clip(folder_name, clip_id)
        if not inspection.has_video:
            raise FileNotFoundError("Clip video not found")

        active_tracker = tracker or getattr(self, "face_tracker", None)
        points = self.clip_session_store.ensure_crop_map(
            folder_name,
            clip_id,
            video_path=inspection.video_path,
            tracker=active_tracker,
        )
        return {"status": "ready", "crop_map": points}

    def _get_facecam_detector(self) -> Any:
        if self.facecam_detector is None:
            from core.facecam_detector import FacecamDetector

            self.facecam_detector = FacecamDetector()
        return self.facecam_detector

    def _get_facecam_detect_lock(self, folder_name: str) -> threading.Lock:
        with self._facecam_detect_locks_guard:
            lock = self._facecam_detect_locks.get(folder_name)
            if lock is None:
                lock = threading.Lock()
                self._facecam_detect_locks[folder_name] = lock
            return lock

    def _sync_job_source_facecam_box(
        self,
        folder_name: str,
        facecam_box: Optional[Dict[str, float]],
        *,
        job_id: Optional[str] = None,
    ) -> None:
        sync_fn = getattr(self.jobs, "sync_source_facecam_box", None)
        if callable(sync_fn):
            sync_fn(folder_name, facecam_box)
        if job_id is not None:
            job = self.jobs.get_job(job_id)
            if isinstance(job, dict) and isinstance(job.get("video_info"), dict):
                updated_vinfo = dict(job["video_info"])
                updated_vinfo["facecam_box"] = (
                    dict(facecam_box) if facecam_box is not None else None
                )
                self.jobs.update_job(job_id, video_info=updated_vinfo)

    def _resolve_sample_video_for_facecam(
        self, folder_name: str, clip_id: Optional[str] = None
    ) -> str:
        if clip_id is not None and clip_id.strip():
            inspection = self.clip_session_store.inspect_clip(folder_name, clip_id)
            if inspection.has_video:
                return inspection.video_path

        cached = self.asset_repository.get_cached_video_by_folder(folder_name)
        if isinstance(cached, dict):
            file_path = cached.get("file_path")
            if isinstance(file_path, str) and os.path.isfile(file_path):
                return file_path
            folder_path = cached.get("folder_path")
            if isinstance(folder_path, str) and folder_path:
                full_candidate = os.path.join(folder_path, "full.mp4")
                if os.path.isfile(full_candidate):
                    return full_candidate

        latest_clip_video = self.clip_session_store.find_latest_clip_video(folder_name)
        if latest_clip_video:
            return latest_clip_video

        raise FileNotFoundError(
            f"No local source or clip video found for facecam detection in '{folder_name}'."
        )

    def redetect_source_facecam(
        self, folder_name: str, clip_id: Optional[str] = None
    ) -> Dict[str, Any]:
        """Re-run FacecamDetector on a source video (or clip fallback) and persist the result."""
        self.asset_repository.get_source_facecam_box(folder_name)
        sample_video = self._resolve_sample_video_for_facecam(folder_name, clip_id=clip_id)

        with self._get_facecam_detect_lock(folder_name):
            detected = self._get_facecam_detector().detect_facecam(sample_video)
            saved = self.asset_repository.set_source_facecam_box(folder_name, detected)

        self._sync_job_source_facecam_box(folder_name, saved)
        return {
            "status": "ok",
            "folder_name": folder_name,
            "facecam_box": saved,
            "detected": saved is not None,
        }

    def _is_gaming_source(
        self,
        video_info: Optional[Dict[str, Any]] = None,
        folder_name: Optional[str] = None,
    ) -> bool:
        mode = video_info.get("content_mode") if isinstance(video_info, dict) else None
        if mode is None and folder_name:
            get_cached = getattr(self.asset_repository, "get_cached_video_by_folder", None)
            if callable(get_cached):
                try:
                    cached = get_cached(folder_name)
                except Exception:
                    cached = None
                if isinstance(cached, dict):
                    mode = cached.get("content_mode")
        return normalize_content_mode(mode) == CONTENT_MODE_GAMING

    def _has_clip_style_manifest(
        self, folder_name: Optional[str], clip_id: Optional[str]
    ) -> bool:
        if not folder_name or not clip_id:
            return False
        try:
            clip_dir = self.clip_session_store.resolve_clip_dir(folder_name, clip_id)
        except ValueError:
            return False
        return os.path.exists(os.path.join(clip_dir, "style_settings.json"))

    def _resolve_gaming_source_facecam(
        self,
        folder_name: str,
        sample_video_path: str,
        *,
        job_id: Optional[str] = None,
    ) -> Optional[Dict[str, float]]:
        with self._get_facecam_detect_lock(folder_name):
            checked = False
            cached_box: Optional[Dict[str, float]] = None
            get_state = getattr(self.asset_repository, "get_source_facecam_state", None)
            if callable(get_state):
                try:
                    raw_state = get_state(folder_name)
                    if isinstance(raw_state, tuple) and len(raw_state) == 2:
                        checked = bool(raw_state[0])
                        cached_box = normalize_facecam_box(raw_state[1])
                except (FileNotFoundError, ValueError):
                    checked = False
                    cached_box = None
            else:
                get_box = getattr(self.asset_repository, "get_source_facecam_box", None)
                if callable(get_box):
                    try:
                        cached_box = normalize_facecam_box(get_box(folder_name))
                        checked = cached_box is not None
                    except (FileNotFoundError, ValueError):
                        checked = False
                        cached_box = None

            if checked:
                self._sync_job_source_facecam_box(folder_name, cached_box, job_id=job_id)
                return cached_box

            try:
                detected = self._get_facecam_detector().detect_facecam(sample_video_path)
            except Exception as exc:
                print(
                    f"[facecam] Detection failed for {folder_name}, falling back to landscape: {exc}"
                )
                return None

            saved = normalize_facecam_box(detected)
            set_fn = getattr(self.asset_repository, "set_source_facecam_box", None)
            if callable(set_fn):
                try:
                    saved = normalize_facecam_box(set_fn(folder_name, detected))
                except (FileNotFoundError, OSError, ValueError) as exc:
                    print(f"[facecam] Could not cache facecam box for {folder_name}: {exc}")
            self._sync_job_source_facecam_box(folder_name, saved, job_id=job_id)
            return saved

    def _prepare_clip_layout_metadata(
        self,
        folder_name: str,
        clip_id: str,
        video_path: str,
        *,
        is_gaming: bool,
        had_style_before: bool,
        job_id: Optional[str] = None,
    ) -> None:
        if is_gaming:
            resolved_box = self._resolve_gaming_source_facecam(
                folder_name, video_path, job_id=job_id
            )
            if not had_style_before:
                self.clip_session_store.initialize_gaming_clip_layout(
                    folder_name, clip_id, resolved_box
                )
        else:
            self.clip_session_store.ensure_crop_map(
                folder_name,
                clip_id,
                video_path=video_path,
                tracker=getattr(self, "face_tracker", None),
            )

    def get_job_summary(self, job_id: str) -> Dict[str, Any]:
        """
        Return a lightweight JobStore poll projection for job status, video metadata, and cut clip summary.
        """
        job = self.jobs.get_job(job_id)
        if not job:
            raise KeyError(f"Job {job_id} not found")

        response: Dict[str, Any] = {
            "job_id": job_id,
            "status": job.get("status", "unknown"),
            "error": job.get("error"),
            "error_detail": job.get("error_detail"),
            "download_percent": job.get("download_percent", 0.0),
            "fetch_eta_seconds": job.get("fetch_eta_seconds"),
            "fetch_from_cache": job.get("fetch_from_cache"),
        }

        vinfo = job.get("video_info")
        if isinstance(vinfo, dict) and vinfo:
            _heatmap = vinfo.get("heatmap") or []
            folder_name = self._resolve_folder_name(vinfo)
            has_local_video = (
                bool(vinfo.get("has_local_video"))
                if isinstance(vinfo.get("has_local_video"), bool)
                else self._has_local_source_file(vinfo.get("file_path"))
            )
            video_id = self._resolve_video_id_from_job(job, vinfo)
            source_facecam_box = normalize_facecam_box(vinfo.get("facecam_box"))
            response["video"] = {
                "video_id": video_id,
                "title": vinfo.get("title"),
                "channel": vinfo.get("channel"),
                "duration": vinfo.get("duration"),
                "thumbnail_url": vinfo.get("thumbnail_url"),
                "has_heatmap": len(_heatmap) > 0,
                "heatmap_segments": len(_heatmap),
                "chapters": list(vinfo.get("chapters") or []),
                "asset_url": vinfo.get("asset_url") if has_local_video else None,
                "folder_name": folder_name,
                "has_local_video": has_local_video,
                "content_mode": normalize_content_mode(vinfo.get("content_mode")),
                "facecam_box": source_facecam_box,
            }
            response["source_facecam_box"] = source_facecam_box
            if folder_name is not None:
                response["folder_name"] = folder_name
        elif job.get("clip_path"):
            artifacts = self.clip_session_store.resolve_clip_artifacts(
                video_path=job["clip_path"]
            )
            if artifacts is not None:
                response["folder_name"] = artifacts.folder_name

        if isinstance(job.get("stages"), list):
            response["stages"] = job["stages"]
        if isinstance(job.get("pipeline_started_at"), (int, float)) and not isinstance(job.get("pipeline_started_at"), bool):
            response["pipeline_started_at"] = job["pipeline_started_at"]

        if job.get("clip"):
            response["clip"] = {
                "asset_url": job["clip"].get("asset_url"),
                "duration": job["clip"].get("duration"),
                "start": job["clip"].get("start"),
                "end": job["clip"].get("end"),
                "theme": job["clip"].get("theme"),
                "transcript_quote": job["clip"].get("transcript_quote", ""),
            }

        if job.get("hooks"):
            response["hooks"] = job["hooks"]

        if isinstance(job.get("saved_hooks"), list):
            response["saved_hooks"] = job["saved_hooks"]

        if isinstance(job.get("replaced_clip_id"), str) and job["replaced_clip_id"]:
            response["replaced_clip_id"] = job["replaced_clip_id"]

        response["thumbnail_upgrade_pending"] = bool(job.get("thumbnail_upgrade_pending", False))

        return response

    def extract_clip_cover(self, job_id: str, timestamp: Optional[float] = None) -> Dict[str, Any]:
        """
        Extracts a single frame from the clip video as a custom Cover Slide frame (cover.jpg)
        with timestamp bounds clamping, strictly leaving the Clip Thumbnail (thumbnail.jpg) intact.
        """
        job = self.jobs.get_job(job_id)
        if not job:
            raise KeyError(f"Job {job_id} not found")

        clip_path = job.get("clip_path")
        artifacts = (
            self.clip_session_store.resolve_clip_artifacts(video_path=clip_path)
            if clip_path
            else None
        )
        if artifacts is None or not os.path.exists(artifacts.video_path):
            raise ValueError("No clip available. Extract a clip first.")

        return self.clip_session_store.extract_cover_frame(
            artifacts.folder_name,
            artifacts.clip_id,
            timestamp=timestamp,
        )


    def extract_clip_thumbnail(self, job_id: str, timestamp: Optional[float] = None) -> Dict[str, Any]:
        """Backward compatibility alias for extract_clip_cover."""
        return self.extract_clip_cover(job_id=job_id, timestamp=timestamp)


    def delete_source_video(self, folder_name: str) -> Dict[str, Any]:
        """Cancel active background jobs matching folder/video_id and purge source & clip assets."""
        if not folder_name:
            raise ValueError("Folder name must not be empty")

        cancelled = self.jobs.cancel_source_jobs(
            folder_name,
            reason="Source video deleted by user.",
            active_only=True,
        )
        if cancelled:
            print(f"[delete] Cancelled {cancelled} active background job(s) for deleted source {folder_name}")

        source_deleted = 1 if self.asset_repository.delete_cached_video(folder_name) else 0
        clips_deleted = self.clip_session_store.delete_source_clips(folder_name, job_store=self.jobs)
        if self.stream_proxy is not None and hasattr(self.stream_proxy, "delete_video_cache"):
            vid = folder_name[-11:] if len(folder_name) >= 12 and folder_name[-12] == "_" else folder_name
            try:
                self.stream_proxy.delete_video_cache(vid)
            except Exception as exc:
                print(f"[delete] Warning: failed to remove preview stream cache for {vid}: {exc}")
        total_deleted = source_deleted + (1 if clips_deleted > 0 else 0)

        return {"deleted": total_deleted, "folder": folder_name}

    @staticmethod
    def _parse_span_bounds(raw_start: Any, raw_end: Any) -> Optional[Tuple[float, float]]:
        if raw_start is None or raw_end is None or isinstance(raw_start, bool) or isinstance(raw_end, bool):
            return None
        try:
            start = float(raw_start)
            end = float(raw_end)
            return (round(start, 2), round(end, 2))
        except (TypeError, ValueError):
            return None

    def _find_ready_clip_hook_spans(
        self,
        folder_name: Optional[str],
        hooks: List[Dict[str, Any]],
    ) -> Set[Tuple[float, float]]:
        """Return rounded (start, end) hook spans that already have a rendered 1080p Clip Thumbnail."""
        if not folder_name or not hooks:
            return set()
        try:
            if isinstance(self.clip_session_store, ClipSessionStore):
                clips = self.clip_session_store.list_clips_for_source(folder_name)
            else:
                list_for_source = getattr(self.clip_session_store, "list_clips_for_source", None)
                if callable(list_for_source):
                    clips = list_for_source(folder_name)
                else:
                    list_fn = getattr(self.clip_session_store, "list_all_clips", None)
                    if not callable(list_fn):
                        return set()
                    clips = list_fn()
        except Exception:
            return set()
        if not isinstance(clips, list):
            return set()

        folder_clips: List[Tuple[float, float]] = []
        for clip in clips:
            if not isinstance(clip, dict):
                continue
            thumb_url = clip.get("thumbnail_url")
            if (
                clip.get("folder_name") != folder_name
                or not isinstance(thumb_url, str)
                or not thumb_url.endswith("/thumbnail.jpg")
            ):
                continue
            parsed = self._parse_span_bounds(clip.get("start_time"), clip.get("end_time"))
            if parsed is not None and parsed[1] > parsed[0]:
                folder_clips.append(parsed)

        if not folder_clips:
            return set()

        matched: Set[Tuple[float, float]] = set()
        for item in hooks:
            if not isinstance(item, dict):
                continue
            span = self._parse_span_bounds(item.get("start"), item.get("end"))
            if span is None:
                continue
            h_start, h_end = span
            if h_start < 0 or h_end <= 0:
                continue
            expected_start_buffered = max(0, math.floor(h_start - 2.0 + 1e-9))
            expected_start_legacy = max(0, math.floor(h_start + 1e-9))
            expected_end = math.ceil(h_end - 1e-9)
            buffered_valid = expected_end > expected_start_buffered
            legacy_valid = expected_end > expected_start_legacy
            if not buffered_valid and not legacy_valid:
                continue
            for c_start, c_end in folder_clips:
                if abs(c_end - expected_end) < 1e-6 and (
                    (buffered_valid and abs(c_start - expected_start_buffered) < 1e-6)
                    or (legacy_valid and abs(c_start - expected_start_legacy) < 1e-6)
                ):
                    matched.add(span)
                    break
        return matched

    def _resolve_thumbnail_upgrade_plan(
        self,
        video_info: Dict[str, Any],
        hooks: List[Dict[str, Any]],
        *,
        fallback_url: Optional[str] = None,
    ) -> _ThumbUpgradePlan:
        """Determine whether missing storyboard backfill and/or 720p HD upgrade should run."""
        file_path = video_info.get("file_path")
        has_local_media = bool(file_path and os.path.exists(str(file_path)))
        storyboards = video_info.get("storyboards")
        has_storyboards = isinstance(storyboards, list) and len(storyboards) > 0
        has_missing = bool(hooks and any(not h.get("thumbnail_url") for h in hooks))
        needs_missing_backfill = has_missing and (has_local_media or has_storyboards)

        raw_vid = video_info.get("video_id")
        video_id = raw_vid if isinstance(raw_vid, str) and raw_vid else None
        resolved_url: Optional[str] = None
        if video_id:
            resolved_url = f"https://youtube.com/watch?v={video_id}"
        elif isinstance(fallback_url, str) and fallback_url.startswith(("http://", "https://")):
            resolved_url = fallback_url

        folder_name = self._resolve_folder_name(video_info)
        video_key = str(video_id or folder_name or resolved_url or "")

        needs_hd_upgrade = False
        ready_spans: Set[Tuple[float, float]] = set()
        resolve_fn = getattr(self.youtube_client, "resolve_thumbnail_stream", None)
        if hooks and callable(resolve_fn) and resolved_url and video_key:
            with self._thumb_upgrade_lock:
                already_handled = (
                    video_key in self._thumb_upgrade_attempted_videos
                    or video_key in self._thumb_upgrade_in_flight
                )
            if not already_handled:
                ready_spans = self._find_ready_clip_hook_spans(folder_name, hooks)
                check_fn = getattr(self.hook_discovery_engine, "hooks_need_hd_upgrade", None)
                if callable(check_fn):
                    try:
                        candidates = check_fn(hooks, video_info, skip_spans=ready_spans)
                        needs_hd_upgrade = bool(candidates)
                    except Exception:
                        needs_hd_upgrade = False

        return _ThumbUpgradePlan(
            needs_missing_backfill=needs_missing_backfill,
            needs_hd_upgrade=needs_hd_upgrade,
            video_key=video_key,
            resolved_url=resolved_url,
            ready_spans=ready_spans,
        )

    def _apply_hook_thumbnail_updates(
        self,
        job_id: str,
        thumb_by_span: Dict[Tuple[float, float], str],
        fallback_hooks: List[Dict[str, Any]],
        *,
        overwrite_existing: bool,
    ) -> bool:
        """Merge hook thumbnail_url updates into JobStore when the job is still active."""
        if not thumb_by_span:
            return False
        with self._thumb_upgrade_lock:
            if isinstance(self.jobs, JobStore):
                return self.jobs.update_hook_thumbnails(
                    job_id,
                    thumb_by_span,
                    fallback_hooks=fallback_hooks,
                    overwrite_existing=overwrite_existing,
                )
            job = self.jobs.get_job(job_id)
            if not job or job.get("status") in ("error", "cancelled"):
                return False
            existing_hooks = job.get("hooks")
            source_hooks = (
                existing_hooks
                if isinstance(existing_hooks, list) and existing_hooks
                else fallback_hooks
            )
            updated_hooks: List[Dict[str, Any]] = []
            changed = False
            for item in source_hooks:
                copied = dict(item)
                key = self._parse_span_bounds(copied.get("start"), copied.get("end"))
                new_url = thumb_by_span.get(key) if key is not None else None
                if new_url and (overwrite_existing or not copied.get("thumbnail_url")):
                    if copied.get("thumbnail_url") != new_url:
                        copied["thumbnail_url"] = new_url
                        changed = True
                updated_hooks.append(copied)
            if changed:
                self.jobs.update_job(job_id, hooks=updated_hooks)
            return changed

    def _backfill_cached_hook_thumbnails(
        self,
        job_id: str,
        video_info: Dict[str, Any],
        hooks: List[Dict[str, Any]],
        *,
        run_missing_backfill: bool = True,
        run_hd_upgrade: bool = False,
        video_key: str = "",
        resolved_url: Optional[str] = None,
        ready_spans: Optional[Set[Tuple[float, float]]] = None,
    ) -> None:
        """Extract missing hook thumbnails and/or upgrade to 720p keyframes in the background."""
        has_unpersisted_updates = False
        try:
            if isinstance(self.jobs, JobStore):
                status = self.jobs.get_job_status(job_id)
                if status is None or status in ("error", "cancelled"):
                    return
            else:
                job = self.jobs.get_job(job_id)
                if not job or job.get("status") in ("error", "cancelled"):
                    return

            active_hooks = [dict(h) for h in hooks]
            if run_missing_backfill:
                backfilled = self.hook_discovery_engine.ensure_hook_thumbnails(
                    active_hooks, video_info, persist=True
                )
                active_hooks = backfilled
                thumb_by_span: Dict[Tuple[float, float], str] = {}
                for item in backfilled:
                    url = item.get("thumbnail_url")
                    span = self._parse_span_bounds(item.get("start"), item.get("end"))
                    if url and span is not None:
                        thumb_by_span[span] = str(url)
                if self._apply_hook_thumbnail_updates(
                    job_id,
                    thumb_by_span,
                    backfilled,
                    overwrite_existing=False,
                ):
                    has_unpersisted_updates = True

            if run_hd_upgrade and resolved_url:
                resolve_fn = getattr(self.youtube_client, "resolve_thumbnail_stream", None)
                upgrade_fn = getattr(self.hook_discovery_engine, "upgrade_hook_thumbnails", None)
                if callable(resolve_fn) and callable(upgrade_fn):
                    def _on_upgraded(span: Tuple[float, float], versioned_url: str) -> None:
                        self._apply_hook_thumbnail_updates(
                            job_id,
                            {span: versioned_url},
                            active_hooks,
                            overwrite_existing=True,
                        )

                    upgrade_fn(
                        active_hooks,
                        video_info,
                        resolve_stream=lambda force_refresh: resolve_fn(resolved_url, force_refresh=force_refresh),
                        skip_spans=ready_spans,
                        persist=True,
                        on_hook_upgraded=_on_upgraded,
                    )
        except Exception as e:
            print(f"[cache] Background hook thumbnail backfill failed for job {job_id}: {e}")
        finally:
            if run_hd_upgrade and video_key:
                with self._thumb_upgrade_lock:
                    self._thumb_upgrade_in_flight.discard(video_key)
                    self._thumb_upgrade_attempted_videos.add(video_key)
            if run_hd_upgrade or has_unpersisted_updates:
                try:
                    if isinstance(self.jobs, JobStore):
                        self.jobs.finish_thumbnail_upgrade(
                            job_id,
                            clear_pending=run_hd_upgrade,
                        )
                    elif run_hd_upgrade:
                        current_job = self.jobs.get_job(job_id)
                        if current_job and current_job.get("status") not in ("error", "cancelled"):
                            self.jobs.update_job(job_id, thumbnail_upgrade_pending=False)
                except Exception:
                    pass

    def _schedule_hook_thumbnail_backfill(
        self,
        job_id: str,
        video_info: Dict[str, Any],
        hooks: List[Dict[str, Any]],
        background_tasks: Any = None,
        *,
        fallback_url: Optional[str] = None,
        plan: Optional[_ThumbUpgradePlan] = None,
    ) -> bool:
        """Schedule non-blocking missing thumbnail backfill and/or 720p upgrade. Returns True if HD upgrade started."""
        if not hooks:
            return False

        resolved_plan = plan or self._resolve_thumbnail_upgrade_plan(
            video_info,
            hooks,
            fallback_url=fallback_url,
        )
        run_missing = resolved_plan.needs_missing_backfill
        run_hd = resolved_plan.needs_hd_upgrade
        video_key = resolved_plan.video_key

        if run_hd and video_key:
            with self._thumb_upgrade_lock:
                if (
                    video_key in self._thumb_upgrade_in_flight
                    or video_key in self._thumb_upgrade_attempted_videos
                ):
                    run_hd = False
                else:
                    self._thumb_upgrade_in_flight.add(video_key)

        if not run_missing and not run_hd:
            return False

        video_snapshot = dict(video_info)
        hooks_snapshot = [dict(h) for h in hooks]
        kwargs = {
            "run_missing_backfill": run_missing,
            "run_hd_upgrade": run_hd,
            "video_key": video_key,
            "resolved_url": resolved_plan.resolved_url,
            "ready_spans": set(resolved_plan.ready_spans),
        }
        try:
            if background_tasks is not None:
                background_tasks.add_task(
                    self._backfill_cached_hook_thumbnails,
                    job_id,
                    video_snapshot,
                    hooks_snapshot,
                    **kwargs,
                )
            else:
                t = threading.Thread(
                    target=self._backfill_cached_hook_thumbnails,
                    args=(job_id, video_snapshot, hooks_snapshot),
                    kwargs=kwargs,
                )
                t.daemon = True
                t.start()
        except Exception:
            if run_hd and video_key:
                with self._thumb_upgrade_lock:
                    self._thumb_upgrade_in_flight.discard(video_key)
            raise
        return run_hd

    def _publish_ready_job_with_thumbnail_upgrade(
        self,
        job_id: str,
        *,
        video_info: Dict[str, Any],
        hooks: List[Dict[str, Any]],
        fallback_url: Optional[str],
        job_payload: Dict[str, Any],
        create: bool = False,
        background_tasks: Any = None,
    ) -> bool:
        """Persist a ready job payload with accurate thumbnail_upgrade_pending and schedule background work."""
        plan = self._resolve_thumbnail_upgrade_plan(
            video_info,
            hooks,
            fallback_url=fallback_url,
        )
        payload = {**job_payload, "thumbnail_upgrade_pending": plan.needs_hd_upgrade}
        if create:
            self.jobs.create_job(job_id, payload)
        else:
            self.jobs.update_job(job_id, **payload)

        hd_scheduled = False
        if plan.needs_missing_backfill or plan.needs_hd_upgrade:
            hd_scheduled = self._schedule_hook_thumbnail_backfill(
                job_id,
                video_info,
                hooks,
                background_tasks=background_tasks,
                fallback_url=fallback_url,
                plan=plan,
            )
            if plan.needs_hd_upgrade and not hd_scheduled:
                self.jobs.update_job(job_id, thumbnail_upgrade_pending=False)
        return hd_scheduled

    def _build_cached_ready_response(
        self,
        cached: Dict[str, Any],
        filtered: List[Dict[str, Any]],
        *,
        url: str,
        fallback_video_id: Optional[str] = None,
        background_tasks: Any = None,
    ) -> Dict[str, Any]:
        """Create a ready JobStore record for a local cache hit and schedule optional thumbnail backfill."""
        folder_name = self._resolve_folder_name(cached)
        job_id = str(uuid.uuid4())[:8]
        now = time.time()
        cache_stage = self._build_stage_entry(
            "cache_lookup",
            "Cache Lookup",
            status="completed",
            percent=100.0,
            eta_seconds=0.0,
            is_estimated=False,
            detail="Loaded cached video & hooks",
            started_at=now,
            completed_at=now,
            duration_seconds=0.0,
        )
        has_local_video = (
            bool(cached.get("has_local_video"))
            if isinstance(cached.get("has_local_video"), bool)
            else self._has_local_source_file(cached.get("file_path"))
        )
        resolved_video_id = cached.get("video_id") or fallback_video_id
        resolved_url = (
            f"https://youtube.com/watch?v={resolved_video_id}"
            if resolved_video_id
            else url
        )
        hd_scheduled = self._publish_ready_job_with_thumbnail_upgrade(
            job_id,
            video_info=cached,
            hooks=filtered,
            fallback_url=resolved_url,
            create=True,
            background_tasks=background_tasks,
            job_payload={
                "status": "ready",
                "url": resolved_url,
                "video_info": cached,
                "full_video_path": cached.get("file_path"),
                "audio_path": None,
                "clip_path": None,
                "clip_duration": None,
                "hooks": filtered,
                "fps": cached.get("fps", 30.0),
                "download_percent": 0.0,
                "error": None,
                "pipeline_started_at": now,
                "stages": [cache_stage],
            },
        )
        print(f"[cache] Video metadata and hooks loaded instantly from cache for {resolved_video_id or url}")

        _heatmap = cached.get("heatmap") or []
        video_dict = {
            "video_id": resolved_video_id,
            "title": cached.get("title"),
            "channel": cached.get("channel"),
            "duration": cached.get("duration"),
            "thumbnail_url": cached.get("thumbnail_url"),
            "has_heatmap": len(_heatmap) > 0,
            "heatmap_segments": len(_heatmap),
            "chapters": list(cached.get("chapters") or []),
            "asset_url": cached.get("asset_url") if has_local_video else None,
            "folder_name": folder_name,
            "fps": cached.get("fps", 30.0),
            "has_local_video": has_local_video,
            "content_mode": normalize_content_mode(cached.get("content_mode")),
        }
        return {
            "job_id": job_id,
            "status": "ready",
            "hooks": filtered,
            "folder_name": folder_name,
            "video": video_dict,
            "video_info": video_dict,
            "stages": [cache_stage],
            "pipeline_started_at": now,
            "cached": True,
            "thumbnail_upgrade_pending": bool(hd_scheduled),
        }

    def _ensure_analysis_api_key_ready(self) -> None:
        checker = getattr(self.hook_discovery_engine, "ensure_api_key_ready", None)
        if callable(checker):
            checker(
                fallback_config_store=self.config_store,
                model_name=self._resolve_active_model_name(),
            )

    def _enqueue_analysis_job(
        self,
        *,
        url: str,
        language: str,
        background_tasks: Any,
        force: bool,
        cached: Optional[Dict[str, Any]],
        prompt_file: Optional[str],
        num_hooks: int,
        auto_hooks: bool,
        extraction_mode: str,
        preset_id: Optional[str],
        focus_topic: Optional[str],
        min_duration: Optional[int],
        max_duration: Optional[int],
        content_mode: str = DEFAULT_CONTENT_MODE,
    ) -> Dict[str, Any]:
        """Create a queued analysis job (with cache_lookup stages when cached) and schedule run_full_analysis."""
        resolved_mode, resolved_preset, resolved_min, resolved_max = (
            resolve_analysis_config(
                content_mode, preset_id, min_duration, max_duration
            )
        )
        self._ensure_analysis_api_key_ready()
        now = time.time()
        job_id = str(uuid.uuid4())[:8]
        reanalysis_stages: Optional[List[Dict[str, Any]]] = None

        job_payload: Dict[str, Any] = {
            "status": "queued",
            "url": url,
            "source_language": language,
            "video_info": cached,
            "full_video_path": cached.get("file_path") if cached else None,
            "audio_path": None,
            "clip_path": None,
            "clip_duration": None,
            "hooks": None,
            "error": None,
        }
        if cached:
            reanalysis_stages = self._build_cached_reanalysis_stages(
                now,
                analysis_estimated_seconds=self._estimate_analysis_seconds(model_name=self._resolve_active_model_name()),
            )
            job_payload["fps"] = cached.get("fps", 30.0)
            job_payload["pipeline_started_at"] = now
            job_payload["stages"] = reanalysis_stages

        self.jobs.create_job(job_id, job_payload)

        task_args = (
            job_id,
            url,
            language,
            force,
            prompt_file or "prompt.json",
            num_hooks or 10,
            auto_hooks or False,
            extraction_mode or "preset",
            resolved_preset,
            focus_topic,
            resolved_min,
            resolved_max,
            resolved_mode,
        )
        if background_tasks is not None:
            background_tasks.add_task(self.run_full_analysis, *task_args)
        else:
            t = threading.Thread(target=self.run_full_analysis, args=task_args)
            t.daemon = True
            t.start()

        response: Dict[str, Any] = {"job_id": job_id, "status": "queued"}
        if cached and reanalysis_stages is not None:
            response["cached"] = True
            response["stages"] = reanalysis_stages
            response["pipeline_started_at"] = now
        return response

    def start_url_analysis(
        self,
        url: str,
        language: str = "auto",
        background_tasks: Any = None,
        force: bool = False,
        prompt_file: Optional[str] = "prompt.json",
        num_hooks: int = 10,
        auto_hooks: bool = False,
        extraction_mode: str = "preset",
        preset_id: Optional[str] = None,
        focus_topic: Optional[str] = None,
        min_duration: Optional[int] = None,
        max_duration: Optional[int] = None,
        content_mode: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Return instant ready response on cache hit when force=False; otherwise queue background analysis."""
        cached = self.asset_repository.get_cached_video(url)
        resolved_mode, resolved_preset, resolved_min, resolved_max = (
            resolve_analysis_config(
                content_mode,
                preset_id,
                min_duration,
                max_duration,
                fallback_mode=cached.get("content_mode") if cached else None,
            )
        )
        if not force and cached:
            filtered = self.hook_discovery_engine.load_cached_hooks(cached)
            if filtered is not None:
                try:
                    return self._build_cached_ready_response(
                        cached,
                        filtered,
                        url=url,
                        background_tasks=background_tasks,
                    )
                except Exception as e:
                    print(f"[cache] Failed to load cached hooks for {url}: {e}")

        return self._enqueue_analysis_job(
            url=url,
            language=language,
            background_tasks=background_tasks,
            force=force,
            cached=cached,
            prompt_file=prompt_file,
            num_hooks=num_hooks,
            auto_hooks=auto_hooks,
            extraction_mode=extraction_mode,
            preset_id=resolved_preset,
            focus_topic=focus_topic,
            min_duration=resolved_min,
            max_duration=resolved_max,
            content_mode=resolved_mode,
        )

    def replay_cached_analysis(
        self,
        video_id: str,
        background_tasks: Any = None,
        force: bool = False,
        prompt_file: Optional[str] = "prompt.json",
        num_hooks: int = 10,
        auto_hooks: bool = False,
        extraction_mode: str = "preset",
        preset_id: Optional[str] = None,
        focus_topic: Optional[str] = None,
        min_duration: Optional[int] = None,
        max_duration: Optional[int] = None,
        content_mode: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Re-analyze or instantly replay a cached video using titled folder lookup.
        If cached hooks exist and force is False, returns instant ready status and schedules hook thumbnail backfill if needed.
        Otherwise schedules full background analysis.
        """
        url = f"https://youtube.com/watch?v={video_id}"
        cached = self.asset_repository.get_cached_video(url)
        if not cached:
            raise FileNotFoundError(f"Cached video for ID {video_id} not found in titled folders")

        effective_mode, resolved_preset, resolved_min, resolved_max = (
            resolve_analysis_config(
                content_mode,
                preset_id,
                min_duration,
                max_duration,
                fallback_mode=cached.get("content_mode"),
            )
        )

        if not force and cached:
            filtered = self.hook_discovery_engine.load_cached_hooks(cached)
            if filtered is not None:
                try:
                    return self._build_cached_ready_response(
                        cached,
                        filtered,
                        url=url,
                        fallback_video_id=video_id,
                        background_tasks=background_tasks,
                    )
                except Exception as e:
                    print(f"[cache] Failed to load cached hooks for {video_id}: {e}")

        return self._enqueue_analysis_job(
            url=url,
            language="auto",
            background_tasks=background_tasks,
            force=force,
            cached=cached,
            prompt_file=prompt_file,
            num_hooks=num_hooks,
            auto_hooks=auto_hooks,
            extraction_mode=extraction_mode,
            preset_id=resolved_preset,
            focus_topic=focus_topic,
            min_duration=resolved_min,
            max_duration=resolved_max,
            content_mode=effective_mode,
        )

    @staticmethod
    def _validate_replace_clip_id(replace_clip_id: Optional[str]) -> Optional[str]:
        if replace_clip_id is None:
            return None
        if (
            not replace_clip_id
            or "/" in replace_clip_id
            or "\\" in replace_clip_id
            or "\0" in replace_clip_id
            or replace_clip_id.strip() in {".", ".."}
            or ".." in replace_clip_id
            or os.path.isabs(replace_clip_id)
        ):
            raise ValueError(f"Path traversal detected: {replace_clip_id}")
        return replace_clip_id

    def _finalize_clip_replacement_and_hook_bounds(
        self,
        job_id: str,
        folder_name: Optional[str],
        new_clip_id: Optional[str],
        *,
        replace_clip_id: Optional[str] = None,
        hook_bounds_update: Optional[Dict[str, Any]] = None,
        theme: Optional[str] = None,
    ) -> Dict[str, Any]:
        updated_saved_hooks: Optional[List[dict]] = None
        deleted_clip_id: Optional[str] = None

        bounds_persisted = True
        if hook_bounds_update and folder_name and hasattr(self.asset_repository, "update_hook_bounds"):
            try:
                updated = self.asset_repository.update_hook_bounds(
                    folder_name,
                    previous_start=float(hook_bounds_update["previous_start"]),
                    previous_end=float(hook_bounds_update["previous_end"]),
                    new_start=float(hook_bounds_update["start"]),
                    new_end=float(hook_bounds_update["end"]),
                    original_start=(
                        float(hook_bounds_update["original_start"])
                        if hook_bounds_update.get("original_start") is not None
                        else None
                    ),
                    original_end=(
                        float(hook_bounds_update["original_end"])
                        if hook_bounds_update.get("original_end") is not None
                        else None
                    ),
                    theme=theme,
                    hook_id=hook_bounds_update.get("hook_id"),
                )
                if isinstance(updated, dict):
                    if isinstance(updated.get("hooks"), list):
                        self.jobs.sync_source_hooks(folder_name, updated["hooks"])
                    if isinstance(updated.get("saved_hooks"), list):
                        updated_saved_hooks = updated["saved_hooks"]
            except ValueError:
                raise
            except Exception as exc:
                bounds_persisted = False
                print(f"[provision] Failed to persist updated hook bounds for {folder_name}: {exc}")

        if bounds_persisted and replace_clip_id and folder_name and replace_clip_id != new_clip_id:
            try:
                deleted = self.clip_session_store.delete_clip_with_job(
                    folder_name,
                    replace_clip_id,
                    job_store=self.jobs,
                    exclude_job_id=job_id,
                )
                if deleted:
                    deleted_clip_id = replace_clip_id
            except ValueError:
                raise
            except Exception as exc:
                print(f"[provision] Failed to delete replaced clip {folder_name}/{replace_clip_id}: {exc}")

        return {"saved_hooks": updated_saved_hooks, "replaced_clip_id": deleted_clip_id}

    def provision_clip(
        self,
        job_id: str,
        start_time: float,
        end_time: float,
        theme: Optional[str] = None,
        whisper_model: str = "medium",
        background_tasks: Any = None,
        replace_clip_id: Optional[str] = None,
        hook_bounds_update: Optional[Dict[str, Any]] = None,
        transcription_engine: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Idempotent clip provisioning.
        If ready on disk: populates missing artifacts, updates JobStore, returns {"job_id": job_id, "status": "ready"}.
        If not ready: schedules background on-demand fetch/cut & transcribe, returns {"job_id": job_id, "status": "fetching"|"cutting"}.
        """
        validated_replace_id = self._validate_replace_clip_id(replace_clip_id)
        job = self.jobs.get_job(job_id)
        if not job:
            raise KeyError(f"Job {job_id} not found")

        cached_info = job.get("video_info")
        folder_name = self._resolve_folder_name(cached_info)
        resolved_clip_id: Optional[str] = None
        if folder_name:
            clip_id = self.clip_session_store.derive_clip_id(start_time, end_time, theme=theme)
            resolved_clip_id = clip_id
            inspection = self.clip_session_store.inspect_clip(
                folder_name,
                clip_id,
                validate_transcript=True,
                prune_invalid_transcript=True,
            )

            if inspection.has_video and inspection.has_valid_transcript:
                is_gaming = self._is_gaming_source(cached_info, folder_name)
                had_style = self._has_clip_style_manifest(folder_name, clip_id)
                print(f"[provision] Clip {clip_id} already ready on disk. Ensuring defaults...")
                self.clip_session_store.ensure_clip_defaults(folder_name, clip_id)
                self._prepare_clip_layout_metadata(
                    folder_name,
                    clip_id,
                    inspection.video_path,
                    is_gaming=is_gaming,
                    had_style_before=had_style,
                    job_id=job_id,
                )
                finalize_meta = self._finalize_clip_replacement_and_hook_bounds(
                    job_id,
                    folder_name,
                    clip_id,
                    replace_clip_id=validated_replace_id,
                    hook_bounds_update=hook_bounds_update,
                    theme=theme,
                )

                self.jobs.update_job(
                    job_id,
                    status="ready",
                    clip_path=inspection.video_path,
                    clip_duration=end_time - start_time,
                    clip_start=start_time,
                    fps=(cached_info or {}).get("fps", 30.0),
                    replaced_clip_id=finalize_meta["replaced_clip_id"],
                    saved_hooks=finalize_meta["saved_hooks"],
                    clip={
                        "asset_url": inspection.asset_url or f"/assets/clips/{folder_name}/{clip_id}/video.mp4",
                        "thumbnail_url": f"/assets/clips/{folder_name}/{clip_id}/thumbnail.jpg",
                        "duration": end_time - start_time,
                        "start": start_time,
                        "end": end_time,
                        "theme": theme
                    },
                )
                return {"job_id": job_id, "status": "ready"}

        full_path = job.get("full_video_path") or ((cached_info or {}).get("file_path"))
        initial_status = "cutting" if self._has_local_source_file(full_path) else "fetching"
        extraction_key: Optional[Tuple[str, str]] = (
            (job_id, resolved_clip_id) if resolved_clip_id else None
        )
        if extraction_key is not None:
            with self._active_extractions_lock:
                if extraction_key in self._active_extractions:
                    return {"job_id": job_id, "status": job.get("status") or initial_status}
                self._active_extractions.add(extraction_key)

        try:
            # Clear previous clip state to prevent UI race conditions atomically
            self.jobs.update_job(
                job_id,
                clip=None,
                clip_path=None,
                clip_duration=None,
                clip_start=None,
                clip_end=None,
                clip_theme=None,
                clip_id=resolved_clip_id,
                replaced_clip_id=None,
                saved_hooks=None,
                download_percent=0.0,
                error=None,
                error_detail=None,
                status=initial_status,
            )

            task_kwargs: Dict[str, Any] = {}
            if validated_replace_id is not None:
                task_kwargs["replace_clip_id"] = validated_replace_id
            if hook_bounds_update is not None:
                task_kwargs["hook_bounds_update"] = hook_bounds_update
            if transcription_engine is not None:
                task_kwargs["transcription_engine"] = transcription_engine

            if background_tasks is not None:
                background_tasks.add_task(
                    self.run_local_cut,
                    job_id,
                    start_time,
                    end_time,
                    theme,
                    whisper_model,
                    **task_kwargs,
                )
            else:
                t = threading.Thread(
                    target=self.run_local_cut,
                    args=(job_id, start_time, end_time, theme, whisper_model),
                    kwargs=task_kwargs,
                )
                t.daemon = True
                t.start()
        except Exception:
            if extraction_key is not None:
                with self._active_extractions_lock:
                    self._active_extractions.discard(extraction_key)
            raise

        return {"job_id": job_id, "status": initial_status}

    def load_ready_clip(
        self,
        folder_name: str,
        clip_id: str,
        whisper_model: str = "medium",
        background_tasks: Any = None,
        transcription_engine: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Loads and initializes a job state from an existing ready clip on disk.
        """
        inspection = self.clip_session_store.inspect_clip(
            folder_name,
            clip_id,
            validate_transcript=True,
            prune_invalid_transcript=True,
        )
        if not inspection.has_video:
            raise FileNotFoundError("Ready clip assets not found")
        clip_path = inspection.video_path

        video_info = self.asset_repository.get_cached_video_by_folder(folder_name)
        if not video_info:
            raise FileNotFoundError("Source video folder not found")

        start_time = inspection.start_time
        end_time = inspection.end_time
        theme = inspection.theme
        is_gaming = self._is_gaming_source(video_info, folder_name)
        is_transcript_valid = inspection.has_valid_transcript

        # Load unified Clip Session once (heals defaults, migrates legacy cover/audio, skips crop_map on gaming)
        session_kwargs: Dict[str, Any] = {}
        if is_gaming:
            session_kwargs["ensure_crop_map"] = False
        if not is_transcript_valid and self._accepts_kwarg(
            self.clip_session_store.get_clip_session,
            "create_transcript",
            allow_var_keyword=False,
        ):
            session_kwargs["create_transcript"] = False
        if inspection.transcript is not None and self._accepts_kwarg(
            self.clip_session_store.get_clip_session,
            "prefetched_transcript",
            allow_var_keyword=False,
        ):
            session_kwargs["prefetched_transcript"] = inspection.transcript
        session = self.clip_session_store.get_clip_session(
            folder_name, clip_id, **session_kwargs
        )
        transcript_data = session.get("transcript")
        active_quote = "No transcript preview available."
        if isinstance(transcript_data, list) and len(transcript_data) > 0:
            active_quote = " ".join(
                [s.get("text", "") for s in transcript_data if isinstance(s, dict)]
            ).strip()
            if len(active_quote) > 1000:
                active_quote = active_quote[:997] + "..."
        elif is_transcript_valid:
            active_quote = ""

        # Deterministic job_id
        import hashlib
        hash_input = f"{folder_name}_{clip_id}"
        job_id = hashlib.md5(hash_input.encode('utf-8')).hexdigest()[:8]
        
        duration = end_time - start_time
        try:
            specs = self.clip_session_store.get_clip_media_specs(
                folder_name, clip_id, persist=True
            )
            dur = getattr(specs, "duration", None)
            if isinstance(dur, (int, float)) and not isinstance(dur, bool) and dur > 0:
                duration = float(dur)
        except Exception:
            pass

        # Load generated hooks from sources folder using real source video_info
        ready_hooks = []
        sources_dir = getattr(self.asset_repository, "source_dir", os.path.join("temp_assets", "sources"))
        hook_video_info = {
            **video_info,
            "file_path": video_info.get("file_path"),
            "folder_path": video_info.get("folder_path") or os.path.join(sources_dir, folder_name),
            "folder_name": video_info.get("folder_name") or folder_name,
        }
        source_duration = hook_video_info.get("duration")
        if not isinstance(source_duration, (int, float)) or source_duration <= 0:
            hook_video_info.pop("duration", None)

        cached_hooks = self.hook_discovery_engine.load_cached_hooks(hook_video_info)
        if cached_hooks is not None:
            ready_hooks = cached_hooks
        elif os.path.exists(os.path.join(sources_dir, folder_name, "hooks.json")):
            try:
                with open(os.path.join(sources_dir, folder_name, "hooks.json"), "r", encoding="utf-8") as f:
                    ready_hooks = json.load(f)
            except Exception as e:
                print(f"[load-ready-clip] Failed to read source hooks: {e}")

        ready_hooks.sort(key=lambda x: x.get("start", 0.0))

        # Snap start/end to closest matching hook
        snapped_start, snapped_end = start_time, end_time
        best_dist = float("inf")
        for h in ready_hooks:
            h_start = float(h.get("start", 0.0))
            h_end = float(h.get("end", 0.0))
            dist = abs(h_start - start_time) + abs(h_end - end_time)
            if dist < 5.0 and dist < best_dist:
                best_dist = dist
                snapped_start = h_start
                snapped_end = h_end

        saved_hooks = self.asset_repository.get_saved_hooks(folder_name)

        status = "ready" if is_transcript_valid else "queued"
        job_data = {
            "job_id": job_id,
            "status": status,
            "url": f"https://youtube.com/watch?v={video_info.get('video_id', '')}",
            "video_info": video_info,
            "full_video_path": video_info.get("file_path"),
            "clip_path": clip_path,
            "clip_duration": duration,
            "clip": {
                "asset_url": session.get("asset_url") or f"/assets/clips/{folder_name}/{clip_id}/video.mp4",
                "thumbnail_url": session.get("thumbnail_url") or f"/assets/clips/{folder_name}/{clip_id}/thumbnail.jpg",
                "duration": duration,
                "file_path": clip_path,
                "start": snapped_start,
                "end": snapped_end,
                "theme": theme,
                "transcript_quote": active_quote
            },
            "hooks": ready_hooks,
            "fps": video_info.get("fps", 30.0),
            "error": None
        }

        created_job = self.jobs.create_job(job_id, job_data)

        if not is_transcript_valid:
            load_kwargs: Dict[str, Any] = {}
            if transcription_engine is not None:
                load_kwargs["transcription_engine"] = transcription_engine
            if background_tasks is not None:
                background_tasks.add_task(
                    self.run_local_cut,
                    job_id,
                    start_time,
                    end_time,
                    theme,
                    whisper_model,
                    **load_kwargs,
                )
            else:
                import threading
                t = threading.Thread(
                    target=self.run_local_cut,
                    args=(job_id, start_time, end_time, theme, whisper_model),
                    kwargs=load_kwargs,
                )
                t.daemon = True
                t.start()

        return {
            "job_id": job_id,
            "status": status,
            "job": created_job,
            "saved_hooks": saved_hooks,
            "session": session,
        }



    @staticmethod
    def _cache_youtube_transcript(source_dir_or_path: str, transcript_segments: list) -> None:
        """Persist youtube-transcript.json inside the source folder if missing."""
        if not source_dir_or_path or not transcript_segments:
            return
        if os.path.isdir(source_dir_or_path) or not os.path.splitext(source_dir_or_path)[1]:
            video_folder = source_dir_or_path
        else:
            video_folder = os.path.dirname(source_dir_or_path)
        transcript_cache_path = os.path.join(video_folder, "youtube-transcript.json")
        if os.path.exists(transcript_cache_path):
            return
        try:
            if video_folder:
                os.makedirs(video_folder, exist_ok=True)
            with open(transcript_cache_path, "w", encoding="utf-8") as f:
                json.dump(transcript_segments, f, ensure_ascii=False, indent=2)
            print(f"[cache] Saved YouTube transcript to {transcript_cache_path}")
        except Exception as e:
            print(f"[cache] Failed to cache YouTube transcript: {e}")

    def _get_preview_stream_cache(self) -> Any:
        if self.preview_stream_cache is None:
            raw_out = getattr(self.asset_repository, "output_dir", None)
            if isinstance(raw_out, str) and raw_out:
                from core.preview_stream_cache import PreviewStreamCache

                self.preview_stream_cache = PreviewStreamCache(
                    cache_dir=os.path.join(raw_out, "stream_cache")
                )
        return self.preview_stream_cache

    def _get_audio_signal_analyzer(self) -> Any:
        if self.audio_signal_analyzer is None:
            from core.audio_signal_analyzer import (
                AudioSignalAnalyzer,
                FFmpegAudioWaveformReader,
            )

            self.audio_signal_analyzer = AudioSignalAnalyzer(
                waveform_reader=FFmpegAudioWaveformReader(
                    config_store=self.config_store
                )
            )
        return self.audio_signal_analyzer

    def _load_persisted_signals_safe(self, folder_name: Optional[str]) -> Optional[Dict[str, Any]]:
        if not folder_name:
            return None
        load_fn = getattr(self.asset_repository, "load_discovery_signals", None)
        if not callable(load_fn):
            return None
        try:
            raw = load_fn(folder_name)
        except Exception as exc:
            print(f"[workflow] Failed to load discovery signals for {folder_name}: {exc}")
            return None
        if not isinstance(raw, dict):
            return None
        return normalize_discovery_signals(raw, default_content_mode=CONTENT_MODE_GAMING)

    def _prepare_gaming_discovery_signals(
        self,
        job_id: str,
        url: str,
        video_id: str,
        video_info: Dict[str, Any],
        *,
        persisted_signals: Optional[Dict[str, Any]],
        has_transcript: bool,
        first_stage_id: str,
    ) -> Dict[str, Any]:
        """Load/compute compact Stage 1 gaming Discovery Signals without downloading 1080p video."""
        persisted = (
            normalize_discovery_signals(
                persisted_signals, default_content_mode=CONTENT_MODE_GAMING
            )
            if isinstance(persisted_signals, dict)
            else None
        )
        fresh_heatmap = normalize_heatmap(video_info.get("heatmap"))
        fresh_chapters = normalize_chapters(video_info.get("chapters"))
        heatmap = fresh_heatmap or (list(persisted["heatmap"]) if persisted else [])
        chapters = fresh_chapters or (list(persisted["chapters"]) if persisted else [])

        audio_peaks: List[Dict[str, Any]] = []
        audio_analyzed = False

        if persisted is not None and persisted["audio_analyzed"]:
            audio_peaks = list(persisted["audio_peaks"])
            audio_analyzed = True
        else:
            duration_raw = video_info.get("duration")
            duration = (
                float(duration_raw)
                if isinstance(duration_raw, (int, float))
                and not isinstance(duration_raw, bool)
                and math.isfinite(float(duration_raw))
                and float(duration_raw) > 0.0
                else None
            )

            def _analyze_path(audio_path: str) -> None:
                nonlocal audio_peaks, audio_analyzed
                self.jobs.update_stage(
                    job_id,
                    first_stage_id,
                    percent=90.0,
                    eta_seconds=2.0,
                    detail="Analyzing audio peaks & gaming signals",
                )
                try:
                    raw_peaks = self._get_audio_signal_analyzer().analyze_file(
                        audio_path, duration=duration
                    )
                    if isinstance(raw_peaks, list):
                        audio_peaks = raw_peaks
                        audio_analyzed = True
                except Exception as exc:
                    print(f"[workflow] Audio signal analysis skipped for {video_id}: {exc}")

            local_file = video_info.get("file_path")
            if self._has_local_source_file(local_file):
                _analyze_path(local_file)
            else:
                cache_obj = self._get_preview_stream_cache()
                dl_fn = getattr(self.youtube_client, "download_low_bitrate_audio", None)
                get_or_populate_fn = (
                    getattr(cache_obj, "get_or_populate_analysis_audio", None)
                    if cache_obj is not None
                    else None
                )
                if video_id and callable(get_or_populate_fn):
                    if self._is_job_cancelled(job_id):
                        raise YouTubeDownloadCancelledError("Analysis cancelled.")

                    cancel_event = threading.Event()
                    watcher_stop = threading.Event()

                    def _watch_cancel() -> None:
                        while not watcher_stop.wait(0.2):
                            if self._is_job_cancelled(job_id):
                                cancel_event.set()
                                return

                    watcher = threading.Thread(target=_watch_cancel, daemon=True)
                    watcher.start()

                    def _on_audio_progress(percent: float, _detail: Any = None) -> None:
                        if self._is_job_cancelled(job_id):
                            cancel_event.set()
                            return
                        clamped = max(0.0, min(100.0, float(percent)))
                        mapped = 80.0 + (clamped * 0.10)
                        self.jobs.update_stage(
                            job_id,
                            first_stage_id,
                            percent=mapped,
                            detail="Fetching low-bitrate audio for gaming signals",
                        )

                    def _fetch_into_staging(staging_dir: str) -> Optional[Dict[str, Any]]:
                        if not callable(dl_fn):
                            return None
                        if self._is_job_cancelled(job_id):
                            cancel_event.set()
                            raise YouTubeDownloadCancelledError("Analysis cancelled.")
                        self.jobs.update_stage(
                            job_id,
                            first_stage_id,
                            percent=80.0,
                            eta_seconds=3.0,
                            detail="Fetching low-bitrate audio for gaming signals",
                        )
                        dl_kwargs: Dict[str, Any] = {}
                        if self._accepts_kwarg(dl_fn, "cancel_event"):
                            dl_kwargs["cancel_event"] = cancel_event
                        if self._accepts_kwarg(dl_fn, "progress_callback"):
                            dl_kwargs["progress_callback"] = _on_audio_progress
                        try:
                            raw_dl = dl_fn(url, staging_dir, max_abr_kbps=64, **dl_kwargs)
                        except YouTubeDownloadCancelledError:
                            raise
                        except YouTubeDownloadError:
                            if not has_transcript and not heatmap and not chapters:
                                raise
                            print(
                                f"[workflow] Low-bitrate audio download failed for {video_id}; "
                                "continuing with existing transcript/metadata signals."
                            )
                            return None
                        except Exception as exc:
                            print(
                                f"[workflow] Low-bitrate audio fetch skipped for {video_id}: {exc}"
                            )
                            return None
                        return raw_dl if isinstance(raw_dl, dict) else None

                    target_audio_path: Optional[str] = None
                    try:
                        raw_path = get_or_populate_fn(video_id, _fetch_into_staging)
                        if isinstance(raw_path, str) and raw_path:
                            target_audio_path = raw_path
                    finally:
                        watcher_stop.set()
                        watcher.join(timeout=1.0)

                    if self._is_job_cancelled(job_id):
                        raise YouTubeDownloadCancelledError("Analysis cancelled.")
                    if target_audio_path is not None:
                        _analyze_path(target_audio_path)

        signals = normalize_discovery_signals(
            {
                "content_mode": CONTENT_MODE_GAMING,
                "heatmap": heatmap,
                "chapters": chapters,
                "audio_peaks": audio_peaks,
                "audio_analyzed": audio_analyzed,
                # True only when YouTube was checked and confirmed captionless so a missing
                # youtube-transcript.json on a captioned video triggers a re-fetch.
                "transcript_checked": not has_transcript,
            },
            default_content_mode=CONTENT_MODE_GAMING,
        )
        video_info["heatmap"] = list(signals["heatmap"])
        video_info["chapters"] = list(signals["chapters"])

        folder_name = self._resolve_folder_name(video_info)
        save_fn = getattr(self.asset_repository, "save_discovery_signals", None)
        if folder_name and callable(save_fn):
            try:
                save_fn(folder_name, signals)
            except Exception as exc:
                print(f"[workflow] Failed to persist discovery signals for {folder_name}: {exc}")

        return signals

    def _run_ingestion_stage(
        self,
        job_id: str,
        url: str,
        cached_video: Optional[Dict[str, Any]],
        is_cached_reanalysis: bool,
        *,
        content_mode: str = DEFAULT_CONTENT_MODE,
        force_reanalyze: bool = False,
    ) -> Optional[Tuple[Dict[str, Any], List[Dict[str, Any]], Optional[Dict[str, Any]], Optional[Dict[str, Any]]]]:
        """Stage 1: Verify transcript (optional in Gaming mode), 1080p format compatibility, metadata, and signals."""
        is_gaming = normalize_content_mode(content_mode) == CONTENT_MODE_GAMING
        self.jobs.update_job(job_id, status="checking_transcript", error=None, error_detail=None)
        video_id = self.youtube_client.extract_video_id(url)
        early_raw_info: Optional[Dict[str, Any]] = None
        early_valid_info: Optional[Dict[str, Any]] = None

        def _safe_fast_info() -> Optional[Dict[str, Any]]:
            try:
                raw = self.youtube_client.get_video_info_fast(url)
                return raw if isinstance(raw, dict) else None
            except Exception as exc:
                print(f"[workflow] Fast video info lookup skipped: {exc}")
                return None

        if not video_id:
            early_raw_info = _safe_fast_info()
            if early_raw_info:
                raw_id = early_raw_info.get("id")
                if isinstance(raw_id, str) and raw_id:
                    video_id = raw_id
                early_valid_info = self._hydrate_early_video_info(job_id, early_raw_info, video_id)
                if early_valid_info is None:
                    early_raw_info = None

        if not video_id:
            self._mark_active_stages_error(job_id, "Could not extract video ID")
            self.jobs.update_job(job_id, status="error", error="Could not extract video ID from URL.")
            return None

        cached_folder = self._resolve_folder_name(cached_video)
        persisted_signals: Optional[Dict[str, Any]] = (
            self._load_persisted_signals_safe(cached_folder)
            if is_gaming and is_cached_reanalysis and cached_folder
            else None
        )

        transcript_segments: Optional[List[Dict[str, Any]]] = None
        cached_source_dir = self._resolve_source_dir(cached_video)
        if cached_source_dir:
            transcript_cache_path = os.path.join(cached_source_dir, "youtube-transcript.json")
            if os.path.exists(transcript_cache_path):
                try:
                    with open(transcript_cache_path, "r", encoding="utf-8") as f:
                        transcript_segments = json.load(f)
                    print(f"[cache] Loaded YouTube transcript from {transcript_cache_path}")
                except Exception as e:
                    print(f"[cache] Failed to read cached transcript: {e}")
                    transcript_segments = None

        if not transcript_segments:
            if (
                is_gaming
                and is_cached_reanalysis
                and persisted_signals is not None
                and persisted_signals.get("transcript_checked") is True
            ):
                transcript_segments = []
            elif is_cached_reanalysis or early_raw_info is not None:
                transcript_segments = self.youtube_client.fetch_transcript(video_id)
            else:
                with ThreadPoolExecutor(max_workers=2) as ingest_executor:
                    transcript_future = ingest_executor.submit(self.youtube_client.fetch_transcript, video_id)
                    info_future = ingest_executor.submit(_safe_fast_info)
                    early_raw_info = info_future.result()
                    if early_raw_info:
                        early_valid_info = self._hydrate_early_video_info(job_id, early_raw_info, video_id)
                        if early_valid_info is not None:
                            self.jobs.update_stage(job_id, "ingestion", percent=50.0, eta_seconds=3.0)
                        else:
                            early_raw_info = None
                    transcript_segments = transcript_future.result()

        if not transcript_segments or len(transcript_segments) == 0:
            if not is_gaming:
                self._mark_active_stages_error(job_id, "No transcript found")
                self.jobs.update_job(
                    job_id,
                    status="error",
                    error="No transcript found. Yonru requires videos with available closed-captions to guarantee accurate frame synchronization.",
                )
                return None
            transcript_segments = []

        video_info: Optional[Dict[str, Any]] = None
        if not is_cached_reanalysis:
            self.jobs.update_stage(
                job_id,
                "ingestion",
                percent=65.0,
                eta_seconds=2.5,
                detail="Checking 1080p format compatibility",
            )
            validated_info: Optional[Dict[str, Any]] = None
            validate_fn = getattr(self.youtube_client, "validate_download_format", None)
            if callable(validate_fn):
                res_val = validate_fn(url, quality="1080p")
                if isinstance(res_val, dict):
                    validated_info = res_val
                    if early_valid_info is None:
                        hydrated = self._hydrate_early_video_info(job_id, validated_info, video_id)
                        if hydrated is not None:
                            early_valid_info = hydrated
                            early_raw_info = validated_info

            self.jobs.update_stage(
                job_id,
                "ingestion",
                percent=80.0,
                eta_seconds=1.5,
                detail="Saving metadata & storyboards",
            )
            rich_info: Optional[Dict[str, Any]] = None
            meta_fn = getattr(self.youtube_client, "get_video_metadata", None)
            meta_impl = getattr(type(self.youtube_client), "get_video_metadata", None)
            needs_rich_meta = (
                callable(meta_fn)
                and (
                    early_valid_info is None
                    or meta_impl is not AbstractYouTubeClient.get_video_metadata
                )
            )
            if needs_rich_meta and callable(meta_fn):
                raw_meta = meta_fn(url)
                if isinstance(raw_meta, dict) and raw_meta.get("id"):
                    rich_info = raw_meta
                    hydrated = self._hydrate_early_video_info(job_id, rich_info, video_id)
                    if hydrated is not None:
                        early_valid_info = hydrated

            if rich_info is None:
                rich_info = validated_info or early_raw_info

            ensure_fn = getattr(self.asset_repository, "ensure_source_entry", None)
            if callable(ensure_fn):
                ensure_kwargs: Dict[str, Any] = {}
                if rich_info is not None and self._accepts_kwarg(ensure_fn, "prefetched_info", allow_var_keyword=False):
                    ensure_kwargs["prefetched_info"] = rich_info
                if self._accepts_kwarg(ensure_fn, "content_mode", allow_var_keyword=False):
                    ensure_kwargs["content_mode"] = content_mode
                candidate = ensure_fn(url, **ensure_kwargs)
                if isinstance(candidate, dict):
                    video_info = candidate
                    video_info["content_mode"] = normalize_content_mode(
                        video_info.get("content_mode") or content_mode
                    )

            if not video_info:
                self._mark_active_stages_error(job_id, "Failed to save video metadata")
                self.jobs.update_job(job_id, status="error", error="Failed to save video metadata")
                return None
        else:
            assert cached_video is not None
            video_info = dict(cached_video)
            if force_reanalyze:
                folder_name = self._resolve_folder_name(video_info)
                set_mode_fn = getattr(self.asset_repository, "set_source_content_mode", None)
                if folder_name and callable(set_mode_fn):
                    set_mode_fn(folder_name, content_mode)
                video_info["content_mode"] = content_mode
            else:
                video_info["content_mode"] = normalize_content_mode(
                    video_info.get("content_mode") or content_mode
                )
            has_local = self._has_local_source_file(video_info.get("file_path"))
            needs_storyboards = not video_info.get("storyboards") and not has_local
            needs_duration = not self._is_positive_number(video_info.get("duration"))
            needs_width = not self._is_positive_number(video_info.get("width"))
            needs_height = not self._is_positive_number(video_info.get("height"))
            needs_fps = not self._is_positive_number(video_info.get("fps"))
            needs_remote_specs = not has_local and (
                needs_duration or needs_width or needs_height or needs_fps
            )
            fps_is_synthetic_default = (
                needs_duration and needs_width and needs_height and video_info.get("fps") == 30.0
            )
            needs_gaming_meta = is_gaming and (
                (not video_info.get("heatmap") and not (persisted_signals or {}).get("heatmap"))
                or (not video_info.get("chapters") and not (persisted_signals or {}).get("chapters"))
            )
            if needs_storyboards or needs_remote_specs or needs_duration or needs_gaming_meta:
                meta_fn = getattr(self.youtube_client, "get_video_metadata", None)
                if callable(meta_fn):
                    try:
                        raw_meta = meta_fn(url)
                        if isinstance(raw_meta, dict):
                            if needs_storyboards and isinstance(raw_meta.get("storyboards"), list):
                                video_info["storyboards"] = raw_meta["storyboards"]
                            if needs_duration and self._is_positive_number(raw_meta.get("duration")):
                                video_info["duration"] = float(raw_meta["duration"])
                            if needs_width and self._is_positive_number(raw_meta.get("width")):
                                video_info["width"] = int(raw_meta["width"])
                            if needs_height and self._is_positive_number(raw_meta.get("height")):
                                video_info["height"] = int(raw_meta["height"])
                            if (
                                (needs_fps or fps_is_synthetic_default)
                                and self._is_positive_number(raw_meta.get("fps"))
                            ):
                                video_info["fps"] = float(raw_meta["fps"])
                            if is_gaming:
                                got_gaming_meta = False
                                if not video_info.get("heatmap") and isinstance(raw_meta.get("heatmap"), list):
                                    norm_hm = normalize_heatmap(raw_meta["heatmap"])
                                    if norm_hm:
                                        video_info["heatmap"] = norm_hm
                                        got_gaming_meta = True
                                if not video_info.get("chapters") and isinstance(raw_meta.get("chapters"), list):
                                    norm_ch = normalize_chapters(raw_meta["chapters"])
                                    if norm_ch:
                                        video_info["chapters"] = norm_ch
                                        got_gaming_meta = True
                                if got_gaming_meta:
                                    ensure_fn = getattr(self.asset_repository, "ensure_source_entry", None)
                                    if callable(ensure_fn):
                                        ensure_kwargs: Dict[str, Any] = {}
                                        if self._accepts_kwarg(ensure_fn, "prefetched_info", allow_var_keyword=False):
                                            ensure_kwargs["prefetched_info"] = {**video_info, "id": video_id}
                                        if self._accepts_kwarg(ensure_fn, "download_thumbnail", allow_var_keyword=False):
                                            ensure_kwargs["download_thumbnail"] = False
                                        if self._accepts_kwarg(ensure_fn, "content_mode", allow_var_keyword=False):
                                            ensure_kwargs["content_mode"] = content_mode
                                        ensure_fn(url, **ensure_kwargs)
                    except Exception:
                        pass

        first_stage_id = "cache_lookup" if is_cached_reanalysis else "ingestion"
        discovery_signals: Optional[Dict[str, Any]] = None
        if is_gaming:
            discovery_signals = self._prepare_gaming_discovery_signals(
                job_id,
                url,
                video_id,
                video_info,
                persisted_signals=persisted_signals,
                has_transcript=bool(transcript_segments),
                first_stage_id=first_stage_id,
            )

        source_dir = self._resolve_source_dir(video_info)
        if source_dir:
            self._cache_youtube_transcript(source_dir, transcript_segments)
        self.jobs.update_job(
            job_id,
            video_info=video_info,
            full_video_path=video_info.get("file_path"),
        )

        self.jobs.update_stage(
            job_id,
            first_stage_id,
            status="completed",
            percent=100.0,
            eta_seconds=0.0,
            detail=(
                "Prepared gaming signals & metadata"
                if is_gaming and not is_cached_reanalysis
                else "Verified transcript & metadata"
                if not is_cached_reanalysis
                else "Verified cached assets"
            ),
        )
        return video_info, transcript_segments, early_valid_info, discovery_signals

    def _run_discovery_stage(
        self,
        job_id: str,
        video_info: Dict[str, Any],
        transcript_segments: List[Dict[str, Any]],
        grouped_segments: Any,
        options: HookDiscoveryOptions,
        active_model: str,
        cached_video: Optional[Dict[str, Any]],
        early_valid_info: Optional[Dict[str, Any]],
        discovery_signals: Optional[Dict[str, Any]] = None,
    ) -> Tuple[List[Dict[str, Any]], Dict[str, bytes]]:
        """Stage 2: Run AI hook discovery concurrently with best-effort storyboard sprite prefetch."""
        is_gaming = normalize_content_mode(options.content_mode) == CONTENT_MODE_GAMING
        self.jobs.update_job(job_id, status="generating_hooks")

        raw_dur = (
            video_info.get("duration")
            or (cached_video.get("duration") if cached_video else None)
            or (early_valid_info.get("duration") if early_valid_info else None)
        )
        discovery_video_info: Optional[Dict[str, Any]] = None
        if isinstance(raw_dur, (int, float)) and not isinstance(raw_dur, bool) and raw_dur > 0:
            discovery_video_info = {"duration": float(raw_dur)}

        analysis_audio_path: Optional[str] = None
        if is_gaming:
            info_dict: Dict[str, Any] = dict(discovery_video_info) if discovery_video_info else {}
            raw_sb = (
                video_info.get("storyboards")
                or (cached_video.get("storyboards") if isinstance(cached_video, dict) else None)
                or (early_valid_info.get("storyboards") if isinstance(early_valid_info, dict) else None)
            )
            if isinstance(raw_sb, list) and len(raw_sb) > 0:
                info_dict["storyboards"] = raw_sb
            local_file = video_info.get("file_path")
            if self._has_local_source_file(local_file):
                info_dict["file_path"] = local_file
                analysis_audio_path = local_file
            else:
                cache_obj = self._get_preview_stream_cache()
                get_audio_fn = (
                    getattr(cache_obj, "get_analysis_audio_path", None)
                    if cache_obj is not None
                    else None
                )
                video_id = self._resolve_video_id_from_job(self.jobs.get_job(job_id), video_info)
                if video_id and callable(get_audio_fn):
                    cached_audio = get_audio_fn(video_id)
                    if isinstance(cached_audio, str) and cached_audio:
                        analysis_audio_path = cached_audio
            if info_dict:
                discovery_video_info = info_dict

        est_analysis = self._estimate_analysis_seconds(
            transcript_segments,
            raw_dur,
            model_name=active_model,
        )
        analysis_detail = (
            "Analyzing gaming signals for hooks"
            if is_gaming
            else "Analyzing transcript for hooks"
        )
        self.jobs.update_stage(
            job_id,
            "analysis",
            status="active",
            percent=0.0,
            eta_seconds=est_analysis,
            estimated_seconds=est_analysis,
            is_estimated=True,
            attempt=1,
            max_attempts=3,
            retry_triggers=[],
            retry_delay_seconds=None,
            retry_timeout_capped=False,
            thinking_level_stepped_down=False,
            detail=analysis_detail,
        )

        analysis_cancel_event = threading.Event()
        analysis_lock = threading.Lock()
        analysis_started = time.time()
        active_window: Optional[Tuple[int, int]] = None
        completed_windows = 0

        def on_analysis_attempt(
            attempt: int,
            max_attempts: int,
            state: str,
            retry_info: Optional[Dict[str, Any]] = None,
        ) -> None:
            with analysis_lock:
                if analysis_cancel_event.is_set():
                    return
                if state == "retrying":
                    next_attempt = min(max_attempts, attempt + 1)
                    retry_msg = (
                        f"Retrying AI analysis (window {active_window[0]}/{active_window[1]})"
                        if active_window is not None
                        else "Retrying AI analysis"
                    )
                    stage_fields: Dict[str, Any] = {
                        "status": "active",
                        "attempt": next_attempt,
                        "max_attempts": max_attempts,
                        "detail": retry_msg,
                        "retry_delay_seconds": (
                            retry_info.get("retry_delay_seconds")
                            if retry_info is not None
                            else None
                        ),
                    }
                else:
                    if attempt > 1:
                        msg = (
                            f"Retrying AI analysis (window {active_window[0]}/{active_window[1]})"
                            if active_window is not None
                            else "Retrying AI analysis"
                        )
                    else:
                        msg = (
                            f"Scanning gaming window {active_window[0]}/{active_window[1]}"
                            if active_window is not None
                            else analysis_detail
                        )
                    stage_fields = {
                        "status": "active",
                        "attempt": attempt,
                        "max_attempts": max_attempts,
                        "detail": msg,
                        "retry_delay_seconds": None,
                    }
                if retry_info is not None:
                    raw_triggers = retry_info.get("retry_triggers")
                    if isinstance(raw_triggers, list):
                        stage_fields["retry_triggers"] = [
                            dict(item) for item in raw_triggers if isinstance(item, dict)
                        ]
                    stage_fields["retry_timeout_capped"] = bool(
                        retry_info.get("retry_timeout_capped", False)
                    )
                    stage_fields["thinking_level_stepped_down"] = bool(
                        retry_info.get("thinking_level_stepped_down", False)
                    )
                self.jobs.update_stage(job_id, "analysis", **stage_fields)

        def on_window_progress(
            window_idx: int,
            total_windows: int,
            state: str,
        ) -> None:
            nonlocal active_window, completed_windows
            with analysis_lock:
                if analysis_cancel_event.is_set() or total_windows <= 1:
                    return
                if state == "running":
                    active_window = (window_idx, total_windows)
                    stage_fields: Dict[str, Any] = {
                        "status": "active",
                        "detail": f"Scanning gaming window {window_idx}/{total_windows}",
                        "attempt": 1,
                        "max_attempts": 3,
                        "retry_triggers": [],
                        "retry_delay_seconds": None,
                        "retry_timeout_capped": False,
                        "thinking_level_stepped_down": False,
                    }
                    if completed_windows > 0:
                        stage_fields["percent"] = min(
                            99.0, (float(completed_windows) / float(total_windows)) * 100.0
                        )
                        stage_fields["is_estimated"] = False
                    self.jobs.update_stage(job_id, "analysis", **stage_fields)
                elif state == "completed":
                    completed_windows = max(completed_windows, min(total_windows, window_idx))
                    elapsed = max(0.05, time.time() - analysis_started)
                    remaining = max(0, total_windows - completed_windows)
                    pct = min(99.0, (float(completed_windows) / float(total_windows)) * 100.0)
                    eta = (
                        0.0
                        if remaining == 0
                        else (elapsed / float(completed_windows)) * float(remaining)
                    )
                    self.jobs.update_stage(
                        job_id,
                        "analysis",
                        status="active",
                        percent=pct,
                        eta_seconds=eta,
                        is_estimated=False,
                        attempt=1,
                        max_attempts=3,
                        retry_triggers=[],
                        retry_delay_seconds=None,
                        retry_timeout_capped=False,
                        thinking_level_stepped_down=False,
                        detail=f"Scanned {completed_windows}/{total_windows} gaming windows",
                    )

        discover_kwargs: Dict[str, Any] = {
            "video_info": discovery_video_info,
            "options": options,
            "grouped_segments": grouped_segments,
        }
        if discovery_signals is not None and self._accepts_kwarg(
            self.hook_discovery_engine.discover_from_transcript, "discovery_signals"
        ):
            discover_kwargs["discovery_signals"] = discovery_signals
        if analysis_audio_path and self._accepts_kwarg(
            self.hook_discovery_engine.discover_from_transcript, "analysis_audio_path"
        ):
            discover_kwargs["analysis_audio_path"] = analysis_audio_path
        if self._accepts_kwarg(self.hook_discovery_engine.discover_from_transcript, "on_attempt"):
            discover_kwargs["on_attempt"] = on_analysis_attempt
        if is_gaming and self._accepts_kwarg(
            self.hook_discovery_engine.discover_from_transcript, "on_window_progress"
        ):
            discover_kwargs["on_window_progress"] = on_window_progress
        if self._accepts_kwarg(self.hook_discovery_engine.discover_from_transcript, "cancel_event"):
            discover_kwargs["cancel_event"] = analysis_cancel_event

        storyboard_extractor = getattr(self.hook_discovery_engine, "storyboard_extractor", None)
        storyboards = (
            discovery_video_info.get("storyboards")
            if isinstance(discovery_video_info, dict) and discovery_video_info.get("storyboards")
            else video_info.get("storyboards")
        )
        best_sb_spec = (
            storyboard_extractor.pick_best_storyboard(storyboards)
            if storyboard_extractor is not None
            and isinstance(storyboards, list)
            and len(storyboards) > 0
            and not self._has_local_source_file(video_info.get("file_path"))
            else None
        )

        def _safe_prefetch_storyboards() -> Dict[str, bytes]:
            if storyboard_extractor is None or best_sb_spec is None:
                return {}
            try:
                prefetched = storyboard_extractor.prefetch_sheets(
                    best_sb_spec,
                    cancel_event=analysis_cancel_event,
                )
                return prefetched if isinstance(prefetched, dict) else {}
            except Exception as sb_exc:
                print(f"[workflow] Storyboard prefetch skipped (fallback to on-demand/cover): {sb_exc}")
                return {}

        prefetched_sheets: Dict[str, bytes] = {}
        raw_hooks: List[Dict[str, Any]] = []

        if is_gaming and best_sb_spec is not None:
            prefetched_sheets = _safe_prefetch_storyboards()
            if self._accepts_kwarg(
                self.hook_discovery_engine.discover_from_transcript,
                "prefetched_storyboard_sheets",
            ):
                discover_kwargs["prefetched_storyboard_sheets"] = prefetched_sheets
            try:
                raw_hooks = self.hook_discovery_engine.discover_from_transcript(
                    transcript_segments,
                    **discover_kwargs,
                )
            except Exception as exc:
                analysis_cancel_event.set()
                if not isinstance(exc, HookDiscoveryCancelledError):
                    self.jobs.update_stage(
                        job_id,
                        "analysis",
                        status="error",
                        detail=str(exc) or "Hook discovery failed",
                    )
                raise
        elif best_sb_spec is not None:
            executor = ThreadPoolExecutor(max_workers=2)
            discover_future = executor.submit(
                self.hook_discovery_engine.discover_from_transcript,
                transcript_segments,
                **discover_kwargs,
            )
            prefetch_future = executor.submit(_safe_prefetch_storyboards)
            try:
                raw_hooks = discover_future.result()
            except Exception as exc:
                analysis_cancel_event.set()
                if not isinstance(exc, HookDiscoveryCancelledError):
                    self.jobs.update_stage(
                        job_id,
                        "analysis",
                        status="error",
                        detail=str(exc) or "Hook discovery failed",
                    )
                executor.shutdown(wait=False, cancel_futures=True)
                raise
            else:
                try:
                    if prefetch_future.done():
                        prefetched_sheets = prefetch_future.result() or {}
                    else:
                        prefetched_sheets = prefetch_future.result(timeout=5.0) or {}
                except Exception:
                    analysis_cancel_event.set()
                    prefetched_sheets = {}
                executor.shutdown(wait=False)
        else:
            try:
                raw_hooks = self.hook_discovery_engine.discover_from_transcript(
                    transcript_segments,
                    **discover_kwargs,
                )
            except Exception as exc:
                analysis_cancel_event.set()
                if not isinstance(exc, HookDiscoveryCancelledError):
                    self.jobs.update_stage(
                        job_id,
                        "analysis",
                        status="error",
                        detail=str(exc) or "Hook discovery failed",
                    )
                raise

        self.jobs.update_stage(
            job_id,
            "analysis",
            status="completed",
            percent=100.0,
            eta_seconds=0.0,
            detail=f"Found {len(raw_hooks)} hook candidates",
        )
        return raw_hooks, prefetched_sheets

    def _run_preview_stage(
        self,
        job_id: str,
        video_info: Dict[str, Any],
        raw_hooks: List[Dict[str, Any]],
        transcript_segments: List[Dict[str, Any]],
        grouped_segments: Any,
        options: HookDiscoveryOptions,
        prefetched_sheets: Dict[str, bytes],
        force_reanalyze: bool,
    ) -> None:
        """Stage 3: Slice storyboard or local frame thumbnails per hook and mark the job ready."""
        self.jobs.update_job(job_id, status="extracting_previews")
        self.jobs.update_stage(
            job_id,
            "previews",
            status="active",
            percent=0.0,
            eta_seconds=None,
            is_estimated=False,
            detail="Extracting visual previews",
        )
        previews_started = time.time()

        def on_preview_frames(done: int, total: int) -> None:
            if total <= 0:
                return
            elapsed = max(0.05, time.time() - previews_started)
            pct = (float(done) / float(total)) * 100.0
            remaining = max(0, total - done)
            eta = 0.0 if remaining == 0 else ((elapsed / float(done)) * float(remaining) if done > 0 else None)
            self.jobs.update_stage(
                job_id,
                "previews",
                status="active",
                percent=pct,
                eta_seconds=eta,
                is_estimated=False,
                completed_items=done,
                total_items=total,
                detail=f"Extracted {done}/{total} thumbnails",
            )

        hooks_persisted = False

        def on_hooks_persisted() -> None:
            nonlocal hooks_persisted
            hooks_persisted = True

        finalize_kwargs: Dict[str, Any] = {
            "options": options,
            "grouped_segments": grouped_segments,
        }
        if self._accepts_kwarg(self.hook_discovery_engine.finalize_discovered_hooks, "on_frame_progress"):
            finalize_kwargs["on_frame_progress"] = on_preview_frames
        if self._accepts_kwarg(self.hook_discovery_engine.finalize_discovered_hooks, "on_hooks_persisted"):
            finalize_kwargs["on_hooks_persisted"] = on_hooks_persisted
        if (
            prefetched_sheets
            and self._accepts_kwarg(
                self.hook_discovery_engine.finalize_discovered_hooks,
                "prefetched_storyboard_sheets",
            )
        ):
            finalize_kwargs["prefetched_storyboard_sheets"] = prefetched_sheets

        filtered = self.hook_discovery_engine.finalize_discovered_hooks(
            raw_hooks,
            video_info,
            **finalize_kwargs,
        )

        if (
            not filtered
            and (
                (transcript_segments and len(transcript_segments) > 0)
                or normalize_content_mode(options.content_mode) == CONTENT_MODE_GAMING
            )
            and (force_reanalyze or not self.hook_discovery_engine.load_cached_hooks(video_info))
        ):
            active_model = self._resolve_active_model_name()
            empty_err = no_hooks_found_error(active_model)
            self.jobs.update_stage(job_id, "previews", status="error", detail="No hooks extracted")
            self.jobs.update_job(
                job_id,
                status="error",
                error=empty_err.detail.message,
                error_detail=empty_err.detail.to_dict(),
            )
            return

        if filtered and hooks_persisted:
            folder_name = video_info.get("folder_name")
            if isinstance(folder_name, str) and folder_name:
                self.asset_repository.mark_video_analyzed(folder_name)

        self.jobs.update_stage(
            job_id,
            "previews",
            status="completed",
            percent=100.0,
            eta_seconds=0.0,
            completed_items=len(filtered),
            total_items=len(filtered),
            detail=f"Extracted {len(filtered)} thumbnails" if filtered else "Thumbnails ready",
        )

        ready_hooks = filtered or []
        job_record = self.jobs.get_job(job_id)
        raw_job_url = job_record.get("url") if isinstance(job_record, dict) else None
        fallback_url = raw_job_url if isinstance(raw_job_url, str) else None
        self._publish_ready_job_with_thumbnail_upgrade(
            job_id,
            video_info=video_info,
            hooks=ready_hooks,
            fallback_url=fallback_url,
            create=False,
            job_payload={
                "hooks": ready_hooks,
                "status": "ready",
                "download_percent": 0.0,
                "error": None,
                "error_detail": None,
            },
        )

    def run_full_analysis(
        self,
        job_id: str,
        url: str,
        language: str,
        force_reanalyze: bool = False,
        prompt_file: Optional[str] = "prompt.json",
        num_hooks: int = 10,
        auto_hooks: bool = False,
        extraction_mode: str = "preset",
        preset_id: Optional[str] = None,
        focus_topic: Optional[str] = None,
        min_duration: Optional[int] = None,
        max_duration: Optional[int] = None,
        content_mode: Optional[str] = None,
    ):
        """Background: 3-stage pipeline (Ingestion -> AI Analysis + Storyboard Prefetch -> Visual Previews) with 0 video bytes written."""
        try:
            cached_video: Optional[Dict[str, Any]] = self.asset_repository.get_cached_video(url)
            resolved_mode, resolved_preset, resolved_min, resolved_max = (
                resolve_analysis_config(
                    content_mode,
                    preset_id,
                    min_duration,
                    max_duration,
                    fallback_mode=(
                        cached_video.get("content_mode") if cached_video else None
                    ),
                )
            )

            # Cache hit: return immediately without contacting YouTube or Gemini
            if not force_reanalyze and cached_video:
                filtered = self.hook_discovery_engine.load_cached_hooks(cached_video)
                if filtered is not None:
                    now = time.time()
                    self.jobs.init_stages(
                        job_id,
                        [
                            self._build_stage_entry(
                                "cache_lookup",
                                "Cache Lookup",
                                status="completed",
                                percent=100.0,
                                eta_seconds=0.0,
                                is_estimated=False,
                                detail="Loaded cached video & hooks",
                                started_at=now,
                                completed_at=now,
                                duration_seconds=0.0,
                            )
                        ],
                        started_at=now,
                    )
                    print(f"[cache] Video metadata and hooks found locally for {url}. Skipping YouTube network calls.")
                    self._publish_ready_job_with_thumbnail_upgrade(
                        job_id,
                        video_info=cached_video,
                        hooks=filtered,
                        fallback_url=url,
                        create=False,
                        job_payload={
                            "video_info": cached_video,
                            "full_video_path": cached_video.get("file_path"),
                            "fps": cached_video.get("fps", 30.0),
                            "hooks": filtered,
                            "status": "ready",
                            "download_percent": 0.0,
                            "error": None,
                            "error_detail": None,
                        },
                    )
                    print("[cache] successfully load from cache")
                    return

            self._ensure_analysis_api_key_ready()
            active_model = self._resolve_active_model_name()
            initial_est = self._estimate_analysis_seconds(model_name=active_model)
            is_cached_reanalysis = bool(cached_video)
            now = time.time()
            if is_cached_reanalysis:
                self.jobs.init_stages(
                    job_id,
                    self._build_cached_reanalysis_stages(now, analysis_estimated_seconds=initial_est),
                    started_at=now,
                )
            else:
                self.jobs.init_stages(
                    job_id,
                    [
                        self._build_stage_entry(
                            "ingestion",
                            "Ingestion",
                            status="active",
                            percent=10.0,
                            eta_seconds=5.0,
                            estimated_seconds=6.0,
                            is_estimated=True,
                            detail="Checking transcript & video info",
                            started_at=now,
                        ),
                        self._build_stage_entry(
                            "analysis",
                            "AI Analysis",
                            status="pending",
                            percent=0.0,
                            eta_seconds=None,
                            estimated_seconds=initial_est,
                            is_estimated=True,
                            detail="Waiting",
                        ),
                        self._build_stage_entry(
                            "previews",
                            "Visual Previews",
                            status="pending",
                            percent=0.0,
                            eta_seconds=None,
                            is_estimated=False,
                            detail="Waiting",
                        ),
                    ],
                    started_at=now,
                )

            ingested = self._run_ingestion_stage(
                job_id,
                url,
                cached_video,
                is_cached_reanalysis,
                content_mode=resolved_mode,
                force_reanalyze=force_reanalyze,
            )
            if ingested is None:
                return
            video_info, transcript_segments, early_valid_info, discovery_signals = ingested

            options = HookDiscoveryOptions(
                num_hooks=num_hooks or 10,
                auto_hooks=auto_hooks or False,
                preset_id=resolved_preset,
                extraction_mode=extraction_mode,
                prompt_file=prompt_file,
                focus_topic=focus_topic,
                min_duration=resolved_min,
                max_duration=resolved_max,
                content_mode=resolved_mode,
            )
            grouped_segments = self.hook_discovery_engine.group_transcript_segments(transcript_segments)
            raw_hooks, prefetched_sheets = self._run_discovery_stage(
                job_id,
                video_info,
                transcript_segments,
                grouped_segments,
                options,
                active_model,
                cached_video,
                early_valid_info,
                discovery_signals=discovery_signals,
            )
            self._run_preview_stage(
                job_id,
                video_info,
                raw_hooks,
                transcript_segments,
                grouped_segments,
                options,
                prefetched_sheets,
                force_reanalyze,
            )

        except (HookDiscoveryCancelledError, YouTubeDownloadCancelledError):
            print(f"[workflow] Analysis cancelled for job {job_id}.")
            return
        except HookDiscoveryError as e:
            print(f"[workflow] Hook discovery failed ({e.detail.origin}/{e.detail.code}) for job {job_id}: {e}")
            self._mark_active_stages_error(job_id, str(e))
            self.jobs.update_job(
                job_id,
                status="error",
                error=str(e),
                error_detail=e.detail.to_dict(),
            )
        except YouTubeDownloadError as e:
            print(f"[workflow] YouTube download failed ({e.detail.origin}/{e.detail.code}) for job {job_id}: {e}")
            self._mark_active_stages_error(job_id, str(e))
            self.jobs.update_job(
                job_id,
                status="error",
                error=str(e),
                error_detail=e.detail.to_dict(),
            )
        except Exception as e:
            self._mark_active_stages_error(job_id, str(e))
            self.jobs.update_job(job_id, status="error", error=str(e), error_detail=None)

    def _is_job_cancelled(self, job_id: str) -> bool:
        if isinstance(self.jobs, JobStore):
            return self.jobs.is_job_cancelled(job_id)
        job = self.jobs.get_job(job_id) or {}
        return str(job.get("status") or "").strip().lower() == "cancelled"

    def _fetch_stream_backed_clip(
        self,
        job_id: str,
        url: str,
        folder_name: str,
        start_time: float,
        end_time: float,
        theme: Optional[str],
        *,
        source_dir: Optional[str] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> Dict[str, Any]:
        """Extract a [start_time, end_time] clip reusing PreviewStreamCache when available."""
        active_cancel = cancel_event if cancel_event is not None else threading.Event()
        source_dir_existed = bool(source_dir and os.path.isdir(source_dir))

        def _should_cancel() -> bool:
            if active_cancel.is_set() or self._is_job_cancelled(job_id):
                return True
            if source_dir_existed and source_dir and not os.path.isdir(source_dir):
                return True
            return False

        def _raise_if_cancelled() -> None:
            if _should_cancel():
                active_cancel.set()
                raise YouTubeDownloadCancelledError("Clip fetch cancelled.")

        stop_watcher = threading.Event()

        def _watch_cancel() -> None:
            while not stop_watcher.wait(0.15):
                if _should_cancel():
                    active_cancel.set()
                    return

        watcher_thread = threading.Thread(target=_watch_cancel, daemon=True)
        watcher_thread.start()

        eta_estimator: Optional[_FetchEtaEstimator] = None
        from_cache_state: List[bool] = [False]
        last_pct_state: List[float] = [0.0]

        def on_fetch_progress(pct: float, _detail: Optional[Dict[str, Any]] = None) -> None:
            if _should_cancel():
                active_cancel.set()
                return
            try:
                safe_pct = float(pct)
                last_pct_state[0] = safe_pct
                eta = (
                    None
                    if from_cache_state[0] or eta_estimator is None
                    else eta_estimator.update(safe_pct)
                )
                self.jobs.set_download_progress(
                    job_id,
                    safe_pct,
                    eta_seconds=eta,
                    from_cache=from_cache_state[0],
                )
            except Exception:
                pass

        def _on_cache_miss(_track: str, _start: int, _end: int) -> None:
            if _should_cancel():
                active_cancel.set()
                return
            if from_cache_state[0]:
                from_cache_state[0] = False
                try:
                    self.jobs.set_download_progress(
                        job_id,
                        last_pct_state[0],
                        eta_seconds=None,
                        from_cache=False,
                    )
                except Exception:
                    pass

        try:
            _raise_if_cancelled()
            resolve_fn = getattr(self.youtube_client, "resolve_clip_streams", None)
            primary_err: Optional[Exception] = None
            if callable(resolve_fn) and hasattr(self.clip_session_store, "create_clip_from_streams"):
                accepts_stream_cancel = self._accepts_kwarg(
                    self.clip_session_store.create_clip_from_streams,
                    "cancel_event",
                )
                accepts_stream_create_transcript = self._accepts_kwarg(
                    self.clip_session_store.create_clip_from_streams,
                    "create_transcript",
                    allow_var_keyword=False,
                )
                for attempt_idx in range(2):
                    _raise_if_cancelled()
                    try:
                        bundle = resolve_fn(url, quality="1080p", force_refresh=(attempt_idx > 0))
                        _raise_if_cancelled()
                        if (
                            isinstance(bundle, dict)
                            and isinstance(bundle.get("video"), dict)
                            and isinstance(bundle["video"].get("url"), str)
                            and bundle["video"]["url"].startswith(("http://", "https://"))
                        ):
                            video_track = bundle["video"]
                            audio_track = bundle.get("audio") if isinstance(bundle.get("audio"), dict) else None
                            vid = bundle.get("video_id") or (
                                self.youtube_client.extract_video_id(url)
                                if callable(getattr(self.youtube_client, "extract_video_id", None))
                                else None
                            )
                            open_loopback: Any = getattr(self.stream_proxy, "open_loopback_session", None)
                            if callable(open_loopback) and isinstance(vid, str) and vid:
                                loopback_cm: Any = open_loopback(
                                    vid,
                                    bundle,
                                    start_time=start_time,
                                    end_time=end_time,
                                    on_miss=_on_cache_miss,
                                )
                                with loopback_cm as session:
                                    if session is not None:
                                        _raise_if_cancelled()
                                        from_cache_state[0] = bool(session.all_cached)
                                        eta_estimator = _FetchEtaEstimator()
                                        self.jobs.set_download_progress(
                                            job_id,
                                            0.0,
                                            eta_seconds=None,
                                            from_cache=from_cache_state[0],
                                        )
                                        stream_kwargs: Dict[str, Any] = {
                                            "theme": theme,
                                            "audio_url": session.audio_url,
                                            "video_headers": None,
                                            "audio_headers": None,
                                            "extract_audio": True,
                                            "progress_callback": on_fetch_progress,
                                        }
                                        if accepts_stream_cancel:
                                            stream_kwargs["cancel_event"] = active_cancel
                                        if accepts_stream_create_transcript:
                                            stream_kwargs["create_transcript"] = False
                                        return self.clip_session_store.create_clip_from_streams(
                                            folder_name,
                                            session.video_url,
                                            start_time,
                                            end_time,
                                            **stream_kwargs,
                                        )

                            _raise_if_cancelled()
                            from_cache_state[0] = False
                            eta_estimator = _FetchEtaEstimator()
                            direct_kwargs: Dict[str, Any] = {
                                "theme": theme,
                                "audio_url": audio_track.get("url") if audio_track else None,
                                "video_headers": video_track.get("headers"),
                                "audio_headers": audio_track.get("headers") if audio_track else None,
                                "extract_audio": True,
                                "progress_callback": on_fetch_progress,
                            }
                            if accepts_stream_cancel:
                                direct_kwargs["cancel_event"] = active_cancel
                            if accepts_stream_create_transcript:
                                direct_kwargs["create_transcript"] = False
                            return self.clip_session_store.create_clip_from_streams(
                                folder_name,
                                video_track["url"],
                                start_time,
                                end_time,
                                **direct_kwargs,
                            )
                        break
                    except YouTubeDownloadCancelledError:
                        raise
                    except Exception as exc:
                        if _should_cancel():
                            active_cancel.set()
                            raise YouTubeDownloadCancelledError("Clip fetch cancelled.") from exc
                        primary_err = exc
                        print(
                            f"[fetch] Primary 1080p stream extraction attempt {attempt_idx + 1} failed for {url}: {exc}"
                        )

            _raise_if_cancelled()
            from_cache_state[0] = False
            eta_estimator = _FetchEtaEstimator()
            download_seg_fn = getattr(self.youtube_client, "download_clip_segment", None)
            if not callable(download_seg_fn):
                if primary_err is not None:
                    raise primary_err
                raise RuntimeError("No stream or segment download strategy available")

            temp_dir = os.path.abspath(tempfile.gettempdir())
            temp_slice_path = os.path.join(
                temp_dir,
                f"yonru_slice_{uuid.uuid4().hex}.mp4",
            )
            temp_stem = os.path.splitext(os.path.basename(temp_slice_path))[0]
            effective_path: Optional[str] = None
            try:
                seg_kwargs: Dict[str, Any] = {
                    "quality": "1080p",
                    "progress_callback": on_fetch_progress,
                }
                if self._accepts_kwarg(download_seg_fn, "cancel_event"):
                    seg_kwargs["cancel_event"] = active_cancel
                downloaded_path = download_seg_fn(
                    url,
                    temp_slice_path,
                    start_time,
                    end_time,
                    **seg_kwargs,
                )
                _raise_if_cancelled()
                effective_path = (
                    downloaded_path
                    if isinstance(downloaded_path, str) and downloaded_path
                    else temp_slice_path
                )
                create_clip_kwargs: Dict[str, Any] = {
                    "theme": theme,
                    "extract_audio": True,
                    "folder_name": folder_name,
                    "source_start_offset": 0.0,
                }
                if self._accepts_kwarg(
                    self.clip_session_store.create_clip,
                    "create_transcript",
                    allow_var_keyword=False,
                ):
                    create_clip_kwargs["create_transcript"] = False
                return self.clip_session_store.create_clip(
                    effective_path,
                    start_time,
                    end_time,
                    **create_clip_kwargs,
                )
            finally:
                cleanup_candidates = [temp_slice_path, f"{temp_slice_path}.part"]
                if effective_path:
                    cleanup_candidates.append(effective_path)
                    cleanup_candidates.append(f"{effective_path}.part")
                for candidate in cleanup_candidates:
                    if candidate and os.path.exists(candidate):
                        try:
                            os.remove(candidate)
                        except OSError:
                            pass
                if os.path.isdir(temp_dir):
                    try:
                        for entry in os.scandir(temp_dir):
                            if not entry.name.startswith(temp_stem) or entry.is_symlink():
                                continue
                            cand_path = os.path.abspath(entry.path)
                            if (
                                os.path.commonpath([temp_dir, cand_path]) == temp_dir
                                and entry.is_file(follow_symlinks=False)
                            ):
                                try:
                                    os.remove(cand_path)
                                except OSError:
                                    pass
                    except OSError:
                        pass
        finally:
            stop_watcher.set()
            watcher_thread.join(timeout=1.0)

    def run_local_cut(
        self,
        job_id: str,
        start_time: float,
        end_time: float,
        theme: Optional[str] = None,
        whisper_model: str = "medium",
        replace_clip_id: Optional[str] = None,
        hook_bounds_update: Optional[Dict[str, Any]] = None,
        transcription_engine: Optional[str] = None,
    ):
        """Background: extract segment (from legacy local full.mp4 or on-demand 1080p stream) and transcribe."""
        validated_replace_id = self._validate_replace_clip_id(replace_clip_id)
        tracked_clip_ids: Set[str] = set()
        try:
            job = self.jobs.get_job(job_id) or {}
            job_clip_id = job.get("clip_id")
            if isinstance(job_clip_id, str) and job_clip_id:
                tracked_clip_ids.add(job_clip_id)
            derived_clip_id = self.clip_session_store.derive_clip_id(start_time, end_time, theme=theme)
            if derived_clip_id:
                tracked_clip_ids.add(derived_clip_id)
            video_info_dict = self._job_video_info(job)
            full_path = job.get("full_video_path") or video_info_dict.get("file_path")
            folder_name = self._resolve_folder_name(video_info_dict)
            source_dir = self._resolve_source_dir(video_info_dict, full_path=full_path)

            expected_folder = folder_name or (
                os.path.basename(os.path.dirname(full_path)) if isinstance(full_path, str) and full_path else None
            )
            had_style_before_cut = self._has_clip_style_manifest(
                expected_folder, derived_clip_id
            )
            clip: Optional[Dict[str, Any]] = None
            if self._has_local_source_file(full_path):
                self.jobs.update_job(job_id, status="cutting", error=None, error_detail=None)
                local_create_kwargs: Dict[str, Any] = {
                    "theme": theme,
                    "extract_audio": True,
                }
                if self._accepts_kwarg(
                    self.clip_session_store.create_clip,
                    "create_transcript",
                    allow_var_keyword=False,
                ):
                    local_create_kwargs["create_transcript"] = False
                clip = self.clip_session_store.create_clip(
                    full_path,
                    start_time,
                    end_time,
                    **local_create_kwargs,
                )
            else:
                if not folder_name:
                    vid = self._resolve_video_id_from_job(job, video_info_dict)
                    cached_lookup = (
                        self.asset_repository.get_cached_video(job.get("url") or f"https://youtube.com/watch?v={vid}")
                        if vid and hasattr(self.asset_repository, "get_cached_video")
                        else None
                    )
                    if isinstance(cached_lookup, dict):
                        video_info_dict = cached_lookup
                        folder_name = self._resolve_folder_name(video_info_dict)
                        source_dir = self._resolve_source_dir(video_info_dict)

                if not folder_name:
                    self.jobs.update_job(
                        job_id,
                        status="error",
                        error="Source metadata folder not found for on-demand clip download.",
                    )
                    return

                clip_id = self.clip_session_store.derive_clip_id(start_time, end_time, theme=theme)
                expected_folder = folder_name
                derived_clip_id = clip_id
                had_style_before_cut = self._has_clip_style_manifest(
                    folder_name, clip_id
                )
                existing_inspection = self.clip_session_store.inspect_clip(folder_name, clip_id)
                if existing_inspection.has_video:
                    ensure_kwargs: Dict[str, Any] = {}
                    if self._accepts_kwarg(
                        self.clip_session_store.ensure_clip_defaults,
                        "create_transcript",
                        allow_var_keyword=False,
                    ):
                        ensure_kwargs["create_transcript"] = False
                    self.clip_session_store.ensure_clip_defaults(
                        folder_name, clip_id, **ensure_kwargs
                    )
                    duration = round(end_time - start_time, 2)
                    thumb_url = f"/assets/clips/{folder_name}/{clip_id}/thumbnail.jpg"
                    clip = {
                        "file_path": existing_inspection.video_path,
                        "asset_url": existing_inspection.asset_url or f"/assets/clips/{folder_name}/{clip_id}/video.mp4",
                        "thumbnail_url": thumb_url,
                        "poster_url": thumb_url,
                        "duration": duration,
                        "clip_id": clip_id,
                        "folder_name": folder_name,
                        "start": start_time,
                        "end": end_time,
                        "theme": theme,
                    }
                else:
                    self.jobs.update_job(
                        job_id,
                        status="fetching",
                        download_percent=0.0,
                        fetch_eta_seconds=None,
                        fetch_from_cache=None,
                        error=None,
                        error_detail=None,
                    )
                    vid = self._resolve_video_id_from_job(job, video_info_dict)
                    url = (
                        video_info_dict.get("youtube_url")
                        or job.get("url")
                        or (f"https://www.youtube.com/watch?v={vid}" if vid else None)
                    )
                    if not url:
                        self.jobs.update_job(
                            job_id,
                            status="error",
                            error="YouTube URL missing for on-demand clip download.",
                        )
                        return

                    clip = self._fetch_stream_backed_clip(
                        job_id,
                        url,
                        folder_name,
                        start_time,
                        end_time,
                        theme,
                        source_dir=source_dir,
                    )
                    self.jobs.set_download_progress(job_id, 100.0, eta_seconds=None)

            if not clip:
                self.jobs.update_job(job_id, status="error", error="Failed to extract clip segment")
                return

            ephemeral_audio_path: Optional[str] = clip.pop("audio_path", None)
            audio_missing: bool = bool(clip.pop("audio_missing", False))
            should_cleanup_audio: bool = bool(ephemeral_audio_path)

            try:
                resolved_folder = clip.get("folder_name")
                clip_id = clip.get("clip_id")
                if not resolved_folder or not clip_id:
                    artifacts = self.clip_session_store.resolve_clip_artifacts(
                        video_path=clip["file_path"]
                    )
                    if artifacts is None:
                        raise ValueError(f"Could not resolve clip identity for: {clip.get('file_path')}")
                    resolved_folder = artifacts.folder_name
                    clip_id = artifacts.clip_id

                if expected_folder != resolved_folder or derived_clip_id != clip_id:
                    had_style_before_cut = self._has_clip_style_manifest(
                        resolved_folder, clip_id
                    )
                is_gaming = self._is_gaming_source(video_info_dict, resolved_folder)

                # Step 3: Use existing transcript if available (prevents overwriting manual edits)
                inspection = self.clip_session_store.inspect_clip(
                    resolved_folder,
                    clip_id,
                    validate_transcript=True,
                )
                is_transcript_valid = inspection.has_valid_transcript

                if is_transcript_valid:
                    print(f"[transcribe] Reuse existing transcript at {inspection.transcript_path}")

                    self.clip_session_store.ensure_clip_defaults(resolved_folder, clip_id)
                    self._prepare_clip_layout_metadata(
                        resolved_folder,
                        clip_id,
                        clip["file_path"],
                        is_gaming=is_gaming,
                        had_style_before=had_style_before_cut,
                        job_id=job_id,
                    )

                    if self._is_job_cancelled(job_id):
                        return
                    finalize_meta = self._finalize_clip_replacement_and_hook_bounds(
                        job_id,
                        resolved_folder,
                        clip_id,
                        replace_clip_id=validated_replace_id,
                        hook_bounds_update=hook_bounds_update,
                        theme=theme,
                    )
                    job = self.jobs.get_job(job_id)
                    video_info_dict = self._job_video_info(job)
                    self.jobs.update_job(
                        job_id,
                        clip=clip,
                        clip_path=clip["file_path"],
                        clip_duration=clip["duration"],
                        clip_start=start_time,
                        fps=video_info_dict.get("fps", 30.0),
                        replaced_clip_id=finalize_meta["replaced_clip_id"],
                        saved_hooks=finalize_meta["saved_hooks"],
                        status="ready",
                    )
                    return

                self.jobs.update_job(job_id, status="transcribing")
                fresh_ensure_kwargs: Dict[str, Any] = {}
                if self._accepts_kwarg(
                    self.clip_session_store.ensure_clip_defaults,
                    "create_transcript",
                    allow_var_keyword=False,
                ):
                    fresh_ensure_kwargs["create_transcript"] = False
                self.clip_session_store.ensure_clip_defaults(
                    resolved_folder, clip_id, **fresh_ensure_kwargs
                )

                crop_error: Optional[Exception] = None
                resolved_facecam_box: Optional[Dict[str, float]] = None
                transcription_succeeded = False
                with ThreadPoolExecutor(max_workers=1) as layout_executor:
                    if is_gaming:
                        layout_future = layout_executor.submit(
                            self._resolve_gaming_source_facecam,
                            resolved_folder,
                            clip["file_path"],
                            job_id=job_id,
                        )
                    else:
                        layout_future = layout_executor.submit(
                            self.clip_session_store.ensure_crop_map,
                            resolved_folder,
                            clip_id,
                            video_path=clip["file_path"],
                            tracker=getattr(self, "face_tracker", None),
                        )
                    try:
                        precise_words = None
                        if not audio_missing:
                            try:
                                if not ephemeral_audio_path or not os.path.exists(ephemeral_audio_path):
                                    ephemeral_audio_path = self.clip_session_store.extract_clip_audio(clip["file_path"])
                                    should_cleanup_audio = (
                                        bool(ephemeral_audio_path)
                                        and os.path.basename(ephemeral_audio_path) != "audio_v2.wav"
                                    )
                                print("[transcribe] Transcribing clip audio...")
                                transcribe_kwargs: Dict[str, Any] = {"model_size": whisper_model}
                                if self._accepts_kwarg(
                                    self.speech_transcriber.transcribe,
                                    "transcription_engine",
                                    allow_var_keyword=False,
                                ):
                                    transcribe_kwargs["transcription_engine"] = transcription_engine
                                if self._accepts_kwarg(
                                    self.speech_transcriber.transcribe,
                                    "language_hint",
                                    allow_var_keyword=False,
                                ):
                                    current_job = self.jobs.get_job(job_id) or {}
                                    raw_hint = current_job.get("source_language")
                                    if isinstance(raw_hint, str):
                                        cleaned_hint = raw_hint.strip()
                                        if cleaned_hint and cleaned_hint.lower() != "auto":
                                            transcribe_kwargs["language_hint"] = cleaned_hint
                                transcribed = self.speech_transcriber.transcribe(
                                    ephemeral_audio_path,
                                    **transcribe_kwargs,
                                )
                                if isinstance(transcribed, list):
                                    precise_words = transcribed
                                    transcription_succeeded = True
                            except Exception as e:
                                print(f"[transcribe] Whisper failed for clip, falling back to global: {e}")

                        if not transcription_succeeded and not precise_words and source_dir:
                            global_transcript_path = os.path.join(source_dir, "youtube-transcript.json")
                            if os.path.exists(global_transcript_path):
                                try:
                                    with open(global_transcript_path, "r", encoding="utf-8") as f:
                                        global_segments = json.load(f)
                                    if isinstance(global_segments, list):
                                        fallback_words = []
                                        for seg in global_segments:
                                            s_start = float(seg.get("start", 0.0))
                                            s_dur = float(seg.get("duration", 0.0))
                                            s_end = s_start + s_dur
                                            if s_end > start_time and s_start < end_time:
                                                rel_start = max(0.0, round(s_start - start_time, 3))
                                                fallback_words.append({
                                                    "start": rel_start,
                                                    "duration": round(s_dur, 3),
                                                    "text": str(seg.get("text", "")).strip()
                                                })
                                        if fallback_words:
                                            print(f"[transcribe] Recovered {len(fallback_words)} segments from global transcript fallback")
                                            precise_words = fallback_words
                                            transcription_succeeded = True
                                except Exception as ge:
                                    print(f"[transcribe] Failed to parse global transcript fallback: {ge}")

                        if precise_words:
                            # Save precise transcript atomically via ClipSessionStore
                            self.clip_session_store.save_clip_session(
                                resolved_folder, clip_id, {"transcript": precise_words}
                            )
                            print(f"[transcribe] Saved high-precision clip transcript ({len(precise_words)} words)")

                            c_quote = " ".join([s.get("text", "") for s in precise_words]).strip()
                            if len(c_quote) > 1000:
                                c_quote = c_quote[:997] + "..."
                            clip["transcript_quote"] = c_quote

                            # Update in-memory job object so polling picks it up immediately
                            job = self.jobs.get_job(job_id)
                            if job and isinstance(job.get("clip"), dict):
                                updated_clip = dict(job["clip"])
                                updated_clip["transcript_quote"] = c_quote
                                self.jobs.update_job(job_id, clip=updated_clip)
                                print(f"[transcribe] Updated in-memory clip quote for job {job_id}")
                        elif transcription_succeeded or audio_missing:
                            # Persist valid empty transcript [] for confirmed zero-speech clips
                            self.clip_session_store.save_clip_session(
                                resolved_folder, clip_id, {"transcript": []}
                            )
                            clip["transcript_quote"] = ""
                            job = self.jobs.get_job(job_id)
                            if job and isinstance(job.get("clip"), dict):
                                updated_clip = dict(job["clip"])
                                updated_clip["transcript_quote"] = ""
                                self.jobs.update_job(job_id, clip=updated_clip)
                    finally:
                        try:
                            layout_result = layout_future.result()
                            if is_gaming:
                                resolved_facecam_box = normalize_facecam_box(layout_result)
                        except Exception as ce:
                            if not is_gaming:
                                crop_error = ce

                if is_gaming and not had_style_before_cut:
                    self.clip_session_store.initialize_gaming_clip_layout(
                        resolved_folder, clip_id, resolved_facecam_box
                    )

                if crop_error is not None:
                    raise crop_error

                # Store full clip metadata (never overwrite cancelled jobs)
                if self._is_job_cancelled(job_id):
                    return
                if (
                    validated_replace_id
                    and not audio_missing
                    and not transcription_succeeded
                    and not precise_words
                ):
                    raise RuntimeError(
                        "Transcription produced no output; existing Ready Clip was preserved."
                    )
                finalize_meta = self._finalize_clip_replacement_and_hook_bounds(
                    job_id,
                    resolved_folder,
                    clip_id,
                    replace_clip_id=validated_replace_id,
                    hook_bounds_update=hook_bounds_update,
                    theme=theme,
                )
                job = self.jobs.get_job(job_id)
                video_info_dict = self._job_video_info(job)
                self.jobs.update_job(
                    job_id,
                    clip=clip,
                    clip_path=clip["file_path"],
                    clip_duration=clip["duration"],
                    clip_start=start_time,
                    fps=video_info_dict.get("fps", 30.0),
                    replaced_clip_id=finalize_meta["replaced_clip_id"],
                    saved_hooks=finalize_meta["saved_hooks"],
                    status="ready",
                )
            finally:
                if should_cleanup_audio and ephemeral_audio_path and os.path.exists(ephemeral_audio_path):
                    try:
                        os.remove(ephemeral_audio_path)
                    except OSError:
                        pass
            
        except YouTubeDownloadCancelledError as e:
            print(f"[fetch] On-demand clip download cancelled for job {job_id}: {e}")
            if not self._is_job_cancelled(job_id):
                self.jobs.update_job(job_id, status="cancelled", error=str(e), error_detail=None)
        except YouTubeDownloadError as e:
            if self._is_job_cancelled(job_id):
                return
            print(f"[fetch] On-demand clip download failed ({e.detail.origin}/{e.detail.code}) for job {job_id}: {e}")
            self.jobs.update_job(
                job_id,
                status="error",
                error=str(e),
                error_detail=e.detail.to_dict(),
            )
        except Exception as e:
            if self._is_job_cancelled(job_id):
                return
            self.jobs.update_job(job_id, status="error", error=str(e), error_detail=None)
        finally:
            if tracked_clip_ids:
                with self._active_extractions_lock:
                    for cid in tracked_clip_ids:
                        self._active_extractions.discard((job_id, cid))
