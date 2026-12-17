import copy
import inspect
import math
import os
import re
import threading
import time
from abc import ABC, abstractmethod
from collections import OrderedDict
from contextlib import contextmanager
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple, TypeVar

from core.youtube_errors import (
    YouTubeDownloadCancelledError,
    classify_youtube_download_exception,
    is_youtube_403_error,
    is_youtube_format_unavailable_error,
)


def _format_spec_for_quality(quality: str) -> str:
    """Return a yt-dlp format selector for 360p previews or 1080p source videos."""
    if quality == "360p":
        return (
            "18/bestvideo[height<=360]+bestaudio/best[height<=360][vcodec!=?none]"
            "/worst[height<=720][vcodec!=?none][acodec!=?none]"
            "/worstvideo+bestaudio/worst[vcodec!=?none][acodec!=?none]/best[vcodec!=?none]"
        )
    return (
        "bestvideo[height=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=1080]+bestaudio"
        "/bestvideo[width<=1080][height<=1920]+bestaudio/bestvideo[height<=1080]+bestaudio"
        "/bestvideo+bestaudio/best[vcodec!=?none]"
    )


def _should_retry_cookieless(exc: Exception) -> bool:
    """Return True when retrying without cookies.txt can recover from stale cookies."""
    return is_youtube_403_error(exc) or is_youtube_format_unavailable_error(exc)


CookieToken = Optional[Tuple[str, int, int]]
CacheKey = Tuple[str, CookieToken]
_CacheValueT = TypeVar("_CacheValueT")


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

    def validate_download_format(self, url: str, quality: str = "360p") -> Optional[dict]:
        """Validate that a downloadable video format exists for the requested quality."""
        return None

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

    def _store_cached_ie_result(self, key: CacheKey, ie_result: Dict[str, Any]) -> None:
        """Cache a deep copy of raw yt-dlp extraction data because process_ie_result mutates dicts in place."""
        snapshot = copy.deepcopy(ie_result)
        now = self._clock()
        with self._info_cache_lock:
            self._extract_error_cache.pop(key, None)
            self._put_bounded_lru(self._info_cache, key, (now, snapshot))

    def _cache_ie_result_for_url(
        self,
        url: str,
        cookiefile: Optional[str],
        ie_result: Dict[str, Any],
    ) -> None:
        primary_key = self._cache_key(url, cookiefile)
        self._store_cached_ie_result(primary_key, ie_result)
        resolved_id = ie_result.get("id")
        if isinstance(resolved_id, str) and resolved_id and resolved_id != primary_key[0]:
            self._store_cached_ie_result((resolved_id, primary_key[1]), ie_result)

    def _get_cached_ie_result(self, url: str, cookiefile: Optional[str]) -> Optional[Dict[str, Any]]:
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
            return copy.deepcopy(raw_ie)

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

    def get_video_info_fast(self, url: str) -> dict:
        """Get video title, ID, channel, and duration without downloading, caching raw extraction for download reuse."""
        _, cookiefile = self._resolve_cookie_pair(url)
        cached_ie = self._get_cached_ie_result(url, cookiefile)
        if cached_ie is not None:
            return self._format_video_info(url, cached_ie)

        ydl_opts = {
            'quiet': True,
            'no_warnings': True,
            'noplaylist': True,
            'cookiefile': cookiefile,
        }
        opts: Any = ydl_opts
        with _open_youtube_dl(opts) as ydl:
            ydl_any: Any = ydl
            try:
                raw_info: Any = ydl_any.extract_info(url, download=False, process=False)
                if not isinstance(raw_info, dict):
                    self._record_extract_error(url, cookiefile, RuntimeError("No video formats found!"))
                    return self._empty_video_info(url)

                if raw_info.get("_type") in (None, "video"):
                    info: Dict[str, Any] = raw_info
                    formats = raw_info.get("formats")
                    if isinstance(formats, list) and len(formats) > 0:
                        self._cache_ie_result_for_url(url, cookiefile, info)
                    else:
                        self._record_extract_error(url, cookiefile, RuntimeError("No video formats found!"))
                else:
                    resolved = ydl_any.process_ie_result(raw_info, download=False)
                    info = resolved if isinstance(resolved, dict) else {}

                return self._format_video_info(url, info)
            except Exception as e:
                print(f"[youtube-client] Info Extraction Error: {e}")
                self._record_extract_error(url, cookiefile, e)
                return self._empty_video_info(url)

    @staticmethod
    def _validation_ydl_opts(format_spec: str, cookiefile: Optional[str]) -> Dict[str, Any]:
        return {
            'quiet': True,
            'no_warnings': True,
            'noplaylist': True,
            'format': format_spec,
            'cookiefile': cookiefile,
        }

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
        opts: Any = self._validation_ydl_opts(format_spec, cookiefile)
        with _open_youtube_dl(opts) as ydl:
            return self._resolve_raw_info(ydl, ie_result)

    def _extract_and_validate_format(
        self,
        url: str,
        *,
        format_spec: str,
        cookiefile: Optional[str],
    ) -> Dict[str, Any]:
        opts: Any = self._validation_ydl_opts(format_spec, cookiefile)
        with _open_youtube_dl(opts) as ydl:
            ydl_any: Any = ydl
            raw_info: Any = ydl_any.extract_info(url, download=False, process=False)
            if not isinstance(raw_info, dict):
                raise RuntimeError("No video formats found!")

            is_single_video = raw_info.get("_type") in (None, "video")
            if is_single_video:
                formats = raw_info.get("formats")
                if not isinstance(formats, list) or len(formats) == 0:
                    raise RuntimeError("No video formats found!")

            resolved = self._resolve_raw_info(ydl_any, raw_info)
            if is_single_video:
                self._cache_ie_result_for_url(url, cookiefile, raw_info)
            return resolved

    def validate_download_format(self, url: str, quality: str = "360p") -> Optional[dict]:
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
        cached_ie = self._get_cached_ie_result(url, active_cookiefile)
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


class MockYouTubeClient(AbstractYouTubeClient):
    def __init__(self, mock_info: Optional[dict] = None, mock_transcript: Optional[list] = None):
        self.mock_info = mock_info or {"title": "Mock Video", "id": "mock_id_123", "channel": "Mock Channel"}
        self.mock_transcript = mock_transcript or []
        self.downloaded_urls = []
        self.downloaded_dirs = []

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
