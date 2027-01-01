import inspect
import math
import os
import re
import json
import threading
import uuid
import shutil
import tempfile
import time
from dataclasses import dataclass, field
from typing import Optional, Dict, Any, List, Tuple, Callable
from abc import ABC, abstractmethod
import httpx
from core.content_modes import (
    DEFAULT_CONTENT_MODE,
    normalize_content_mode,
    validate_content_mode,
)
from core.discovery_signals import (
    normalize_chapters,
    normalize_discovery_signals,
    normalize_heatmap,
)
from core.facecam_region import normalize_facecam_box, validate_facecam_box
from core.fs_utils import DELETING_DIR_PREFIX, safe_rmtree_dir
from core.youtube_client import YouTubeClient
from core.youtube_errors import YouTubeDownloadCancelledError
from core.media_transcoder import MediaSpecs, MediaTranscoder


def _default_thumbnail_fetcher(url: str) -> bytes:
    response = httpx.get(url, timeout=8.0, follow_redirects=True)
    response.raise_for_status()
    return response.content


@dataclass
class _SourceCatalogEntry:
    """Fingerprinted in-memory representation of a cached source video folder."""
    folder_name: str
    folder_path: str
    video_id: str
    target_path: Optional[str]
    target_filename: Optional[str]
    media_mtime_ns: int
    media_size: int
    mtime: float
    meta_sig: Optional[Tuple[int, int]]
    title: str
    raw_title: Optional[str]
    channel: str
    added_at: float
    last_analyzed_at: Optional[float]
    has_local_video: bool
    hd_ready: bool
    has_thumb: bool
    has_hooks: bool
    specs: Optional[MediaSpecs]
    raw_meta: Optional[Dict[str, Any]]
    content_mode: str = DEFAULT_CONTENT_MODE
    heatmap: List[Dict[str, Any]] = field(default_factory=list)
    chapters: List[Dict[str, Any]] = field(default_factory=list)
    facecam_box: Optional[Dict[str, float]] = None
    facecam_box_checked: bool = False

    @property
    def fingerprint(self) -> Tuple[Optional[str], int, int, Optional[Tuple[int, int]], bool, bool, bool]:
        return (
            self.target_filename,
            self.media_mtime_ns,
            self.media_size,
            self.meta_sig,
            self.has_thumb,
            self.has_local_video,
            self.has_hooks,
        )


class AssetStore(ABC):

    @abstractmethod
    def get_cached_video(self, url: str) -> Optional[dict]:
        pass

    @abstractmethod
    def get_cached_video_by_folder(self, folder_name: str) -> Optional[dict]:
        pass

    @abstractmethod
    def get_or_create_source(
        self,
        url: str,
        force_download: bool = False,
        quality: str = "1080p",
        progress_callback = None,
        prefetched_info: Optional[dict] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> Optional[dict]:
        pass

    def ensure_source_entry(
        self,
        url: str,
        *,
        prefetched_info: Optional[dict] = None,
        download_thumbnail: bool = True,
        content_mode: Optional[str] = None,
    ) -> dict:
        """Create or load a metadata-backed source entry without downloading full video files."""
        raise NotImplementedError("ensure_source_entry is not implemented")

    def set_source_content_mode(self, folder_name: str, content_mode: str) -> Optional[str]:
        """Persist content_mode on a cached source folder's metadata."""
        return validate_content_mode(content_mode)

    def get_source_facecam_box(self, folder_name: str) -> Optional[Dict[str, float]]:
        """Return the persisted normalized facecam_box for a cached source folder."""
        return None

    def get_source_facecam_state(self, folder_name: str) -> Tuple[bool, Optional[Dict[str, float]]]:
        """Return (checked, facecam_box) so callers can distinguish unchecked vs no-cam sources."""
        box = self.get_source_facecam_box(folder_name)
        return (box is not None, box)

    def set_source_facecam_box(
        self, folder_name: str, facecam_box: Optional[Dict[str, Any]]
    ) -> Optional[Dict[str, float]]:
        """Validate and persist (or clear with None) facecam_box on a cached source folder."""
        return None if facecam_box is None else validate_facecam_box(facecam_box)

    def load_discovery_signals(self, folder_name: str) -> Optional[Dict[str, Any]]:
        """Load persisted compact Discovery Signals for a cached source folder."""
        return None

    def save_discovery_signals(self, folder_name: str, signals: Dict[str, Any]) -> bool:
        """Persist compact Discovery Signals for a cached source folder."""
        return False

    def prune_legacy_previews(self) -> Dict[str, int]:
        """Remove obsolete 360p preview.mp4 files while preserving catalog metadata."""
        return {"deleted_files": 0, "reclaimed_bytes": 0}

    def mark_video_analyzed(self, folder_name: str, analyzed_at: Optional[float] = None) -> Optional[float]:
        """Record the timestamp of the latest successful hook discovery run for a source folder."""
        return None

    def list_cached_video_ids(self) -> set[str]:
        """Enumerate cached source video IDs without invoking ffprobe."""
        return set()


    @abstractmethod
    def list_cached_videos(self, page: Optional[int] = None, limit: int = 6, search: Optional[str] = None, sort_by: str = "date", order: str = "desc") -> Any:
        pass

    @abstractmethod
    def delete_cached_video(self, folder_name: str) -> int:
        pass

    @abstractmethod
    def get_saved_hooks(self, folder_name: str) -> list:
        pass

    @abstractmethod
    def add_saved_hook(self, folder_name: str, hook: dict) -> list:
        pass

    @abstractmethod
    def delete_saved_hook(self, folder_name: str, hook_id: str) -> list:
        pass

    def update_hook_bounds(
        self,
        folder_name: str,
        *,
        previous_start: float,
        previous_end: float,
        new_start: float,
        new_end: float,
        original_start: Optional[float] = None,
        original_end: Optional[float] = None,
        theme: Optional[str] = None,
        hook_id: Optional[str] = None,
    ) -> Dict[str, Optional[List[dict]]]:
        """Update persisted hook bounds across hooks.json and saved_hooks.json."""
        return {"hooks": None, "saved_hooks": None}


class AssetRepository(AssetStore):
    def __init__(
        self,
        output_dir="temp_assets",
        youtube_client=None,
        config_store=None,
        media_transcoder=None,
        thumbnail_fetcher: Optional[Callable[[str], bytes]] = None,
        on_before_delete: Optional[Callable[[str], Any]] = None,
    ):
        self.output_dir = output_dir
        self.source_dir = os.path.join(output_dir, "sources")
        self.clips_dir = os.path.join(output_dir, "clips")
        
        os.makedirs(self.source_dir, exist_ok=True)
        os.makedirs(self.clips_dir, exist_ok=True)
        
        self.cookie_path = os.path.abspath(os.path.join(os.path.dirname(os.path.dirname(__file__)), "cookies.txt"))
        self.client = youtube_client or YouTubeClient(cookie_path=self.cookie_path)
        self.config_store = config_store
        self.transcoder = media_transcoder or MediaTranscoder(config_store=self.config_store)
        self._env = getattr(self.transcoder.adapter, "_env", os.environ.copy())
        self._thumbnail_fetcher = thumbnail_fetcher or _default_thumbnail_fetcher
        self._on_before_delete = on_before_delete
        
        self._download_locks = {}
        self._repo_lock = threading.Lock()
        self._index_lock = threading.RLock()
        self._hooks_lock = threading.RLock()
        self._signals_lock = threading.RLock()
        self._cache_epoch: int = 0
        self._source_catalog: Dict[str, _SourceCatalogEntry] = {}
        self._video_id_index: Dict[str, str] = {}

    def _index_catalog_entry_locked(
        self,
        entry: _SourceCatalogEntry,
        fallback_video_id: Optional[str] = None,
    ) -> None:
        """Store entry and keep the secondary video_id -> folder_name index consistent."""
        keep_ids = {entry.video_id}
        if fallback_video_id:
            keep_ids.add(fallback_video_id)
        stale_ids = [
            vid
            for vid, fname in self._video_id_index.items()
            if fname == entry.folder_name and vid not in keep_ids
        ]
        for vid in stale_ids:
            self._video_id_index.pop(vid, None)
        self._source_catalog[entry.folder_name] = entry
        for vid in keep_ids:
            self._video_id_index[vid] = entry.folder_name

    def _evict_catalog_entry_locked(self, folder_name: str) -> None:
        """Remove a folder and all secondary video_id index entries pointing to it."""
        self._source_catalog.pop(folder_name, None)
        stale_ids = [vid for vid, fname in self._video_id_index.items() if fname == folder_name]
        for vid in stale_ids:
            self._video_id_index.pop(vid, None)

    def invalidate_catalog(self, folder_name: Optional[str] = None) -> None:
        """Invalidate in-memory source catalog for one folder or all folders."""
        with self._index_lock:
            self._cache_epoch += 1
            if folder_name is None:
                self._source_catalog.clear()
                self._video_id_index.clear()
            else:
                self._evict_catalog_entry_locked(folder_name)

    def _sanitize_filename(self, title: str) -> str:
        """Sanitize title for folder naming, truncating to 50 chars."""
        s = re.sub(r'[^\w\s-]', '_', title).strip()
        s = re.sub(r'\s+', '_', s)
        s = re.sub(r'_+', '_', s)
        clean = s.strip('_')[:50].strip('_')
        return clean or "Video"

    def _sanitize_channel_name(self, channel: Optional[str]) -> str:
        """Sanitize channel name for folder naming, truncating to 40 chars."""
        if not channel:
            return "Unknown Channel"
        s = re.sub(r'[^\w\s-]', '', channel).strip()
        s = re.sub(r'\s+', ' ', s)
        clean = s[:40].strip()
        return clean or "Unknown Channel"

    @staticmethod
    def _extract_folder_video_id(folder_name: str) -> Optional[str]:
        if len(folder_name) >= 12 and folder_name[-12] == "_":
            return folder_name[-11:]
        return None

    @staticmethod
    def _stat_sig(path: str) -> Optional[Tuple[int, int]]:
        try:
            st = os.stat(path)
            return (st.st_mtime_ns, st.st_size)
        except OSError:
            return None

    @staticmethod
    def _parse_folder_fallback_title(folder_name: str, video_id: str) -> str:
        title = folder_name.replace(f"_{video_id}", "")
        if title.startswith("[") and "] " in title:
            title = title.split("] ", 1)[1]
        return title.replace("_", " ")

    @classmethod
    def _extract_metadata_fields(
        cls,
        raw_meta: Optional[Dict[str, Any]],
        folder_name: str,
        video_id: str,
        default_added_at: Optional[float] = None,
    ) -> dict:
        """Resolve title, channel, added_at, and last_analyzed_at from parsed metadata with folder-name fallback."""
        title = None
        channel = "Unknown Channel"
        added_at = default_added_at
        last_analyzed_at = None
        if isinstance(raw_meta, dict):
            title = raw_meta.get("title") or raw_meta.get("raw_title")
            if raw_meta.get("channel"):
                channel = raw_meta.get("channel")
            elif raw_meta.get("uploader"):
                channel = raw_meta.get("uploader")
            if raw_meta.get("added_at") is not None:
                try:
                    added_at = float(raw_meta["added_at"])
                except (TypeError, ValueError):
                    pass
            last_analyzed_at = cls._positive_number(raw_meta.get("last_analyzed_at"))

        if not title:
            title = cls._parse_folder_fallback_title(folder_name, video_id)

        facecam_box = normalize_facecam_box(
            raw_meta.get("facecam_box") if isinstance(raw_meta, dict) else None
        )
        facecam_box_checked = (
            bool(raw_meta.get("facecam_box_checked")) or facecam_box is not None
            if isinstance(raw_meta, dict)
            else False
        )
        return {
            "title": str(title),
            "channel": str(channel),
            "added_at": added_at,
            "last_analyzed_at": last_analyzed_at,
            "content_mode": normalize_content_mode(
                raw_meta.get("content_mode") if isinstance(raw_meta, dict) else None
            ),
            "heatmap": normalize_heatmap(
                raw_meta.get("heatmap") if isinstance(raw_meta, dict) else None
            ),
            "chapters": normalize_chapters(
                raw_meta.get("chapters") if isinstance(raw_meta, dict) else None
            ),
            "facecam_box": facecam_box,
            "facecam_box_checked": facecam_box_checked,
        }

    @staticmethod
    def _read_source_metadata(folder_path: str) -> Optional[Dict[str, Any]]:
        """Read metadata.json if present and valid, returning None otherwise."""
        meta_path = os.path.join(folder_path, "metadata.json")
        if not os.path.exists(meta_path):
            return None
        try:
            with open(meta_path, "r", encoding="utf-8") as mf:
                parsed = json.load(mf)
            return parsed if isinstance(parsed, dict) else None
        except Exception:
            return None

    @classmethod
    def _write_source_metadata(cls, folder_path: str, payload: Dict[str, Any]) -> Optional[Tuple[int, int]]:
        """Atomically write source metadata.json and return its updated (mtime_ns, size) signature."""
        meta_path = os.path.join(folder_path, "metadata.json")
        try:
            os.makedirs(folder_path, exist_ok=True)
            cls._write_json_atomic(meta_path, payload, indent=2, ensure_ascii=False)
            return cls._stat_sig(meta_path)
        except Exception as exc:
            print(f"[asset_repository] Failed to write metadata.json: {exc}")
            return None

    @staticmethod
    def _parse_persisted_media_specs(
        raw_meta: Optional[Dict[str, Any]],
        filename: str,
        mtime_ns: int,
        size: int,
    ) -> Optional[MediaSpecs]:
        """Return validated MediaSpecs if metadata.json holds matching fingerprinted specs."""
        if not isinstance(raw_meta, dict):
            return None
        return MediaSpecs.from_persisted_dict(
            raw_meta.get("media_specs"),
            filename=filename,
            mtime_ns=mtime_ns,
            size=size,
        )

    @staticmethod
    def _build_media_specs_payload(
        filename: str,
        mtime_ns: int,
        size: int,
        specs: MediaSpecs,
    ) -> Dict[str, Any]:
        return specs.to_persisted_dict(
            filename=filename,
            mtime_ns=mtime_ns,
            size=size,
        )

    # ── High Leverage Deep Interface Methods ────────────────────────

    @staticmethod
    def _positive_number(raw: Any) -> Optional[float]:
        """Return a positive finite float if raw is a numeric non-bool value, else None."""
        if isinstance(raw, (int, float)) and not isinstance(raw, bool):
            val = float(raw)
            if math.isfinite(val) and val > 0:
                return val
        return None

    @classmethod
    def _positive_meta_number(cls, raw_meta: Optional[Dict[str, Any]], key: str) -> Optional[float]:
        """Return a positive finite float from top-level metadata or nested media_specs."""
        if not isinstance(raw_meta, dict):
            return None
        top_val = cls._positive_number(raw_meta.get(key))
        if top_val is not None:
            return top_val
        nested_specs = raw_meta.get("media_specs")
        if isinstance(nested_specs, dict):
            return cls._positive_number(nested_specs.get(key))
        return None

    @classmethod
    def _specs_from_metadata(cls, raw_meta: Optional[Dict[str, Any]]) -> MediaSpecs:
        """Build MediaSpecs from source metadata.json without spawning ffprobe."""
        if not isinstance(raw_meta, dict):
            return MediaSpecs()
        dur = cls._positive_meta_number(raw_meta, "duration") or 0.0
        w = int(cls._positive_meta_number(raw_meta, "width") or 0)
        h = int(cls._positive_meta_number(raw_meta, "height") or 0)
        fps = cls._positive_meta_number(raw_meta, "fps") or 30.0
        return MediaSpecs(duration=dur, width=w, height=h, fps=fps, has_audio=True)

    def _prune_preview_file_in_folder(
        self,
        folder_path: str,
        folder_name: str,
        fallback_video_id: str,
    ) -> int:
        """Migrate preview-only folder metadata if needed and remove obsolete preview.mp4."""
        base_src = os.path.abspath(self.source_dir)
        abs_folder = os.path.abspath(folder_path)
        if os.path.commonpath([base_src, abs_folder]) != base_src or abs_folder == base_src:
            return 0

        raw_preview_path = os.path.join(folder_path, "preview.mp4")
        if not os.path.lexists(raw_preview_path):
            return 0

        real_base = os.path.realpath(base_src)
        real_folder = os.path.realpath(abs_folder)
        if os.path.commonpath([real_base, real_folder]) != real_base or real_folder == real_base:
            return 0

        preview_path = os.path.abspath(raw_preview_path)
        if (
            os.path.commonpath([abs_folder, preview_path]) != abs_folder
            or os.path.islink(raw_preview_path)
            or not os.path.isfile(raw_preview_path)
        ):
            return 0

        full_exists = os.path.isfile(os.path.join(abs_folder, "full.mp4"))
        meta_exists = os.path.isfile(os.path.join(abs_folder, "metadata.json"))
        if not full_exists:
            existing_meta = self._read_source_metadata(abs_folder) if meta_exists else None
            if existing_meta is None:
                specs = self.transcoder.probe_video(raw_preview_path)
                st_sig = self._stat_sig(raw_preview_path)
                added_at = (float(st_sig[0]) / 1_000_000_000.0) if st_sig is not None else time.time()
                fields = self._extract_metadata_fields(
                    None, folder_name, fallback_video_id, default_added_at=added_at
                )
                migrated_meta: Dict[str, Any] = {
                    "video_id": fallback_video_id,
                    "title": fields["title"],
                    "raw_title": fields["title"],
                    "channel": fields["channel"],
                    "added_at": fields["added_at"] or added_at,
                    "duration": round(float(specs.duration), 3),
                    "width": int(specs.width),
                    "height": int(specs.height),
                    "fps": round(float(specs.fps), 2),
                    "youtube_url": f"https://youtube.com/watch?v={fallback_video_id}",
                }
                self._write_source_metadata(abs_folder, migrated_meta)
            elif any(
                self._positive_number(existing_meta.get(k)) is None
                for k in ("duration", "width", "height", "fps")
            ):
                specs = self._specs_from_metadata(existing_meta)
                probed: Optional[MediaSpecs] = None
                if specs.duration <= 0 or specs.width <= 0 or specs.height <= 0:
                    probed = self.transcoder.probe_video(raw_preview_path)
                top_dur = self._positive_number(existing_meta.get("duration"))
                top_w = self._positive_number(existing_meta.get("width"))
                top_h = self._positive_number(existing_meta.get("height"))
                top_fps = self._positive_number(existing_meta.get("fps"))
                resolved_dur = (
                    top_dur
                    if top_dur is not None
                    else (
                        specs.duration
                        if specs.duration > 0
                        else (probed.duration if probed is not None and probed.duration > 0 else 0.0)
                    )
                )
                resolved_w = (
                    int(top_w)
                    if top_w is not None
                    else (
                        specs.width
                        if specs.width > 0
                        else (probed.width if probed is not None and probed.width > 0 else 0)
                    )
                )
                resolved_h = (
                    int(top_h)
                    if top_h is not None
                    else (
                        specs.height
                        if specs.height > 0
                        else (probed.height if probed is not None and probed.height > 0 else 0)
                    )
                )
                resolved_fps = (
                    top_fps
                    if top_fps is not None
                    else (
                        self._positive_meta_number(existing_meta, "fps")
                        or (probed.fps if probed is not None and probed.fps > 0 else specs.fps)
                    )
                )
                if resolved_dur > 0 or resolved_w > 0 or resolved_h > 0 or (resolved_fps > 0 and top_fps is None):
                    updated_meta: Dict[str, Any] = {
                        **existing_meta,
                        "duration": round(float(resolved_dur), 3),
                        "width": int(resolved_w),
                        "height": int(resolved_h),
                        "fps": round(float(resolved_fps), 2),
                    }
                    self._write_source_metadata(abs_folder, updated_meta)

        try:
            size = os.path.getsize(raw_preview_path)
            os.remove(raw_preview_path)
            return size
        except OSError as exc:
            print(f"[asset_repository] Failed to prune legacy preview.mp4 in {folder_name}: {exc}")
            return 0

    def prune_legacy_previews(self) -> Dict[str, int]:
        """Remove obsolete 360p preview.mp4 files across sources/ while preserving catalog entries."""
        if not os.path.exists(self.source_dir):
            return {"deleted_files": 0, "reclaimed_bytes": 0}
        deleted = 0
        reclaimed = 0
        with os.scandir(self.source_dir) as entries:
            for entry in entries:
                if not entry.is_dir(follow_symlinks=False):
                    continue
                vid = self._extract_folder_video_id(entry.name) or entry.name
                removed_bytes = self._prune_preview_file_in_folder(entry.path, entry.name, vid)
                if removed_bytes > 0 or (
                    not os.path.exists(os.path.join(entry.path, "preview.mp4"))
                    and entry.name in self._source_catalog
                ):
                    if removed_bytes > 0:
                        deleted += 1
                        reclaimed += removed_bytes
                    self.invalidate_catalog(entry.name)
        if deleted > 0:
            mb = reclaimed / (1024 * 1024)
            print(f"[asset_repository] Pruned {deleted} legacy preview.mp4 file(s), reclaimed {mb:.2f} MB.")
        return {"deleted_files": deleted, "reclaimed_bytes": reclaimed}

    def _get_or_refresh_catalog_entry(
        self,
        folder_path: str,
        folder_name: str,
        fallback_video_id: str,
    ) -> Optional[_SourceCatalogEntry]:
        """Return a fingerprint-validated catalog entry or reload metadata.json / full.mp4 on change."""
        self._prune_preview_file_in_folder(folder_path, folder_name, fallback_video_id)

        full_path = os.path.join(folder_path, "full.mp4")
        meta_path = os.path.join(folder_path, "metadata.json")
        full_sig = self._stat_sig(full_path)
        meta_sig = self._stat_sig(meta_path)

        if full_sig is not None:
            target_path: Optional[str] = full_path
            target_filename: Optional[str] = "full.mp4"
            media_mtime_ns, media_size = full_sig
            has_local_video = True
        elif meta_sig is not None:
            target_path = None
            target_filename = None
            media_mtime_ns, media_size = meta_sig
            has_local_video = False
        else:
            with self._index_lock:
                self._evict_catalog_entry_locked(folder_name)
            return None

        has_thumb = os.path.exists(os.path.join(folder_path, "thumb.jpg"))
        has_hooks = os.path.exists(os.path.join(folder_path, "hooks.json"))
        fp = (target_filename, media_mtime_ns, media_size, meta_sig, has_thumb, has_local_video, has_hooks)

        with self._index_lock:
            existing = self._source_catalog.get(folder_name)
            if existing is not None and existing.fingerprint == fp:
                self._video_id_index[existing.video_id] = folder_name
                if fallback_video_id and fallback_video_id != existing.video_id:
                    self._video_id_index[fallback_video_id] = folder_name
                return existing

        raw_meta: Optional[Dict[str, Any]] = None
        if meta_sig is not None:
            raw_meta = self._read_source_metadata(folder_path)

        mtime = float(media_mtime_ns) / 1_000_000_000.0
        resolved_video_id = (
            str(raw_meta["video_id"])
            if (raw_meta is not None and raw_meta.get("video_id"))
            else fallback_video_id
        )
        meta = self._extract_metadata_fields(
            raw_meta, folder_name, resolved_video_id, default_added_at=mtime
        )

        if has_local_video and target_path and target_filename:
            specs = self._parse_persisted_media_specs(
                raw_meta, target_filename, media_mtime_ns, media_size
            )
            if specs is not None:
                self.transcoder.seed_probe_cache(
                    target_path, specs, mtime_ns=media_mtime_ns, size=media_size
                )
        else:
            specs = self._specs_from_metadata(raw_meta)

        raw_title_val = (
            str(raw_meta["raw_title"])
            if (raw_meta is not None and raw_meta.get("raw_title"))
            else None
        )
        added_at_val = float(meta["added_at"]) if meta["added_at"] is not None else mtime
        entry = _SourceCatalogEntry(
            folder_name=folder_name,
            folder_path=folder_path,
            video_id=resolved_video_id,
            target_path=target_path,
            target_filename=target_filename,
            media_mtime_ns=media_mtime_ns,
            media_size=media_size,
            mtime=mtime,
            meta_sig=meta_sig,
            title=meta["title"],
            raw_title=raw_title_val,
            channel=meta["channel"],
            added_at=added_at_val,
            last_analyzed_at=meta["last_analyzed_at"],
            has_local_video=has_local_video,
            hd_ready=has_local_video,
            has_thumb=has_thumb,
            has_hooks=has_hooks,
            specs=specs,
            raw_meta=dict(raw_meta) if raw_meta is not None else None,
            content_mode=meta["content_mode"],
            heatmap=meta["heatmap"],
            chapters=meta["chapters"],
            facecam_box=meta["facecam_box"],
            facecam_box_checked=meta["facecam_box_checked"],
        )
        with self._index_lock:
            self._index_catalog_entry_locked(entry, fallback_video_id=fallback_video_id)
        return entry

    def _ensure_entry_specs(self, entry: _SourceCatalogEntry) -> MediaSpecs:
        """Return persisted/metadata MediaSpecs or probe local full.mp4 once and backfill."""
        with self._index_lock:
            latest = self._source_catalog.get(entry.folder_name)
            if (
                latest is not None
                and latest.specs is not None
                and latest.target_filename == entry.target_filename
                and latest.media_mtime_ns == entry.media_mtime_ns
                and latest.media_size == entry.media_size
            ):
                return latest.specs
        if entry.specs is not None:
            return entry.specs
        if not entry.has_local_video or not entry.target_path or not entry.target_filename:
            return self._specs_from_metadata(entry.raw_meta)

        specs = self.transcoder.probe_video(entry.target_path)
        has_valid_specs = specs.duration > 0.0 or (specs.width > 0 and specs.height > 0)
        if not has_valid_specs:
            return specs

        updated_meta: Dict[str, Any] = dict(entry.raw_meta) if entry.raw_meta is not None else {}
        updated_meta.setdefault("video_id", entry.video_id)
        updated_meta.setdefault("title", entry.title)
        if entry.raw_title is not None:
            updated_meta.setdefault("raw_title", entry.raw_title)
        updated_meta.setdefault("channel", entry.channel)
        updated_meta.setdefault("added_at", entry.added_at)
        updated_meta["media_specs"] = self._build_media_specs_payload(
            entry.target_filename,
            entry.media_mtime_ns,
            entry.media_size,
            specs,
        )

        new_meta_sig = self._write_source_metadata(entry.folder_path, updated_meta)
        with self._index_lock:
            target_entry = self._source_catalog.get(entry.folder_name, entry)
            target_entry.specs = specs
            target_entry.raw_meta = updated_meta
            if new_meta_sig is not None:
                target_entry.meta_sig = new_meta_sig
        return specs

    def _build_cached_video_info_from_entry(self, entry: _SourceCatalogEntry) -> dict:
        specs = self._ensure_entry_specs(entry)
        return {
            "video_id": entry.video_id,
            "title": entry.title,
            "channel": entry.channel,
            "added_at": entry.added_at,
            "last_analyzed_at": entry.last_analyzed_at,
            "duration": specs.duration,
            "fps": specs.fps,
            "file_path": entry.target_path,
            "folder_path": entry.folder_path,
            "folder_name": entry.folder_name,
            "asset_url": f"/assets/sources/{entry.folder_name}/{entry.target_filename}" if entry.has_local_video and entry.target_filename else None,
            "thumbnail_url": f"/assets/sources/{entry.folder_name}/thumb.jpg" if entry.has_thumb else None,
            "width": specs.width,
            "height": specs.height,
            "has_local_video": entry.has_local_video,
            "hd_ready": entry.hd_ready,
            "has_hooks": entry.has_hooks,
            "content_mode": entry.content_mode,
            "heatmap": list(entry.heatmap),
            "chapters": list(entry.chapters),
            "facecam_box": dict(entry.facecam_box) if entry.facecam_box is not None else None,
        }

    def get_cached_video(self, url: str) -> Optional[dict]:
        """Search sources/ subfolders for the video ID without spawning FFmpeg for thumbnails."""
        video_id = self.client.extract_video_id(url)
        if not video_id or not os.path.exists(self.source_dir):
            return None

        with self._index_lock:
            indexed_folder = self._video_id_index.get(video_id)
        if indexed_folder is not None:
            indexed_path = os.path.join(self.source_dir, indexed_folder)
            indexed_exists = os.path.isdir(indexed_path)
            if indexed_exists:
                catalog_entry = self._get_or_refresh_catalog_entry(indexed_path, indexed_folder, video_id)
                if catalog_entry is not None:
                    return self._build_cached_video_info_from_entry(catalog_entry)
            with self._index_lock:
                if self._video_id_index.get(video_id) == indexed_folder:
                    self._video_id_index.pop(video_id, None)
                if not indexed_exists:
                    self._evict_catalog_entry_locked(indexed_folder)

        with os.scandir(self.source_dir) as entries:
            for entry in entries:
                if entry.is_dir() and entry.name.endswith(f"_{video_id}"):
                    catalog_entry = self._get_or_refresh_catalog_entry(entry.path, entry.name, video_id)
                    if catalog_entry is not None:
                        return self._build_cached_video_info_from_entry(catalog_entry)
        return None

    def get_cached_video_by_folder(self, folder_name: str) -> Optional[dict]:
        """Search sources/ subfolders by exact folder name without spawning FFmpeg for thumbnails."""
        target_dir = os.path.join(self.source_dir, folder_name)
        if os.path.exists(target_dir) and os.path.isdir(target_dir):
            video_id = folder_name.split("_")[-1]
            catalog_entry = self._get_or_refresh_catalog_entry(target_dir, folder_name, video_id)
            if catalog_entry is not None:
                return self._build_cached_video_info_from_entry(catalog_entry)
        return None

    def _download_cover_thumbnail(
        self,
        target_dir: str,
        video_id: Optional[str],
        thumbnail_url: Optional[str],
    ) -> bool:
        thumb_path = os.path.join(target_dir, "thumb.jpg")
        if os.path.exists(thumb_path):
            return True
        candidates: List[str] = []
        if isinstance(thumbnail_url, str) and thumbnail_url.strip():
            candidates.append(thumbnail_url.strip())
        if isinstance(video_id, str) and len(video_id) == 11:
            hq = f"https://img.youtube.com/vi/{video_id}/hqdefault.jpg"
            if hq not in candidates:
                candidates.append(hq)

        for cand_url in candidates:
            tmp_path = os.path.join(target_dir, f".thumb_{uuid.uuid4().hex}.tmp")
            try:
                raw_bytes = self._thumbnail_fetcher(cand_url)
                if not raw_bytes:
                    continue
                with open(tmp_path, "wb") as tf:
                    tf.write(raw_bytes)
                os.replace(tmp_path, thumb_path)
                return True
            except Exception:
                if os.path.exists(tmp_path):
                    try:
                        os.remove(tmp_path)
                    except OSError:
                        pass
        return False

    def ensure_source_entry(
        self,
        url: str,
        *,
        prefetched_info: Optional[dict] = None,
        download_thumbnail: bool = True,
        content_mode: Optional[str] = None,
    ) -> dict:
        """Create or refresh a metadata-backed source entry without downloading full MP4 files."""
        video_id = self.client.extract_video_id(url)
        if not video_id:
            import hashlib
            video_id = hashlib.md5(url.encode()).hexdigest()

        lock_key = (video_id, "metadata")
        with self._repo_lock:
            if lock_key not in self._download_locks:
                self._download_locks[lock_key] = threading.Lock()
            entry_lock = self._download_locks[lock_key]

        with entry_lock:
            cached = self.get_cached_video(url)
            info: Optional[dict] = None
            if isinstance(prefetched_info, dict) and prefetched_info.get("id"):
                info = prefetched_info
            elif cached is None or not cached.get("duration") or not cached.get("width"):
                get_meta = getattr(self.client, "get_video_metadata", None)
                raw_info = get_meta(url) if callable(get_meta) else self.client.get_video_info_fast(url)
                if isinstance(raw_info, dict):
                    info = raw_info

            if cached is not None:
                folder_name = cached["folder_name"]
                resolved_id = str(cached.get("video_id") or (info or {}).get("id") or video_id)
            else:
                assert info is not None
                resolved_id = str(info.get("id") or video_id)
                fallback_title = str(info.get("title") or "Unknown")
                fallback_channel = str(info.get("channel") or info.get("uploader") or "Unknown Channel")
                safe_channel = self._sanitize_channel_name(fallback_channel)
                safe_title = self._sanitize_filename(fallback_title)
                folder_name = f"[{safe_channel}] {safe_title}_{resolved_id}"

            target_dir = os.path.join(self.source_dir, folder_name)
            os.makedirs(target_dir, exist_ok=True)
            existing_meta = self._read_source_metadata(target_dir) or {}

            title = str(
                existing_meta.get("title")
                or (cached.get("title") if cached else None)
                or (info or {}).get("title")
                or "Unknown"
            )
            raw_title = str(existing_meta.get("raw_title") or title)
            channel = str(
                existing_meta.get("channel")
                or (cached.get("channel") if cached else None)
                or (info or {}).get("channel")
                or "Unknown Channel"
            )
            added_at = time.time()
            raw_added_at = (
                existing_meta.get("added_at")
                if existing_meta.get("added_at") is not None
                else (cached.get("added_at") if cached is not None else None)
            )
            if raw_added_at is not None and not isinstance(raw_added_at, bool):
                try:
                    added_at = float(raw_added_at)
                except (TypeError, ValueError):
                    pass

            duration = (
                self._positive_meta_number(info, "duration")
                or self._positive_meta_number(existing_meta, "duration")
                or self._positive_meta_number(cached, "duration")
                or 0.0
            )
            width = (
                self._positive_meta_number(info, "width")
                or self._positive_meta_number(existing_meta, "width")
                or self._positive_meta_number(cached, "width")
                or 0
            )
            height = (
                self._positive_meta_number(info, "height")
                or self._positive_meta_number(existing_meta, "height")
                or self._positive_meta_number(cached, "height")
                or 0
            )
            fps = (
                self._positive_meta_number(info, "fps")
                or self._positive_meta_number(existing_meta, "fps")
                or self._positive_meta_number(cached, "fps")
                or 30.0
            )
            remote_thumb = (info or {}).get("thumbnail") or existing_meta.get("thumbnail_remote_url")

            if download_thumbnail:
                self._download_cover_thumbnail(target_dir, resolved_id, remote_thumb)

            resolved_mode = (
                validate_content_mode(content_mode)
                if content_mode is not None
                else normalize_content_mode(
                    existing_meta.get("content_mode")
                    or (cached.get("content_mode") if cached else None)
                )
            )

            resolved_heatmap = normalize_heatmap(
                (info or {}).get("heatmap")
                if isinstance((info or {}).get("heatmap"), list) and len((info or {})["heatmap"]) > 0
                else existing_meta.get("heatmap")
            )
            resolved_chapters = normalize_chapters(
                (info or {}).get("chapters")
                if isinstance((info or {}).get("chapters"), list) and len((info or {})["chapters"]) > 0
                else existing_meta.get("chapters")
            )

            updated_meta: Dict[str, Any] = {
                **existing_meta,
                "video_id": resolved_id,
                "title": title,
                "raw_title": raw_title,
                "channel": channel,
                "added_at": added_at,
                "duration": round(float(duration), 3) if isinstance(duration, (int, float)) and not isinstance(duration, bool) else 0.0,
                "width": int(width) if isinstance(width, (int, float)) and not isinstance(width, bool) else 0,
                "height": int(height) if isinstance(height, (int, float)) and not isinstance(height, bool) else 0,
                "fps": round(float(fps), 2) if isinstance(fps, (int, float)) and not isinstance(fps, bool) and fps > 0 else 30.0,
                "youtube_url": existing_meta.get("youtube_url") or url,
                "content_mode": resolved_mode,
                "heatmap": resolved_heatmap,
                "chapters": resolved_chapters,
            }
            if isinstance(remote_thumb, str) and remote_thumb.strip():
                updated_meta["thumbnail_remote_url"] = remote_thumb.strip()

            self._write_source_metadata(target_dir, updated_meta)
            self.invalidate_catalog(folder_name)

            refreshed = self._get_or_refresh_catalog_entry(target_dir, folder_name, resolved_id)
            result = (
                self._build_cached_video_info_from_entry(refreshed)
                if refreshed is not None
                else {
                    "video_id": resolved_id,
                    "title": title,
                    "channel": channel,
                    "added_at": added_at,
                    "duration": float(updated_meta["duration"]),
                    "fps": float(updated_meta["fps"]),
                    "file_path": None,
                    "folder_path": target_dir,
                    "folder_name": folder_name,
                    "asset_url": None,
                    "thumbnail_url": f"/assets/sources/{folder_name}/thumb.jpg" if os.path.exists(os.path.join(target_dir, "thumb.jpg")) else None,
                    "width": updated_meta["width"],
                    "height": updated_meta["height"],
                    "has_local_video": False,
                    "hd_ready": False,
                    "content_mode": resolved_mode,
                    "heatmap": list(resolved_heatmap),
                    "chapters": list(resolved_chapters),
                    "facecam_box": normalize_facecam_box(updated_meta.get("facecam_box")),
                }
            )
            if isinstance(info, dict) and isinstance(info.get("storyboards"), list):
                result["storyboards"] = info["storyboards"]
            return result

    def _ensure_source_thumbnail(self, cached: dict) -> dict:
        """Ensure an ingested source video has a static thumb.jpg on disk."""
        if cached.get("thumbnail_url"):
            return cached
        file_path = cached.get("file_path")
        folder_name = cached.get("folder_name")
        if not folder_name:
            return cached
        folder_path = cached.get("folder_path") or (os.path.dirname(file_path) if file_path else os.path.join(self.source_dir, folder_name))
        thumb_path = os.path.join(folder_path, "thumb.jpg")
        ok = os.path.exists(thumb_path)
        if not ok and file_path and os.path.exists(file_path):
            ok = self.transcoder.extract_frame(file_path, 5.0, thumb_path)
        if not ok:
            ok = self._download_cover_thumbnail(folder_path, cached.get("video_id"), None)
        if ok:
            self.invalidate_catalog(folder_name)
            updated = self.get_cached_video_by_folder(folder_name)
            if updated is not None:
                return updated
            return {**cached, "thumbnail_url": f"/assets/sources/{folder_name}/thumb.jpg"}
        return cached

    @staticmethod
    def _download_accepts_cancel_event(fn: Any) -> bool:
        target = fn
        side_effect = getattr(fn, "side_effect", None)
        if callable(side_effect):
            target = side_effect
        try:
            sig = inspect.signature(target)
        except (TypeError, ValueError):
            return False
        for param in sig.parameters.values():
            if param.name == "cancel_event" or param.kind == inspect.Parameter.VAR_KEYWORD:
                return True
        return False

    def get_or_create_source(
        self,
        url: str,
        force_download: bool = False,
        quality: str = "1080p",
        progress_callback = None,
        prefetched_info: Optional[dict] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> dict:
        """
        Gets metadata of a video by URL, downloading and extracting transcript/audio 
        automatically if not already cached.
        """
        if cancel_event is not None and cancel_event.is_set():
            raise YouTubeDownloadCancelledError("YouTube download cancelled.")

        video_id = self.client.extract_video_id(url)
        if not video_id:
            # Fall back to URL md5 hash if extract fails
            import hashlib
            video_id = hashlib.md5(url.encode()).hexdigest()
            
        lock_key = (video_id, quality)
        
        with self._repo_lock:
            if lock_key not in self._download_locks:
                self._download_locks[lock_key] = threading.Lock()
            download_lock = self._download_locks[lock_key]
            
        with download_lock:
            if cancel_event is not None and cancel_event.is_set():
                raise YouTubeDownloadCancelledError("YouTube download cancelled.")

            cached = self.get_cached_video(url)
            if cached:
                needs_hd_upgrade = quality == "1080p" and not cached.get("hd_ready")
                needs_forced_custom = force_download and quality not in ("360p", "1080p")
                if not needs_hd_upgrade and not needs_forced_custom:
                    return self._ensure_source_thumbnail(cached)

            if cached is not None:
                # Reuse existing folder identity and metadata across 360p -> 1080p upgrades
                folder_name = cached["folder_name"]
                video_id = cached.get("video_id") or video_id
                fallback_title = cached.get("title") or "Unknown"
                fallback_channel = cached.get("channel") or "Unknown Channel"
            else:
                info = (
                    prefetched_info
                    if isinstance(prefetched_info, dict) and prefetched_info.get("id")
                    else self.client.get_video_info_fast(url)
                )
                video_id = info["id"]
                fallback_title = str(info["title"])
                fallback_channel = str(info.get("channel") or info.get("uploader") or "Unknown Channel")
                safe_channel = self._sanitize_channel_name(fallback_channel)
                safe_title = self._sanitize_filename(fallback_title)
                folder_name = f"[{safe_channel}] {safe_title}_{video_id}"

            target_dir = os.path.join(self.source_dir, folder_name)
            os.makedirs(target_dir, exist_ok=True)
            existing_meta = self._read_source_metadata(target_dir) or {}
            if cached is not None:
                title = str(existing_meta.get("title") or fallback_title)
                raw_title = str(existing_meta.get("raw_title") or title)
                channel = str(existing_meta.get("channel") or fallback_channel)
            else:
                title = fallback_title
                raw_title = fallback_title
                channel = fallback_channel

            added_at = time.time()
            raw_added_at = (
                existing_meta.get("added_at")
                if existing_meta.get("added_at") is not None
                else (cached.get("added_at") if cached is not None else None)
            )
            if raw_added_at is not None and not isinstance(raw_added_at, bool):
                try:
                    added_at = float(raw_added_at)
                except (TypeError, ValueError):
                    pass

            if cancel_event is not None and cancel_event.is_set():
                raise YouTubeDownloadCancelledError("YouTube download cancelled.")

            download_kwargs: Dict[str, Any] = {
                "quality": quality,
                "progress_callback": progress_callback,
            }
            if cancel_event is not None and self._download_accepts_cancel_event(self.client.download_video):
                download_kwargs["cancel_event"] = cancel_event

            self.client.download_video(url, target_dir, **download_kwargs)

            if cancel_event is not None and cancel_event.is_set():
                raise YouTubeDownloadCancelledError("YouTube download cancelled.")
            filename = "preview.mp4" if quality == "360p" else "full.mp4"
            file_path = os.path.join(target_dir, filename)
            specs = self.transcoder.probe_video(file_path)

            thumb_path = os.path.join(target_dir, "thumb.jpg")
            if not os.path.exists(thumb_path):
                self.transcoder.extract_frame(file_path, 5.0, thumb_path)

            updated_meta: Dict[str, Any] = {
                **existing_meta,
                "video_id": video_id,
                "title": title,
                "raw_title": raw_title,
                "channel": channel,
                "added_at": added_at,
                "content_mode": normalize_content_mode(existing_meta.get("content_mode")),
            }
            file_sig = self._stat_sig(file_path)
            if file_sig is not None and (specs.duration > 0.0 or (specs.width > 0 and specs.height > 0)):
                updated_meta["media_specs"] = self._build_media_specs_payload(
                    filename, file_sig[0], file_sig[1], specs
                )
            self._write_source_metadata(target_dir, updated_meta)
            self.invalidate_catalog(folder_name)

            refreshed = self._get_or_refresh_catalog_entry(target_dir, folder_name, video_id)
            if refreshed is not None:
                return self._build_cached_video_info_from_entry(refreshed)

            return {
                "video_id": video_id,
                "title": title,
                "channel": channel,
                "added_at": added_at,
                "duration": specs.duration,
                "fps": specs.fps,
                "file_path": file_path if os.path.exists(file_path) else None,
                "folder_path": target_dir,
                "folder_name": folder_name,
                "asset_url": f"/assets/sources/{folder_name}/{filename}" if os.path.exists(file_path) else None,
                "thumbnail_url": f"/assets/sources/{folder_name}/thumb.jpg" if os.path.exists(thumb_path) else None,
                "width": specs.width,
                "height": specs.height,
                "has_local_video": (quality == "1080p" and os.path.exists(file_path)),
                "hd_ready": (quality == "1080p"),
                "heatmap": normalize_heatmap(updated_meta.get("heatmap")),
                "chapters": normalize_chapters(updated_meta.get("chapters")),
                "facecam_box": normalize_facecam_box(updated_meta.get("facecam_box")),
            }

    def _hydrate_cached_video_list_item(self, entry: _SourceCatalogEntry) -> dict:
        """Assemble list item from fingerprinted catalog specs without triggering FFmpeg thumbnails."""
        specs = self._ensure_entry_specs(entry)
        return {
            "video_id": entry.video_id,
            "title": entry.title,
            "folder_name": entry.folder_name,
            "channel": entry.channel,
            "added_at": entry.added_at,
            "last_analyzed_at": entry.last_analyzed_at,
            "resolution": f"{specs.width}x{specs.height}",
            "duration": specs.duration,
            "mtime": entry.mtime,
            "asset_url": f"/assets/sources/{entry.folder_name}/{entry.target_filename}" if entry.has_local_video and entry.target_filename else None,
            "thumbnail_url": f"/assets/sources/{entry.folder_name}/thumb.jpg" if entry.has_thumb else None,
            "youtube_url": f"https://youtube.com/watch?v={entry.video_id}",
            "has_local_video": entry.has_local_video,
            "hd_ready": entry.hd_ready,
            "has_hooks": entry.has_hooks,
            "content_mode": entry.content_mode,
            "has_heatmap": len(entry.heatmap) > 0,
            "facecam_box": dict(entry.facecam_box) if entry.facecam_box is not None else None,
        }

    def list_cached_video_ids(self) -> set[str]:
        """Enumerate valid cached source video IDs without opening metadata or calling ffprobe."""
        if not os.path.isdir(self.source_dir):
            return set()
        video_ids: set[str] = set()
        with os.scandir(self.source_dir) as entries:
            for entry in entries:
                if not entry.is_dir(follow_symlinks=False):
                    continue
                vid = self._extract_folder_video_id(entry.name)
                if vid is None:
                    continue
                if (
                    os.path.isfile(os.path.join(entry.path, "full.mp4"))
                    or os.path.isfile(os.path.join(entry.path, "metadata.json"))
                ):
                    video_ids.add(vid)
        return video_ids

    def list_cached_videos(
        self,
        page: Optional[int] = None,
        limit: int = 6,
        search: Optional[str] = None,
        sort_by: str = "date",
        order: str = "desc"
    ) -> Any:
        """List, search, sort, and paginate cached source videos."""
        if not os.path.exists(self.source_dir):
            return {"videos": [], "total": 0, "has_more": False} if page is not None else []

        candidates: List[_SourceCatalogEntry] = []
        seen_folders = set()
        with os.scandir(self.source_dir) as entries:
            for entry in entries:
                if not entry.is_dir() or entry.name.startswith(DELETING_DIR_PREFIX):
                    continue
                video_id = self._extract_folder_video_id(entry.name)
                if video_id is not None:
                    catalog_entry = self._get_or_refresh_catalog_entry(entry.path, entry.name, video_id)
                    if catalog_entry is not None:
                        seen_folders.add(entry.name)
                        candidates.append(catalog_entry)

        with self._index_lock:
            stale_folders = [k for k in self._source_catalog if k not in seen_folders]
            for stale_key in stale_folders:
                self._evict_catalog_entry_locked(stale_key)
            stale_ids = [vid for vid, fname in self._video_id_index.items() if fname not in seen_folders]
            for vid in stale_ids:
                self._video_id_index.pop(vid, None)

        # If raw list requested without pagination
        if page is None:
            return [self._hydrate_cached_video_list_item(c) for c in candidates]

        # 1. Search Filter (case-insensitive) before any legacy fallback probing
        if search:
            search_lower = search.lower()
            candidates = [
                v for v in candidates
                if search_lower in v.title.lower()
                or search_lower in v.video_id.lower()
                or search_lower in v.channel.lower()
            ]

        # 2. Sorting
        if sort_by == "title":
            reverse = (order == "desc")
            candidates.sort(key=lambda x: x.title.lower(), reverse=reverse)
        elif sort_by == "duration":
            reverse = (order != "asc")
            candidates.sort(key=lambda x: float(self._ensure_entry_specs(x).duration or 0.0), reverse=reverse)
        elif sort_by == "analyzed":
            candidates.sort(
                key=lambda x: (
                    0 if x.has_hooks else 1,
                    -(x.last_analyzed_at if (x.has_hooks and x.last_analyzed_at is not None) else x.added_at),
                    -x.added_at,
                    x.folder_name.lower(),
                )
            )
        else:
            reverse = (order != "asc")
            candidates.sort(key=lambda x: x.added_at, reverse=reverse)

        # 3. Pagination Slicing, then hydrate specs for visible slice only
        total = len(candidates)
        start_idx = (page - 1) * limit
        end_idx = start_idx + limit
        paginated_candidates = candidates[start_idx:end_idx]
        has_more = end_idx < total

        return {
            "videos": [self._hydrate_cached_video_list_item(c) for c in paginated_candidates],
            "total": total,
            "has_more": has_more
        }

    def _resolve_safe_source_folder(self, folder_name: str) -> str:
        """Validate folder_name and return its safe resolved path under source_dir."""
        reserved = {
            "con", "prn", "aux", "nul",
            *(f"com{i}" for i in range(1, 10)),
            *(f"lpt{i}" for i in range(1, 10)),
        }
        if (
            not folder_name
            or not re.match(r"^[\w\s.\-\[\]]+$", folder_name)
            or ".." in folder_name
            or folder_name.strip().lower().split(".", 1)[0] in reserved
        ):
            raise ValueError(f"Invalid or unsafe folder name: {folder_name}")

        base_src = os.path.realpath(self.source_dir)
        src_path = os.path.realpath(os.path.join(self.source_dir, folder_name))
        if os.path.commonpath([base_src, src_path]) != base_src or src_path == base_src:
            raise ValueError(f"Path traversal detected: {folder_name}")
        return src_path

    def delete_cached_video(self, folder_name: str) -> int:
        """Delete titled source folder securely with validation."""
        src_path = self._resolve_safe_source_folder(folder_name)

        if os.path.exists(src_path) and os.path.isdir(src_path):
            removed = safe_rmtree_dir(src_path, on_before_delete=self._on_before_delete)
            if not removed:
                return 0
            self.invalidate_catalog(folder_name)
            return 1

        return 0


    # ── Hooks DB/JSON Operations ──────────────────────────────────

    @staticmethod
    def _write_json_atomic(
        target_path: str,
        payload: Any,
        *,
        indent: int = 2,
        ensure_ascii: bool = False,
    ) -> None:
        fd, tmp_path = tempfile.mkstemp(
            prefix=f".{os.path.basename(target_path)}.",
            suffix=".tmp",
            dir=os.path.dirname(target_path),
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=ensure_ascii, indent=indent)
            os.replace(tmp_path, target_path)
        except Exception:
            if os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
            raise

    def _resolve_safe_source_file(self, folder_name: str, filename: str) -> str:
        if (
            not folder_name
            or ".." in folder_name
            or os.path.sep in folder_name
            or (os.path.altsep and os.path.altsep in folder_name)
        ):
            raise ValueError(f"Path traversal detected: {folder_name}/{filename}")
        base = os.path.realpath(self.source_dir)
        real_folder = os.path.realpath(os.path.join(self.source_dir, folder_name))
        if os.path.commonpath([base, real_folder]) != base or real_folder == base:
            raise ValueError(f"Path traversal detected: {folder_name}/{filename}")
        raw_target = os.path.join(real_folder, filename)
        target = os.path.realpath(raw_target)
        if (
            os.path.islink(raw_target)
            or os.path.commonpath([real_folder, target]) != real_folder
            or os.path.dirname(target) != real_folder
            or os.path.basename(target) != filename
        ):
            raise ValueError(f"Path traversal detected: {folder_name}/{filename}")
        return target

    def get_saved_hooks(self, folder_name: str) -> list:
        saved_hooks_path = self._resolve_safe_source_file(folder_name, "saved_hooks.json")
        with self._hooks_lock:
            if os.path.exists(saved_hooks_path):
                with open(saved_hooks_path, "r", encoding="utf-8") as f:
                    return json.load(f)
            return []

    def add_saved_hook(self, folder_name: str, hook: dict) -> list:
        saved_hooks_path = self._resolve_safe_source_file(folder_name, "saved_hooks.json")
        with self._hooks_lock:
            hooks = self.get_saved_hooks(folder_name)
            if not any(h.get('start') == hook.get('start') and h.get('end') == hook.get('end') for h in hooks):
                hook["_id"] = str(uuid.uuid4())
                hooks.append(hook)
                self._write_json_atomic(saved_hooks_path, hooks, indent=4, ensure_ascii=True)
            return hooks

    def delete_saved_hook(self, folder_name: str, hook_id: str) -> list:
        saved_hooks_path = self._resolve_safe_source_file(folder_name, "saved_hooks.json")
        with self._hooks_lock:
            hooks = self.get_saved_hooks(folder_name)
            hooks = [h for h in hooks if h.get("_id") != hook_id]
            self._write_json_atomic(saved_hooks_path, hooks, indent=4, ensure_ascii=True)
            return hooks

    def update_source_hooks(self, folder_name: str, hooks: list) -> bool:
        hooks_path = self._resolve_safe_source_file(folder_name, "hooks.json")
        with self._hooks_lock:
            if not os.path.exists(hooks_path):
                return False
            self._write_json_atomic(hooks_path, hooks, indent=2, ensure_ascii=False)
            return True

    @staticmethod
    def _normalize_hook_theme(theme: Optional[str]) -> str:
        raw = (theme or "").lower()
        cleaned = re.sub(r"[^\w\s-]", "", raw)
        return re.sub(r"\s+", " ", cleaned).strip()

    @staticmethod
    def _as_numeric_bound(value: Any) -> Optional[float]:
        if value is None or isinstance(value, bool):
            return None
        try:
            num = float(value)
        except (TypeError, ValueError):
            return None
        return num if math.isfinite(num) else None

    @classmethod
    def _apply_bounds_update_to_list(
        cls,
        entries: Any,
        *,
        previous_start: float,
        previous_end: float,
        new_start: float,
        new_end: float,
        original_start: Optional[float] = None,
        original_end: Optional[float] = None,
        theme: Optional[str] = None,
        hook_id: Optional[str] = None,
    ) -> Tuple[Optional[List[dict]], bool]:
        if not isinstance(entries, list):
            return None, False

        target_index: Optional[int] = None
        if hook_id:
            for idx, entry in enumerate(entries):
                if isinstance(entry, dict) and (entry.get("_id") == hook_id or entry.get("id") == hook_id):
                    target_index = idx
                    break

        if target_index is None:
            normalized_theme = cls._normalize_hook_theme(theme)
            candidates: List[Tuple[int, float, int]] = []
            for idx, entry in enumerate(entries):
                if not isinstance(entry, dict):
                    continue
                e_start = cls._as_numeric_bound(entry.get("start"))
                e_end = cls._as_numeric_bound(entry.get("end"))
                if e_start is None or e_end is None:
                    continue
                d_start = abs(e_start - previous_start)
                d_end = abs(e_end - previous_end)
                if d_start < 0.1 and d_end < 0.1:
                    entry_theme = cls._normalize_hook_theme(entry.get("theme"))
                    theme_rank = 0 if (normalized_theme and entry_theme == normalized_theme) else 1
                    candidates.append((theme_rank, d_start + d_end, idx))
            if candidates:
                candidates.sort(key=lambda item: (item[0], item[1], item[2]))
                target_index = candidates[0][2]

        if target_index is None:
            return None, False

        updated_entries = list(entries)
        target = dict(updated_entries[target_index])
        existing_orig_start = cls._as_numeric_bound(target.get("originalStart"))
        existing_orig_end = cls._as_numeric_bound(target.get("originalEnd"))
        current_start = cls._as_numeric_bound(target.get("start"))
        current_end = cls._as_numeric_bound(target.get("end"))

        target["originalStart"] = (
            existing_orig_start
            if existing_orig_start is not None
            else float(original_start if original_start is not None else (current_start if current_start is not None else previous_start))
        )
        target["originalEnd"] = (
            existing_orig_end
            if existing_orig_end is not None
            else float(original_end if original_end is not None else (current_end if current_end is not None else previous_end))
        )
        target["start"] = float(new_start)
        target["end"] = float(new_end)
        new_duration = round(max(0.0, float(new_end) - float(new_start)), 3)
        if "duration" in target:
            target["duration"] = new_duration
        if "duration_seconds" in target:
            target["duration_seconds"] = new_duration

        updated_entries[target_index] = target
        return updated_entries, True

    def update_hook_bounds(
        self,
        folder_name: str,
        *,
        previous_start: float,
        previous_end: float,
        new_start: float,
        new_end: float,
        original_start: Optional[float] = None,
        original_end: Optional[float] = None,
        theme: Optional[str] = None,
        hook_id: Optional[str] = None,
    ) -> Dict[str, Optional[List[dict]]]:
        hooks_path = self._resolve_safe_source_file(folder_name, "hooks.json")
        saved_hooks_path = self._resolve_safe_source_file(folder_name, "saved_hooks.json")
        updated_hooks: Optional[List[dict]] = None
        updated_saved_hooks: Optional[List[dict]] = None

        with self._hooks_lock:
            previous_hooks_bytes: Optional[bytes] = None
            if os.path.exists(hooks_path):
                with open(hooks_path, "rb") as raw_f:
                    previous_hooks_bytes = raw_f.read()
                hooks_data = json.loads(previous_hooks_bytes.decode("utf-8"))
                next_hooks, changed = self._apply_bounds_update_to_list(
                    hooks_data,
                    previous_start=previous_start,
                    previous_end=previous_end,
                    new_start=new_start,
                    new_end=new_end,
                    original_start=original_start,
                    original_end=original_end,
                    theme=theme,
                    hook_id=hook_id,
                )
                if changed and next_hooks is not None:
                    self._write_json_atomic(hooks_path, next_hooks, indent=2, ensure_ascii=False)
                    updated_hooks = next_hooks

            if os.path.exists(saved_hooks_path):
                with open(saved_hooks_path, "r", encoding="utf-8") as f:
                    saved_data = json.load(f)
                next_saved, saved_changed = self._apply_bounds_update_to_list(
                    saved_data,
                    previous_start=previous_start,
                    previous_end=previous_end,
                    new_start=new_start,
                    new_end=new_end,
                    original_start=original_start,
                    original_end=original_end,
                    theme=theme,
                    hook_id=hook_id,
                )
                if saved_changed and next_saved is not None:
                    try:
                        self._write_json_atomic(saved_hooks_path, next_saved, indent=4, ensure_ascii=True)
                    except Exception:
                        if updated_hooks is not None and previous_hooks_bytes is not None:
                            try:
                                self._write_json_atomic(
                                    hooks_path,
                                    json.loads(previous_hooks_bytes.decode("utf-8")),
                                    indent=2,
                                    ensure_ascii=False,
                                )
                            except Exception as rollback_exc:
                                print(f"[hooks] Failed to roll back hooks.json after saved_hooks write error: {rollback_exc}")
                        raise
                    updated_saved_hooks = next_saved

        return {"hooks": updated_hooks, "saved_hooks": updated_saved_hooks}

    def mark_video_analyzed(self, folder_name: str, analyzed_at: Optional[float] = None) -> Optional[float]:
        """Persist last_analyzed_at in metadata.json and invalidate the cached source catalog entry."""
        src_path = self._resolve_safe_source_folder(folder_name)

        if not os.path.isdir(src_path):
            return None

        ts = time.time() if analyzed_at is None else self._positive_number(analyzed_at)
        if ts is None:
            return None

        existing_meta = self._read_source_metadata(src_path) or {}
        updated_meta = {**existing_meta, "last_analyzed_at": ts}
        if self._write_source_metadata(src_path, updated_meta) is None:
            return None
        self.invalidate_catalog(folder_name)
        return ts

    def set_source_content_mode(self, folder_name: str, content_mode: str) -> Optional[str]:
        """Persist content_mode in metadata.json and invalidate the cached source catalog entry."""
        normalized = validate_content_mode(content_mode)
        src_path = self._resolve_safe_source_folder(folder_name)
        if not os.path.isdir(src_path):
            return None

        existing_meta = self._read_source_metadata(src_path) or {}
        updated_meta = {**existing_meta, "content_mode": normalized}
        if self._write_source_metadata(src_path, updated_meta) is None:
            return None
        self.invalidate_catalog(folder_name)
        return normalized

    def get_source_facecam_box(self, folder_name: str) -> Optional[Dict[str, float]]:
        """Read normalized facecam_box from a source folder's metadata.json."""
        src_path = self._resolve_safe_source_folder(folder_name)
        if not os.path.isdir(src_path):
            raise FileNotFoundError(f"Source video folder not found: {folder_name}")

        existing_meta = self._read_source_metadata(src_path) or {}
        return normalize_facecam_box(existing_meta.get("facecam_box"))

    def get_source_facecam_state(self, folder_name: str) -> Tuple[bool, Optional[Dict[str, float]]]:
        """Read (checked, facecam_box) from a source folder's metadata.json."""
        src_path = self._resolve_safe_source_folder(folder_name)
        if not os.path.isdir(src_path):
            raise FileNotFoundError(f"Source video folder not found: {folder_name}")

        existing_meta = self._read_source_metadata(src_path) or {}
        box = normalize_facecam_box(existing_meta.get("facecam_box"))
        checked = bool(existing_meta.get("facecam_box_checked")) or box is not None
        return (checked, box)

    def set_source_facecam_box(
        self, folder_name: str, facecam_box: Optional[Dict[str, Any]]
    ) -> Optional[Dict[str, float]]:
        """Validate and persist (or clear with None) facecam_box in metadata.json."""
        src_path = self._resolve_safe_source_folder(folder_name)
        if not os.path.isdir(src_path):
            raise FileNotFoundError(f"Source video folder not found: {folder_name}")

        validated = None if facecam_box is None else validate_facecam_box(facecam_box)
        existing_meta = self._read_source_metadata(src_path) or {}
        if validated is None:
            updated_meta = {k: v for k, v in existing_meta.items() if k != "facecam_box"}
        else:
            updated_meta = {**existing_meta, "facecam_box": validated}
        updated_meta["facecam_box_checked"] = True
        if self._write_source_metadata(src_path, updated_meta) is None:
            raise OSError(f"Failed to persist facecam_box for {folder_name}")
        self.invalidate_catalog(folder_name)
        return validated

    def load_discovery_signals(self, folder_name: str) -> Optional[Dict[str, Any]]:
        """Read and normalize discovery_signals.json for a source folder, returning None if absent/corrupt."""
        signals_path = self._resolve_safe_source_file(folder_name, "discovery_signals.json")
        with self._signals_lock:
            if not os.path.isfile(signals_path):
                return None
            try:
                with open(signals_path, "r", encoding="utf-8") as sf:
                    raw = json.load(sf)
                if not isinstance(raw, dict):
                    return None
                return normalize_discovery_signals(raw)
            except Exception as exc:
                print(f"[asset_repository] Failed to read discovery_signals.json in {folder_name}: {exc}")
                return None

    def save_discovery_signals(self, folder_name: str, signals: Dict[str, Any]) -> bool:
        """Atomically persist normalized discovery_signals.json inside an existing source folder."""
        signals_path = self._resolve_safe_source_file(folder_name, "discovery_signals.json")
        src_path = os.path.dirname(signals_path)
        if not os.path.isdir(src_path):
            return False
        normalized = normalize_discovery_signals(signals)
        with self._signals_lock:
            try:
                self._write_json_atomic(signals_path, normalized, indent=2, ensure_ascii=False)
                return True
            except Exception as exc:
                print(f"[asset_repository] Failed to write discovery_signals.json in {folder_name}: {exc}")
                return False




class MockAssetStore(AssetStore):

    def __init__(self, cached_videos=None, ready_clips=None, saved_hooks=None):
        self.cached_videos = cached_videos or []
        self.ready_clips = ready_clips or []
        self.saved_hooks = saved_hooks or {}
        self.discovery_signals: Dict[str, Dict[str, Any]] = {}
        self.calls = []

    def get_cached_video(self, url: str) -> Optional[dict]:
        self.calls.append(("get_cached_video", url))
        for v in self.cached_videos:
            if url in v.get("youtube_url", "") or url == v.get("video_id") or v.get("video_id") in url:
                return v
        return None

    def get_cached_video_by_folder(self, folder_name: str) -> Optional[dict]:
        self.calls.append(("get_cached_video_by_folder", folder_name))
        for v in self.cached_videos:
            if v.get("folder_name") == folder_name:
                return v
        return None

    def get_or_create_source(
        self,
        url: str,
        force_download: bool = False,
        quality: str = "1080p",
        progress_callback = None,
        prefetched_info: Optional[dict] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> Optional[dict]:
        if cancel_event is not None and cancel_event.is_set():
            raise YouTubeDownloadCancelledError("YouTube download cancelled.")
        self.calls.append(("get_or_create_source", url, force_download, quality))
        cached = self.get_cached_video(url)
        if cached:
            if quality == "1080p" and not cached.get("hd_ready"):
                pass
            else:
                return cached
        filename = "preview.mp4" if quality == "360p" else "full.mp4"
        mock_source = {
            "video_id": "mock_id",
            "title": "Mock Video",
            "channel": "Mock Channel",
            "added_at": 1600000000.0,
            "duration": 60.0,
            "fps": 30.0,
            "file_path": f"mock_path/{filename}",
            "folder_path": "mock_path",
            "folder_name": "Mock_Video_mock_id",
            "asset_url": f"/assets/sources/Mock_Video_mock_id/{filename}",
            "width": 1920,
            "height": 1080,
            "has_local_video": (quality == "1080p"),
            "hd_ready": (quality == "1080p"),
            "mtime": 1600000000.0
        }
        self.cached_videos.append(mock_source)
        if progress_callback:
            progress_callback(100.0)
        return mock_source

    def ensure_source_entry(
        self,
        url: str,
        *,
        prefetched_info: Optional[dict] = None,
        download_thumbnail: bool = True,
        content_mode: Optional[str] = None,
    ) -> dict:
        self.calls.append(("ensure_source_entry", url))
        cached = self.get_cached_video(url)
        if cached:
            if content_mode is not None:
                cached["content_mode"] = validate_content_mode(content_mode)
            return cached
        info = prefetched_info or {}
        vid = info.get("id") or "mock_id"
        mock_source = {
            "video_id": vid,
            "title": info.get("title", "Mock Video"),
            "channel": info.get("channel", "Mock Channel"),
            "added_at": 1600000000.0,
            "duration": info.get("duration") or 60.0,
            "fps": info.get("fps") or 30.0,
            "file_path": None,
            "folder_path": f"mock_path/Mock_Video_{vid}",
            "folder_name": f"Mock_Video_{vid}",
            "asset_url": None,
            "thumbnail_url": f"/assets/sources/Mock_Video_{vid}/thumb.jpg",
            "width": info.get("width") or 1920,
            "height": info.get("height") or 1080,
            "has_local_video": False,
            "hd_ready": False,
            "mtime": 1600000000.0,
            "content_mode": validate_content_mode(content_mode) if content_mode is not None else DEFAULT_CONTENT_MODE,
            "storyboards": info.get("storyboards", []),
            "heatmap": normalize_heatmap(info.get("heatmap")),
            "chapters": normalize_chapters(info.get("chapters")),
        }
        self.cached_videos.append(mock_source)
        return mock_source

    def set_source_content_mode(self, folder_name: str, content_mode: str) -> Optional[str]:
        normalized = validate_content_mode(content_mode)
        self.calls.append(("set_source_content_mode", folder_name, normalized))
        for video in self.cached_videos:
            if video.get("folder_name") == folder_name:
                video["content_mode"] = normalized
                return normalized
        return None

    def get_source_facecam_box(self, folder_name: str) -> Optional[Dict[str, float]]:
        self.calls.append(("get_source_facecam_box", folder_name))
        for video in self.cached_videos:
            if video.get("folder_name") == folder_name:
                return normalize_facecam_box(video.get("facecam_box"))
        raise FileNotFoundError(f"Source video folder not found: {folder_name}")

    def get_source_facecam_state(self, folder_name: str) -> Tuple[bool, Optional[Dict[str, float]]]:
        self.calls.append(("get_source_facecam_state", folder_name))
        for video in self.cached_videos:
            if video.get("folder_name") == folder_name:
                box = normalize_facecam_box(video.get("facecam_box"))
                checked = bool(video.get("facecam_box_checked")) or box is not None
                return (checked, box)
        raise FileNotFoundError(f"Source video folder not found: {folder_name}")

    def set_source_facecam_box(
        self, folder_name: str, facecam_box: Optional[Dict[str, Any]]
    ) -> Optional[Dict[str, float]]:
        validated = None if facecam_box is None else validate_facecam_box(facecam_box)
        self.calls.append(("set_source_facecam_box", folder_name, validated))
        for video in self.cached_videos:
            if video.get("folder_name") == folder_name:
                video["facecam_box"] = validated
                video["facecam_box_checked"] = True
                return validated
        raise FileNotFoundError(f"Source video folder not found: {folder_name}")

    def load_discovery_signals(self, folder_name: str) -> Optional[Dict[str, Any]]:
        self.calls.append(("load_discovery_signals", folder_name))
        stored = self.discovery_signals.get(folder_name)
        if stored is None:
            return None
        return normalize_discovery_signals(stored)

    def save_discovery_signals(self, folder_name: str, signals: Dict[str, Any]) -> bool:
        self.calls.append(("save_discovery_signals", folder_name))
        normalized = normalize_discovery_signals(signals)
        self.discovery_signals[folder_name] = normalized
        return True


    def list_cached_video_ids(self) -> set[str]:
        self.calls.append(("list_cached_video_ids",))
        return {
            str(v["video_id"])
            for v in self.cached_videos
            if isinstance(v, dict) and isinstance(v.get("video_id"), str) and v["video_id"]
        }

    def list_cached_videos(self, page: Optional[int] = None, limit: int = 6, search: Optional[str] = None, sort_by: str = "date", order: str = "desc") -> Any:
        self.calls.append(("list_cached_videos", page, limit, search, sort_by, order))
        if page is not None:
            return {"videos": self.cached_videos, "total": len(self.cached_videos), "has_more": False}
        return self.cached_videos

    def delete_cached_video(self, folder_name: str) -> int:
        self.calls.append(("delete_cached_video", folder_name))
        return 1

    def get_saved_hooks(self, folder_name: str) -> list:
        self.calls.append(("get_saved_hooks", folder_name))
        return self.saved_hooks.get(folder_name, [])

    def add_saved_hook(self, folder_name: str, hook: dict) -> list:
        self.calls.append(("add_saved_hook", folder_name, hook))
        if folder_name not in self.saved_hooks:
            self.saved_hooks[folder_name] = []
        self.saved_hooks[folder_name].append(hook)
        return self.saved_hooks[folder_name]

    def delete_saved_hook(self, folder_name: str, hook_id: str) -> list:
        self.calls.append(("delete_saved_hook", folder_name, hook_id))
        if folder_name in self.saved_hooks:
            self.saved_hooks[folder_name] = [h for h in self.saved_hooks[folder_name] if h.get("_id") != hook_id]
        return self.saved_hooks.get(folder_name, [])

    def update_hook_bounds(
        self,
        folder_name: str,
        *,
        previous_start: float,
        previous_end: float,
        new_start: float,
        new_end: float,
        original_start: Optional[float] = None,
        original_end: Optional[float] = None,
        theme: Optional[str] = None,
        hook_id: Optional[str] = None,
    ) -> Dict[str, Optional[List[dict]]]:
        self.calls.append(("update_hook_bounds", folder_name, previous_start, previous_end, new_start, new_end, hook_id))
        updated_saved: Optional[List[dict]] = None
        if folder_name in self.saved_hooks:
            next_saved, changed = AssetRepository._apply_bounds_update_to_list(
                self.saved_hooks[folder_name],
                previous_start=previous_start,
                previous_end=previous_end,
                new_start=new_start,
                new_end=new_end,
                original_start=original_start,
                original_end=original_end,
                theme=theme,
                hook_id=hook_id,
            )
            if changed and next_saved is not None:
                self.saved_hooks[folder_name] = next_saved
                updated_saved = next_saved
        return {"hooks": None, "saved_hooks": updated_saved}

