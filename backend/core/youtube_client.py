import copy
import inspect
import math
import os
import re
import threading
import time
import uuid
from abc import ABC, abstractmethod
from collections import OrderedDict
from contextlib import contextmanager
from typing import Any, Callable, Dict, Iterator, List, NamedTuple, Optional, Tuple, TypeVar
from urllib.parse import parse_qs, urlparse

from core.discovery_signals import normalize_chapters, normalize_heatmap
from core.storyboard_extractor import parse_positive_float, parse_positive_int
from core.youtube_errors import (
    YouTubeDownloadCancelledError,
    classify_youtube_download_exception,
    is_youtube_403_error,
    is_youtube_format_unavailable_error,
)


def _format_spec_for_quality(quality: str) -> str:
    """Return a yt-dlp format selector for 360p, 720p thumbnail, or 1080p stream/clip sources."""
    if quality == "360p":
        return (
            "18/bestvideo[height<=360]+bestaudio/best[height<=360][vcodec!=?none]"
            "/worst[height<=720][vcodec!=?none][acodec!=?none]"
            "/worstvideo+bestaudio/worst[vcodec!=?none][acodec!=?none]/best[vcodec!=?none]"
        )
    if quality == "720p_thumbnail":
        return (
            "bestvideo[height<=720][vcodec^=avc1][ext=mp4][protocol^=http][protocol!=http_dash_segments]"
            "/bestvideo[height<=720][ext=mp4][protocol^=http][protocol!=http_dash_segments]"
            "/bestvideo[width<=720][height<=1280][protocol^=http][protocol!=http_dash_segments]"
            "/bestvideo[height<=720][protocol^=http][protocol!=http_dash_segments]"
            "/best[height<=720][vcodec!=?none][protocol^=http][protocol!=http_dash_segments]"
            "/bestvideo[protocol^=http][protocol!=http_dash_segments]"
            "/best[vcodec!=?none]"
        )
    if quality == "1080p_stream":
        return (
            "bestvideo[height<=1080][vcodec^=avc1][ext=mp4][protocol^=http][protocol!=http_dash_segments]"
            "+bestaudio[acodec^=mp4a][protocol^=http][protocol!=http_dash_segments]"
            "/bestvideo[height<=1080][ext=mp4][protocol^=http][protocol!=http_dash_segments]"
            "+bestaudio[ext=m4a][protocol^=http][protocol!=http_dash_segments]"
            "/bestvideo[width<=1080][height<=1920][protocol^=http][protocol!=http_dash_segments]"
            "+bestaudio[protocol^=http][protocol!=http_dash_segments]"
            "/bestvideo[height<=1080][protocol^=http][protocol!=http_dash_segments]"
            "+bestaudio[protocol^=http][protocol!=http_dash_segments]"
            "/best[height<=1080][vcodec!=?none][acodec!=?none][protocol^=http][protocol!=http_dash_segments]"
            "/bestvideo+bestaudio/best[vcodec!=?none]"
        )
    return (
        "bestvideo[height=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=1080]+bestaudio"
        "/bestvideo[width<=1080][height<=1920]+bestaudio/bestvideo[height<=1080]+bestaudio"
        "/bestvideo+bestaudio/best[vcodec!=?none]"
    )


def _format_spec_for_low_bitrate_audio(max_abr_kbps: int = 64) -> str:
    """Return a yt-dlp selector restricted strictly to audio-only streams at or below max_abr_kbps."""
    cap = max(16, int(max_abr_kbps))
    return f"bestaudio[abr<={cap}][vcodec=none]/worstaudio[vcodec=none]"


def _should_retry_cookieless(exc: Exception) -> bool:
    """Return True when retrying without cookies.txt can recover from stale cookies."""
    return is_youtube_403_error(exc) or is_youtube_format_unavailable_error(exc)


CookieToken = Optional[Tuple[str, int, int]]
CacheKey = Tuple[str, CookieToken]
_CacheValueT = TypeVar("_CacheValueT")
_PRUNED_RAW_INFO_FIELDS: Tuple[str, ...] = (
    "automatic_captions",
    "subtitles",
    "comments",
)


class _RefCountedLock:
    __slots__ = ("lock", "waiters")

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.waiters = 0


class _RawExtractionResult(NamedTuple):
    info: Dict[str, Any]
    is_single_video: bool


def _disable_cookie_save(ydl: Any) -> Any:
    """Prevent yt-dlp from rewriting cookies.txt on close so cached cookie tokens stay valid."""
    if callable(getattr(type(ydl), "save_cookies", None)):
        ydl.save_cookies = lambda: None
    return ydl


def _create_youtube_dl(opts: Any) -> Any:
    import yt_dlp

    return _disable_cookie_save(yt_dlp.YoutubeDL(opts))


@contextmanager
def _open_youtube_dl(opts: Any) -> Iterator[Any]:
    with _create_youtube_dl(opts) as ydl:
        yield _disable_cookie_save(ydl)


def _raise_download_cancelled() -> None:
    from yt_dlp.utils import DownloadCancelled

    raise DownloadCancelled("Download cancelled")


def _is_download_cancelled_exc(exc: Exception) -> bool:
    if isinstance(exc, YouTubeDownloadCancelledError):
        return True
    if type(exc).__name__ == "DownloadCancelled":
        return True
    try:
        from yt_dlp.utils import DownloadCancelled

        return isinstance(exc, DownloadCancelled)
    except Exception:
        return False


def _finite_non_negative_float(value: Any) -> Optional[float]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    parsed = float(value)
    if not math.isfinite(parsed) or parsed < 0.0:
        return None
    return parsed


def _callback_accepts_detail(callback: Any) -> bool:
    """Return True only when callback explicitly declares >= 2 positional parameters."""
    if callback is None:
        return False
    try:
        sig = inspect.signature(callback)
    except (TypeError, ValueError):
        return False
    positional = [
        p
        for p in sig.parameters.values()
        if p.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
    ]
    return len(positional) >= 2

class AbstractYouTubeClient(ABC):
    @abstractmethod
    def extract_video_id(self, url: str) -> Optional[str]:
        """Extract YouTube video ID from URL."""
        pass

    @abstractmethod
    def get_video_info_fast(self, url: str) -> dict:
        """Get video title, ID, channel, and duration without downloading."""
        pass

    def validate_download_format(self, url: str, quality: str = "1080p") -> Optional[dict]:
        """Validate that a downloadable video format exists for the requested quality."""
        return None

    def get_video_metadata(self, url: str) -> dict:
        """Return extended video metadata (dimensions, fps, thumbnail, storyboards)."""
        info = self.get_video_info_fast(url)
        return {
            **info,
            "width": 0,
            "height": 0,
            "fps": 30.0,
            "thumbnail": None,
            "storyboards": [],
            "heatmap": [],
            "chapters": [],
        }

    @abstractmethod
    def fetch_transcript(self, video_id: str) -> list:
        """Fetch transcript and segment into snappy word-level structure."""
        pass

    @abstractmethod
    def download_video(
        self,
        url: str,
        target_dir: str,
        quality: str = "1080p",
        progress_callback = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> None:
        """Download video at the requested quality (1080p or 360p) into target directory."""
        pass

    def resolve_preview_streams(self, url: str, *, force_refresh: bool = False) -> dict:
        """Resolve direct up-to-1080p preview video/audio stream URLs."""
        vid = self.extract_video_id(url) or "mock_id"
        return {
            "video_id": vid,
            "video": {
                "url": f"https://mock.invalid/preview_{vid}.mp4",
                "format_id": "137",
                "headers": {},
                "mime_type": "video/mp4",
                "width": 1920,
                "height": 1080,
                "filesize": None,
            },
            "audio": {
                "url": f"https://mock.invalid/preview_{vid}.m4a",
                "format_id": "140",
                "headers": {},
                "mime_type": "audio/mp4",
                "filesize": None,
            },
            "muxed": False,
            "duration": None,
            "expires_at": 0.0,
        }

    def resolve_clip_streams(
        self,
        url: str,
        *,
        quality: str = "1080p",
        force_refresh: bool = False,
    ) -> dict:
        """Resolve direct high-resolution stream URLs for on-demand clip fetching."""
        vid = self.extract_video_id(url) or "mock_id"
        return {
            "video_id": vid,
            "video": {
                "url": f"https://mock.invalid/clip_{vid}_{quality}.mp4",
                "format_id": "137",
                "headers": {},
                "mime_type": "video/mp4",
                "width": 1920,
                "height": 1080,
                "filesize": None,
            },
            "audio": {
                "url": f"https://mock.invalid/clip_{vid}.m4a",
                "format_id": "140",
                "headers": {},
                "mime_type": "audio/mp4",
                "filesize": None,
            },
            "muxed": False,
            "duration": None,
            "expires_at": 0.0,
        }

    def resolve_thumbnail_stream(self, url: str, *, force_refresh: bool = False) -> dict:
        """Resolve a 720p video-only HTTP stream URL for keyframe thumbnail extraction."""
        vid = self.extract_video_id(url) or "mock_id"
        return {
            "video_id": vid,
            "video": {
                "url": f"https://mock.invalid/thumb_720p_{vid}.mp4",
                "format_id": "136",
                "headers": {},
                "mime_type": "video/mp4",
                "width": 1280,
                "height": 720,
                "filesize": None,
            },
            "audio": None,
            "muxed": False,
            "duration": None,
            "expires_at": 0.0,
        }

    def download_clip_segment(
        self,
        url: str,
        output_path: str,
        start_time: float,
        end_time: float,
        *,
        quality: str = "1080p",
        progress_callback = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> str:
        """Download a bounded [start_time, end_time] clip segment via yt-dlp range fallback."""
        raise NotImplementedError("download_clip_segment is not implemented")

    def download_low_bitrate_audio(
        self,
        url: str,
        target_dir: str,
        *,
        max_abr_kbps: int = 64,
        progress_callback = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> Optional[dict]:
        """Download a temporary low-bitrate audio-only stream for Gaming discovery."""
        return None


class YouTubeClient(AbstractYouTubeClient):
    def __init__(
        self,
        cookie_path: Optional[str] = None,
        info_cache_ttl_seconds: float = 600.0,
        info_cache_max_entries: int = 32,
        clock: Optional[Callable[[], float]] = None,
    ):
        self.cookie_path = cookie_path
        self._info_cache_ttl = max(0.0, float(info_cache_ttl_seconds))
        self._extract_error_ttl = min(self._info_cache_ttl, 30.0)
        self._info_cache_max_entries = max(1, int(info_cache_max_entries))
        self._clock: Callable[[], float] = clock or time.monotonic
        self._info_cache_lock = threading.Lock()
        self._info_cache: OrderedDict[CacheKey, Tuple[float, Dict[str, Any]]] = OrderedDict()
        self._cookieless_override: OrderedDict[CacheKey, float] = OrderedDict()
        self._extract_error_cache: OrderedDict[CacheKey, Tuple[float, Exception]] = OrderedDict()
        self._stream_cache: OrderedDict[Tuple[str, str, CookieToken], Dict[str, Any]] = OrderedDict()
        self._stream_locks_guard = threading.Lock()
        self._stream_locks: Dict[str, _RefCountedLock] = {}

    def _resolve_cookiefile(self) -> Optional[str]:
        return self.cookie_path if self.cookie_path and os.path.exists(self.cookie_path) else None

    @staticmethod
    def _cookie_cache_token(cookiefile: Optional[str]) -> CookieToken:
        if cookiefile is None:
            return None
        try:
            st = os.stat(cookiefile)
            return (cookiefile, st.st_mtime_ns, st.st_size)
        except OSError:
            return (cookiefile, 0, 0)

    def _cache_key(self, url: str, cookiefile: Optional[str]) -> CacheKey:
        return (self.extract_video_id(url) or url, self._cookie_cache_token(cookiefile))

    def _put_bounded_lru(
        self,
        cache: OrderedDict[CacheKey, _CacheValueT],
        key: CacheKey,
        value: _CacheValueT,
    ) -> None:
        cache[key] = value
        cache.move_to_end(key)
        while len(cache) > self._info_cache_max_entries:
            cache.popitem(last=False)

    @staticmethod
    def _parse_duration(value: Any) -> Optional[float]:
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            return None
        parsed = float(value)
        return parsed if math.isfinite(parsed) and parsed > 0.0 else None

    @staticmethod
    def _prune_raw_ie_result(ie_result: Dict[str, Any]) -> Dict[str, Any]:
        """Drop bulky unused fields and snapshot raw yt-dlp data before caching."""
        trimmed = {k: v for k, v in ie_result.items() if k not in _PRUNED_RAW_INFO_FIELDS}
        return copy.deepcopy(trimmed)

    def _cache_ie_result_for_url(
        self,
        url: str,
        cookiefile: Optional[str],
        ie_result: Dict[str, Any],
    ) -> Dict[str, Any]:
        primary_key = self._cache_key(url, cookiefile)
        snapshot = self._prune_raw_ie_result(ie_result)
        keys = [primary_key]
        resolved_id = snapshot.get("id")
        if isinstance(resolved_id, str) and resolved_id and resolved_id != primary_key[0]:
            keys.append((resolved_id, primary_key[1]))
        now = self._clock()
        with self._info_cache_lock:
            for key in keys:
                self._extract_error_cache.pop(key, None)
                self._put_bounded_lru(self._info_cache, key, (now, snapshot))
        return snapshot

    def _get_cached_ie_result(
        self,
        url: str,
        cookiefile: Optional[str],
        *,
        copy_result: bool = False,
    ) -> Optional[Dict[str, Any]]:
        key = self._cache_key(url, cookiefile)
        with self._info_cache_lock:
            cached = self._info_cache.get(key)
            if cached is None:
                return None
            stored_at, raw_ie = cached
            if (self._clock() - stored_at) > self._info_cache_ttl:
                self._info_cache.pop(key, None)
                return None
            self._info_cache.move_to_end(key)
            return copy.deepcopy(raw_ie) if copy_result else raw_ie

    def _evict_cached_ie_result(self, url: str, cookiefile: Optional[str]) -> None:
        key = self._cache_key(url, cookiefile)
        with self._info_cache_lock:
            removed = self._info_cache.pop(key, None)
            if removed is None:
                return
            resolved_id = removed[1].get("id")
            if isinstance(resolved_id, str) and resolved_id:
                stale_keys = [
                    k for k, (_, payload) in self._info_cache.items()
                    if k[1] == key[1] and (k[0] == resolved_id or payload.get("id") == resolved_id)
                ]
                for stale_key in stale_keys:
                    self._info_cache.pop(stale_key, None)

    def _has_cookieless_override(self, url: str, cookiefile: Optional[str]) -> bool:
        if cookiefile is None:
            return False
        key = self._cache_key(url, cookiefile)
        with self._info_cache_lock:
            stored_at = self._cookieless_override.get(key)
            if stored_at is None:
                return False
            if (self._clock() - stored_at) > self._info_cache_ttl:
                self._cookieless_override.pop(key, None)
                return False
            self._cookieless_override.move_to_end(key)
            return True

    def _set_cookieless_override(
        self,
        url: str,
        cookiefile: Optional[str],
        resolved_id: Optional[str] = None,
    ) -> None:
        if cookiefile is None:
            return
        primary_key = self._cache_key(url, cookiefile)
        keys = [primary_key]
        if isinstance(resolved_id, str) and resolved_id and resolved_id != primary_key[0]:
            keys.append((resolved_id, primary_key[1]))
        now = self._clock()
        with self._info_cache_lock:
            for key in keys:
                self._put_bounded_lru(self._cookieless_override, key, now)

    def _resolve_cookie_pair(self, url: str) -> Tuple[Optional[str], Optional[str]]:
        """Return (configured_cookiefile, active_cookiefile) after applying any cookieless override."""
        configured = self._resolve_cookiefile()
        if configured is not None and self._has_cookieless_override(url, configured):
            return (configured, None)
        return (configured, configured)

    def _record_extract_error(self, url: str, cookiefile: Optional[str], exc: Exception) -> None:
        key = self._cache_key(url, cookiefile)
        now = self._clock()
        with self._info_cache_lock:
            self._put_bounded_lru(self._extract_error_cache, key, (now, exc))

    def _pop_extract_error(self, url: str, cookiefile: Optional[str]) -> Optional[Exception]:
        key = self._cache_key(url, cookiefile)
        with self._info_cache_lock:
            entry = self._extract_error_cache.pop(key, None)
            if entry is None:
                return None
            stored_at, exc = entry
            if (self._clock() - stored_at) > self._extract_error_ttl:
                return None
            return exc

    def _empty_video_info(self, url: str) -> dict:
        return {
            "title": "Unknown",
            "id": self.extract_video_id(url),
            "channel": "Unknown Channel",
            "duration": None,
        }

    def extract_video_id(self, url: str) -> Optional[str]:
        """Extract YouTube video ID from URL."""
        patterns = [
            r'(?:v=|/v/|youtu\.be/)([a-zA-Z0-9_-]{11})',
            r'(?:embed/)([a-zA-Z0-9_-]{11})',
            r'(?:shorts/)([a-zA-Z0-9_-]{11})',
        ]
        for p in patterns:
            m = re.search(p, url)
            if m:
                return m.group(1)
        return None

    def _format_video_info(self, url: str, info: Dict[str, Any]) -> dict:
        channel = info.get("channel") or info.get("uploader") or "Unknown Channel"
        return {
            "title": info.get("title", "Unknown"),
            "id": info.get("id") or self.extract_video_id(url),
            "channel": channel,
            "duration": self._parse_duration(info.get("duration")),
        }

    _positive_int = staticmethod(parse_positive_int)
    _positive_float = staticmethod(parse_positive_float)

    @classmethod
    def _extract_storyboards(cls, info: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Parse and rank YouTube storyboard sprite sheets highest-resolution first."""
        formats = info.get("formats")
        if not isinstance(formats, list):
            return []
        boards: List[Dict[str, Any]] = []
        for fmt in formats:
            if not isinstance(fmt, dict):
                continue
            ext = str(fmt.get("ext") or "").lower()
            note = str(fmt.get("format_note") or "").lower()
            fid = str(fmt.get("format_id") or "").lower()
            is_sb = ext == "mhtml" or "storyboard" in note or fid.startswith("sb")
            if not is_sb:
                continue
            rows = cls._positive_int(fmt.get("rows"))
            columns = cls._positive_int(fmt.get("columns"))
            raw_fragments = fmt.get("fragments")
            if rows is None or columns is None or not isinstance(raw_fragments, list):
                continue
            fragments = []
            for frag in raw_fragments:
                if not isinstance(frag, dict):
                    continue
                frag_url = frag.get("url")
                if not isinstance(frag_url, str) or not frag_url.strip():
                    continue
                frag_dur = cls._positive_float(frag.get("duration")) or 0.0
                fragments.append({"url": frag_url, "duration": frag_dur})
            if not fragments:
                continue
            width = cls._positive_int(fmt.get("width")) or 160
            height = cls._positive_int(fmt.get("height")) or 90
            boards.append({
                "format_id": str(fmt.get("format_id") or f"sb_{len(boards)}"),
                "width": width,
                "height": height,
                "rows": rows,
                "columns": columns,
                "fps": cls._positive_float(fmt.get("fps")),
                "fragments": fragments,
            })
        boards.sort(key=lambda b: (b["width"] * b["height"], len(b["fragments"])), reverse=True)
        return boards

    def _format_rich_video_metadata(self, url: str, info: Dict[str, Any]) -> dict:
        base = self._format_video_info(url, info)
        vid = base.get("id")
        best_w = self._positive_int(info.get("width")) or 0
        best_h = self._positive_int(info.get("height")) or 0
        best_fps = self._positive_float(info.get("fps")) or 0.0

        formats = info.get("formats")
        if isinstance(formats, list):
            best_area = best_w * best_h
            for fmt in formats:
                if not isinstance(fmt, dict):
                    continue
                if fmt.get("vcodec") in (None, "none"):
                    continue
                fw = self._positive_int(fmt.get("width")) or 0
                fh = self._positive_int(fmt.get("height")) or 0
                ffps = self._positive_float(fmt.get("fps")) or 0.0
                area = fw * fh
                if area > best_area or (area == best_area and ffps > best_fps):
                    best_area = area
                    best_w = fw
                    best_h = fh
                    best_fps = ffps

        thumb = info.get("thumbnail")
        if not isinstance(thumb, str) or not thumb.strip():
            thumb = None
            thumbs = info.get("thumbnails")
            if isinstance(thumbs, list):
                for item in reversed(thumbs):
                    if isinstance(item, dict) and isinstance(item.get("url"), str) and item["url"].strip():
                        thumb = item["url"]
                        break
        if thumb is None and isinstance(vid, str) and vid:
            thumb = f"https://img.youtube.com/vi/{vid}/hqdefault.jpg"

        return {
            **base,
            "width": best_w,
            "height": best_h,
            "fps": best_fps if best_fps > 0.0 else 30.0,
            "thumbnail": thumb,
            "storyboards": self._extract_storyboards(info),
            "heatmap": normalize_heatmap(info.get("heatmap")),
            "chapters": normalize_chapters(info.get("chapters")),
        }

    @staticmethod
    def _raw_extract_ydl_opts(
        cookiefile: Optional[str],
        *,
        format_spec: Optional[str] = None,
    ) -> Dict[str, Any]:
        opts: Dict[str, Any] = {
            'quiet': True,
            'no_warnings': True,
            'noplaylist': True,
            'cookiefile': cookiefile,
        }
        if format_spec is not None:
            opts['format'] = format_spec
        return opts

    def _extract_raw_info_single_flight(
        self,
        url: str,
        *,
        cookiefile: Optional[str],
        format_spec: Optional[str] = None,
        force_refresh: bool = False,
        require_formats: bool = False,
        record_empty_formats_error: bool = False,
    ) -> _RawExtractionResult:
        """Extract raw yt-dlp info once per video_id across concurrent callers."""
        if not force_refresh:
            cached_ie = self._get_cached_ie_result(url, cookiefile)
            if cached_ie is not None:
                return _RawExtractionResult(info=cached_ie, is_single_video=True)

        video_key = self.extract_video_id(url) or url
        with self._acquire_video_lock(video_key):
            if force_refresh:
                self._evict_cached_ie_result(url, cookiefile)
                self._pop_extract_error(url, cookiefile)
            else:
                cached_ie = self._get_cached_ie_result(url, cookiefile)
                if cached_ie is not None:
                    return _RawExtractionResult(info=cached_ie, is_single_video=True)

            opts: Any = self._raw_extract_ydl_opts(cookiefile, format_spec=format_spec)
            with _open_youtube_dl(opts) as ydl:
                ydl_any: Any = ydl
                raw_info: Any = ydl_any.extract_info(url, download=False, process=False)
                if not isinstance(raw_info, dict):
                    raise RuntimeError("No video formats found!")
                if raw_info.get("_type") in (None, "video"):
                    formats = raw_info.get("formats")
                    if isinstance(formats, list) and len(formats) > 0:
                        snapshot = self._cache_ie_result_for_url(url, cookiefile, raw_info)
                        return _RawExtractionResult(info=snapshot, is_single_video=True)
                    if require_formats:
                        raise RuntimeError("No video formats found!")
                    if record_empty_formats_error:
                        self._record_extract_error(url, cookiefile, RuntimeError("No video formats found!"))
                    return _RawExtractionResult(info=raw_info, is_single_video=True)
                resolved = ydl_any.process_ie_result(raw_info, download=False)
                return _RawExtractionResult(
                    info=resolved if isinstance(resolved, dict) else {},
                    is_single_video=False,
                )

    def _extract_raw_info_dict(self, url: str, *, allow_cookieless_retry: bool = True) -> Dict[str, Any]:
        """Extract or reuse cached raw yt-dlp info dictionary with optional cookieless fallback."""
        configured_cookiefile, active_cookiefile = self._resolve_cookie_pair(url)
        last_err: Optional[Exception] = None
        try:
            return self._extract_raw_info_single_flight(url, cookiefile=active_cookiefile).info
        except Exception as exc:
            last_err = exc

        if (
            allow_cookieless_retry
            and active_cookiefile is not None
            and last_err is not None
            and _should_retry_cookieless(last_err)
        ):
            self._evict_cached_ie_result(url, None)
            self._pop_extract_error(url, None)
            try:
                raw_retry = self._extract_raw_info_single_flight(
                    url,
                    cookiefile=None,
                    force_refresh=True,
                ).info
                resolved_id = raw_retry.get("id")
                self._set_cookieless_override(
                    url,
                    configured_cookiefile,
                    resolved_id=resolved_id if isinstance(resolved_id, str) else None,
                )
                return raw_retry
            except Exception as retry_err:
                last_err = retry_err

        assert last_err is not None
        raise classify_youtube_download_exception(
            last_err,
            used_cookies=(configured_cookiefile is not None),
        ) from last_err

    def get_video_metadata(self, url: str) -> dict:
        """Return extended video metadata (dimensions, fps, thumbnail, and storyboard sheets)."""
        try:
            raw_info = self._extract_raw_info_dict(url)
            return self._format_rich_video_metadata(url, raw_info)
        except Exception as e:
            print(f"[youtube-client] Metadata Extraction Error: {e}")
            return self._format_rich_video_metadata(url, self._empty_video_info(url))

    @contextmanager
    def _acquire_video_lock(self, video_key: str) -> Iterator[None]:
        with self._stream_locks_guard:
            entry = self._stream_locks.get(video_key)
            if entry is None:
                entry = _RefCountedLock()
                self._stream_locks[video_key] = entry
            entry.waiters += 1
        try:
            with entry.lock:
                yield
        finally:
            with self._stream_locks_guard:
                entry.waiters -= 1
                if entry.waiters <= 0 and self._stream_locks.get(video_key) is entry:
                    self._stream_locks.pop(video_key, None)

    @staticmethod
    def _is_direct_http_format(fmt: Dict[str, Any]) -> bool:
        url = fmt.get("url")
        if not isinstance(url, str) or not url.startswith(("http://", "https://")):
            return False
        ext = str(fmt.get("ext") or "").lower()
        if ext == "mhtml":
            return False
        protocol = str(fmt.get("protocol") or "").lower()
        if protocol in ("m3u8", "m3u8_native", "http_dash_segments"):
            return False
        if ".m3u8" in url.lower().split("?", 1)[0]:
            return False
        return True

    @staticmethod
    def _clean_headers(raw_headers: Any) -> Dict[str, str]:
        if not isinstance(raw_headers, dict):
            return {}
        return {
            str(k): str(v)
            for k, v in raw_headers.items()
            if isinstance(k, str) and v is not None and k.lower() not in ("host", "content-length", "range")
        }

    @staticmethod
    def _exact_filesize(fmt: Dict[str, Any]) -> Optional[int]:
        raw = fmt.get("filesize")
        if isinstance(raw, int) and not isinstance(raw, bool) and raw > 0:
            return raw
        return None

    @staticmethod
    def _video_mime(fmt: Dict[str, Any]) -> str:
        ext = str(fmt.get("ext") or "").lower()
        vcodec = str(fmt.get("vcodec") or "").lower()
        if ext == "webm" or vcodec.startswith(("vp9", "vp09", "vp8", "av01")):
            return "video/webm"
        return "video/mp4"

    @staticmethod
    def _audio_mime(fmt: Dict[str, Any]) -> str:
        ext = str(fmt.get("ext") or "").lower()
        acodec = str(fmt.get("acodec") or "").lower()
        if ext == "webm" or "opus" in acodec or "vorbis" in acodec:
            return "audio/webm"
        return "audio/mp4"

    def _compute_stream_expiry(self, *stream_urls: Optional[str]) -> float:
        clock_now = self._clock()
        wall_now = time.time()
        min_ttl: Optional[float] = None
        for stream_url in stream_urls:
            if not stream_url:
                continue
            try:
                qs = parse_qs(urlparse(stream_url).query)
                exp_values = qs.get("expire")
                if exp_values:
                    exp_epoch = float(exp_values[0])
                    ttl = max(60.0, min(1800.0, (exp_epoch - wall_now) - 120.0))
                    min_ttl = ttl if min_ttl is None else min(min_ttl, ttl)
            except Exception:
                continue
        if min_ttl is None:
            fallback_ttl = min(max(60.0, self._info_cache_ttl or 600.0), 600.0)
            return clock_now + fallback_ttl
        return clock_now + min_ttl

    @classmethod
    def _collect_direct_formats(cls, resolved: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Gather unique direct-HTTP format entries, prioritizing yt-dlp's resolved selection."""
        candidates: List[Dict[str, Any]] = []
        seen: set[Tuple[Optional[str], str]] = set()

        def _add(fmt: Any) -> None:
            if not isinstance(fmt, dict) or not cls._is_direct_http_format(fmt):
                return
            key = (str(fmt.get("format_id") or ""), str(fmt["url"]))
            if key in seen:
                return
            seen.add(key)
            candidates.append(fmt)

        req_fmts = resolved.get("requested_formats")
        if isinstance(req_fmts, list):
            for fmt in req_fmts:
                _add(fmt)

        if isinstance(resolved.get("url"), str) and (
            resolved.get("vcodec") not in (None, "none") or resolved.get("acodec") not in (None, "none")
        ):
            _add(resolved)

        raw_fmts = resolved.get("formats")
        if isinstance(raw_fmts, list):
            for fmt in raw_fmts:
                _add(fmt)

        return candidates

    def _select_stream_bundle(
        self,
        resolved: Dict[str, Any],
        *,
        max_height: int,
        url: str,
        video_only: bool = False,
    ) -> Dict[str, Any]:
        """Select optimal DASH video+audio pair (with portrait & muxed fallbacks)."""
        candidates = self._collect_direct_formats(resolved)
        default_headers = self._clean_headers(resolved.get("http_headers"))

        def _short_edge(fmt: Dict[str, Any]) -> Optional[int]:
            w = self._positive_int(fmt.get("width"))
            h = self._positive_int(fmt.get("height"))
            if w is not None and h is not None:
                return min(w, h)
            return h or w

        def _is_video_only(fmt: Dict[str, Any]) -> bool:
            return fmt.get("vcodec") not in (None, "none") and fmt.get("acodec") in (None, "none")

        def _is_audio_only(fmt: Dict[str, Any]) -> bool:
            return fmt.get("acodec") not in (None, "none") and fmt.get("vcodec") in (None, "none")

        def _is_muxed(fmt: Dict[str, Any]) -> bool:
            return fmt.get("vcodec") not in (None, "none") and fmt.get("acodec") not in (None, "none")

        def _video_rank(fmt: Dict[str, Any]) -> Tuple[Any, ...]:
            short = _short_edge(fmt) or 0
            ext = str(fmt.get("ext") or "").lower()
            vcodec = str(fmt.get("vcodec") or "").lower()
            is_h264_mp4 = ext == "mp4" and (vcodec.startswith("avc1") or "avc" in vcodec)
            is_mp4 = ext == "mp4"
            is_vp9_webm = ext == "webm" and vcodec.startswith(("vp9", "vp09"))
            is_av1 = vcodec.startswith("av01")
            bitrate = float(fmt.get("tbr") or fmt.get("vbr") or 0.0)
            return (
                1 if short == max_height else 0,
                short,
                1 if is_h264_mp4 else 0,
                1 if is_mp4 else 0,
                1 if is_vp9_webm else 0,
                0 if is_av1 else 1,
                bitrate,
            )

        def _audio_rank(fmt: Dict[str, Any]) -> Tuple[Any, ...]:
            ext = str(fmt.get("ext") or "").lower()
            acodec = str(fmt.get("acodec") or "").lower()
            is_m4a_aac = ext in ("m4a", "mp4") and ("mp4a" in acodec or acodec == "aac" or ext == "m4a")
            is_webm_opus = ext == "webm" and "opus" in acodec
            bitrate = float(fmt.get("abr") or fmt.get("tbr") or 0.0)
            return (1 if is_m4a_aac else 0, 1 if is_webm_opus else 0, bitrate)

        dash_videos_capped = [
            f for f in candidates
            if _is_video_only(f) and ((_short_edge(f) or 0) <= max_height)
        ]
        all_dash_videos = [f for f in candidates if _is_video_only(f)]
        dash_videos = dash_videos_capped or all_dash_videos
        muxed_videos_capped = [
            f for f in candidates
            if _is_muxed(f) and ((_short_edge(f) or 0) <= max_height)
        ]
        muxed_videos = muxed_videos_capped or [f for f in candidates if _is_muxed(f)]

        dash_audios = [f for f in candidates if _is_audio_only(f)]
        video_id = str(resolved.get("id") or self.extract_video_id(url) or "")
        duration = self._parse_duration(resolved.get("duration"))

        def _format_id(fmt: Dict[str, Any]) -> Optional[str]:
            raw = fmt.get("format_id")
            if raw is None:
                return None
            cleaned = str(raw).strip()
            return cleaned or None

        def _video_track(fmt: Dict[str, Any]) -> Dict[str, Any]:
            return {
                "url": str(fmt["url"]),
                "format_id": _format_id(fmt),
                "headers": {**default_headers, **self._clean_headers(fmt.get("http_headers"))},
                "mime_type": self._video_mime(fmt),
                "width": self._positive_int(fmt.get("width")),
                "height": self._positive_int(fmt.get("height")),
                "filesize": self._exact_filesize(fmt),
            }

        if video_only:
            chosen: Optional[Dict[str, Any]] = None
            is_muxed_choice = False
            if dash_videos_capped:
                chosen = max(dash_videos_capped, key=_video_rank)
            elif muxed_videos_capped:
                chosen = max(muxed_videos_capped, key=_video_rank)
                is_muxed_choice = True
            elif all_dash_videos:
                chosen = max(all_dash_videos, key=_video_rank)
            elif muxed_videos:
                chosen = max(muxed_videos, key=_video_rank)
                is_muxed_choice = True

            if chosen is not None:
                return {
                    "video_id": video_id,
                    "video": _video_track(chosen),
                    "audio": None,
                    "muxed": is_muxed_choice,
                    "duration": duration,
                    "expires_at": self._compute_stream_expiry(chosen["url"]),
                }
            raise RuntimeError("Requested format is not available")

        if dash_videos and dash_audios:
            best_v = max(dash_videos, key=_video_rank)
            best_a = max(dash_audios, key=_audio_rank)
            a_headers = {**default_headers, **self._clean_headers(best_a.get("http_headers"))}
            return {
                "video_id": video_id,
                "video": _video_track(best_v),
                "audio": {
                    "url": str(best_a["url"]),
                    "format_id": _format_id(best_a),
                    "headers": a_headers,
                    "mime_type": self._audio_mime(best_a),
                    "filesize": self._exact_filesize(best_a),
                },
                "muxed": False,
                "duration": duration,
                "expires_at": self._compute_stream_expiry(best_v["url"], best_a["url"]),
            }

        if muxed_videos:
            best_m = max(muxed_videos, key=_video_rank)
            return {
                "video_id": video_id,
                "video": _video_track(best_m),
                "audio": None,
                "muxed": True,
                "duration": duration,
                "expires_at": self._compute_stream_expiry(best_m["url"]),
            }

        raise RuntimeError("Requested format is not available")

    def _get_cached_stream(self, stream_key: Tuple[str, str, CookieToken]) -> Optional[Dict[str, Any]]:
        with self._info_cache_lock:
            cached_stream = self._stream_cache.get(stream_key)
            if cached_stream is None:
                return None
            if self._clock() < float(cached_stream.get("expires_at") or 0.0):
                self._stream_cache.move_to_end(stream_key)
                return copy.deepcopy(cached_stream)
            self._stream_cache.pop(stream_key, None)
            return None

    def _resolve_streams_for_profile(
        self,
        url: str,
        *,
        profile: str,
        format_spec: str,
        max_height: int,
        video_only: bool = False,
        force_refresh: bool = False,
    ) -> dict:
        video_id = self.extract_video_id(url) or url
        if not force_refresh:
            _, fast_cookiefile = self._resolve_cookie_pair(url)
            fast_stream_key = (video_id, profile, self._cookie_cache_token(fast_cookiefile))
            cached_stream = self._get_cached_stream(fast_stream_key)
            if cached_stream is not None:
                return cached_stream

        with self._acquire_video_lock(video_id):
            configured_cookiefile, active_cookiefile = self._resolve_cookie_pair(url)
            cookie_token = self._cookie_cache_token(active_cookiefile)
            stream_key = (video_id, profile, cookie_token)

            if force_refresh:
                with self._info_cache_lock:
                    self._stream_cache.pop(stream_key, None)
                self._evict_cached_ie_result(url, active_cookiefile)
                self._pop_extract_error(url, active_cookiefile)
            else:
                cached_stream = self._get_cached_stream(stream_key)
                if cached_stream is not None:
                    return cached_stream

            last_err: Optional[Exception] = None
            resolved: Optional[Dict[str, Any]] = None
            cached_ie = None if force_refresh else self._get_cached_ie_result(url, active_cookiefile)
            if cached_ie is not None:
                try:
                    resolved = self._validate_cached_ie_result(
                        cached_ie,
                        format_spec=format_spec,
                        cookiefile=active_cookiefile,
                    )
                except Exception as cache_err:
                    self._evict_cached_ie_result(url, active_cookiefile)
                    last_err = cache_err

            if resolved is None:
                try:
                    resolved = self._extract_and_validate_format(
                        url,
                        format_spec=format_spec,
                        cookiefile=active_cookiefile,
                        force_refresh=force_refresh,
                    )
                except Exception as primary_err:
                    last_err = primary_err

            if resolved is not None:
                try:
                    bundle = self._select_stream_bundle(
                        resolved,
                        max_height=max_height,
                        url=url,
                        video_only=video_only,
                    )
                    resolved_cookie_token = self._cookie_cache_token(active_cookiefile)
                    final_key = (bundle.get("video_id") or video_id, profile, resolved_cookie_token)
                    cached_bundle = copy.deepcopy(bundle)
                    with self._info_cache_lock:
                        self._stream_cache[stream_key] = cached_bundle
                        if final_key != stream_key:
                            self._stream_cache[final_key] = cached_bundle
                        self._stream_cache.move_to_end(final_key)
                        while len(self._stream_cache) > self._info_cache_max_entries:
                            self._stream_cache.popitem(last=False)
                    return bundle
                except Exception as select_err:
                    last_err = select_err

            if active_cookiefile is not None and last_err is not None and _should_retry_cookieless(last_err):
                self._evict_cached_ie_result(url, None)
                self._pop_extract_error(url, None)
                try:
                    resolved_no_cookies = self._extract_and_validate_format(
                        url,
                        format_spec=format_spec,
                        cookiefile=None,
                        force_refresh=True,
                    )
                    bundle = self._select_stream_bundle(
                        resolved_no_cookies,
                        max_height=max_height,
                        url=url,
                        video_only=video_only,
                    )
                    resolved_id = resolved_no_cookies.get("id")
                    self._set_cookieless_override(
                        url,
                        configured_cookiefile,
                        resolved_id=resolved_id if isinstance(resolved_id, str) else None,
                    )
                    cookieless_key = (bundle.get("video_id") or video_id, profile, None)
                    with self._info_cache_lock:
                        self._stream_cache[cookieless_key] = copy.deepcopy(bundle)
                        self._stream_cache.move_to_end(cookieless_key)
                        while len(self._stream_cache) > self._info_cache_max_entries:
                            self._stream_cache.popitem(last=False)
                    return bundle
                except Exception as fallback_err:
                    last_err = fallback_err

            assert last_err is not None
            raise classify_youtube_download_exception(
                last_err,
                used_cookies=(configured_cookiefile is not None),
            ) from last_err

    def resolve_preview_streams(self, url: str, *, force_refresh: bool = False) -> dict:
        """Resolve up-to-1080p direct stream URLs shared with on-demand clip creation."""
        return self._resolve_streams_for_profile(
            url,
            profile="1080p_stream",
            format_spec=_format_spec_for_quality("1080p_stream"),
            max_height=1080,
            force_refresh=force_refresh,
        )

    def resolve_clip_streams(
        self,
        url: str,
        *,
        quality: str = "1080p",
        force_refresh: bool = False,
    ) -> dict:
        """Resolve direct stream URLs for bounded clip segment fetching (shares 1080p preview profile)."""
        del quality  # Shared 1080p profile per ADR-0046
        return self._resolve_streams_for_profile(
            url,
            profile="1080p_stream",
            format_spec=_format_spec_for_quality("1080p_stream"),
            max_height=1080,
            force_refresh=force_refresh,
        )

    def resolve_thumbnail_stream(self, url: str, *, force_refresh: bool = False) -> dict:
        """Resolve a 720p video-only stream URL for keyframe thumbnail extraction."""
        return self._resolve_streams_for_profile(
            url,
            profile="720p_thumbnail",
            format_spec=_format_spec_for_quality("720p_thumbnail"),
            max_height=720,
            video_only=True,
            force_refresh=force_refresh,
        )

    @staticmethod
    def _cleanup_stem_artifacts(target_dir: str, stem: str) -> None:
        real_dir = os.path.realpath(target_dir)
        if not stem or not os.path.isdir(real_dir):
            return
        try:
            for entry in os.scandir(real_dir):
                if not entry.name.startswith(stem) or entry.is_symlink():
                    continue
                candidate = os.path.realpath(entry.path)
                if os.path.commonpath([real_dir, candidate]) != real_dir:
                    continue
                if entry.is_file(follow_symlinks=False):
                    try:
                        os.remove(candidate)
                    except OSError:
                        pass
        except OSError:
            pass

    @staticmethod
    def _locate_downloaded_audio(
        ydl_any: Any,
        info: Any,
        target_dir: str,
        stem: str,
    ) -> Tuple[str, Optional[str], str, Optional[float]]:
        real_dir = os.path.realpath(target_dir)

        def _safe_existing(candidate: Any) -> Optional[str]:
            if not isinstance(candidate, str) or not candidate:
                return None
            if os.path.islink(candidate):
                return None
            real_cand = os.path.realpath(candidate)
            if os.path.commonpath([real_dir, real_cand]) != real_dir:
                return None
            if not os.path.isfile(real_cand):
                return None
            return real_cand

        meta: Dict[str, Any] = info if isinstance(info, dict) else {}
        req_dl = meta.get("requested_downloads")
        dl_entry: Dict[str, Any] = (
            req_dl[0]
            if isinstance(req_dl, list) and req_dl and isinstance(req_dl[0], dict)
            else {}
        )
        found = _safe_existing(dl_entry.get("filepath")) or _safe_existing(meta.get("filepath"))
        if found is None and hasattr(ydl_any, "prepare_filename") and isinstance(info, dict):
            try:
                found = _safe_existing(ydl_any.prepare_filename(info))
            except Exception:
                found = None
        if found is None and os.path.isdir(real_dir):
            for entry in os.scandir(real_dir):
                if not entry.name.startswith(stem) or entry.name.endswith((".part", ".tmp")):
                    continue
                found = _safe_existing(entry.path)
                if found is not None:
                    break
        if found is None:
            raise RuntimeError("Low-bitrate audio download did not produce a file.")

        ext = str(
            dl_entry.get("ext")
            or meta.get("ext")
            or os.path.splitext(found)[1].lstrip(".")
            or "m4a"
        ).strip().lower()
        raw_fmt = dl_entry.get("format_id") or meta.get("format_id")
        format_id = str(raw_fmt).strip() if raw_fmt is not None and str(raw_fmt).strip() else None
        abr = _finite_non_negative_float(
            dl_entry.get("abr")
            or meta.get("abr")
            or dl_entry.get("tbr")
            or meta.get("tbr")
        )
        return found, format_id, ext, abr

    def download_low_bitrate_audio(
        self,
        url: str,
        target_dir: str,
        *,
        max_abr_kbps: int = 64,
        progress_callback = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> Optional[dict]:
        """Download a temporary audio-only stream (<= max_abr_kbps) with no video or remuxer."""
        if cancel_event is not None and cancel_event.is_set():
            raise YouTubeDownloadCancelledError("YouTube download cancelled.")

        os.makedirs(target_dir, exist_ok=True)
        stem = f"analysis_audio_{uuid.uuid4().hex[:10]}"
        format_spec = _format_spec_for_low_bitrate_audio(max_abr_kbps)
        configured_cookiefile, active_cookiefile = self._resolve_cookie_pair(url)
        cached_ie = self._get_cached_ie_result(url, active_cookiefile, copy_result=True)

        def _audio_opts(cookiefile: Optional[str]) -> Dict[str, Any]:
            opts, _ = self._build_download_opts(
                format_spec=format_spec,
                target_dir=target_dir,
                filename_prefix=stem,
                cookiefile=cookiefile,
                progress_callback=progress_callback,
                cancel_event=cancel_event,
            )
            opts.pop("merge_output_format", None)
            opts.pop("postprocessors", None)
            return opts

        def _finalize(ydl_any: Any, info: Any) -> dict:
            file_path, format_id, ext, abr = self._locate_downloaded_audio(
                ydl_any, info, target_dir, stem
            )
            if abr is not None and abr > float(max_abr_kbps):
                print(
                    f"[youtube-client] WARNING: No <={int(max_abr_kbps)} kbps audio-only stream available "
                    f"for {url}; fell back to format {format_id or 'unknown'} ({abr:.1f} kbps)."
                )
            return {
                "file_path": file_path,
                "format_id": format_id or "low_audio",
                "ext": ext,
                "abr": abr,
                "filesize": os.path.getsize(file_path),
            }

        last_err: Optional[Exception] = None
        opts: Any = _audio_opts(active_cookiefile)
        with _open_youtube_dl(opts) as ydl:
            ydl_any: Any = ydl
            if cached_ie is not None:
                try:
                    info = ydl_any.process_ie_result(cached_ie, download=True)
                    return _finalize(ydl_any, info)
                except Exception as cache_err:
                    self._cleanup_stem_artifacts(target_dir, stem)
                    if (cancel_event is not None and cancel_event.is_set()) or _is_download_cancelled_exc(cache_err):
                        raise YouTubeDownloadCancelledError("YouTube download cancelled.") from cache_err
                    self._evict_cached_ie_result(url, active_cookiefile)

            if cancel_event is not None and cancel_event.is_set():
                raise YouTubeDownloadCancelledError("YouTube download cancelled.")

            try:
                info = ydl_any.extract_info(url, download=True)
                return _finalize(ydl_any, info)
            except Exception as primary_err:
                self._cleanup_stem_artifacts(target_dir, stem)
                if (cancel_event is not None and cancel_event.is_set()) or _is_download_cancelled_exc(primary_err):
                    raise YouTubeDownloadCancelledError("YouTube download cancelled.") from primary_err
                last_err = primary_err

        if active_cookiefile is not None and last_err is not None and _should_retry_cookieless(last_err):
            if cancel_event is not None and cancel_event.is_set():
                raise YouTubeDownloadCancelledError("YouTube download cancelled.")
            self._evict_cached_ie_result(url, None)
            with _open_youtube_dl(_audio_opts(None)) as ydl_retry:
                ydl_retry_any: Any = ydl_retry
                try:
                    info = ydl_retry_any.extract_info(url, download=True)
                    res = _finalize(ydl_retry_any, info)
                    self._set_cookieless_override(url, configured_cookiefile)
                    return res
                except Exception as fallback_err:
                    self._cleanup_stem_artifacts(target_dir, stem)
                    if (cancel_event is not None and cancel_event.is_set()) or _is_download_cancelled_exc(fallback_err):
                        raise YouTubeDownloadCancelledError("YouTube download cancelled.") from fallback_err
                    last_err = fallback_err

        assert last_err is not None
        raise classify_youtube_download_exception(
            last_err,
            used_cookies=(configured_cookiefile is not None),
        ) from last_err

    def get_video_info_fast(self, url: str) -> dict:
        """Get video title, ID, channel, and duration without downloading, caching raw extraction for download reuse."""
        _, cookiefile = self._resolve_cookie_pair(url)
        try:
            info = self._extract_raw_info_single_flight(
                url,
                cookiefile=cookiefile,
                record_empty_formats_error=True,
            ).info
            return self._format_video_info(url, info)
        except Exception as e:
            print(f"[youtube-client] Info Extraction Error: {e}")
            self._record_extract_error(url, cookiefile, e)
            return self._empty_video_info(url)

    @staticmethod
    def _resolve_raw_info(ydl: Any, raw_info: Dict[str, Any]) -> Dict[str, Any]:
        resolved = ydl.process_ie_result(copy.deepcopy(raw_info), download=False)
        return resolved if isinstance(resolved, dict) else raw_info

    def _validate_cached_ie_result(
        self,
        ie_result: Dict[str, Any],
        *,
        format_spec: str,
        cookiefile: Optional[str],
    ) -> Dict[str, Any]:
        opts: Any = self._raw_extract_ydl_opts(cookiefile, format_spec=format_spec)
        with _open_youtube_dl(opts) as ydl:
            return self._resolve_raw_info(ydl, ie_result)

    def _extract_and_validate_format(
        self,
        url: str,
        *,
        format_spec: str,
        cookiefile: Optional[str],
        force_refresh: bool = False,
    ) -> Dict[str, Any]:
        video_key = self.extract_video_id(url) or url
        with self._acquire_video_lock(video_key):
            extraction = self._extract_raw_info_single_flight(
                url,
                cookiefile=cookiefile,
                format_spec=format_spec,
                force_refresh=force_refresh,
                require_formats=True,
            )
            if not extraction.is_single_video:
                return extraction.info
            try:
                return self._validate_cached_ie_result(
                    extraction.info,
                    format_spec=format_spec,
                    cookiefile=cookiefile,
                )
            except Exception:
                self._evict_cached_ie_result(url, cookiefile)
                raise

    def validate_download_format(self, url: str, quality: str = "1080p") -> Optional[dict]:
        """Validate that a downloadable video format exists before starting parallel work."""
        configured_cookiefile, active_cookiefile = self._resolve_cookie_pair(url)
        format_spec = _format_spec_for_quality(quality)

        last_err: Optional[Exception] = None
        cached_ie = self._get_cached_ie_result(url, active_cookiefile)
        if cached_ie is not None:
            try:
                resolved = self._validate_cached_ie_result(
                    cached_ie,
                    format_spec=format_spec,
                    cookiefile=active_cookiefile,
                )
                return self._format_video_info(url, resolved)
            except Exception as cache_err:
                self._evict_cached_ie_result(url, active_cookiefile)
                last_err = cache_err
        else:
            cached_err = self._pop_extract_error(url, active_cookiefile)
            if cached_err is not None:
                last_err = cached_err
            else:
                try:
                    resolved = self._extract_and_validate_format(
                        url,
                        format_spec=format_spec,
                        cookiefile=active_cookiefile,
                    )
                    return self._format_video_info(url, resolved)
                except Exception as primary_err:
                    last_err = primary_err

        if active_cookiefile is not None and last_err is not None and _should_retry_cookieless(last_err):
            print(
                f"[youtube-client] Format check failed with cookies.txt ({quality}); retrying once without cookies."
            )
            self._evict_cached_ie_result(url, None)
            self._pop_extract_error(url, None)
            try:
                resolved = self._extract_and_validate_format(
                    url,
                    format_spec=format_spec,
                    cookiefile=None,
                    force_refresh=True,
                )
                resolved_id = resolved.get("id")
                self._set_cookieless_override(
                    url,
                    configured_cookiefile,
                    resolved_id=resolved_id if isinstance(resolved_id, str) else None,
                )
                print(
                    f"[youtube-client] WARNING: Format check succeeded without cookies ({quality}) after an error "
                    "with cookies.txt. Your cookies.txt file may be stale or expired (file left untouched on disk)."
                )
                return self._format_video_info(url, resolved)
            except Exception as fallback_err:
                last_err = fallback_err

        assert last_err is not None
        raise classify_youtube_download_exception(
            last_err,
            used_cookies=(configured_cookiefile is not None),
        ) from last_err

    def fetch_transcript(self, video_id: str) -> list:
        """Fetch transcript and segment into snappy word-level structure."""
        try:
            from youtube_transcript_api import YouTubeTranscriptApi
            ytt = YouTubeTranscriptApi()
            transcript_list = ytt.list(video_id)
            
            try:
                # Try to find Indonesian specific first
                transcript = transcript_list.find_transcript(['id'])
            except:
                try:
                    # Fallback to English
                    transcript = transcript_list.find_transcript(['en', 'en-US'])
                except:
                    # Final fallback: first available
                    transcript = next(iter(transcript_list))
            
            segments = transcript.fetch()

            raw_captions = []
            for s in segments:
                if isinstance(s, dict):
                    text = s.get("text", "").replace("\n", " ").strip()
                    start = float(s.get("start", 0.0) or 0.0)
                    duration = max(0.0, float(s.get("duration", 0.0) or 0.0))
                else:
                    text = getattr(s, "text", "").replace("\n", " ").strip()
                    start = float(getattr(s, "start", 0.0) or 0.0)
                    duration = max(0.0, float(getattr(s, "duration", 0.0) or 0.0))

                words = text.split()
                if not words:
                    continue
                raw_captions.append((start, duration, words))

            word_level = []
            cursor = 0.0
            for idx, (raw_start, raw_dur, words) in enumerate(raw_captions):
                eff_start = max(cursor, raw_start)
                raw_end = max(eff_start, raw_start + raw_dur)
                if idx + 1 < len(raw_captions):
                    next_start = raw_captions[idx + 1][0]
                    eff_end = min(raw_end, next_start) if next_start >= eff_start else eff_start
                else:
                    eff_end = raw_end

                word_dur = (eff_end - eff_start) / len(words)
                for i, w in enumerate(words):
                    word_level.append({
                        "start": eff_start + (i * word_dur),
                        "duration": word_dur,
                        "text": w,
                    })
                cursor = eff_end

            print(f"[youtube-client] Successfully word-split '{transcript.language}' transcript ({len(word_level)} words)")
            return word_level
        except Exception as e:
            print(f"[youtube-client] Transcript error: {e}")
            return []

    def _build_download_opts(
        self,
        *,
        format_spec: str,
        target_dir: str,
        filename_prefix: str,
        cookiefile: Optional[str],
        progress_callback: Any,
        cancel_event: Optional[threading.Event],
    ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        ydl_opts: Dict[str, Any] = {
            'format': format_spec,
            'merge_output_format': 'mp4',
            'postprocessors': [{'key': 'FFmpegVideoRemuxer', 'preferedformat': 'mp4'}],
            'outtmpl': os.path.join(target_dir, f"{filename_prefix}.%(ext)s"),
            'cookiefile': cookiefile,
            'quiet': False,
            'noplaylist': True,
        }
        # yt-dlp downloads video and audio as separate streams for bestvideo+bestaudio
        # formats, firing progress_hooks independently for each. Track stream transitions
        # to report a single smooth 0→99% to the caller (100% is set on completion).
        stream_state: Dict[str, Any] = {'current_file': None, 'stream_index': 0}

        if progress_callback is not None or cancel_event is not None:
            accepts_detail = _callback_accepts_detail(progress_callback)

            def hook(d):
                if cancel_event is not None and cancel_event.is_set():
                    _raise_download_cancelled()
                if progress_callback is None:
                    return

                status = d.get('status')
                if status not in ('downloading', 'finished'):
                    return

                filename = d.get('filename', '')

                # Detect stream transitions (e.g. video → audio)
                if filename != stream_state['current_file']:
                    if stream_state['current_file'] is not None:
                        stream_state['stream_index'] += 1
                    stream_state['current_file'] = filename

                idx = stream_state['stream_index']
                total = d.get('total_bytes') or d.get('total_bytes_estimate')
                downloaded = d.get('downloaded_bytes', 0)
                speed_val = _finite_non_negative_float(d.get('speed'))
                eta_val = _finite_non_negative_float(d.get('eta'))

                if status == 'finished':
                    overall = 90.0 if idx == 0 else 99.0
                    eta_val = 0.0
                else:
                    fragment_index = d.get('fragment_index')
                    fragment_count = d.get('fragment_count')

                    stream_percent: Optional[float] = None
                    if total and total > 0:
                        stream_percent = (downloaded / total) * 100.0
                    elif fragment_index is not None and fragment_count and fragment_count > 0:
                        stream_percent = (float(fragment_index) / float(fragment_count)) * 100.0

                    if stream_percent is None:
                        return

                    clamped_percent = max(0.0, min(stream_percent, 100.0))
                    if idx == 0:
                        # First stream (video): maps to 0–90%
                        overall = clamped_percent * 0.9
                    else:
                        # Subsequent streams (audio): maps to 90–99%
                        overall = 90.0 + (clamped_percent * 0.09)

                    if eta_val is None and speed_val and speed_val > 0.0 and total and total > downloaded:
                        eta_val = (float(total) - float(downloaded)) / speed_val

                reported_percent = min(overall, 99.0)
                try:
                    if accepts_detail:
                        detail = {
                            "status": status,
                            "eta_seconds": round(eta_val, 1) if eta_val is not None else None,
                            "speed_bytes_per_sec": speed_val,
                            "downloaded_bytes": downloaded if isinstance(downloaded, (int, float)) else None,
                            "total_bytes": total if isinstance(total, (int, float)) else None,
                        }
                        progress_callback(reported_percent, detail)
                    else:
                        progress_callback(reported_percent)
                except Exception as pe:
                    print(f"[youtube-client] Progress callback error: {pe}")

            ydl_opts['progress_hooks'] = [hook]

        return ydl_opts, stream_state

    def download_video(
        self,
        url: str,
        target_dir: str,
        quality: str = "1080p",
        progress_callback = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> None:
        """Download video at requested quality (1080p or 360p) with optional progress reporting."""
        if cancel_event is not None and cancel_event.is_set():
            raise YouTubeDownloadCancelledError("YouTube download cancelled.")

        filename_prefix = "preview" if quality == "360p" else "full"
        format_spec = _format_spec_for_quality(quality)

        configured_cookiefile, active_cookiefile = self._resolve_cookie_pair(url)
        cached_ie = self._get_cached_ie_result(url, active_cookiefile, copy_result=True)
        ydl_opts, stream_state = self._build_download_opts(
            format_spec=format_spec,
            target_dir=target_dir,
            filename_prefix=filename_prefix,
            cookiefile=active_cookiefile,
            progress_callback=progress_callback,
            cancel_event=cancel_event,
        )

        last_err: Optional[Exception] = None
        opts: Any = ydl_opts
        with _open_youtube_dl(opts) as ydl:
            ydl_any: Any = ydl
            if cached_ie is not None:
                try:
                    ydl_any.process_ie_result(cached_ie, download=True)
                    return
                except Exception as cache_err:
                    if (cancel_event is not None and cancel_event.is_set()) or _is_download_cancelled_exc(cache_err):
                        raise YouTubeDownloadCancelledError("YouTube download cancelled.") from cache_err
                    print(f"[youtube-client] Cached extraction replay failed, re-extracting: {cache_err}")
                    self._evict_cached_ie_result(url, active_cookiefile)
                    stream_state['current_file'] = None
                    stream_state['stream_index'] = 0

            if cancel_event is not None and cancel_event.is_set():
                raise YouTubeDownloadCancelledError("YouTube download cancelled.")

            try:
                ydl_any.download([url])
                return
            except Exception as primary_err:
                if (cancel_event is not None and cancel_event.is_set()) or _is_download_cancelled_exc(primary_err):
                    raise YouTubeDownloadCancelledError("YouTube download cancelled.") from primary_err
                last_err = primary_err

        if active_cookiefile is not None and last_err is not None and _should_retry_cookieless(last_err):
            if cancel_event is not None and cancel_event.is_set():
                raise YouTubeDownloadCancelledError("YouTube download cancelled.")
            print(
                f"[youtube-client] Download error encountered with cookies.txt ({quality}); retrying once without cookies."
            )
            self._evict_cached_ie_result(url, None)
            cookieless_opts, _ = self._build_download_opts(
                format_spec=format_spec,
                target_dir=target_dir,
                filename_prefix=filename_prefix,
                cookiefile=None,
                progress_callback=progress_callback,
                cancel_event=cancel_event,
            )
            with _open_youtube_dl(cookieless_opts) as ydl_no_cookies:
                ydl_no_cookies_any: Any = ydl_no_cookies
                try:
                    ydl_no_cookies_any.download([url])
                    self._set_cookieless_override(url, configured_cookiefile)
                    print(
                        f"[youtube-client] WARNING: Download succeeded without cookies ({quality}) after an error "
                        "with cookies.txt. Your cookies.txt file may be stale or expired (file left untouched on disk)."
                    )
                    return
                except Exception as fallback_err:
                    if (cancel_event is not None and cancel_event.is_set()) or _is_download_cancelled_exc(fallback_err):
                        raise YouTubeDownloadCancelledError("YouTube download cancelled.") from fallback_err
                    last_err = fallback_err

        assert last_err is not None
        print(f"[youtube-client] Download Error: {last_err}")
        raise classify_youtube_download_exception(
            last_err,
            used_cookies=(configured_cookiefile is not None),
        ) from last_err


    def download_clip_segment(
        self,
        url: str,
        output_path: str,
        start_time: float,
        end_time: float,
        *,
        quality: str = "1080p",
        progress_callback = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> str:
        """Download a bounded [start_time, end_time] clip segment via yt-dlp range fallback."""
        if cancel_event is not None and cancel_event.is_set():
            raise YouTubeDownloadCancelledError("YouTube download cancelled.")
        if end_time <= start_time or start_time < 0:
            raise ValueError(f"Invalid clip segment range: start={start_time}, end={end_time}")

        from yt_dlp.utils import download_range_func

        abs_out = os.path.abspath(output_path)
        target_dir = os.path.dirname(abs_out)
        stem = os.path.splitext(os.path.basename(abs_out))[0]
        os.makedirs(target_dir, exist_ok=True)
        format_spec = _format_spec_for_quality(quality)
        download_range_fn: Any = download_range_func
        range_fn = download_range_fn((), [(float(start_time), float(end_time))])

        configured_cookiefile, active_cookiefile = self._resolve_cookie_pair(url)
        ydl_opts, _ = self._build_download_opts(
            format_spec=format_spec,
            target_dir=target_dir,
            filename_prefix=stem,
            cookiefile=active_cookiefile,
            progress_callback=progress_callback,
            cancel_event=cancel_event,
        )
        ydl_opts["download_ranges"] = range_fn
        ydl_opts["force_keyframes_at_cuts"] = True

        def _cleanup_segment_artifacts() -> None:
            abs_dir = os.path.abspath(target_dir)
            if not stem or not os.path.isdir(abs_dir):
                return
            try:
                for entry in os.scandir(abs_dir):
                    if not entry.name.startswith(stem) or entry.is_symlink():
                        continue
                    candidate = os.path.abspath(entry.path)
                    if os.path.commonpath([abs_dir, candidate]) != abs_dir:
                        continue
                    if entry.is_file(follow_symlinks=False):
                        try:
                            os.remove(candidate)
                        except OSError:
                            pass
            except OSError:
                pass

        last_err: Optional[Exception] = None
        try:
            with _open_youtube_dl(ydl_opts) as ydl:
                ydl_any: Any = ydl
                ydl_any.download([url])
            if not os.path.isfile(abs_out):
                raise RuntimeError(f"Segment download did not produce expected file: {abs_out}")
            return output_path
        except Exception as primary_err:
            _cleanup_segment_artifacts()
            if (cancel_event is not None and cancel_event.is_set()) or _is_download_cancelled_exc(primary_err):
                raise YouTubeDownloadCancelledError("YouTube download cancelled.") from primary_err
            last_err = primary_err

        if active_cookiefile is not None and last_err is not None and _should_retry_cookieless(last_err):
            cookieless_opts, _ = self._build_download_opts(
                format_spec=format_spec,
                target_dir=target_dir,
                filename_prefix=stem,
                cookiefile=None,
                progress_callback=progress_callback,
                cancel_event=cancel_event,
            )
            cookieless_opts["download_ranges"] = range_fn
            cookieless_opts["force_keyframes_at_cuts"] = True
            try:
                with _open_youtube_dl(cookieless_opts) as ydl_retry:
                    ydl_retry_any: Any = ydl_retry
                    ydl_retry_any.download([url])
                if not os.path.isfile(abs_out):
                    raise RuntimeError(f"Segment download did not produce expected file: {abs_out}")
                self._set_cookieless_override(url, configured_cookiefile)
                return output_path
            except Exception as fallback_err:
                _cleanup_segment_artifacts()
                if (cancel_event is not None and cancel_event.is_set()) or _is_download_cancelled_exc(fallback_err):
                    raise YouTubeDownloadCancelledError("YouTube download cancelled.") from fallback_err
                last_err = fallback_err

        assert last_err is not None
        raise classify_youtube_download_exception(
            last_err,
            used_cookies=(configured_cookiefile is not None),
        ) from last_err


class MockYouTubeClient(AbstractYouTubeClient):
    def __init__(
        self,
        mock_info: Optional[dict] = None,
        mock_transcript: Optional[list] = None,
        mock_low_bitrate_audio_bytes: Optional[bytes] = None,
    ):
        self.mock_info = mock_info or {"title": "Mock Video", "id": "mock_id_123", "channel": "Mock Channel"}
        self.mock_transcript = mock_transcript or []
        self.mock_low_bitrate_audio_bytes = mock_low_bitrate_audio_bytes
        self.downloaded_urls = []
        self.downloaded_dirs = []
        self.downloaded_audio_urls = []

    def extract_video_id(self, url: str) -> Optional[str]:
        if "watch?v=" in url:
            return url.split("watch?v=")[-1][:11]
        elif "youtu.be/" in url:
            return url.split("youtu.be/")[-1][:11]
        return "mock_id_123"

    def get_video_info_fast(self, url: str) -> dict:
        return {
            "title": self.mock_info.get("title", "Mock Video"),
            "id": self.mock_info.get("id", self.extract_video_id(url)),
            "channel": self.mock_info.get("channel", "Mock Channel"),
            "duration": self.mock_info.get("duration"),
        }

    def get_video_metadata(self, url: str) -> dict:
        return {
            "title": self.mock_info.get("title", "Mock Video"),
            "id": self.mock_info.get("id", self.extract_video_id(url)),
            "channel": self.mock_info.get("channel", "Mock Channel"),
            "duration": self.mock_info.get("duration"),
            "width": int(self.mock_info.get("width") or 0),
            "height": int(self.mock_info.get("height") or 0),
            "fps": float(self.mock_info.get("fps") or 30.0),
            "thumbnail": self.mock_info.get("thumbnail"),
            "storyboards": list(self.mock_info.get("storyboards") or []),
            "heatmap": normalize_heatmap(self.mock_info.get("heatmap")),
            "chapters": normalize_chapters(self.mock_info.get("chapters")),
        }

    def fetch_transcript(self, video_id: str) -> list:
        return self.mock_transcript

    def download_video(
        self,
        url: str,
        target_dir: str,
        quality: str = "1080p",
        progress_callback = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> None:
        if cancel_event is not None and cancel_event.is_set():
            raise YouTubeDownloadCancelledError("YouTube download cancelled.")
        self.downloaded_urls.append(url)
        self.downloaded_dirs.append(target_dir)
        if progress_callback:
            if _callback_accepts_detail(progress_callback):
                progress_callback(50.0, {"status": "downloading", "eta_seconds": 1.0})
                progress_callback(100.0, {"status": "finished", "eta_seconds": 0.0})
            else:
                progress_callback(50.0)
                progress_callback(100.0)

    def download_clip_segment(
        self,
        url: str,
        output_path: str,
        start_time: float,
        end_time: float,
        *,
        quality: str = "1080p",
        progress_callback = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> str:
        if cancel_event is not None and cancel_event.is_set():
            raise YouTubeDownloadCancelledError("YouTube download cancelled.")
        self.downloaded_urls.append(url)
        os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
        with open(output_path, "wb") as f:
            f.write(b"mock_segment_video")
        if progress_callback:
            progress_callback(100.0)
        return output_path

    def download_low_bitrate_audio(
        self,
        url: str,
        target_dir: str,
        *,
        max_abr_kbps: int = 64,
        progress_callback = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> Optional[dict]:
        if cancel_event is not None and cancel_event.is_set():
            raise YouTubeDownloadCancelledError("YouTube download cancelled.")
        self.downloaded_audio_urls.append((url, max_abr_kbps))
        if self.mock_low_bitrate_audio_bytes is None:
            return None
        os.makedirs(target_dir, exist_ok=True)
        out_path = os.path.join(target_dir, f"analysis_audio_{uuid.uuid4().hex[:8]}.m4a")
        with open(out_path, "wb") as f:
            f.write(self.mock_low_bitrate_audio_bytes)
        if progress_callback:
            progress_callback(100.0)
        return {
            "file_path": out_path,
            "format_id": "139",
            "ext": "m4a",
            "abr": float(min(48, max_abr_kbps)),
            "filesize": len(self.mock_low_bitrate_audio_bytes),
        }
