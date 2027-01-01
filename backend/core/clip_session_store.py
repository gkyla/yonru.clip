import os
import re
import math
import json
import uuid
import shutil
import hashlib
import tempfile
import threading
from dataclasses import dataclass
from typing import Callable, Optional, Dict, Any, FrozenSet, List, Set, Tuple, cast
from core.facecam_region import (
    DEFAULT_FACECAM_MODE,
    DEFAULT_FACECAM_POSITION,
    DEFAULT_GAMEPLAY_MODE,
    GAMEPLAY_PAN_X_DEFAULT,
    GAMING_SPLIT_RATIO_DEFAULT,
    layout_uses_face_tracking,
    normalize_facecam_box,
    normalize_facecam_mode,
    normalize_facecam_position,
    normalize_gameplay_mode,
    normalize_gameplay_pan_x,
    normalize_gaming_split_ratio,
    normalize_gaming_vertical_y,
)
from core.fs_utils import DELETING_DIR_PREFIX, safe_rmtree_dir
from core.media_library import MediaKind, WorkspaceMediaLibrary
from core.media_transcoder import MediaSpecs, MediaTranscoder, MediaProcessAdapter, parse_data_audio_uri

_CANONICAL_MANIFEST_FILES = {
    "transcript": "transcript.json",
    "style_settings": "style_settings.json",
    "timeline": "timeline.json",
    "history": "history.json",
    "cover_config": "cover_config.json",
    "crop_map": "crop_map.json",
}

_COMPACT_MANIFEST_FILES = frozenset({
    "history.json",
    "transcript.json",
    "crop_map.json",
    "timeline.json",
})


_LIBRARY_ASSET_REF_RE = re.compile(r"/(audio|image)_library/([^\"'\s?#\\/]+)")


@dataclass(frozen=True)
class ClipRenderArtifacts:
    """Resolved on-disk artifact paths for a Ready Clip managed by ClipSessionStore."""

    folder_name: str
    clip_id: str
    clip_dir: str
    video_path: str
    transcript_path: Optional[str]
    crop_map_path: Optional[str]
    cover_image_path: Optional[str]


@dataclass(frozen=True)
class ClipInspection:
    """Snapshot of a Ready Clip's directory layout, asset availability, and parsed ID bounds."""

    folder_name: str
    clip_id: str
    clip_dir: str
    video_path: str
    transcript_path: str
    has_video: bool
    has_transcript: bool
    has_valid_transcript: bool
    start_time: float
    end_time: float
    theme: str
    has_valid_bounds: bool
    asset_url: Optional[str]
    transcript: Optional[List[Any]] = None

CANONICAL_DEFAULT_STYLE_SETTINGS: Dict[str, Any] = {

    "videoLayout": "vertical",
    "subtitlePreset": "bold-podcast",
    "subtitlePosition": "center",
    "subtitleOffset": 50,
    "subtitleSyncOffset": 150,
    "font": "Montserrat",
    "fontSize": 50,
    "cropMode": "face_tracking",
    "cropPercentX": 50,
    "subtitleMode": "word",
    "subtitleAnimation": "pop",
    "subtitleHighlightMode": "color",
    "subtitleHighlightColor": "#CFFF50",
    "subtitleTextColor": "#FFFFFF",
    "subtitleStrokeColor": "#000000",
    "subtitleStrokeWidth": 0,
    "subtitleFontWeight": 900,
    "subtitleTextTransform": "uppercase",
    "subtitleBackground": "none",
    "subtitleBackgroundOpacity": 0.7,
    "subtitleWordSpacing": 0
}

CANONICAL_DEFAULT_COVER_CONFIG: Dict[str, Any] = {
    "enabled": False,
    "duration": 1.0,
    "screenshotTime": 0,
    "textOverlays": [],
    "xOffset": 50,
    "backgroundDim": 0,
    "backgroundBlur": 0,
}


class ClipSessionStore:
    """
    Domain engine handling clip session retrieval, serialization,
    atomic persistence, defaults healing, and path traversal defense.
    """

    def __init__(
        self,
        clips_dir: str = "temp_assets/clips",
        output_dir: Optional[str] = None,
        config_store: Optional[Any] = None,
        media_transcoder: Optional[MediaTranscoder] = None,
        face_tracker: Optional[Any] = None,
        media_library: Optional[WorkspaceMediaLibrary] = None,
        on_before_delete: Optional[Callable[[str], Any]] = None,
    ):
        self.clips_dir = clips_dir
        self.output_dir = output_dir if output_dir else os.path.dirname(self.clips_dir)
        self.source_dir = os.path.join(self.output_dir, "sources")
        self.config_store = config_store
        self.transcoder = media_transcoder or MediaTranscoder(config_store=self.config_store)
        self.face_tracker = face_tracker
        self._on_before_delete = on_before_delete
        self._face_tracker_lock = threading.Lock()
        self._crop_map_locks_guard = threading.Lock()
        self._crop_map_locks: Dict[Tuple[str, str], threading.Lock] = {}
        self._clip_creation_locks_guard = threading.Lock()
        self._clip_creation_locks: Dict[Tuple[str, str], threading.Lock] = {}
        self.media_library = media_library
        self._index_lock = threading.RLock()
        self._cache_epoch: int = 0
        self._ready_clip_cache: Dict[Tuple[str, str], Tuple[Tuple[Any, ...], Dict[str, Any]]] = {}
        self._clip_specs_cache: Dict[Tuple[str, str], Tuple[int, int, MediaSpecs, bool]] = {}
        self._parent_meta_cache: Dict[str, Tuple[Optional[Tuple[int, int]], Tuple[str, Optional[str]]]] = {}
        self._ref_lock = threading.Lock()
        self._manifest_refs: Dict[str, Tuple[Tuple[int, int], FrozenSet[Tuple[MediaKind, str]]]] = {}
        self._asset_to_manifests: Dict[Tuple[MediaKind, str], Set[str]] = {}

    @staticmethod
    def _validate_path_segment(segment: str, error_context: str) -> None:
        if "/" in segment or "\\" in segment or "\0" in segment:
            raise ValueError(f"Path traversal detected: {error_context}")
        if segment.strip() in {".", ".."} or ".." in segment:
            raise ValueError(f"Path traversal detected: {error_context}")
        if os.path.isabs(segment):
            raise ValueError(f"Path traversal detected: {error_context}")
        reserved_pattern = r'^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$'
        if re.match(reserved_pattern, segment, re.IGNORECASE):
            raise ValueError(f"Path traversal detected: {error_context}")

    def resolve_clip_dir(self, folder_name: str, clip_id: str) -> str:

        """
        Validates folder_name and clip_id against path traversal and resolves
        the canonical clip directory path.
        """
        if not folder_name or not clip_id:
            raise ValueError("Folder name and clip ID must not be empty")

        error_context = f"{folder_name}/{clip_id}"
        self._validate_path_segment(folder_name, error_context)
        self._validate_path_segment(clip_id, error_context)

        base = os.path.realpath(self.clips_dir)
        target = os.path.realpath(os.path.join(self.clips_dir, folder_name, clip_id))

        # Ensure target is strictly inside base directory and not base itself
        try:
            common = os.path.commonpath([base, target])
        except ValueError:
            raise ValueError(f"Path traversal detected: {folder_name}/{clip_id}")

        if common != base or target == base:
            raise ValueError(f"Path traversal detected: {folder_name}/{clip_id}")

        return os.path.join(self.clips_dir, folder_name, clip_id)

    def _resolve_clip_path(self, folder_name: str, clip_id: str, filename: str) -> str:
        """Resolves an individual file inside a clip directory."""
        if "/" in filename or "\\" in filename or ".." in filename:
            raise ValueError(f"Path traversal detected in filename: {filename}")
        clip_dir = self.resolve_clip_dir(folder_name, clip_id)
        return os.path.join(clip_dir, filename)

    def find_latest_clip_video(self, folder_name: str) -> Optional[str]:
        """Return the newest non-symlink Ready Clip video.mp4 under a validated source folder."""
        if not folder_name:
            raise ValueError("Folder name must not be empty")
        self._validate_path_segment(folder_name, folder_name)
        base = os.path.realpath(self.clips_dir)
        source_clips_dir = os.path.realpath(os.path.join(self.clips_dir, folder_name))
        try:
            common = os.path.commonpath([base, source_clips_dir])
        except ValueError:
            raise ValueError(f"Path traversal detected: {folder_name}")
        if common != base or source_clips_dir == base:
            raise ValueError(f"Path traversal detected: {folder_name}")
        if not os.path.isdir(source_clips_dir):
            return None

        candidates: List[Tuple[float, str, str]] = []
        with os.scandir(source_clips_dir) as entries:
            for entry in entries:
                if not entry.is_dir(follow_symlinks=False):
                    continue
                video_candidate = os.path.join(entry.path, "video.mp4")
                if os.path.islink(video_candidate) or not os.path.isfile(video_candidate):
                    continue
                real_video = os.path.realpath(video_candidate)
                try:
                    if os.path.commonpath([source_clips_dir, real_video]) != source_clips_dir:
                        continue
                except ValueError:
                    continue
                try:
                    mtime = os.path.getmtime(video_candidate)
                except OSError:
                    mtime = 0.0
                candidates.append((mtime, entry.name, video_candidate))
        if not candidates:
            return None
        candidates.sort(key=lambda item: (-item[0], item[1]))
        return candidates[0][2]

    def resolve_clip_artifacts(
        self,
        video_path: Optional[str] = None,
        *,
        folder_name: Optional[str] = None,
        clip_id: Optional[str] = None,
    ) -> Optional[ClipRenderArtifacts]:
        """Resolve canonical artifact paths for a Ready Clip from video_path or IDs."""
        if video_path:
            base = os.path.realpath(self.clips_dir)
            real_video_dir = os.path.realpath(os.path.dirname(video_path))
            try:
                rel = os.path.relpath(real_video_dir, base)
            except ValueError:
                return None
            parts = rel.split(os.sep)
            if len(parts) != 2 or any(part in {"", ".", ".."} for part in parts):
                return None
            resolved_folder, resolved_clip_id = parts[0], parts[1]
            clip_dir = self.resolve_clip_dir(resolved_folder, resolved_clip_id)
            real_clip_dir = os.path.realpath(clip_dir)
            real_video = os.path.realpath(video_path)
            try:
                if os.path.commonpath([real_clip_dir, real_video]) != real_clip_dir:
                    return None
            except ValueError:
                return None
            resolved_video = video_path
        elif folder_name and clip_id:
            clip_dir = self.resolve_clip_dir(folder_name, clip_id)
            resolved_folder = folder_name
            resolved_clip_id = clip_id
            resolved_video = os.path.join(clip_dir, "video.mp4")
        else:
            return None

        transcript_candidate = os.path.join(clip_dir, "transcript.json")
        crop_map_candidate = os.path.join(clip_dir, "crop_map.json")
        cover_candidate = os.path.join(clip_dir, "cover.jpg")
        thumb_candidate = os.path.join(clip_dir, "thumbnail.jpg")

        cover_image_path = (
            cover_candidate
            if os.path.exists(cover_candidate)
            else (thumb_candidate if os.path.exists(thumb_candidate) else None)
        )

        return ClipRenderArtifacts(
            folder_name=resolved_folder,
            clip_id=resolved_clip_id,
            clip_dir=clip_dir,
            video_path=resolved_video,
            transcript_path=transcript_candidate if os.path.exists(transcript_candidate) else None,
            crop_map_path=crop_map_candidate if os.path.exists(crop_map_candidate) else None,
            cover_image_path=cover_image_path,
        )

    @staticmethod
    def _sanitize_style_settings(settings: Dict[str, Any]) -> Dict[str, Any]:
        """Strip clip-specific cropMap keyframes and retired global volume, and normalize Gaming Split fields when present."""
        cleaned: Dict[str, Any] = {
            key: value
            for key, value in settings.items()
            if key not in ("cropMap", "crop_map", "volume")
        }
        if "gamingSplitRatio" in cleaned:
            cleaned["gamingSplitRatio"] = normalize_gaming_split_ratio(
                cleaned["gamingSplitRatio"]
            )
        if "facecamPosition" in cleaned:
            cleaned["facecamPosition"] = normalize_facecam_position(
                cleaned["facecamPosition"]
            )
        if "facecamMode" in cleaned:
            cleaned["facecamMode"] = normalize_facecam_mode(cleaned["facecamMode"])
        if "gameplayMode" in cleaned:
            cleaned["gameplayMode"] = normalize_gameplay_mode(cleaned["gameplayMode"])
        if "gameplayPanX" in cleaned:
            cleaned["gameplayPanX"] = normalize_gameplay_pan_x(cleaned["gameplayPanX"])
        if "facecamVerticalY" in cleaned:
            cleaned["facecamVerticalY"] = normalize_gaming_vertical_y(
                cleaned["facecamVerticalY"]
            )
        if "gameplayVerticalY" in cleaned:
            cleaned["gameplayVerticalY"] = normalize_gaming_vertical_y(
                cleaned["gameplayVerticalY"]
            )
        if "facecamBox" in cleaned:
            cleaned["facecamBox"] = normalize_facecam_box(cleaned["facecamBox"])
        return cleaned

    @classmethod
    def _sanitize_default_style_settings(cls, data: Dict[str, Any]) -> Dict[str, Any]:
        """Sanitize global default style settings and strip source-specific facecamBox."""
        return {
            key: value
            for key, value in cls._sanitize_style_settings(data).items()
            if key != "facecamBox"
        }

    @staticmethod
    def _clamp_cover_metric(
        raw_value: Any, low: float, high: float, default: int
    ) -> float | int:
        """Normalize a non-boolean finite cover metric into [low, high]."""
        if isinstance(raw_value, bool) or not isinstance(raw_value, (int, float)):
            return default
        val = float(raw_value)
        if not math.isfinite(val):
            return default
        clamped = max(low, min(high, val))
        return int(clamped) if clamped.is_integer() else clamped

    @classmethod
    def _sanitize_cover_config(
        cls, config: Dict[str, Any], *, include_defaults: bool = False
    ) -> Dict[str, Any]:
        """Clamp backdrop bounds on a Cover Slide config and optionally merge canonical defaults."""
        merged = {**CANONICAL_DEFAULT_COVER_CONFIG, **config} if include_defaults else dict(config)
        if include_defaults or "backgroundDim" in merged:
            merged["backgroundDim"] = cls._clamp_cover_metric(
                merged.get("backgroundDim"), 0.0, 80.0, 0
            )
        if include_defaults or "backgroundBlur" in merged:
            merged["backgroundBlur"] = cls._clamp_cover_metric(
                merged.get("backgroundBlur"), 0.0, 20.0, 0
            )
        return merged

    @staticmethod
    def _normalize_legacy_volume(raw_value: Any) -> Optional[float]:
        """Parse a finite non-boolean numeric volume into clamped [0.0, 1.0], or return None."""
        if isinstance(raw_value, bool) or not isinstance(raw_value, (int, float)):
            return None
        val = float(raw_value)
        if not math.isfinite(val):
            return None
        return round(max(0.0, min(1.0, val)), 4)

    @staticmethod
    def _migrate_legacy_volume_to_timeline(
        tracks: List[Any], legacy_volume: float
    ) -> Tuple[List[Any], bool]:
        """Stamp legacy style volume once onto video segments lacking an explicit volume."""
        if not isinstance(tracks, list):
            return tracks, False
        changed = False
        updated_tracks: List[Any] = []
        for track in tracks:
            if not isinstance(track, dict):
                updated_tracks.append(track)
                continue
            track_type = track.get("type") or track.get("id")
            if track_type != "video" or not isinstance(track.get("items"), list):
                updated_tracks.append(track)
                continue
            track_changed = False
            new_items: List[Any] = []
            for item in track["items"]:
                if (
                    isinstance(item, dict)
                    and ClipSessionStore._normalize_legacy_volume(item.get("volume")) is None
                ):
                    new_items.append({**item, "volume": legacy_volume})
                    track_changed = True
                else:
                    new_items.append(item)
            if track_changed:
                changed = True
                updated_tracks.append({**track, "items": new_items})
            else:
                updated_tracks.append(track)
        return updated_tracks, changed

    @staticmethod
    def _dump_json_to_stream(file_obj: Any, target_path: str, data: Any) -> None:
        """Write compact JSON for large machine manifests and pretty JSON for small config files."""
        if os.path.basename(target_path) in _COMPACT_MANIFEST_FILES:
            json.dump(data, file_obj, ensure_ascii=False, separators=(",", ":"))
        else:
            json.dump(data, file_obj, ensure_ascii=False, indent=2)

    def _atomic_write_json(self, target_path: str, data: Any) -> None:
        """
        Atomically writes json data to target_path using a temporary staging file
        in the same directory and os.replace.
        """
        dir_name = os.path.dirname(target_path)
        os.makedirs(dir_name, exist_ok=True)
        tmp_path = f"{target_path}.tmp.{uuid.uuid4().hex}"
        try:
            with open(tmp_path, "w", encoding="utf-8") as f:
                self._dump_json_to_stream(f, target_path, data)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp_path, target_path)
        finally:
            if os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass

    def ensure_clip_defaults(
        self, folder_name: str, clip_id: str, *, create_transcript: bool = True
    ) -> bool:
        """
        Auto-heals missing manifests (style_settings, cover_config, transcript,
        thumbnail) in the clip directory using canonical defaults.
        Returns True if any disk state was written, invalidating the ready-clip
        listing cache only when thumbnail assets changed.
        """
        clip_dir = self.resolve_clip_dir(folder_name, clip_id)
        if not os.path.exists(clip_dir):
            os.makedirs(clip_dir, exist_ok=True)

        mutated = False
        thumb_mutated = False

        # 1. Style settings
        clip_style_path = os.path.join(clip_dir, "style_settings.json")
        default_style_path = os.path.join(self.output_dir, "default_style_settings.json")
        if not os.path.exists(default_style_path):
            try:
                self._atomic_write_json(default_style_path, CANONICAL_DEFAULT_STYLE_SETTINGS)
                mutated = True
            except Exception:
                pass

        if not os.path.exists(clip_style_path):
            style_data = CANONICAL_DEFAULT_STYLE_SETTINGS
            if os.path.exists(default_style_path):
                try:
                    with open(default_style_path, "r", encoding="utf-8") as f:
                        loaded = json.load(f)
                        if isinstance(loaded, dict):
                            style_data = self._sanitize_default_style_settings(loaded)
                except Exception:
                    style_data = CANONICAL_DEFAULT_STYLE_SETTINGS
            self._atomic_write_json(clip_style_path, style_data)
            mutated = True

        # 2. Cover / thumbnail config
        clip_cover_path = os.path.join(clip_dir, "cover_config.json")
        clip_thumb_path = os.path.join(clip_dir, "thumbnail_config.json")
        if not os.path.exists(clip_cover_path) and not os.path.exists(clip_thumb_path):
            cover_data = dict(CANONICAL_DEFAULT_COVER_CONFIG)
            default_thumb_style_path = os.path.join(self.output_dir, "default_thumbnail_style.json")
            default_cover_style_path = os.path.join(self.output_dir, "default_cover_style.json")
            ref_path = default_cover_style_path if os.path.exists(default_cover_style_path) else default_thumb_style_path
            if os.path.exists(ref_path):
                try:
                    with open(ref_path, "r", encoding="utf-8") as f:
                        ref_style = json.load(f)
                        if isinstance(ref_style, dict) and "thumbnailDuration" in ref_style:
                            cover_data["duration"] = ref_style["thumbnailDuration"]
                except Exception:
                    pass
            self._atomic_write_json(clip_cover_path, cover_data)
            mutated = True
        elif not os.path.exists(clip_cover_path) and os.path.exists(clip_thumb_path):
            # Sync cover from legacy thumbnail config
            try:
                shutil.copy2(clip_thumb_path, clip_cover_path)
                mutated = True
            except Exception:
                pass

        # 3. Transcript (skipped when caller is about to run transcription on a new clip)
        clip_transcript_path = os.path.join(clip_dir, "transcript.json")
        if create_transcript and not os.path.exists(clip_transcript_path):
            self._atomic_write_json(clip_transcript_path, [])
            mutated = True

        # 4. Thumbnail image from poster or video frame
        thumb_img_path = os.path.join(clip_dir, "thumbnail.jpg")
        poster_img_path = os.path.join(clip_dir, "poster.jpg")
        if not os.path.exists(thumb_img_path) and os.path.exists(poster_img_path):
            try:
                shutil.copy2(poster_img_path, thumb_img_path)
                if os.path.exists(thumb_img_path):
                    mutated = True
                    thumb_mutated = True
            except Exception:
                pass
        elif not os.path.exists(thumb_img_path):
            video_path = os.path.join(clip_dir, "video.mp4")
            if os.path.exists(video_path):
                try:
                    if self.extract_clip_screenshot(video_path, 0.0, thumb_img_path):
                        mutated = True
                        thumb_mutated = True
                except Exception:
                    pass

        if thumb_mutated:
            self.invalidate_ready_clips_cache(folder_name, clip_id)
        return mutated

    def _read_json(self, path: str, expected_type: type, default: Any) -> Any:
        if not os.path.exists(path):
            return default
        try:
            with open(path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if isinstance(loaded, expected_type):
                return loaded
        except Exception:
            pass
        return default

    def _extract_inline_audio_src(self, item: Dict[str, Any]) -> Optional[str]:
        """Extracts a legacy inline data:audio/... base64 URI into the Audio Library."""
        src = item.get("src")
        if not self.media_library or not isinstance(src, str):
            return None
        parsed = parse_data_audio_uri(src)
        if parsed is None:
            return None

        audio_bytes, ext = parsed

        sha8 = hashlib.sha256(audio_bytes).hexdigest()[:8]
        raw_name = str(item.get("name") or item.get("id") or "audio")
        stem, _ = os.path.splitext(os.path.basename(raw_name))
        filename = f"{stem or 'audio'}_{sha8}{ext}"
        duration = float(item.get("duration") or 0.0)

        try:
            res = self.media_library.save_item(
                "audio", filename, audio_bytes, duration=duration, on_duplicate="use_existing"
            )
            if isinstance(res, dict):
                item_dict = res.get("item")
                if isinstance(item_dict, dict):
                    url = item_dict.get("url")
                    return url if isinstance(url, str) else None
        except Exception:
            return None
        return None

    def _extract_inline_audio_in_tracks(self, tracks: List[Any]) -> tuple[List[Any], bool]:
        if not self.media_library or not isinstance(tracks, list):
            return tracks, False
        changed = False
        new_tracks: List[Any] = []
        for tr in tracks:
            if not isinstance(tr, dict) or not isinstance(tr.get("items"), list):
                new_tracks.append(tr)
                continue
            new_items: List[Any] = []
            for it in tr["items"]:
                if isinstance(it, dict):
                    extracted_url = self._extract_inline_audio_src(it)
                    if extracted_url:
                        new_items.append({**it, "src": extracted_url})
                        changed = True
                        continue
                new_items.append(it)
            new_tracks.append({**tr, "items": new_items})
        return new_tracks, changed

    def _extract_inline_audio_in_history(self, history: Dict[str, Any]) -> tuple[Dict[str, Any], bool]:
        if not self.media_library or not isinstance(history, dict):
            return history, False
        changed = False
        cleaned: Dict[str, Any] = {}
        for key in ("undo_stack", "redo_stack"):
            stack = history.get(key) or []
            if not isinstance(stack, list):
                cleaned[key] = []
                continue
            new_stack: List[Any] = []
            for snap in stack:
                if isinstance(snap, dict) and isinstance(snap.get("tracks"), list):
                    new_tracks, snap_changed = self._extract_inline_audio_in_tracks(snap["tracks"])
                    if snap_changed:
                        changed = True
                    new_stack.append({**snap, "tracks": new_tracks})
                else:
                    new_stack.append(snap)
            cleaned[key] = new_stack
        return cleaned, changed

    def get_clip_session(
        self,
        folder_name: str,
        clip_id: str,
        *,
        ensure_crop_map: bool = True,
        create_transcript: bool = True,
        prefetched_transcript: Optional[List[Any]] = None,
    ) -> Dict[str, Any]:
        """
        Retrieves the canonical Clip Session aggregate (transcript, cascaded style settings,
        timeline, history, cover config, crop map, asset URLs), healing defaults, migrating
        legacy cover/audio assets, and computing crop_map when requested.
        """
        clip_dir = self.resolve_clip_dir(folder_name, clip_id)
        if not os.path.exists(clip_dir):
            os.makedirs(clip_dir, exist_ok=True)

        self.ensure_clip_defaults(
            folder_name, clip_id, create_transcript=create_transcript
        )

        # 1. Transcript (reuse validated list when prefetched by inspect_clip)
        if prefetched_transcript is not None:
            transcript: List[Any] = list(prefetched_transcript)
        else:
            transcript = self._read_json(
                os.path.join(clip_dir, "transcript.json"), list, []
            )

        # 2. Cascaded style settings: CANONICAL <- default_style_settings.json <- clip style_settings.json
        style_settings: Dict[str, Any] = dict(CANONICAL_DEFAULT_STYLE_SETTINGS)
        default_style_path = os.path.join(self.output_dir, "default_style_settings.json")
        default_style = self._read_json(default_style_path, dict, None)
        has_stale_default_keys = isinstance(default_style, dict) and (
            "volume" in default_style or "facecamBox" in default_style
        )
        if isinstance(default_style, dict) and default_style:
            style_settings.update(self._sanitize_default_style_settings(default_style))
        clip_style_path = os.path.join(clip_dir, "style_settings.json")
        clip_style = self._read_json(clip_style_path, dict, None)
        has_legacy_clip_volume = isinstance(clip_style, dict) and "volume" in clip_style
        legacy_volume = (
            self._normalize_legacy_volume(clip_style.get("volume"))
            if has_legacy_clip_volume and isinstance(clip_style, dict)
            else None
        )
        if clip_style:
            style_settings.update(clip_style)
        style_settings = self._sanitize_style_settings(style_settings)

        # 3. Timeline (auto-extract legacy inline data:audio/... URIs and migrate legacy volume once)
        timeline_path = os.path.join(clip_dir, "timeline.json")
        timeline: List[Any] = self._read_json(timeline_path, list, [])
        timeline, timeline_migrated = self._extract_inline_audio_in_tracks(timeline)
        if legacy_volume is not None and timeline:
            timeline, vol_migrated = self._migrate_legacy_volume_to_timeline(timeline, legacy_volume)
            if vol_migrated:
                timeline_migrated = True
        if timeline_migrated:
            self._atomic_write_json(timeline_path, timeline)
            self._record_manifest_refs_from_obj(timeline_path, timeline)

        if has_legacy_clip_volume and isinstance(clip_style, dict):
            self._atomic_write_json(clip_style_path, self._sanitize_style_settings(clip_style))
        if has_stale_default_keys and isinstance(default_style, dict):
            self._atomic_write_json(
                default_style_path, self._sanitize_default_style_settings(default_style)
            )

        # 4. History (auto-extract legacy inline data:audio/... URIs if present)
        history_path = os.path.join(clip_dir, "history.json")
        raw_history = self._read_json(history_path, dict, {})
        history: Dict[str, List[Any]] = {
            "undo_stack": raw_history.get("undo_stack") or [],
            "redo_stack": raw_history.get("redo_stack") or [],
        }
        history, history_migrated = self._extract_inline_audio_in_history(history)
        if history_migrated:
            self._atomic_write_json(history_path, history)
            self._record_manifest_refs_from_obj(history_path, history)

        # 5. Cover config + legacy thumbnail.jpg -> cover.jpg migration
        cover_config: Dict[str, Any] = dict(CANONICAL_DEFAULT_COVER_CONFIG)
        cover_path = os.path.join(clip_dir, "cover_config.json")
        thumb_config_path = os.path.join(clip_dir, "thumbnail_config.json")
        ref_cover = cover_path if os.path.exists(cover_path) else (
            thumb_config_path if os.path.exists(thumb_config_path) else None
        )
        if ref_cover:
            loaded_cover = self._read_json(ref_cover, dict, None)
            if loaded_cover:
                cover_config = self._sanitize_cover_config(
                    loaded_cover, include_defaults=True
                )

        cover_img_path = os.path.join(clip_dir, "cover.jpg")
        thumb_img_path = os.path.join(clip_dir, "thumbnail.jpg")
        if (
            not os.path.exists(cover_img_path)
            and cover_config.get("enabled")
            and os.path.exists(thumb_img_path)
        ):
            try:
                shutil.copy2(thumb_img_path, cover_img_path)
                self.invalidate_ready_clips_cache(folder_name, clip_id)
            except Exception:
                pass

        # 6. Crop map (skip full-frame face tracking for Gaming Split and Landscape Fit layouts)
        has_video = os.path.exists(os.path.join(clip_dir, "video.mp4"))
        if ensure_crop_map and has_video and layout_uses_face_tracking(style_settings.get("videoLayout")):
            crop_map = self.ensure_crop_map(folder_name, clip_id)
        else:
            crop_map = self.get_crop_map(folder_name, clip_id)

        has_thumb = os.path.exists(thumb_img_path)
        has_cover = os.path.exists(cover_img_path)

        return {
            "folder_name": folder_name,
            "clip_id": clip_id,
            "transcript": transcript,
            "style_settings": style_settings,
            "timeline": timeline,
            "history": history,
            "cover_config": cover_config,
            "crop_map": crop_map,
            "asset_url": f"/assets/clips/{folder_name}/{clip_id}/video.mp4" if has_video else None,
            "thumbnail_url": f"/assets/clips/{folder_name}/{clip_id}/thumbnail.jpg" if has_thumb else None,
            "cover_url": f"/assets/clips/{folder_name}/{clip_id}/cover.jpg" if has_cover else None,
        }

    def save_clip_session(self, folder_name: str, clip_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        """
        Atomically persists canonical clip session manifest patches without re-reading
        untouched files. Returns {"folder_name": folder_name, "clip_id": clip_id}.
        """
        clip_dir = self.resolve_clip_dir(folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)

        updates: Dict[str, Any] = {}
        for key, filename in _CANONICAL_MANIFEST_FILES.items():
            if key not in payload:
                continue
            value = payload[key]
            if key == "style_settings" and isinstance(value, dict):
                value = self._sanitize_style_settings(value)
            elif key == "cover_config" and isinstance(value, dict):
                value = self._sanitize_cover_config(value)
            elif key == "timeline" and isinstance(value, list):
                value, _ = self._extract_inline_audio_in_tracks(value)
            elif key == "history" and isinstance(value, dict):
                value, _ = self._extract_inline_audio_in_history(value)
            updates[filename] = value

        staged_files: List[tuple[str, str]] = []
        try:
            for filename, data in updates.items():
                target_path = os.path.join(clip_dir, filename)
                tmp_path = f"{target_path}.tmp.{uuid.uuid4().hex}"
                staged_files.append((tmp_path, target_path))
                with open(tmp_path, "w", encoding="utf-8") as f:
                    self._dump_json_to_stream(f, target_path, data)
                    f.flush()
                    os.fsync(f.fileno())

            for tmp_path, target_path in staged_files:
                os.replace(tmp_path, target_path)
            for filename in ("timeline.json", "history.json"):
                if filename in updates:
                    self._record_manifest_refs_from_obj(
                        os.path.join(clip_dir, filename), updates[filename]
                    )
        except Exception:
            for tmp_path, _ in staged_files:
                if os.path.exists(tmp_path):
                    try:
                        os.remove(tmp_path)
                    except OSError:
                        pass
            raise

        return {"folder_name": folder_name, "clip_id": clip_id}

    def save_crop_map(self, folder_name: str, clip_id: str, crop_map: List[Any]) -> bool:
        """Saves auto-reframe crop map keyframes atomically."""
        self.save_clip_session(folder_name, clip_id, {"crop_map": crop_map})
        return True

    def get_crop_map(self, folder_name: str, clip_id: str) -> Optional[List[Any]]:
        """Retrieves cached auto-reframe crop map keyframes if present."""
        crop_map_path = self._resolve_clip_path(folder_name, clip_id, "crop_map.json")
        if os.path.exists(crop_map_path):
            try:
                with open(crop_map_path, "r", encoding="utf-8") as f:
                    return json.load(f)
            except Exception:
                pass
        return None

    def _get_crop_map_lock(self, folder_name: str, clip_id: str) -> threading.Lock:
        key = (folder_name, clip_id)
        with self._crop_map_locks_guard:
            lock = self._crop_map_locks.get(key)
            if lock is None:
                lock = threading.Lock()
                self._crop_map_locks[key] = lock
            return lock

    def _get_clip_creation_lock(self, folder_name: str, clip_id: str) -> threading.Lock:
        key = (folder_name, clip_id)
        with self._clip_creation_locks_guard:
            lock = self._clip_creation_locks.get(key)
            if lock is None:
                lock = threading.Lock()
                self._clip_creation_locks[key] = lock
            return lock

    @staticmethod
    def _normalize_cached_crop_map(existing: Any) -> Optional[List[Dict[str, Any]]]:
        if isinstance(existing, list) and len(existing) > 0:
            return existing
        if isinstance(existing, (int, float)) and not isinstance(existing, bool):
            return [{"time": 0.0, "x": int(existing)}]
        return None

    def ensure_crop_map(
        self,
        folder_name: str,
        clip_id: str,
        video_path: Optional[str] = None,
        tracker: Optional[Any] = None,
        words_data: Optional[List[Any]] = None,
    ) -> List[Dict[str, Any]]:
        """
        Retrieves cached Auto-Reframe crop map if present, or executes face tracking
        under a per-clip single-flight lock to compute, normalize, and atomically persist crop_map.json.
        Falls back to centered framing ([{"time": 0.0, "x": 960}]) on empty results
        or tracker exceptions.
        """
        cached = self._normalize_cached_crop_map(self.get_crop_map(folder_name, clip_id))
        if cached is not None:
            return cached

        with self._get_crop_map_lock(folder_name, clip_id):
            cached = self._normalize_cached_crop_map(self.get_crop_map(folder_name, clip_id))
            if cached is not None:
                return cached

            active_tracker = tracker or self.face_tracker
            if not active_tracker:
                with self._face_tracker_lock:
                    if not self.face_tracker:
                        from core.face_tracker import FaceTracker
                        self.face_tracker = FaceTracker()
                    active_tracker = self.face_tracker

            resolved_video_path = video_path or self._resolve_clip_path(folder_name, clip_id, "video.mp4")
            if not os.path.exists(resolved_video_path):
                raise FileNotFoundError(f"Clip video not found at: {resolved_video_path}")

            crop_map_points: List[Dict[str, Any]]
            try:
                if words_data is not None:
                    crop_data = active_tracker.analyze_video(resolved_video_path, words_data=words_data)
                else:
                    crop_data = active_tracker.analyze_video(resolved_video_path)
                if isinstance(crop_data, (int, float)):
                    crop_map_points = [{"time": 0.0, "x": int(crop_data)}]
                elif isinstance(crop_data, list) and len(crop_data) > 0:
                    crop_map_points = crop_data
                else:
                    crop_map_points = [{"time": 0.0, "x": 960}]
            except Exception as e:
                print(f"[session] Face tracking failed for {resolved_video_path}, falling back to center: {e}")
                crop_map_points = [{"time": 0.0, "x": 960}]

            try:
                self.save_crop_map(folder_name, clip_id, crop_map_points)
            except Exception as e:
                print(f"[session] Failed to write crop_map.json: {e}")

            return crop_map_points

    def delete_cover(self, folder_name: str, clip_id: str) -> bool:
        """Safely removes custom cover image (cover.jpg) while strictly preserving thumbnail.jpg."""
        cover_path = self._resolve_clip_path(folder_name, clip_id, "cover.jpg")
        removed = False
        if os.path.exists(cover_path):
            try:
                os.remove(cover_path)
                removed = True
            except Exception:
                pass
        if removed:
            self.invalidate_ready_clips_cache(folder_name, clip_id)
        return True

    # ── Media Operations & Video Information ─────────────────────────

    def derive_clip_id(self, start_time: float, end_time: float, theme: Optional[str] = None) -> str:
        """Derives a deterministic, filesystem-safe clip_id from boundaries and theme."""
        safe_theme = ""
        if theme:
            safe_theme = re.sub(r'[^\w\s-]', '', theme).strip().replace(' ', '_')[:50]
        if safe_theme:
            return f"{int(start_time)}_{int(end_time)}_{safe_theme}"
        return f"{int(start_time)}_{int(end_time)}"

    def initialize_gaming_clip_layout(
        self,
        folder_name: str,
        clip_id: str,
        facecam_box: Optional[Dict[str, float]],
    ) -> Dict[str, Any]:
        """Initialize a fresh Gaming clip to Gaming Split (35/65, fill) or Landscape (Fit)."""
        clip_dir = self.resolve_clip_dir(folder_name, clip_id)
        os.makedirs(clip_dir, exist_ok=True)
        clip_style_path = os.path.join(clip_dir, "style_settings.json")

        base: Dict[str, Any] = dict(CANONICAL_DEFAULT_STYLE_SETTINGS)
        default_style = self._read_json(
            os.path.join(self.output_dir, "default_style_settings.json"), dict, None
        )
        if isinstance(default_style, dict) and default_style:
            base.update(self._sanitize_default_style_settings(default_style))
        existing_style = self._read_json(clip_style_path, dict, None)
        if isinstance(existing_style, dict) and existing_style:
            base.update(existing_style)

        if facecam_box is not None:
            base.update(
                {
                    "videoLayout": "gaming_split",
                    "gamingSplitRatio": GAMING_SPLIT_RATIO_DEFAULT,
                    "facecamPosition": DEFAULT_FACECAM_POSITION,
                    "facecamMode": DEFAULT_FACECAM_MODE,
                    "gameplayMode": DEFAULT_GAMEPLAY_MODE,
                    "gameplayPanX": GAMEPLAY_PAN_X_DEFAULT,
                    "facecamVerticalY": None,
                    "gameplayVerticalY": None,
                    "landscapeBackground": "blur",
                    "autoAdaptiveSubtitles": True,
                    "facecamBox": None,
                }
            )
        else:
            base.update(
                {
                    "videoLayout": "landscape",
                    "landscapeBackground": "black",
                    "facecamBox": None,
                }
            )

        sanitized = self._sanitize_style_settings(base)
        self._atomic_write_json(clip_style_path, sanitized)
        return sanitized

    def _finalize_clip_creation(
        self,
        folder_name: str,
        start_time: float,
        end_time: float,
        theme: Optional[str],
        *,
        extract_audio: bool,
        create_transcript: bool = True,
        run_extraction: Callable[[str, str, Optional[str]], Any],
    ) -> Dict[str, Any]:
        """Shared preparation, single-pass FFmpeg invocation, defaults, and cache invalidation."""
        if start_time < 0 or end_time <= start_time:
            raise ValueError(f"Invalid clip boundaries: start={start_time}, end={end_time}")

        clip_id = self.derive_clip_id(start_time, end_time, theme)
        target_dir = self.resolve_clip_dir(folder_name, clip_id)
        os.makedirs(target_dir, exist_ok=True)

        out_name = "video.mp4"
        out_path = os.path.join(target_dir, out_name)
        duration = round(end_time - start_time, 2)
        thumb_name = "thumbnail.jpg"
        thumb_path = os.path.join(target_dir, thumb_name)
        thumbnail_url = f"/assets/clips/{folder_name}/{clip_id}/{thumb_name}"
        cover_path = os.path.join(target_dir, "cover.jpg")
        cover_url = f"/assets/clips/{folder_name}/{clip_id}/cover.jpg" if os.path.exists(cover_path) else None

        result: Dict[str, Any] = {
            "file_path": out_path,
            "asset_url": f"/assets/clips/{folder_name}/{clip_id}/{out_name}",
            "thumbnail_url": thumbnail_url,
            "poster_url": thumbnail_url,
            "cover_url": cover_url,
            "duration": duration,
            "clip_id": clip_id,
            "folder_name": folder_name,
            "start": start_time,
            "end": end_time,
            "theme": theme,
        }

        with self._get_clip_creation_lock(folder_name, clip_id):
            if os.path.exists(out_path):
                self.ensure_clip_defaults(
                    folder_name, clip_id, create_transcript=create_transcript
                )
                return result

            tmp_token = uuid.uuid4().hex
            tmp_video_path = os.path.join(target_dir, f".video.{tmp_token}.tmp.mp4")
            tmp_thumb_path = os.path.join(target_dir, f".thumbnail.{tmp_token}.tmp.jpg")
            requested_audio_path = (
                os.path.join(tempfile.gettempdir(), f"yonru_clip_audio_{uuid.uuid4().hex}.wav")
                if extract_audio
                else None
            )
            kept_audio = False
            try:
                extraction = run_extraction(tmp_video_path, tmp_thumb_path, requested_audio_path)
                if not os.path.exists(tmp_video_path):
                    raise RuntimeError(f"Clip extraction did not produce output video: {out_path}")
                os.replace(tmp_video_path, out_path)
                if os.path.exists(tmp_thumb_path):
                    os.replace(tmp_thumb_path, thumb_path)

                self.ensure_clip_defaults(
                    folder_name, clip_id, create_transcript=create_transcript
                )
                self._invalidate_clip_specs_cache(folder_name, clip_id)
                self.invalidate_ready_clips_cache(folder_name, clip_id)

                if extract_audio:
                    if extraction.audio_path and os.path.exists(extraction.audio_path):
                        result["audio_path"] = extraction.audio_path
                        kept_audio = extraction.audio_path == requested_audio_path
                    else:
                        result["audio_missing"] = True

                return result
            finally:
                for leftover in (tmp_video_path, tmp_thumb_path):
                    if os.path.exists(leftover):
                        try:
                            os.remove(leftover)
                        except OSError:
                            pass
                if (
                    requested_audio_path
                    and not kept_audio
                    and os.path.exists(requested_audio_path)
                ):
                    try:
                        os.remove(requested_audio_path)
                    except OSError:
                        pass

    def create_clip(
        self,
        video_path: str,
        start_time: float,
        end_time: float,
        theme: Optional[str] = None,
        *,
        extract_audio: bool = False,
        create_transcript: bool = True,
        folder_name: Optional[str] = None,
        source_start_offset: Optional[float] = None,
    ) -> Dict[str, Any]:
        """
        Cuts a Ready Clip (video.mp4) and frame-0 Clip Thumbnail (thumbnail.jpg) in one
        FFmpeg pass (optionally producing an ephemeral WAV for transcription), and seeds
        default manifests (style, cover, transcript).
        """
        if not video_path or not os.path.exists(video_path):
            raise FileNotFoundError(f"Source video not found: {video_path}")
        if start_time < 0 or end_time <= start_time:
            raise ValueError(f"Invalid clip boundaries: start={start_time}, end={end_time}")

        resolved_folder = folder_name or os.path.basename(os.path.dirname(video_path))
        duration = round(end_time - start_time, 2)
        extract_start = (
            float(source_start_offset)
            if source_start_offset is not None
            else float(start_time)
        )
        if extract_start < 0:
            raise ValueError(f"Invalid source_start_offset: {source_start_offset}")
        extract_end = extract_start + duration

        return self._finalize_clip_creation(
            resolved_folder,
            start_time,
            end_time,
            theme,
            extract_audio=extract_audio,
            create_transcript=create_transcript,
            run_extraction=lambda out_path, thumb_path, req_audio_path: self.transcoder.extract_clip_bundle(
                video_path,
                extract_start,
                extract_end,
                out_path,
                output_thumbnail_path=thumb_path,
                output_audio_path=req_audio_path,
            ),
        )

    def create_clip_from_streams(
        self,
        folder_name: str,
        video_url: str,
        start_time: float,
        end_time: float,
        theme: Optional[str] = None,
        *,
        audio_url: Optional[str] = None,
        video_headers: Optional[Dict[str, str]] = None,
        audio_headers: Optional[Dict[str, str]] = None,
        extract_audio: bool = False,
        create_transcript: bool = True,
        progress_callback: Optional[Callable[[float], None]] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> Dict[str, Any]:
        """
        Downloads and transcodes a [start_time, end_time] Ready Clip directly from remote
        HTTP(S) DASH or muxed streams into the target clip folder without a local full.mp4.
        """
        return self._finalize_clip_creation(
            folder_name,
            start_time,
            end_time,
            theme,
            extract_audio=extract_audio,
            create_transcript=create_transcript,
            run_extraction=lambda out_path, thumb_path, req_audio_path: self.transcoder.extract_clip_bundle_from_streams(
                video_url,
                start_time,
                end_time,
                out_path,
                audio_url=audio_url,
                video_headers=video_headers,
                audio_headers=audio_headers,
                output_thumbnail_path=thumb_path,
                output_audio_path=req_audio_path,
                progress_callback=progress_callback,
                cancel_event=cancel_event,
            ),
        )

    def extract_clip_audio(
        self,
        clip_path_or_folder: str,
        clip_id: Optional[str] = None,
        *,
        output_path: Optional[str] = None,
    ) -> str:
        """
        Extracts 16kHz mono WAV audio from the Ready Clip into an ephemeral temp file
        (or explicit output_path) for speech transcription.
        """
        if clip_id is not None:
            clip_dir = self.resolve_clip_dir(clip_path_or_folder, clip_id)
            clip_path = os.path.join(clip_dir, "video.mp4")
        else:
            clip_path = clip_path_or_folder

        if not os.path.exists(clip_path):
            raise FileNotFoundError(f"Clip video not found at: {clip_path}")

        target_wav_path = output_path or os.path.join(
            tempfile.gettempdir(), f"yonru_clip_audio_{uuid.uuid4().hex}.wav"
        )
        return self.transcoder.extract_audio(clip_path, target_wav_path, sample_rate=16000)

    def extract_cover_frame(
        self,
        folder_name: str,
        clip_id: str,
        timestamp: Optional[float] = None
    ) -> Dict[str, Any]:
        """
        Extracts a single frame from the Ready Clip as a custom Cover Slide frame (cover.jpg),
        with timestamp bounds clamping, strictly leaving the Clip Thumbnail (thumbnail.jpg) intact.
        """
        clip_dir = self.resolve_clip_dir(folder_name, clip_id)
        clip_path = os.path.join(clip_dir, "video.mp4")
        if not os.path.exists(clip_path):
            raise ValueError(f"No clip video available at {clip_path}. Extract a clip first.")

        specs = self.get_clip_media_specs(folder_name, clip_id, persist=True)
        clip_duration = float((specs.duration if specs else 0.0) or 10.0)

        if timestamp is not None:
            ts = max(0.0, min(float(timestamp), max(0.0, clip_duration - 0.1)))
        else:
            import random
            ts = random.uniform(0.5, max(0.6, clip_duration * 0.8))

        cover_path = os.path.join(clip_dir, "cover.jpg")
        success = self.extract_clip_screenshot(clip_path, ts, cover_path)
        if not success:
            raise RuntimeError("Failed to extract cover frame")

        self.invalidate_ready_clips_cache(folder_name, clip_id)
        asset_url = f"/assets/clips/{folder_name}/{clip_id}/cover.jpg"
        print(f"[cover] Captured frame at {ts:.3f}s -> {cover_path}")
        return {"status": "ok", "timestamp": round(ts, 3), "cover_url": asset_url, "thumbnail_url": asset_url}

    def extract_clip_screenshot(self, clip_path: str, timestamp: float, output_path: str) -> bool:
        """Extract a single frame screenshot from video at timestamp."""
        if not clip_path or not os.path.exists(clip_path):
            return False
        return self.transcoder.capture_screenshot(clip_path, timestamp, output_path)

    # ── Ready Clips Discovery & Lifecycle ────────────────────────────

    def _invalidate_clip_specs_cache(
        self,
        folder_name: Optional[str] = None,
        clip_id: Optional[str] = None,
    ) -> None:
        """Invalidate cached clip MediaSpecs entries safely across threads."""
        with self._index_lock:
            if folder_name is None:
                self._clip_specs_cache.clear()
                return
            if clip_id is not None:
                self._clip_specs_cache.pop((folder_name, clip_id), None)
                return
            stale_keys = [k for k in self._clip_specs_cache if k[0] == folder_name]
            for key in stale_keys:
                self._clip_specs_cache.pop(key, None)

    def _seed_transcoder_probe_cache(
        self,
        video_path: str,
        specs: MediaSpecs,
        *,
        mtime_ns: int,
        size: int,
    ) -> None:
        if self.transcoder is not None and hasattr(self.transcoder, "seed_probe_cache"):
            self.transcoder.seed_probe_cache(
                video_path, specs, mtime_ns=mtime_ns, size=size
            )

    def _persist_clip_media_specs(
        self,
        specs_path: str,
        specs: MediaSpecs,
        *,
        mtime_ns: int,
        size: int,
    ) -> bool:
        try:
            payload = specs.to_persisted_dict(
                filename="video.mp4",
                mtime_ns=mtime_ns,
                size=size,
            )
            self._atomic_write_json(specs_path, payload)
            return True
        except Exception as exc:
            print(f"[session] Failed to write media_specs.json: {exc}")
            return False

    def get_clip_media_specs(
        self,
        folder_name: str,
        clip_id: str,
        *,
        persist: bool = True,
    ) -> MediaSpecs:
        """
        Return fingerprinted MediaSpecs for a Ready Clip's video.mp4.
        Checks memory cache -> media_specs.json sidecar -> ffprobe once (and optionally backfills).
        """
        clip_dir = self.resolve_clip_dir(folder_name, clip_id)
        video_path = os.path.join(clip_dir, "video.mp4")
        try:
            st = os.stat(video_path)
        except OSError as exc:
            raise FileNotFoundError(f"Clip video not found at: {video_path}") from exc

        mtime_ns = st.st_mtime_ns
        size = st.st_size
        cache_key = (folder_name, clip_id)
        specs_path = os.path.join(clip_dir, "media_specs.json")

        with self._index_lock:
            cached_hit = self._clip_specs_cache.get(cache_key)
        if cached_hit is not None and cached_hit[0] == mtime_ns and cached_hit[1] == size:
            specs = cached_hit[2]
            has_persisted = cached_hit[3]
            self._seed_transcoder_probe_cache(
                video_path, specs, mtime_ns=mtime_ns, size=size
            )
            if persist and not has_persisted:
                if self._persist_clip_media_specs(specs_path, specs, mtime_ns=mtime_ns, size=size):
                    with self._index_lock:
                        latest = self._clip_specs_cache.get(cache_key)
                        if latest is not None and latest[0] == mtime_ns and latest[1] == size:
                            self._clip_specs_cache[cache_key] = (mtime_ns, size, specs, True)
            return specs

        if os.path.exists(specs_path):
            raw_specs: Any = None
            try:
                with open(specs_path, "r", encoding="utf-8") as f:
                    raw_specs = json.load(f)
            except Exception:
                raw_specs = None
            parsed = MediaSpecs.from_persisted_dict(
                raw_specs,
                filename="video.mp4",
                mtime_ns=mtime_ns,
                size=size,
            )
            if parsed is not None:
                with self._index_lock:
                    self._clip_specs_cache[cache_key] = (mtime_ns, size, parsed, True)
                self._seed_transcoder_probe_cache(
                    video_path, parsed, mtime_ns=mtime_ns, size=size
                )
                return parsed

        if self.transcoder is None:
            return MediaSpecs()
        probed = self.transcoder.probe_video(video_path)
        if not isinstance(probed, MediaSpecs):
            raw_dur = getattr(probed, "duration", None)
            if (
                not isinstance(raw_dur, bool)
                and isinstance(raw_dur, (int, float))
                and math.isfinite(raw_dur)
                and raw_dur > 0.0
            ):
                return MediaSpecs(duration=round(float(raw_dur), 3))
            return MediaSpecs()

        if probed.is_valid_probe():
            persisted_ok = False
            if persist:
                persisted_ok = self._persist_clip_media_specs(
                    specs_path, probed, mtime_ns=mtime_ns, size=size
                )
            with self._index_lock:
                self._clip_specs_cache[cache_key] = (mtime_ns, size, probed, persisted_ok)
        return probed

    @staticmethod
    def _read_validated_transcript(transcript_path: str) -> Tuple[bool, Optional[List[Any]]]:
        if not os.path.exists(transcript_path):
            return False, None
        try:
            with open(transcript_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list) and all(isinstance(item, dict) for item in data):
                return True, data
            return False, None
        except Exception:
            return False, None

    @staticmethod
    def _is_transcript_file_valid(transcript_path: str) -> bool:
        return ClipSessionStore._read_validated_transcript(transcript_path)[0]

    @staticmethod
    def _remove_file_quietly(path: str) -> bool:
        try:
            os.remove(path)
            return True
        except OSError:
            return False

    def discard_invalid_transcript(self, folder_name: str, clip_id: str) -> bool:
        """Delete transcript.json if it exists and is corrupt, unreadable, or malformed JSON."""
        transcript_path = self._resolve_clip_path(folder_name, clip_id, "transcript.json")
        if not os.path.exists(transcript_path) or self._is_transcript_file_valid(transcript_path):
            return False
        return self._remove_file_quietly(transcript_path)

    def inspect_clip(
        self,
        folder_name: str,
        clip_id: str,
        *,
        validate_transcript: bool = False,
        prune_invalid_transcript: bool = False,
    ) -> ClipInspection:
        """
        Inspect a clip folder safely: validate IDs against traversal, resolve paths,
        check video/transcript state, and optionally prune invalid transcript manifests.
        """
        clip_dir = self.resolve_clip_dir(folder_name, clip_id)
        video_path = os.path.join(clip_dir, "video.mp4")
        transcript_path = os.path.join(clip_dir, "transcript.json")

        has_video = os.path.exists(video_path)
        has_transcript = os.path.exists(transcript_path)
        has_valid_transcript = False
        validated_transcript: Optional[List[Any]] = None

        if validate_transcript or prune_invalid_transcript:
            if has_transcript:
                has_valid_transcript, validated_transcript = (
                    self._read_validated_transcript(transcript_path)
                )
            if prune_invalid_transcript and has_transcript and not has_valid_transcript:
                if self._remove_file_quietly(transcript_path):
                    has_transcript = False

        start_time, end_time, theme, has_valid_bounds = self._parse_clip_id_metadata(
            clip_id,
            synthesize_display_theme=False,
        )

        return ClipInspection(
            folder_name=folder_name,
            clip_id=clip_id,
            clip_dir=clip_dir,
            video_path=video_path,
            transcript_path=transcript_path,
            has_video=has_video,
            has_transcript=has_transcript,
            has_valid_transcript=has_valid_transcript,
            start_time=start_time,
            end_time=end_time,
            theme=theme,
            has_valid_bounds=has_valid_bounds,
            asset_url=f"/assets/clips/{folder_name}/{clip_id}/video.mp4" if has_video else None,
            transcript=validated_transcript,
        )

    def invalidate_ready_clips_cache(
        self,
        folder_name: Optional[str] = None,
        clip_id: Optional[str] = None,
    ) -> None:
        """Invalidate cached Ready Clip metadata entries safely across threads."""
        with self._index_lock:
            self._cache_epoch += 1
            if folder_name is None:
                self._ready_clip_cache.clear()
                self._parent_meta_cache.clear()
                return
            if clip_id is not None:
                self._ready_clip_cache.pop((folder_name, clip_id), None)
                return
            stale_keys = [k for k in self._ready_clip_cache if k[0] == folder_name]
            for key in stale_keys:
                self._ready_clip_cache.pop(key, None)
            self._parent_meta_cache.pop(folder_name, None)

    @staticmethod
    def _parse_clip_id_metadata(
        clip_id: str,
        *,
        synthesize_display_theme: bool = True,
    ) -> Tuple[float, float, str, bool]:
        """Parse start/end timestamps, theme, and numeric bound validity from clip_id."""
        parts = clip_id.split("_")
        if len(parts) >= 2:
            try:
                start_time = float(parts[0])
                end_time = float(parts[1])
                if math.isfinite(start_time) and math.isfinite(end_time):
                    if len(parts) >= 3:
                        theme = " ".join(parts[2:]).replace("_", " ")
                    elif synthesize_display_theme:
                        m1, s1 = divmod(int(start_time), 60)
                        m2, s2 = divmod(int(end_time), 60)
                        theme = f"Clip {m1:02d}:{s1:02d} - {m2:02d}:{s2:02d}"
                    else:
                        theme = ""
                    return start_time, end_time, theme, end_time > start_time
            except Exception:
                pass
        return 0.0, 0.0, "", False

    def _resolve_parent_metadata(
        self,
        parent_name: str,
        meta_cache: Optional[Dict[str, Tuple[str, Optional[str]]]] = None,
    ) -> Tuple[str, Optional[str]]:
        """Read and cache parent video title and channel from metadata.json with folder-name fallback."""
        if meta_cache is not None and parent_name in meta_cache:
            return meta_cache[parent_name]

        meta_path = os.path.join(self.source_dir, parent_name, "metadata.json")
        meta_sig: Optional[Tuple[int, int]] = None
        try:
            st = os.stat(meta_path)
            meta_sig = (st.st_mtime_ns, st.st_size)
        except OSError:
            meta_sig = None

        with self._index_lock:
            cached = self._parent_meta_cache.get(parent_name)
            if cached is not None and cached[0] == meta_sig:
                if meta_cache is not None:
                    meta_cache[parent_name] = cached[1]
                return cached[1]

        title = "Unknown Clip"
        channel: Optional[str] = None
        if meta_sig is not None:
            try:
                with open(meta_path, "r", encoding="utf-8") as mf:
                    meta = json.load(mf)
                    if isinstance(meta, dict):
                        raw_title = meta.get("title") or meta.get("raw_title")
                        if isinstance(raw_title, str) and raw_title.strip():
                            title = raw_title.strip()
                        raw_channel = meta.get("channel") or meta.get("uploader")
                        if isinstance(raw_channel, str) and raw_channel.strip():
                            channel = raw_channel.strip()
            except Exception:
                pass

        if channel is None and parent_name.startswith("[") and "] " in parent_name:
            parsed_channel = parent_name[1 : parent_name.index("] ")].strip()
            if parsed_channel:
                channel = parsed_channel

        if title == "Unknown Clip" and "_" in parent_name:
            raw_p = " ".join(parent_name.split("_")[:-1])
            if raw_p.startswith("[") and "] " in raw_p:
                raw_p = raw_p.split("] ", 1)[1]
            if raw_p:
                title = raw_p

        result = (title, channel)
        with self._index_lock:
            self._parent_meta_cache[parent_name] = (meta_sig, result)
        if meta_cache is not None:
            meta_cache[parent_name] = result
        return result

    def _resolve_source_clips_dir(self, folder_name: str) -> str:
        """Validate folder_name against path traversal and return its clips directory."""
        if not isinstance(folder_name, str) or not folder_name:
            raise ValueError("Folder name must not be empty")
        self._validate_path_segment(folder_name, folder_name)

        base = os.path.realpath(self.clips_dir)
        target = os.path.realpath(os.path.join(self.clips_dir, folder_name))
        try:
            common = os.path.commonpath([base, target])
        except ValueError:
            raise ValueError(f"Path traversal detected: {folder_name}")
        if common != base or target == base:
            raise ValueError(f"Path traversal detected: {folder_name}")

        return os.path.join(self.clips_dir, folder_name)

    def _scan_source_clips(
        self,
        parent_name: str,
        parent_path: str,
        call_meta_cache: Dict[str, Tuple[str, Optional[str]]],
        seen_keys: Set[Tuple[str, str]],
        new_entries: Dict[Tuple[str, str], Tuple[Tuple[Any, ...], Dict[str, Any]]],
    ) -> Optional[List[Dict[str, Any]]]:
        """Scan one source folder under clips_dir read-only; return None on scandir OSError."""
        try:
            clip_entries = list(os.scandir(parent_path))
        except OSError:
            return None

        title, channel = self._resolve_parent_metadata(parent_name, call_meta_cache)
        folder_results: List[Dict[str, Any]] = []

        for clip_entry in clip_entries:
            if not clip_entry.is_dir() or clip_entry.name.startswith(DELETING_DIR_PREFIX):
                continue
            clip_id = clip_entry.name
            video_path = os.path.join(clip_entry.path, "video.mp4")
            try:
                video_stat = os.stat(video_path)
            except OSError:
                continue

            mtime = video_stat.st_mtime
            has_thumb = os.path.exists(os.path.join(clip_entry.path, "thumbnail.jpg"))
            has_poster = (not has_thumb) and os.path.exists(os.path.join(clip_entry.path, "poster.jpg"))
            has_cover = os.path.exists(os.path.join(clip_entry.path, "cover.jpg"))

            fingerprint = (
                video_stat.st_mtime_ns,
                video_stat.st_size,
                has_thumb,
                has_poster,
                has_cover,
                title,
                channel,
            )
            cache_key = (parent_name, clip_id)
            seen_keys.add(cache_key)

            cached_entry: Optional[Dict[str, Any]] = None
            with self._index_lock:
                cached = self._ready_clip_cache.get(cache_key)
                if cached is not None and cached[0] == fingerprint:
                    cached_entry = cached[1]

            if cached_entry is not None:
                folder_results.append(dict(cached_entry))
                continue

            start_time, end_time, theme, has_valid_bounds = self._parse_clip_id_metadata(clip_id)
            if has_valid_bounds:
                duration = round(end_time - start_time, 3)
            else:
                try:
                    duration = self.get_clip_media_specs(
                        parent_name, clip_id, persist=False
                    ).duration
                except (FileNotFoundError, ValueError):
                    duration = 0.0

            thumbnail_url = (
                f"/assets/clips/{parent_name}/{clip_id}/thumbnail.jpg"
                if has_thumb
                else (
                    f"/assets/clips/{parent_name}/{clip_id}/poster.jpg"
                    if has_poster
                    else None
                )
            )
            cover_url = (
                f"/assets/clips/{parent_name}/{clip_id}/cover.jpg"
                if has_cover
                else None
            )

            entry: Dict[str, Any] = {
                "clip_id": clip_id,
                "folder_name": parent_name,
                "title": title,
                "channel": channel,
                "theme": theme,
                "start_time": start_time,
                "end_time": end_time,
                "duration": duration,
                "mtime": mtime,
                "asset_url": f"/assets/clips/{parent_name}/{clip_id}/video.mp4",
                "thumbnail_url": thumbnail_url,
                "poster_url": thumbnail_url,
                "cover_url": cover_url,
            }
            new_entries[cache_key] = (fingerprint, entry)
            folder_results.append(dict(entry))

        return folder_results

    def list_clips_for_source(self, folder_name: str) -> List[Dict[str, Any]]:
        """Scan only one source folder read-only and return its mtime-cached ready clips."""
        source_clips_dir = self._resolve_source_clips_dir(folder_name)
        with self._index_lock:
            start_epoch = self._cache_epoch

        if not os.path.isdir(source_clips_dir):
            with self._index_lock:
                if self._cache_epoch == start_epoch:
                    stale_keys = [k for k in self._ready_clip_cache if k[0] == folder_name]
                    for key in stale_keys:
                        self._ready_clip_cache.pop(key, None)
                    self._parent_meta_cache.pop(folder_name, None)
            return []

        call_meta_cache: Dict[str, Tuple[str, Optional[str]]] = {}
        seen_keys: Set[Tuple[str, str]] = set()
        new_entries: Dict[Tuple[str, str], Tuple[Tuple[Any, ...], Dict[str, Any]]] = {}

        folder_results = self._scan_source_clips(
            folder_name,
            source_clips_dir,
            call_meta_cache,
            seen_keys,
            new_entries,
        )
        if folder_results is None:
            return []

        with self._index_lock:
            if self._cache_epoch == start_epoch:
                self._ready_clip_cache.update(new_entries)
                stale_keys = [
                    k for k in self._ready_clip_cache
                    if k[0] == folder_name and k not in seen_keys
                ]
                for key in stale_keys:
                    self._ready_clip_cache.pop(key, None)

        folder_results.sort(key=lambda x: x["mtime"], reverse=True)
        return folder_results

    def list_all_clips(self) -> List[Dict[str, Any]]:
        """Scans the clips directory read-only and returns mtime-cached metadata for all ready clips."""
        with self._index_lock:
            start_epoch = self._cache_epoch

        if not os.path.exists(self.clips_dir):
            with self._index_lock:
                if self._cache_epoch == start_epoch:
                    self._ready_clip_cache.clear()
                    self._parent_meta_cache.clear()
            return []

        try:
            video_entries = list(os.scandir(self.clips_dir))
        except OSError:
            return []

        results: List[Dict[str, Any]] = []
        call_meta_cache: Dict[str, Tuple[str, Optional[str]]] = {}
        seen_keys: Set[Tuple[str, str]] = set()
        seen_parents: Set[str] = set()
        new_entries: Dict[Tuple[str, str], Tuple[Tuple[Any, ...], Dict[str, Any]]] = {}

        for video_entry in video_entries:
            if not video_entry.is_dir() or video_entry.name.startswith(DELETING_DIR_PREFIX):
                continue
            parent_name = video_entry.name
            seen_parents.add(parent_name)
            folder_results = self._scan_source_clips(
                parent_name,
                video_entry.path,
                call_meta_cache,
                seen_keys,
                new_entries,
            )
            if folder_results is not None:
                results.extend(folder_results)

        with self._index_lock:
            if self._cache_epoch == start_epoch:
                self._ready_clip_cache.update(new_entries)
                stale_clip_keys = [k for k in self._ready_clip_cache if k not in seen_keys]
                for key in stale_clip_keys:
                    self._ready_clip_cache.pop(key, None)
                stale_parent_keys = [p for p in self._parent_meta_cache if p not in seen_parents]
                for parent in stale_parent_keys:
                    self._parent_meta_cache.pop(parent, None)

        results.sort(key=lambda x: x["mtime"], reverse=True)
        return results

    def list_ready_clips(
        self,
        active_clip_ids: Optional[Set[str]] = None
    ) -> List[Dict[str, Any]]:
        """List all ready clips, filtering out clips currently being processed."""
        clips = self.list_all_clips()
        if not active_clip_ids:
            return clips
        return [c for c in clips if c.get("clip_id") not in active_clip_ids]

    def delete_clip(self, folder_name: str, clip_id: str) -> bool:
        """Delete a specific clip folder securely."""
        clip_dir = self.resolve_clip_dir(folder_name, clip_id)
        if os.path.exists(clip_dir) and os.path.isdir(clip_dir):
            removed = safe_rmtree_dir(clip_dir, on_before_delete=self._on_before_delete)
            if not removed:
                return False
            # Clean up parent folder if empty
            parent_dir = os.path.dirname(clip_dir)
            if os.path.exists(parent_dir) and os.path.isdir(parent_dir):
                if not os.listdir(parent_dir):
                    try:
                        os.rmdir(parent_dir)
                    except OSError:
                        pass
            self._invalidate_clip_specs_cache(folder_name, clip_id)
            self.invalidate_ready_clips_cache(folder_name, clip_id)
            self._prune_manifest_dir_refs(clip_dir)
            return True
        return False

    def delete_clip_with_job(
        self,
        folder_name: str,
        clip_id: str,
        job_store: Any = None,
        exclude_job_id: Optional[str] = None,
    ) -> bool:
        """Delete a specific clip folder and clean up any associated JobStore session."""
        success = self.delete_clip(folder_name, clip_id)
        if success and job_store is not None:
            hash_input = f"{folder_name}_{clip_id}"
            derived_job_id = hashlib.md5(hash_input.encode('utf-8')).hexdigest()[:8]
            if derived_job_id != exclude_job_id:
                job_store.delete_job(derived_job_id)
        return success

    def delete_batch(self, clips: List[Dict[str, str]], job_store: Any = None) -> List[Dict[str, Any]]:
        """Batch delete multiple clips."""
        results = []
        for c in clips:
            f_name = c.get("folder_name", "")
            c_id = c.get("clip_id", "")
            if f_name and c_id:
                try:
                    deleted = self.delete_clip_with_job(f_name, c_id, job_store=job_store)
                    results.append({"folder_name": f_name, "clip_id": c_id, "success": deleted})
                except PermissionError:
                    results.append(
                        {
                            "folder_name": f_name,
                            "clip_id": c_id,
                            "success": False,
                            "error": "Clip file is currently in use by another process. Close any active preview or player and try again.",
                        }
                    )
                except Exception as e:
                    results.append({"folder_name": f_name, "clip_id": c_id, "success": False, "error": str(e)})
        return results

    def delete_source_clips(self, folder_name: str, job_store: Any = None) -> int:
        """Delete all clips under a source folder securely and clean up associated JobStore sessions."""
        if not folder_name or "/" in folder_name or "\\" in folder_name or "\0" in folder_name:
            raise ValueError(f"Path traversal detected: {folder_name}")
        if folder_name.strip() in {".", ".."} or ".." in folder_name or os.path.isabs(folder_name):
            raise ValueError(f"Path traversal detected: {folder_name}")

        base_clips = os.path.abspath(self.clips_dir)
        source_clips_dir = os.path.abspath(os.path.join(base_clips, folder_name))
        if os.path.commonpath([base_clips, source_clips_dir]) != base_clips:
            raise ValueError(f"Path traversal detected: {folder_name}")

        deleted_count = 0
        if os.path.exists(source_clips_dir) and os.path.isdir(source_clips_dir):
            if job_store is not None:
                job_store.cancel_source_jobs(
                    folder_name,
                    reason="Clip deleted by user.",
                    active_only=True,
                )

            clip_dirs = [
                d
                for d in os.listdir(source_clips_dir)
                if not d.startswith(DELETING_DIR_PREFIX)
                and os.path.isdir(os.path.join(source_clips_dir, d))
            ]
            deleted_count = len(clip_dirs) or 1
            safe_rmtree_dir(source_clips_dir, on_before_delete=self._on_before_delete)

        self._invalidate_clip_specs_cache(folder_name)
        if deleted_count > 0:
            self.invalidate_ready_clips_cache(folder_name)
            self._prune_manifest_dir_refs(source_clips_dir)

        return deleted_count

    # ── Global Default Style Settings ───────────────────────────────

    def get_default_style_settings(self) -> Dict[str, Any]:
        """Retrieves global default style settings, stripping retired legacy keys."""
        default_style_path = os.path.join(self.output_dir, "default_style_settings.json")
        if os.path.exists(default_style_path):
            try:
                with open(default_style_path, "r", encoding="utf-8") as f:
                    data = json.load(f)
                if isinstance(data, dict):
                    cleaned = self._sanitize_default_style_settings(data)
                    if "volume" in data or "facecamBox" in data:
                        try:
                            self._atomic_write_json(default_style_path, cleaned)
                        except Exception:
                            pass
                    return cleaned
            except Exception:
                pass
        return dict(CANONICAL_DEFAULT_STYLE_SETTINGS)

    def save_default_style_settings(self, settings: Dict[str, Any]) -> bool:
        """Atomically saves global default style settings, stripping source-specific facecamBox."""
        default_style_path = os.path.join(self.output_dir, "default_style_settings.json")
        try:
            if isinstance(settings, dict):
                clean_settings = self._sanitize_default_style_settings(settings)
            else:
                clean_settings = settings
            self._atomic_write_json(default_style_path, clean_settings)
            return True
        except Exception:
            return False

    def get_default_cover_style(self) -> Dict[str, Any]:
        """Retrieves global default cover style settings."""
        default_cover_path = os.path.join(self.output_dir, "default_cover_style.json")
        if os.path.exists(default_cover_path):
            try:
                with open(default_cover_path, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    if isinstance(data, dict):
                        return data
            except Exception:
                pass
        default_thumb_path = os.path.join(self.output_dir, "default_thumbnail_style.json")
        if os.path.exists(default_thumb_path):
            try:
                with open(default_thumb_path, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    if isinstance(data, dict):
                        return data
            except Exception:
                pass
        return dict(CANONICAL_DEFAULT_COVER_CONFIG)

    def save_default_cover_style(self, style: Dict[str, Any]) -> bool:
        """Atomically saves global default cover style settings."""
        default_cover_path = os.path.join(self.output_dir, "default_cover_style.json")
        try:
            self._atomic_write_json(default_cover_path, style)
            return True
        except Exception:
            return False

    @staticmethod
    def _extract_asset_refs_from_text(raw: str) -> FrozenSet[Tuple[MediaKind, str]]:
        return frozenset(
            (cast(MediaKind, match.group(1)), match.group(2))
            for match in _LIBRARY_ASSET_REF_RE.finditer(raw)
        )

    @classmethod
    def _extract_asset_refs_from_obj(cls, obj: Any) -> FrozenSet[Tuple[MediaKind, str]]:
        refs: Set[Tuple[MediaKind, str]] = set()
        stack: List[Any] = [obj]
        while stack:
            node = stack.pop()
            if isinstance(node, dict):
                stack.extend(node.values())
            elif isinstance(node, list):
                stack.extend(node)
            elif isinstance(node, str) and "_library/" in node:
                for match in _LIBRARY_ASSET_REF_RE.finditer(node):
                    refs.add((cast(MediaKind, match.group(1)), match.group(2)))
        return frozenset(refs)

    @classmethod
    def _read_manifest_asset_refs(
        cls, manifest_path: str
    ) -> Optional[Tuple[Tuple[int, int], FrozenSet[Tuple[MediaKind, str]]]]:
        try:
            with open(manifest_path, "r", encoding="utf-8") as f:
                st = os.fstat(f.fileno())
                raw = f.read()
            return (st.st_mtime_ns, st.st_size), cls._extract_asset_refs_from_text(raw)
        except OSError:
            return None

    def _detach_manifest_refs_locked(self, manifest_path: str) -> None:
        old = self._manifest_refs.pop(manifest_path, None)
        if old is None:
            return
        for old_ref in old[1]:
            paths = self._asset_to_manifests.get(old_ref)
            if paths is not None:
                paths.discard(manifest_path)
                if not paths:
                    del self._asset_to_manifests[old_ref]

    def _set_manifest_refs_locked(
        self,
        manifest_path: str,
        sig: Tuple[int, int],
        refs: FrozenSet[Tuple[MediaKind, str]],
    ) -> None:
        self._detach_manifest_refs_locked(manifest_path)
        self._manifest_refs[manifest_path] = (sig, refs)
        for ref in refs:
            self._asset_to_manifests.setdefault(ref, set()).add(manifest_path)

    def _check_or_refresh_manifest(
        self,
        manifest_path: str,
        sig: Tuple[int, int],
        target: Tuple[MediaKind, str],
    ) -> bool:
        with self._ref_lock:
            cached = self._manifest_refs.get(manifest_path)
            if cached is not None and cached[0] == sig:
                return target in cached[1]

        parsed = self._read_manifest_asset_refs(manifest_path)
        with self._ref_lock:
            if parsed is None:
                self._detach_manifest_refs_locked(manifest_path)
                return False
            file_sig, refs = parsed
            self._set_manifest_refs_locked(manifest_path, file_sig, refs)
            return target in refs

    def _record_manifest_refs_from_obj(self, manifest_path: str, data: Any) -> None:
        abs_path = os.path.abspath(manifest_path)
        try:
            st = os.stat(abs_path)
            sig = (st.st_mtime_ns, st.st_size)
        except OSError:
            with self._ref_lock:
                self._detach_manifest_refs_locked(abs_path)
            return
        refs = self._extract_asset_refs_from_obj(data)
        with self._ref_lock:
            self._set_manifest_refs_locked(abs_path, sig, refs)

    def _prune_manifest_dir_refs(self, dir_path: str) -> None:
        prefix = os.path.abspath(dir_path)
        with self._ref_lock:
            victims = [
                p for p in self._manifest_refs
                if os.path.commonpath([prefix, p]) == prefix
            ]
            for victim in victims:
                self._detach_manifest_refs_locked(victim)

    def is_library_asset_referenced(self, kind: MediaKind, filename: str, url: str = "") -> bool:
        """
        Checks whether any saved clip session manifest references a workspace library asset,
        using an O(1) warm positive fast path and stat-validated negative reconciliation.
        """
        del url  # Match AssetReferencePredicate(kind, filename, url) signature
        if not self.clips_dir or not os.path.isdir(self.clips_dir) or not filename:
            return False

        target: Tuple[MediaKind, str] = (kind, filename)

        with self._ref_lock:
            candidate_paths = list(self._asset_to_manifests.get(target, ()))

        for mpath in candidate_paths:
            try:
                st = os.stat(mpath)
                sig = (st.st_mtime_ns, st.st_size)
            except OSError:
                with self._ref_lock:
                    self._detach_manifest_refs_locked(mpath)
                continue

            if self._check_or_refresh_manifest(mpath, sig, target):
                return True

        base_clips = os.path.abspath(self.clips_dir)
        seen_paths: Set[str] = set()
        found = False

        def _walk_clips(dir_path: str) -> bool:
            nonlocal found
            try:
                with os.scandir(dir_path) as it:
                    entries = list(it)
            except OSError:
                return False

            for entry in entries:
                if entry.is_dir(follow_symlinks=False):
                    if _walk_clips(entry.path):
                        return True
                elif entry.name in ("timeline.json", "history.json"):
                    mpath = os.path.abspath(entry.path)
                    seen_paths.add(mpath)
                    try:
                        st = entry.stat(follow_symlinks=False)
                        sig = (st.st_mtime_ns, st.st_size)
                    except OSError:
                        continue

                    if self._check_or_refresh_manifest(mpath, sig, target):
                        found = True
                        return True
            return False

        completed_full_scan = not _walk_clips(base_clips)
        if found:
            return True

        if completed_full_scan:
            with self._ref_lock:
                stale_paths = [p for p in self._manifest_refs if p not in seen_paths]
                for p in stale_paths:
                    self._detach_manifest_refs_locked(p)
                return bool(self._asset_to_manifests.get(target))

        return False



