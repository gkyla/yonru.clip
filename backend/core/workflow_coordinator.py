import inspect
import os
import json
import threading
import time
import uuid
from concurrent.futures import Future, ThreadPoolExecutor, as_completed
from typing import Optional, Dict, Any, List, Callable, Tuple
from core.clip_session_store import ClipSessionStore, CANONICAL_DEFAULT_STYLE_SETTINGS, CANONICAL_DEFAULT_COVER_CONFIG
from core.gemini_errors import HookDiscoveryCancelledError, HookDiscoveryError, no_hooks_found_error
from core.gemini_models import DEFAULT_GEMINI_MODEL, normalize_gemini_model
from core.hook_discovery_engine import HookDiscoveryOptions
from core.youtube_errors import YouTubeDownloadCancelledError, YouTubeDownloadError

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
    ):
        self.jobs = job_store
        self.asset_repository = asset_repository
        self.youtube_client = youtube_client
        self.speech_transcriber = speech_transcriber
        self.prompt_repository = prompt_repository
        self.config_store = config_store
        self.face_tracker = face_tracker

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

    def _stop_cancelled_sibling_stage(self, job_id: str, stage_id: str, detail: str) -> None:
        """Stop an interrupted parallel sibling without falsely marking it as failed."""
        job = self.jobs.get_job(job_id)
        if not job:
            return
        stages = job.get("stages")
        if not isinstance(stages, list):
            return
        for stage in stages:
            if isinstance(stage, dict) and stage.get("id") == stage_id:
                if stage.get("status") == "active":
                    self.jobs.update_stage(
                        job_id,
                        stage_id,
                        status="pending",
                        percent=0.0,
                        eta_seconds=None,
                        detail=detail,
                    )
                return

    @staticmethod
    def _has_received_download_bytes(percent: float, detail: Optional[Dict[str, Any]]) -> bool:
        """Return True once preview download telemetry proves stream bytes have arrived."""
        if isinstance(detail, dict):
            if detail.get("status") == "finished":
                return True
            downloaded_bytes = detail.get("downloaded_bytes")
            if isinstance(downloaded_bytes, (int, float)) and not isinstance(downloaded_bytes, bool):
                return downloaded_bytes > 0
        return isinstance(percent, (int, float)) and not isinstance(percent, bool) and percent > 0.0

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

    def _reconcile_hd_source_state(self, job_id: str, job: Dict[str, Any]) -> Dict[str, Any]:
        """Upgrade stale non-HD job snapshots when AssetRepository reports a local 1080p source."""
        status = job.get("status", "unknown")
        if status in ("cutting", "transcribing", "error", "cancelled"):
            return job

        video_info = job.get("video_info")
        is_stale_hd = (
            status == "hooks_ready"
            or (isinstance(video_info, dict) and video_info.get("hd_ready") is False)
        )
        if not is_stale_hd:
            return job

        folder_name: Optional[str] = None
        if isinstance(video_info, dict):
            folder_name = video_info.get("folder_name")
            if not folder_name and video_info.get("file_path"):
                folder_name = os.path.basename(os.path.dirname(str(video_info["file_path"])))

        refreshed: Any = None
        if folder_name and hasattr(self.asset_repository, "get_cached_video_by_folder"):
            try:
                refreshed = self.asset_repository.get_cached_video_by_folder(folder_name)
            except Exception:
                refreshed = None

        if (
            not (isinstance(refreshed, dict) and refreshed.get("hd_ready") is True)
            and job.get("url")
            and hasattr(self.asset_repository, "get_cached_video")
        ):
            try:
                refreshed = self.asset_repository.get_cached_video(job["url"])
            except Exception:
                refreshed = None

        if not (isinstance(refreshed, dict) and refreshed.get("hd_ready") is True):
            return job

        updates: Dict[str, Any] = {
            "video_info": refreshed,
            "full_video_path": refreshed.get("file_path") or job.get("full_video_path"),
            "download_percent": 100.0,
            "hd_prefetch_error": None,
        }
        if status == "hooks_ready":
            updates["status"] = "ready"
        return self.jobs.update_job(job_id, **updates) or job

    def get_job_summary(self, job_id: str) -> Dict[str, Any]:
        """
        Return a lightweight JobStore poll projection for job status, video metadata, and cut clip summary.
        """
        job = self.jobs.get_job(job_id)
        if not job:
            raise KeyError(f"Job {job_id} not found")

        job = self._reconcile_hd_source_state(job_id, job)

        response = {
            "job_id": job_id,
            "status": job.get("status", "unknown"),
            "error": job.get("error"),
            "error_detail": job.get("error_detail"),
            "hd_prefetch_error": job.get("hd_prefetch_error"),
            "download_percent": job.get("download_percent", 0.0),
        }

        if job.get("video_info"):
            _heatmap = job["video_info"].get("heatmap") or []
            folder_name = (
                os.path.basename(os.path.dirname(job["video_info"].get("file_path", "")))
                if job["video_info"].get("file_path")
                else None
            )
            response["video"] = {
                "title": job["video_info"].get("title"),
                "channel": job["video_info"].get("channel"),
                "duration": job["video_info"].get("duration"),
                "thumbnail_url": job["video_info"].get("thumbnail_url"),
                "has_heatmap": len(_heatmap) > 0,
                "heatmap_segments": len(_heatmap),
                "asset_url": job["video_info"].get("asset_url"),
                "folder_name": folder_name,
                "hd_ready": job["video_info"].get("hd_ready", False),
                "has_preview": job["video_info"].get("has_preview", False),
            }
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
        total_deleted = source_deleted + (1 if clips_deleted > 0 else 0)

        return {"deleted": total_deleted, "folder": folder_name}

    def _backfill_cached_hook_thumbnails(
        self,
        job_id: str,
        video_info: Dict[str, Any],
        hooks: List[Dict[str, Any]],
    ) -> None:
        """Extract missing hook thumbnails in a background batch and update JobStore if active."""
        try:
            job = self.jobs.get_job(job_id)
            if not job or job.get("status") in ("error", "cancelled"):
                return

            backfilled = self.hook_discovery_engine.ensure_hook_thumbnails(
                hooks, video_info, persist=True
            )
            thumb_by_span: Dict[tuple, str] = {}
            for item in backfilled:
                url = item.get("thumbnail_url")
                if url:
                    try:
                        key = (
                            round(float(item.get("start", 0.0)), 2),
                            round(float(item.get("end", 0.0)), 2),
                        )
                        thumb_by_span[key] = url
                    except (TypeError, ValueError):
                        pass

            if not thumb_by_span:
                return

            job = self.jobs.get_job(job_id)
            if not job or job.get("status") in ("error", "cancelled"):
                return

            existing_hooks = job.get("hooks")
            source_hooks = (
                existing_hooks
                if isinstance(existing_hooks, list) and existing_hooks
                else backfilled
            )
            updated_hooks: List[Dict[str, Any]] = []
            changed = False
            for item in source_hooks:
                copied = dict(item)
                try:
                    key = (
                        round(float(copied.get("start", 0.0)), 2),
                        round(float(copied.get("end", 0.0)), 2),
                    )
                except (TypeError, ValueError):
                    key = None
                new_url = thumb_by_span.get(key) if key is not None else None
                if new_url and not copied.get("thumbnail_url"):
                    copied["thumbnail_url"] = new_url
                    changed = True
                updated_hooks.append(copied)

            if changed:
                self.jobs.update_job(job_id, hooks=updated_hooks)
        except Exception as e:
            print(f"[cache] Background hook thumbnail backfill failed for job {job_id}: {e}")

    def _schedule_hook_thumbnail_backfill(
        self,
        job_id: str,
        video_info: Dict[str, Any],
        hooks: List[Dict[str, Any]],
        background_tasks: Any = None,
    ) -> None:
        """Schedule non-blocking batch extraction when cached hooks lack thumbnails on disk."""
        if not hooks or all(h.get("thumbnail_url") for h in hooks):
            return
        file_path = video_info.get("file_path")
        if not file_path or not os.path.exists(str(file_path)):
            return

        video_snapshot = dict(video_info)
        hooks_snapshot = [dict(h) for h in hooks]
        if background_tasks is not None:
            background_tasks.add_task(
                self._backfill_cached_hook_thumbnails,
                job_id,
                video_snapshot,
                hooks_snapshot,
            )
        else:
            t = threading.Thread(
                target=self._backfill_cached_hook_thumbnails,
                args=(job_id, video_snapshot, hooks_snapshot),
            )
            t.daemon = True
            t.start()

    def replay_cached_analysis(
        self,
        video_id: str,
        background_tasks: Any = None,
        force: bool = False,
        prompt_file: Optional[str] = "prompt.json",
        num_hooks: int = 10,
        auto_hooks: bool = False,
        extraction_mode: str = "preset",
        preset_id: str = "auto",
        focus_topic: Optional[str] = None,
        min_duration: int = 30,
        max_duration: int = 180,
    ) -> Dict[str, Any]:
        """
        Re-analyze or instantly replay a cached video using titled folder lookup.
        If cached hooks exist and force is False, returns instant ready/hooks_ready status and triggers HD prefetch if needed.
        Otherwise schedules full background analysis.
        """
        cached = self.asset_repository.get_cached_video(f"https://youtube.com/watch?v={video_id}")
        if not cached:
            raise FileNotFoundError(f"Cached video for ID {video_id} not found in titled folders")

        # If force is False, and hooks.json exists, load it immediately and return status ready/hooks_ready
        if not force and cached.get("file_path"):
            folder_name = os.path.basename(os.path.dirname(cached["file_path"]))
            filtered = self.hook_discovery_engine.load_cached_hooks(cached)
            if filtered is not None:
                try:
                    job_id = str(uuid.uuid4())[:8]
                    is_hd_ready = cached.get("hd_ready", False)
                    job_status = "ready" if is_hd_ready else "hooks_ready"
                    download_percent = 100.0 if is_hd_ready else 0.0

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
                    self.jobs.create_job(job_id, {
                        "status": job_status,
                        "url": f"https://youtube.com/watch?v={video_id}",
                        "video_info": cached,
                        "full_video_path": cached["file_path"],
                        "audio_path": None,
                        "clip_path": None,
                        "clip_duration": None,
                        "hooks": filtered,
                        "fps": cached.get("fps", 30.0),
                        "download_percent": download_percent,
                        "hd_prefetch_error": None,
                        "error": None,
                        "pipeline_started_at": now,
                        "stages": [cache_stage],
                    })

                    if not is_hd_ready:
                        if background_tasks is not None:
                            background_tasks.add_task(
                                self.run_source_download,
                                job_id,
                                f"https://youtube.com/watch?v={video_id}"
                            )
                        else:
                            import threading
                            t = threading.Thread(
                                target=self.run_source_download,
                                args=(job_id, f"https://youtube.com/watch?v={video_id}")
                            )
                            t.daemon = True
                            t.start()
                        print(f"[cache] Triggered background prefetch of HD source for {video_id}")
                    else:
                        print(f"[cache] Video and hooks loaded instantly from cache for {video_id}")

                    self._schedule_hook_thumbnail_backfill(
                        job_id,
                        cached,
                        filtered,
                        background_tasks=background_tasks,
                    )

                    _heatmap = cached.get("heatmap") or []
                    video_dict = {
                        "title": cached.get("title"),
                        "channel": cached.get("channel"),
                        "duration": cached.get("duration"),
                        "thumbnail_url": cached.get("thumbnail_url"),
                        "has_heatmap": len(_heatmap) > 0,
                        "heatmap_segments": len(_heatmap),
                        "asset_url": cached.get("asset_url"),
                        "folder_name": folder_name,
                        "fps": cached.get("fps", 30.0),
                        "hd_ready": is_hd_ready,
                        "has_preview": cached.get("has_preview", False)
                    }
                    return {
                        "job_id": job_id,
                        "status": job_status,
                        "hooks": filtered,
                        "folder_name": folder_name,
                        "video": video_dict,
                        "video_info": video_dict,
                        "stages": [cache_stage],
                        "pipeline_started_at": now,
                        "cached": True
                    }
                except Exception as e:
                    print(f"[cache] Failed to load cached hooks for {video_id}: {e}")

        now = time.time()
        reanalysis_stages = self._build_cached_reanalysis_stages(
            now,
            analysis_estimated_seconds=self._estimate_analysis_seconds(model_name=self._resolve_active_model_name()),
        )
        job_id = str(uuid.uuid4())[:8]
        self.jobs.create_job(job_id, {
            "status": "queued",
            "url": f"https://youtube.com/watch?v={video_id}",
            "video_info": cached,
            "full_video_path": cached["file_path"],
            "audio_path": None,
            "clip_path": None,
            "clip_duration": None,
            "hooks": None,
            "fps": cached.get("fps", 30.0),
            "pipeline_started_at": now,
            "stages": reanalysis_stages,
            "error": None
        })

        if background_tasks is not None:
            background_tasks.add_task(
                self.run_full_analysis,
                job_id,
                f"https://youtube.com/watch?v={video_id}",
                "id",
                force,
                prompt_file or "prompt.json",
                num_hooks or 10,
                auto_hooks or False,
                extraction_mode or "preset",
                preset_id or "auto",
                focus_topic,
                min_duration or 30,
                max_duration or 180
            )
        else:
            import threading
            t = threading.Thread(
                target=self.run_full_analysis,
                args=(
                    job_id,
                    f"https://youtube.com/watch?v={video_id}",
                    "id",
                    force,
                    prompt_file or "prompt.json",
                    num_hooks or 10,
                    auto_hooks or False,
                    extraction_mode or "preset",
                    preset_id or "auto",
                    focus_topic,
                    min_duration or 30,
                    max_duration or 180
                )
            )
            t.daemon = True
            t.start()

        return {
            "job_id": job_id,
            "status": "queued",
            "cached": True,
            "stages": reanalysis_stages,
            "pipeline_started_at": now,
        }

    def provision_clip(
        self,
        job_id: str,
        start_time: float,
        end_time: float,
        theme: Optional[str] = None,
        whisper_model: str = "base",
        background_tasks: Any = None
    ) -> Dict[str, Any]:
        """
        Idempotent clip provisioning.
        If ready on disk: populates missing artifacts, updates JobStore, returns {"job_id": job_id, "status": "ready"}.
        If not ready: schedules background cut & transcribe, returns {"job_id": job_id, "status": "cutting"}.
        """
        job = self.jobs.get_job(job_id)
        if not job:
            raise KeyError(f"Job {job_id} not found")

        cached_info = job.get("video_info")
        resolved_clip_id: Optional[str] = None
        if cached_info and cached_info.get("file_path"):
            folder_name = cached_info.get("folder_name") or os.path.basename(os.path.dirname(cached_info["file_path"]))
            clip_id = self.clip_session_store.derive_clip_id(start_time, end_time, theme=theme)
            resolved_clip_id = clip_id
            inspection = self.clip_session_store.inspect_clip(
                folder_name,
                clip_id,
                validate_transcript=True,
                prune_invalid_transcript=True,
            )

            if inspection.has_video and inspection.has_valid_transcript:
                print(f"[provision] Clip {clip_id} already ready on disk. Ensuring defaults and crop map...")
                self.clip_session_store.ensure_clip_defaults(folder_name, clip_id)
                self.clip_session_store.ensure_crop_map(
                    folder_name,
                    clip_id,
                    video_path=inspection.video_path,
                    tracker=getattr(self, "face_tracker", None),
                )

                self.jobs.update_job(
                    job_id,
                    status="ready",
                    clip_path=inspection.video_path,
                    clip_duration=end_time - start_time,
                    clip_start=start_time,
                    fps=cached_info.get("fps", 30.0),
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
            status="cutting",
        )

        if background_tasks is not None:
            background_tasks.add_task(self.run_local_cut, job_id, start_time, end_time, theme, whisper_model)
        else:
            import threading
            t = threading.Thread(target=self.run_local_cut, args=(job_id, start_time, end_time, theme, whisper_model))
            t.daemon = True
            t.start()

        return {"job_id": job_id, "status": "cutting"}

    def load_ready_clip(
        self,
        folder_name: str,
        clip_id: str,
        whisper_model: str = "base",
        background_tasks: Any = None
    ) -> Dict[str, Any]:
        """
        Loads and initializes a job state from an existing ready clip on disk.
        """
        inspection = self.clip_session_store.inspect_clip(folder_name, clip_id)
        if not inspection.has_video:
            raise FileNotFoundError("Ready clip assets not found")
        clip_path = inspection.video_path

        video_info = self.asset_repository.get_cached_video_by_folder(folder_name)
        if not video_info:
            raise FileNotFoundError("Source video folder not found")

        start_time = inspection.start_time
        end_time = inspection.end_time
        theme = inspection.theme

        # Load unified Clip Session once (heals defaults, migrates legacy cover/audio, computes crop_map)
        session = self.clip_session_store.get_clip_session(folder_name, clip_id)
        transcript_data = session.get("transcript")
        is_transcript_valid = False
        active_quote = "No transcript preview available."
        if isinstance(transcript_data, list) and len(transcript_data) > 0:
            is_transcript_valid = True
            active_quote = " ".join(
                [s.get("text", "") for s in transcript_data if isinstance(s, dict)]
            ).strip()
            if len(active_quote) > 1000:
                active_quote = active_quote[:997] + "..."
        else:
            self.clip_session_store.discard_invalid_transcript(folder_name, clip_id)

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
            "file_path": video_info.get("file_path") or os.path.join(sources_dir, folder_name, "full.mp4"),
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
            if background_tasks is not None:
                background_tasks.add_task(
                    self.run_local_cut,
                    job_id,
                    start_time,
                    end_time,
                    theme,
                    whisper_model
                )
            else:
                import threading
                t = threading.Thread(target=self.run_local_cut, args=(job_id, start_time, end_time, theme, whisper_model))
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
    def _cache_youtube_transcript(video_file_path: str, transcript_segments: list) -> None:
        """Persist youtube-transcript.json alongside the downloaded source video if missing."""
        if not video_file_path or not transcript_segments:
            return
        video_folder = os.path.dirname(video_file_path)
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
        preset_id: str = "auto",
        focus_topic: Optional[str] = None,
        min_duration: int = 30,
        max_duration: int = 180
    ):
        """Background: check transcript → overlap 360p preview download & Gemini hook discovery → extract hook previews → prefetch 1080p."""
        try:
            cached_video: Optional[Dict[str, Any]] = self.asset_repository.get_cached_video(url)

            # Step -1: Check for cached video and hooks FIRST to avoid YouTube network calls
            if not force_reanalyze and cached_video and cached_video.get("file_path"):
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
                    print(f"[cache] Video and hooks found locally for {url}. Skipping YouTube network calls.")
                    updates: Dict[str, Any] = {
                        "video_info": cached_video,
                        "full_video_path": cached_video["file_path"],
                        "fps": cached_video.get("fps", 30.0),
                        "hooks": filtered,
                    }
                    if cached_video.get("hd_ready"):
                        updates["status"] = "ready"
                        updates["download_percent"] = 100.0
                        updates["hd_prefetch_error"] = None
                        self.jobs.update_job(job_id, **updates)
                    else:
                        updates["status"] = "hooks_ready"
                        updates["download_percent"] = 0.0
                        updates["hd_prefetch_error"] = None
                        self.jobs.update_job(job_id, **updates)
                        # Trigger background HD prefetch
                        t = threading.Thread(target=self.run_source_download, args=(job_id, url))
                        t.daemon = True
                        t.start()

                    self._schedule_hook_thumbnail_backfill(job_id, cached_video, filtered)
                    print(f"[cache] successfully load from cache")
                    return

            active_model = self._resolve_active_model_name()
            initial_est = self._estimate_analysis_seconds(model_name=active_model)
            is_cached_reanalysis = bool(cached_video and cached_video.get("file_path"))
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
                            "preview_download",
                            "Fast Preview",
                            status="pending",
                            percent=0.0,
                            eta_seconds=None,
                            is_estimated=False,
                            parallel_group="download_and_analyze",
                            detail="Waiting",
                        ),
                        self._build_stage_entry(
                            "analysis",
                            "AI Analysis",
                            status="pending",
                            percent=0.0,
                            eta_seconds=None,
                            estimated_seconds=initial_est,
                            is_estimated=True,
                            parallel_group="download_and_analyze",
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

            # Step 0: Check Transcript FIRST (and hydrate metadata early for fresh URLs)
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
                return

            transcript_segments = None
            if cached_video and cached_video.get("file_path"):
                folder_path = os.path.dirname(cached_video["file_path"])
                transcript_cache_path = os.path.join(folder_path, "youtube-transcript.json")
                if os.path.exists(transcript_cache_path):
                    try:
                        with open(transcript_cache_path, "r", encoding="utf-8") as f:
                            transcript_segments = json.load(f)
                        print(f"[cache] Loaded YouTube transcript from {transcript_cache_path}")
                    except Exception as e:
                        print(f"[cache] Failed to read cached transcript: {e}")
                        transcript_segments = None

            if not transcript_segments:
                if is_cached_reanalysis or early_raw_info is not None:
                    transcript_segments = self.youtube_client.fetch_transcript(video_id)
                else:
                    with ThreadPoolExecutor(max_workers=2) as ingest_executor:
                        transcript_future = ingest_executor.submit(self.youtube_client.fetch_transcript, video_id)
                        info_future = ingest_executor.submit(_safe_fast_info)
                        early_raw_info = info_future.result()
                        if early_raw_info:
                            early_valid_info = self._hydrate_early_video_info(job_id, early_raw_info, video_id)
                            if early_valid_info is not None:
                                self.jobs.update_stage(job_id, "ingestion", percent=55.0, eta_seconds=3.0)
                            else:
                                early_raw_info = None
                        transcript_segments = transcript_future.result()

            if not transcript_segments or len(transcript_segments) == 0:
                self._mark_active_stages_error(job_id, "No transcript found")
                self.jobs.update_job(
                    job_id,
                    status="error",
                    error="No transcript found. Yonru requires videos with available closed-captions to guarantee accurate frame synchronization.",
                )
                return

            first_stage_id = "cache_lookup" if is_cached_reanalysis else "ingestion"
            self.jobs.update_stage(
                job_id,
                first_stage_id,
                status="completed",
                percent=100.0,
                eta_seconds=0.0,
                detail="Verified transcript & metadata" if not is_cached_reanalysis else "Verified cached assets",
            )

            initial_status = (
                "generating_hooks"
                if is_cached_reanalysis
                else "downloading_video"
            )
            self.jobs.update_job(job_id, status=initial_status)

            if not is_cached_reanalysis:
                self.jobs.update_stage(
                    job_id,
                    "preview_download",
                    status="active",
                    percent=0.0,
                    eta_seconds=None,
                    is_estimated=False,
                    detail="Checking available video formats",
                )
                validate_fn = getattr(self.youtube_client, "validate_download_format", None)
                if callable(validate_fn):
                    validated_info = validate_fn(url, quality="360p")
                    if isinstance(validated_info, dict) and early_valid_info is None:
                        hydrated_info = self._hydrate_early_video_info(job_id, validated_info, video_id)
                        if hydrated_info is not None:
                            early_valid_info = hydrated_info
                            early_raw_info = validated_info
                self.jobs.update_stage(
                    job_id,
                    "preview_download",
                    detail="Downloading 360p preview",
                )

            options = HookDiscoveryOptions(
                num_hooks=num_hooks or 10,
                auto_hooks=auto_hooks or False,
                preset_id=preset_id,
                extraction_mode=extraction_mode,
                prompt_file=prompt_file,
                focus_topic=focus_topic,
                min_duration=min_duration or 30,
                max_duration=max_duration or 180,
            )
            grouped_segments = self.hook_discovery_engine.group_transcript_segments(transcript_segments)

            discovery_video_info: Optional[Dict[str, Any]] = None
            raw_dur = (
                cached_video.get("duration")
                if cached_video
                else (early_valid_info.get("duration") if early_valid_info else None)
            )
            if isinstance(raw_dur, (int, float)) and not isinstance(raw_dur, bool) and raw_dur > 0:
                discovery_video_info = {"duration": float(raw_dur)}

            est_analysis = self._estimate_analysis_seconds(
                transcript_segments,
                raw_dur,
                model_name=active_model,
            )

            def _activate_analysis_stage() -> None:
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
                    detail="Analyzing transcript for hooks",
                )

            cancel_event = threading.Event()
            preview_ready_event = threading.Event()
            stage_guard_lock = threading.Lock()

            def _cancel_and_stop_sibling(stage_id: str, detail: str) -> None:
                with stage_guard_lock:
                    cancel_event.set()
                    self._stop_cancelled_sibling_stage(job_id, stage_id, detail)

            def on_preview_progress(percent: float, detail: Optional[Dict[str, Any]] = None) -> None:
                if is_cached_reanalysis:
                    return
                eta_val: Optional[float] = None
                if isinstance(detail, dict):
                    raw_eta = detail.get("eta_seconds")
                    if isinstance(raw_eta, (int, float)) and not isinstance(raw_eta, bool):
                        eta_val = float(raw_eta)
                with stage_guard_lock:
                    if cancel_event.is_set():
                        return
                    self.jobs.update_stage(
                        job_id,
                        "preview_download",
                        status="active",
                        percent=percent,
                        eta_seconds=eta_val,
                        is_estimated=False,
                        detail="Downloading 360p preview",
                    )
                    if self._has_received_download_bytes(percent, detail):
                        preview_ready_event.set()

            def on_analysis_attempt(attempt: int, max_attempts: int, state: str) -> None:
                if state == "retrying":
                    next_attempt = min(max_attempts, attempt + 1)
                    stage_fields: Dict[str, Any] = {
                        "status": "active",
                        "attempt": next_attempt,
                        "max_attempts": max_attempts,
                        "detail": f"Retrying AI analysis ({next_attempt}/{max_attempts})",
                    }
                else:
                    msg = (
                        f"Retrying AI analysis ({attempt}/{max_attempts})"
                        if attempt > 1
                        else "Analyzing transcript for hooks"
                    )
                    stage_fields = {
                        "status": "active",
                        "attempt": attempt,
                        "max_attempts": max_attempts,
                        "detail": msg,
                    }
                with stage_guard_lock:
                    if cancel_event.is_set():
                        return
                    self.jobs.update_stage(job_id, "analysis", **stage_fields)

            source_kwargs: Dict[str, Any] = {"quality": "360p"}
            if self._accepts_kwarg(self.asset_repository.get_or_create_source, "progress_callback"):
                source_kwargs["progress_callback"] = on_preview_progress
            if self._accepts_kwarg(self.asset_repository.get_or_create_source, "cancel_event"):
                source_kwargs["cancel_event"] = cancel_event
            if (
                early_raw_info is not None
                and early_raw_info.get("id")
                and self._accepts_kwarg(
                    self.asset_repository.get_or_create_source,
                    "prefetched_info",
                    allow_var_keyword=False,
                )
            ):
                source_kwargs["prefetched_info"] = early_raw_info

            discover_kwargs: Dict[str, Any] = {
                "video_info": discovery_video_info,
                "options": options,
                "grouped_segments": grouped_segments,
            }
            if self._accepts_kwarg(self.hook_discovery_engine.discover_from_transcript, "on_attempt"):
                discover_kwargs["on_attempt"] = on_analysis_attempt
            if self._accepts_kwarg(self.hook_discovery_engine.discover_from_transcript, "cancel_event"):
                discover_kwargs["cancel_event"] = cancel_event

            # Overlap fast 360p download with caption-only Gemini hook discovery
            video_info: Optional[Dict[str, Any]] = None
            raw_hooks: List[Dict[str, Any]] = []
            download_error: Optional[Exception] = None
            discover_error: Optional[Exception] = None
            failed_fast = False

            def _consume_download_future(fut: Future[Any], *, cancel_sibling: bool) -> bool:
                nonlocal video_info, download_error, failed_fast
                try:
                    video_info = fut.result()
                    if video_info:
                        if not is_cached_reanalysis:
                            self.jobs.update_stage(
                                job_id,
                                "preview_download",
                                status="completed",
                                percent=100.0,
                                eta_seconds=0.0,
                                detail="Preview ready",
                            )
                        if video_info.get("file_path"):
                            self._cache_youtube_transcript(video_info["file_path"], transcript_segments)
                            self.jobs.update_job(
                                job_id,
                                video_info=video_info,
                                full_video_path=video_info["file_path"],
                                status="generating_hooks",
                            )
                        return True
                    failed_fast = True
                    if not is_cached_reanalysis:
                        self.jobs.update_stage(
                            job_id,
                            "preview_download",
                            status="error",
                            detail="Preview download failed",
                        )
                    if cancel_sibling:
                        _cancel_and_stop_sibling(
                            "analysis",
                            "Stopped after preview download failed",
                        )
                    return False
                except Exception as exc:
                    download_error = exc
                    failed_fast = True
                    if not is_cached_reanalysis and not isinstance(exc, YouTubeDownloadCancelledError):
                        self.jobs.update_stage(
                            job_id,
                            "preview_download",
                            status="error",
                            detail=str(exc) or "Preview download failed",
                        )
                    if cancel_sibling:
                        _cancel_and_stop_sibling(
                            "analysis",
                            "Stopped after preview download failed",
                        )
                    return False

            executor = ThreadPoolExecutor(max_workers=2)
            try:
                download_future = executor.submit(self.asset_repository.get_or_create_source, url, **source_kwargs)
                future_roles: Dict[Future[Any], str] = {}

                if is_cached_reanalysis:
                    _activate_analysis_stage()
                    discover_future = executor.submit(
                        self.hook_discovery_engine.discover_from_transcript,
                        transcript_segments,
                        **discover_kwargs,
                    )
                    future_roles = {download_future: "download", discover_future: "discover"}
                else:
                    # Gate Gemini until the 360p stream delivers its first bytes (or finishes cleanly)
                    # so CDN-level HTTP 403 / immediate download failures spend 0 Gemini calls.
                    download_future.add_done_callback(lambda _f: preview_ready_event.set())
                    preview_ready_event.wait()

                    download_ok = True
                    if download_future.done():
                        download_ok = _consume_download_future(download_future, cancel_sibling=False)
                    else:
                        future_roles[download_future] = "download"

                    if download_ok:
                        _activate_analysis_stage()
                        discover_future = executor.submit(
                            self.hook_discovery_engine.discover_from_transcript,
                            transcript_segments,
                            **discover_kwargs,
                        )
                        future_roles[discover_future] = "discover"

                for done_future in as_completed(future_roles):
                    role = future_roles[done_future]
                    if role == "download":
                        if not _consume_download_future(done_future, cancel_sibling=True):
                            break
                    else:
                        try:
                            raw_hooks = done_future.result()
                            self.jobs.update_stage(
                                job_id,
                                "analysis",
                                status="completed",
                                percent=100.0,
                                eta_seconds=0.0,
                                detail=f"Found {len(raw_hooks)} hook candidates",
                            )
                        except Exception as exc:
                            discover_error = exc
                            cancel_event.set()
                            failed_fast = True
                            if not isinstance(exc, HookDiscoveryCancelledError):
                                self.jobs.update_stage(
                                    job_id,
                                    "analysis",
                                    status="error",
                                    detail=str(exc) or "Hook discovery failed",
                                )
                            if not is_cached_reanalysis:
                                if download_future.done() and not download_future.cancelled() and video_info is None:
                                    try:
                                        harvested = download_future.result()
                                        if harvested:
                                            video_info = harvested
                                            self.jobs.update_stage(
                                                job_id,
                                                "preview_download",
                                                status="completed",
                                                percent=100.0,
                                                eta_seconds=0.0,
                                                detail="Preview ready",
                                            )
                                            if harvested.get("file_path"):
                                                self._cache_youtube_transcript(harvested["file_path"], transcript_segments)
                                    except Exception:
                                        _cancel_and_stop_sibling(
                                            "preview_download",
                                            "Stopped after AI analysis failed",
                                        )
                                else:
                                    _cancel_and_stop_sibling(
                                        "preview_download",
                                        "Stopped after AI analysis failed",
                                    )
                            break
            finally:
                if failed_fast:
                    cancel_event.set()
                    executor.shutdown(wait=False, cancel_futures=True)
                else:
                    executor.shutdown(wait=True)

            if download_error is not None:
                raise download_error
            if discover_error is not None:
                raise discover_error
            if not video_info:
                self._mark_active_stages_error(job_id, "Failed to download preview video")
                self.jobs.update_job(job_id, status="error", error="Failed to download preview video")
                return

            self.jobs.update_job(job_id, status="extracting_previews")
            self.jobs.update_stage(
                job_id,
                "previews",
                status="active",
                percent=0.0,
                eta_seconds=None,
                is_estimated=False,
                detail="Extracting hook thumbnails",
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

            finalize_kwargs: Dict[str, Any] = {
                "options": options,
                "grouped_segments": grouped_segments,
            }
            if self._accepts_kwarg(self.hook_discovery_engine.finalize_discovered_hooks, "on_frame_progress"):
                finalize_kwargs["on_frame_progress"] = on_preview_frames

            filtered = self.hook_discovery_engine.finalize_discovered_hooks(
                raw_hooks,
                video_info,
                **finalize_kwargs,
            )

            if not filtered and transcript_segments and len(transcript_segments) > 0 and (force_reanalyze or not self.hook_discovery_engine.load_cached_hooks(video_info)):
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

            if video_info.get("hd_ready") is True:
                self.jobs.update_job(
                    job_id,
                    hooks=filtered or [],
                    status="ready",
                    download_percent=100.0,
                    hd_prefetch_error=None,
                )
            else:
                self.jobs.update_job(
                    job_id,
                    hooks=filtered or [],
                    status="hooks_ready",
                    download_percent=0.0,
                    hd_prefetch_error=None,
                )

                # Start background prefetch of the high-res 1080p source video
                t = threading.Thread(target=self.run_source_download, args=(job_id, url))
                t.daemon = True
                t.start()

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

    def run_source_download(self, job_id: str, url: str):
        """Silently download 1080p source video in background with progress reporting"""
        try:
            print(f"[prefetch] Starting background 1080p prefetch for job {job_id} ({url})")
            
            def progress_callback(percent: float):
                self.jobs.set_download_progress(job_id, percent)
            
            # Download 1080p stream
            video_info = self.asset_repository.get_or_create_source(
                url=url,
                force_download=True,
                quality="1080p",
                progress_callback=progress_callback
            )

            job = self.jobs.get_job(job_id)
            if isinstance(video_info, dict) and video_info.get("hd_ready") is False:
                if job and job.get("status") not in ["cutting", "transcribing", "error", "cancelled", "ready"]:
                    self.jobs.update_job(
                        job_id,
                        video_info=video_info,
                        hd_prefetch_error="1080p source video was not created locally.",
                    )
                return

            # Once complete, update job
            if job:
                updates: Dict[str, Any] = {
                    "video_info": video_info,
                    "full_video_path": video_info["file_path"],
                    "download_percent": 100.0,
                    "hd_prefetch_error": None,
                }
                if job.get("status") not in ["cutting", "transcribing", "error", "cancelled"]:
                    updates["status"] = "ready"
                self.jobs.update_job(job_id, **updates)
                print(f"[prefetch] 1080p prefetch complete for job {job_id}")
                
        except Exception as e:
            print(f"[prefetch] Background prefetch failed for job {job_id}: {e}")
            job = self.jobs.get_job(job_id)
            if job and job.get("status") not in ["cutting", "transcribing", "error", "cancelled", "ready"]:
                self.jobs.update_job(
                    job_id,
                    hd_prefetch_error=str(e) or "Failed to download 1080p source video.",
                )

    def run_local_cut(self, job_id: str, start_time: float, end_time: float, theme: Optional[str] = None, whisper_model: str = "base"):
        """Background: cut segment from cached full video via local ffmpeg"""
        try:
            job = self.jobs.update_job(job_id, status="cutting")
            full_path = job.get("full_video_path")
            
            # If full_path is missing or only contains preview, synchronously fetch the high-res source video
            if not full_path or not os.path.exists(full_path) or "preview.mp4" in full_path:
                print(f"[cut] High-res video source not found locally. Triggering synchronous 1080p download...")
                video_info_dict = self._job_video_info(job)
                url = video_info_dict.get("youtube_url") or f"https://youtube.com/watch?v={video_info_dict.get('video_id')}"
                
                video_info = self.asset_repository.get_or_create_source(
                    url=url,
                    force_download=True,
                    quality="1080p"
                )
                full_path = video_info["file_path"]
                
                self.jobs.update_job(
                    job_id,
                    video_info=video_info,
                    full_video_path=full_path,
                    download_percent=100.0,
                    hd_prefetch_error=None,
                )
                
            if not full_path or not os.path.exists(full_path):
                self.jobs.update_job(
                    job_id,
                    status="error",
                    error="High-res video source not found and could not be fetched.",
                )
                return
            
            clip = self.clip_session_store.create_clip(
                full_path,
                start_time,
                end_time,
                theme=theme,
                extract_audio=True,
            )

            if not clip:
                self.jobs.update_job(job_id, status="error", error="Failed to cut segment")
                return

            ephemeral_audio_path: Optional[str] = clip.pop("audio_path", None)
            audio_missing: bool = bool(clip.pop("audio_missing", False))
            should_cleanup_audio: bool = bool(ephemeral_audio_path)

            try:
                folder_name = clip.get("folder_name")
                clip_id = clip.get("clip_id")
                if not folder_name or not clip_id:
                    artifacts = self.clip_session_store.resolve_clip_artifacts(
                        video_path=clip["file_path"]
                    )
                    if artifacts is None:
                        raise ValueError(f"Could not resolve clip identity for: {clip.get('file_path')}")
                    folder_name = artifacts.folder_name
                    clip_id = artifacts.clip_id

                # Step 3: Use existing transcript if available (prevents overwriting manual edits)
                inspection = self.clip_session_store.inspect_clip(
                    folder_name,
                    clip_id,
                    validate_transcript=True,
                )
                is_transcript_valid = inspection.has_valid_transcript

                if is_transcript_valid:
                    print(f"[transcribe] Reuse existing transcript at {inspection.transcript_path}")

                    self.clip_session_store.ensure_clip_defaults(folder_name, clip_id)
                    self.clip_session_store.ensure_crop_map(
                        folder_name,
                        clip_id,
                        video_path=clip["file_path"],
                        tracker=getattr(self, "face_tracker", None),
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
                        status="ready",
                    )
                    return

                self.jobs.update_job(job_id, status="transcribing")
                self.clip_session_store.ensure_clip_defaults(folder_name, clip_id)

                crop_error: Optional[Exception] = None
                with ThreadPoolExecutor(max_workers=1) as crop_executor:
                    crop_future = crop_executor.submit(
                        self.clip_session_store.ensure_crop_map,
                        folder_name,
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
                                precise_words = self.speech_transcriber.transcribe(
                                    ephemeral_audio_path,
                                    model_size=whisper_model,
                                )
                            except Exception as e:
                                print(f"[transcribe] Whisper failed for clip, falling back to global: {e}")

                        if not precise_words:
                            source_dir = os.path.dirname(full_path) if full_path else ""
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
                                except Exception as ge:
                                    print(f"[transcribe] Failed to parse global transcript fallback: {ge}")

                        if precise_words:
                            # Save precise transcript atomically via ClipSessionStore
                            self.clip_session_store.save_clip_session(
                                folder_name, clip_id, {"transcript": precise_words}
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
                    finally:
                        try:
                            crop_future.result()
                        except Exception as ce:
                            crop_error = ce

                if crop_error is not None:
                    raise crop_error

                # Store full clip metadata
                job = self.jobs.get_job(job_id)
                video_info_dict = self._job_video_info(job)
                self.jobs.update_job(
                    job_id,
                    clip=clip,
                    clip_path=clip["file_path"],
                    clip_duration=clip["duration"],
                    clip_start=start_time,
                    fps=video_info_dict.get("fps", 30.0),
                    status="ready",
                )
            finally:
                if should_cleanup_audio and ephemeral_audio_path and os.path.exists(ephemeral_audio_path):
                    try:
                        os.remove(ephemeral_audio_path)
                    except OSError:
                        pass
            
        except Exception as e:
            self.jobs.update_job(job_id, status="error", error=str(e))
