import asyncio
import hmac
import ipaddress
import math
import re
import secrets
import threading
from contextlib import contextmanager
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from itertools import zip_longest
from typing import Any, AsyncIterator, Callable, Dict, Generator, Iterator, List, Optional, Set, Tuple, TYPE_CHECKING
from urllib.parse import urljoin, urlsplit

import httpx
from fastapi import HTTPException
from fastapi.responses import Response, StreamingResponse

from core.preview_stream_cache import (
    CacheMismatchError,
    PreviewStreamCache,
    StreamIdentity,
    compute_prefetch_ranges,
)
from core.youtube_errors import YouTubeDownloadError

if TYPE_CHECKING:
    from core.youtube_client import AbstractYouTubeClient

VIDEO_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{11}$")
OPEN_RANGE_RE = re.compile(r"^bytes=(\d+)-$", re.IGNORECASE)
CLOSED_RANGE_RE = re.compile(r"^bytes=(\d+)-(\d+)$", re.IGNORECASE)
SUFFIX_RANGE_RE = re.compile(r"^bytes=-(\d+)$", re.IGNORECASE)
CONTENT_RANGE_TOTAL_RE = re.compile(r"^bytes\s+\d+-\d+/(\d+)$", re.IGNORECASE)
SAFE_UPSTREAM_HEADERS = frozenset({
    "user-agent",
    "referer",
    "origin",
    "cookie",
    "accept-language",
})
ALLOWED_UPSTREAM_EXACT_HOSTS = frozenset({
    "googlevideo.com",
    "youtube.com",
    "ytimg.com",
})
ALLOWED_UPSTREAM_HOST_SUFFIXES = (
    ".googlevideo.com",
    ".youtube.com",
    ".ytimg.com",
)
MAX_UPSTREAM_REDIRECTS = 3
VIDEO_CHUNK_LIMIT_BYTES = 2 * 1024 * 1024
AUDIO_CHUNK_LIMIT_BYTES = 512 * 1024
DEFAULT_PREFETCH_MAX_WORKERS = 4
_STREAM_DONE = object()


class _StreamIdentityChangedError(RuntimeError):
    def __init__(self, new_spec: Dict[str, Any]) -> None:
        super().__init__("Stream format or filesize changed after URL refresh")
        self.new_spec = new_spec


class _AsyncSafeGeneratorReader:
    """Runs sync generator iteration in a worker thread without closing it mid-execution."""

    def __init__(self, iterator: Generator[bytes, None, None], cancel_event: threading.Event) -> None:
        self._it = iterator
        self._cancel_event = cancel_event
        self._lock = threading.Lock()
        self._active = False
        self._closed = False

    def next_chunk(self) -> Any:
        with self._lock:
            if self._closed or self._cancel_event.is_set():
                return _STREAM_DONE
            self._active = True
        try:
            value = next(self._it, _STREAM_DONE)
        except BaseException:
            with self._lock:
                self._active = False
                should_close = not self._closed
                self._closed = True
            if should_close:
                self._it.close()
            raise
        with self._lock:
            self._active = False
            should_close = (not self._closed) and (
                value is _STREAM_DONE or self._cancel_event.is_set()
            )
            if should_close:
                self._closed = True
        if should_close:
            self._it.close()
            return _STREAM_DONE
        return value

    def _prepare_close(self) -> bool:
        self._cancel_event.set()
        with self._lock:
            if self._closed or self._active:
                return False
            self._closed = True
        return True

    def close(self) -> None:
        if self._prepare_close():
            self._it.close()

    async def aclose(self) -> None:
        if self._prepare_close():
            await asyncio.shield(asyncio.to_thread(self._it.close))


@dataclass(frozen=True)
class _PrefetchTask:
    identity: StreamIdentity
    fetcher: Callable[[int, int], bytes]
    start: int
    end: int


@dataclass(frozen=True)
class LoopbackSession:
    video_url: str
    audio_url: Optional[str]
    all_cached: bool


def _parse_client_range(
    range_header: Optional[str],
    *,
    filesize: int,
    max_chunk_bytes: Optional[int],
) -> Tuple[int, int, int]:
    """Return (start, end, status_code) for a client HTTP Range header against exact filesize."""
    if not range_header or not range_header.strip():
        return (0, filesize - 1, 200)

    stripped = range_header.strip()
    open_match = OPEN_RANGE_RE.match(stripped)
    if open_match:
        start = int(open_match.group(1))
        if start >= filesize:
            raise HTTPException(
                status_code=416,
                detail="Requested range is outside stream bounds",
                headers={"Content-Range": f"bytes */{filesize}"},
            )
        end = (
            min(start + max_chunk_bytes - 1, filesize - 1)
            if max_chunk_bytes is not None
            else filesize - 1
        )
        return (start, end, 206)

    closed_match = CLOSED_RANGE_RE.match(stripped)
    if closed_match:
        start = int(closed_match.group(1))
        end = int(closed_match.group(2))
        if start >= filesize or end < start:
            raise HTTPException(
                status_code=416,
                detail="Requested range is outside stream bounds",
                headers={"Content-Range": f"bytes */{filesize}"},
            )
        clamped_end = min(end, filesize - 1)
        if max_chunk_bytes is not None:
            clamped_end = min(clamped_end, start + max_chunk_bytes - 1)
        return (start, clamped_end, 206)

    suffix_match = SUFFIX_RANGE_RE.match(stripped)
    if suffix_match:
        length = int(suffix_match.group(1))
        if length <= 0:
            raise HTTPException(
                status_code=416,
                detail="Requested range is outside stream bounds",
                headers={"Content-Range": f"bytes */{filesize}"},
            )
        start = max(0, filesize - length)
        return (start, filesize - 1, 206)

    return (0, filesize - 1, 200)


class StreamProxyService:
    """Proxies up-to-1080p YouTube preview streams via HTTP Range backed by PreviewStreamCache."""

    def __init__(
        self,
        youtube_client: "AbstractYouTubeClient",
        http_client: Optional[httpx.AsyncClient] = None,
        *,
        cache: Optional[PreviewStreamCache] = None,
        sync_http_client: Optional[httpx.Client] = None,
        prefetch_max_workers: int = DEFAULT_PREFETCH_MAX_WORKERS,
    ) -> None:
        self.youtube_client = youtube_client
        self.cache = cache
        self._prefetch_max_workers = max(1, int(prefetch_max_workers))
        self._owns_client = http_client is None
        self._client = http_client or httpx.AsyncClient(
            timeout=httpx.Timeout(15.0, read=30.0),
            follow_redirects=False,
            limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
        )
        self._owns_sync_client = sync_http_client is None
        self._sync_client = sync_http_client
        self._sync_client_lock = threading.Lock()

        self._prefetch_lock = threading.Lock()
        self._prefetch_events: Dict[str, threading.Event] = {}
        self._prefetch_gen: Dict[str, int] = {}

        self._loopback_lock = threading.Lock()
        self._loopback_server: Optional[ThreadingHTTPServer] = None
        self._loopback_thread: Optional[threading.Thread] = None
        self._loopback_sessions: Dict[str, Dict[str, Any]] = {}

    def _get_sync_client(self) -> httpx.Client:
        with self._sync_client_lock:
            if self._sync_client is None:
                self._sync_client = httpx.Client(
                    timeout=httpx.Timeout(15.0, read=30.0),
                    follow_redirects=False,
                    limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
                )
            return self._sync_client

    async def aclose(self) -> None:
        self.cancel_all_prefetches()
        self._shutdown_loopback_server()
        if self._owns_client and not self._client.is_closed:
            await self._client.aclose()
        with self._sync_client_lock:
            sync_client = self._sync_client
            if self._owns_sync_client:
                self._sync_client = None
        if self._owns_sync_client and sync_client is not None and not sync_client.is_closed:
            sync_client.close()

    @staticmethod
    def validate_video_id(video_id: str) -> str:
        if not isinstance(video_id, str) or not VIDEO_ID_RE.match(video_id):
            raise HTTPException(status_code=400, detail="Invalid YouTube video ID")
        return video_id

    @staticmethod
    def _build_watch_url(video_id: str) -> str:
        return f"https://www.youtube.com/watch?v={video_id}"

    @staticmethod
    def _build_identity(video_id: str, track: str, stream_spec: Dict[str, Any]) -> StreamIdentity:
        raw_fmt = stream_spec.get("format_id")
        fmt_id = str(raw_fmt).strip() if raw_fmt is not None and str(raw_fmt).strip() else None
        raw_size = stream_spec.get("filesize")
        filesize = (
            raw_size
            if isinstance(raw_size, int) and not isinstance(raw_size, bool) and raw_size > 0
            else None
        )
        return StreamIdentity(
            video_id=video_id,
            track=track,
            format_id=fmt_id,
            filesize=filesize,
        )

    def _resolve_streams_sync(self, video_id: str, *, force_refresh: bool = False) -> Dict[str, Any]:
        watch_url = self._build_watch_url(video_id)
        try:
            return self.youtube_client.resolve_preview_streams(
                watch_url,
                force_refresh=force_refresh,
            )
        except YouTubeDownloadError as exc:
            code = getattr(exc.detail, "code", "")
            status = 403 if code in ("youtube_forbidden", "youtube_auth_required") else 404 if code == "youtube_unavailable" else 502
            raise HTTPException(status_code=status, detail=str(exc)) from exc
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Failed to resolve stream URLs: {exc}") from exc

    async def _resolve_streams(self, video_id: str, *, force_refresh: bool = False) -> Dict[str, Any]:
        return await asyncio.to_thread(self._resolve_streams_sync, video_id, force_refresh=force_refresh)

    def _resolve_track_spec_sync(
        self,
        video_id: str,
        track: str,
        *,
        force_refresh: bool,
    ) -> Dict[str, Any]:
        streams = self._resolve_streams_sync(video_id, force_refresh=force_refresh)
        stream_spec = streams.get(track)
        if not isinstance(stream_spec, dict) or (track == "audio" and streams.get("muxed")):
            raise HTTPException(status_code=404, detail=f"{track.capitalize()} track not available")
        return stream_spec

    async def _resolve_track_spec(
        self,
        video_id: str,
        track: str,
        *,
        force_refresh: bool,
    ) -> Dict[str, Any]:
        return await asyncio.to_thread(
            self._resolve_track_spec_sync,
            video_id,
            track,
            force_refresh=force_refresh,
        )

    @staticmethod
    def _sanitize_upstream_headers(raw_headers: Optional[Dict[str, str]], range_header: Optional[str]) -> Dict[str, str]:
        headers: Dict[str, str] = {}
        if isinstance(raw_headers, dict):
            for key, value in raw_headers.items():
                if isinstance(key, str) and value is not None and key.lower() in SAFE_UPSTREAM_HEADERS:
                    headers[key] = str(value)
        if range_header:
            headers["Range"] = range_header
        return headers

    @staticmethod
    def _strip_cookie_on_cross_host_redirect(
        headers: Dict[str, str],
        current_url: str,
        next_url: str,
    ) -> Dict[str, str]:
        cur_host = (urlsplit(current_url).hostname or "").rstrip(".").lower()
        nxt_host = (urlsplit(next_url).hostname or "").rstrip(".").lower()
        if cur_host == nxt_host:
            return headers
        return {k: v for k, v in headers.items() if k.lower() != "cookie"}

    @staticmethod
    def _prepare_range_header(
        range_header: Optional[str],
        *,
        filesize: Optional[int],
        max_chunk_bytes: int,
    ) -> Optional[str]:
        if not range_header:
            return None
        stripped = range_header.strip()
        if not isinstance(filesize, int) or isinstance(filesize, bool) or filesize <= 0:
            return stripped
        match = OPEN_RANGE_RE.match(stripped)
        if match:
            start = int(match.group(1))
            if start >= filesize:
                raise HTTPException(
                    status_code=416,
                    detail="Requested range is outside stream bounds",
                    headers={"Content-Range": f"bytes */{filesize}"},
                )
            end = min(start + max_chunk_bytes - 1, filesize - 1)
            return f"bytes={start}-{end}"
        closed_match = CLOSED_RANGE_RE.match(stripped)
        if closed_match:
            start = int(closed_match.group(1))
            end = int(closed_match.group(2))
            if start >= filesize or end < start:
                raise HTTPException(
                    status_code=416,
                    detail="Requested range is outside stream bounds",
                    headers={"Content-Range": f"bytes */{filesize}"},
                )
            clamped_end = min(end, filesize - 1, start + max_chunk_bytes - 1)
            return f"bytes={start}-{clamped_end}"
        return stripped

    @staticmethod
    def _build_stream_info_payload(vid: str, streams: Dict[str, Any]) -> Dict[str, Any]:
        video_spec = streams.get("video") or {}
        audio_spec = streams.get("audio")
        is_muxed = bool(streams.get("muxed")) or not isinstance(audio_spec, dict)
        return {
            "video_id": vid,
            "mode": "muxed" if is_muxed else "dash",
            "video_url": f"/api/stream/{vid}/video",
            "audio_url": None if is_muxed else f"/api/stream/{vid}/audio",
            "video_mime": str(video_spec.get("mime_type") or "video/mp4"),
            "audio_mime": None if is_muxed else str((audio_spec or {}).get("mime_type") or "audio/mp4"),
            "width": video_spec.get("width"),
            "height": video_spec.get("height"),
            "duration": streams.get("duration"),
        }

    @staticmethod
    def _validate_upstream_url(url: str) -> str:
        parsed = urlsplit(url)
        if parsed.scheme.lower() != "https" or not parsed.hostname:
            raise HTTPException(status_code=502, detail="Blocked non-HTTPS or malformed stream URL")
        host = parsed.hostname.rstrip(".").lower()
        try:
            ipaddress.ip_address(host)
            raise HTTPException(status_code=502, detail="Blocked IP literal stream host")
        except ValueError:
            pass
        if not (
            host in ALLOWED_UPSTREAM_EXACT_HOSTS
            or any(host.endswith(suffix) for suffix in ALLOWED_UPSTREAM_HOST_SUFFIXES)
        ):
            raise HTTPException(status_code=502, detail="Blocked disallowed upstream stream host")
        return url

    def get_stream_info_sync(self, video_id: str) -> Dict[str, Any]:
        """Resolve up-to-1080p stream metadata synchronously for FastAPI threadpool routes."""
        vid = self.validate_video_id(video_id)
        streams = self._resolve_streams_sync(vid, force_refresh=False)
        return self._build_stream_info_payload(vid, streams)

    def delete_video_cache(self, video_id: str) -> int:
        self.cancel_prefetch(video_id)
        if self.cache is None:
            return 0
        return self.cache.delete_video(video_id)

    def prune_cache(self, *, valid_video_ids: Optional[Set[str]] = None) -> Dict[str, int]:
        if self.cache is None:
            return {"deleted_entries": 0, "deleted_bytes": 0}
        return self.cache.prune_stale_and_orphans(valid_video_ids=valid_video_ids)

    def _open_upstream_track_sync(
        self,
        *,
        stream_spec: Dict[str, Any],
        start: int,
        end: int,
    ) -> httpx.Response:
        upstream_url = str(stream_spec.get("url") or "")
        if not upstream_url:
            raise HTTPException(status_code=502, detail="Upstream stream URL missing")
        current_url = self._validate_upstream_url(upstream_url)
        headers = self._sanitize_upstream_headers(stream_spec.get("headers"), f"bytes={start}-{end}")
        client = self._get_sync_client()

        for _ in range(MAX_UPSTREAM_REDIRECTS + 1):
            req = client.build_request("GET", current_url, headers=headers)
            try:
                resp = client.send(req, stream=True)
            except httpx.HTTPError as exc:
                raise HTTPException(status_code=502, detail=f"Stream upstream error: {exc}") from exc

            if resp.status_code not in (301, 302, 303, 307, 308):
                return resp

            location = resp.headers.get("location")
            resp.close()
            if not location:
                raise HTTPException(status_code=502, detail="Upstream stream redirect missing Location")
            next_url = self._validate_upstream_url(urljoin(current_url, location))
            headers = self._strip_cookie_on_cross_host_redirect(headers, current_url, next_url)
            current_url = next_url

        raise HTTPException(status_code=502, detail="Too many upstream stream redirects")

    def _make_chunk_fetcher(
        self,
        video_id: str,
        track: str,
        identity: StreamIdentity,
        active_spec: List[Dict[str, Any]],
    ) -> Callable[[int, int], bytes]:
        assert self.cache is not None
        assert identity.filesize is not None
        cache = self.cache

        def _fetch_chunk(c_start: int, c_end: int) -> bytes:
            spec = active_spec[0]
            resp = self._open_upstream_track_sync(stream_spec=spec, start=c_start, end=c_end)
            if resp.status_code in (403, 410):
                resp.close()
                refreshed = self._resolve_track_spec_sync(video_id, track, force_refresh=True)
                refreshed_identity = self._build_identity(video_id, track, refreshed)
                if refreshed_identity != identity:
                    cache.ensure_identity(refreshed_identity)
                    raise _StreamIdentityChangedError(refreshed)
                active_spec[0] = refreshed
                resp = self._open_upstream_track_sync(stream_spec=refreshed, start=c_start, end=c_end)

            expected_len = c_end - c_start + 1
            try:
                if resp.status_code >= 400:
                    raise HTTPException(
                        status_code=resp.status_code,
                        detail=f"Upstream stream returned HTTP {resp.status_code}",
                    )
                if resp.status_code not in (200, 206):
                    raise HTTPException(
                        status_code=502,
                        detail=f"Unexpected upstream stream HTTP {resp.status_code}",
                    )
                content_range = (resp.headers.get("content-range") or "").strip()
                range_match = re.match(
                    r"^bytes\s+(\d+)-(\d+)/(\d+)$",
                    content_range,
                    re.IGNORECASE,
                )
                if range_match:
                    r_start = int(range_match.group(1))
                    r_end = int(range_match.group(2))
                    r_total = int(range_match.group(3))
                    if r_total != identity.filesize:
                        cache.invalidate_track(video_id, track)
                        raise CacheMismatchError(
                            f"Upstream Content-Range total {r_total} != expected {identity.filesize}"
                        )
                    if r_start != c_start or r_end != c_end:
                        raise CacheMismatchError(
                            f"Upstream Content-Range {r_start}-{r_end} != expected {c_start}-{c_end}"
                        )
                elif resp.status_code == 206:
                    raise CacheMismatchError(
                        f"Upstream 206 response missing valid Content-Range for bytes={c_start}-{c_end}"
                    )
                if resp.status_code == 200 and c_start != 0:
                    raise CacheMismatchError(
                        f"Upstream ignored Range header for bytes={c_start}-{c_end}"
                    )
                raw_content_length = resp.headers.get("content-length")
                if raw_content_length is not None:
                    try:
                        parsed_length = int(raw_content_length.strip())
                    except ValueError as exc:
                        raise CacheMismatchError(
                            f"Invalid upstream Content-Length {raw_content_length!r} for bytes={c_start}-{c_end}"
                        ) from exc
                    if parsed_length != expected_len:
                        raise CacheMismatchError(
                            f"Upstream Content-Length {parsed_length} != expected {expected_len} for bytes={c_start}-{c_end}"
                        )
                buf = bytearray()
                for part in resp.iter_bytes(chunk_size=min(expected_len + 1, 65536)):
                    if not part:
                        continue
                    buf.extend(part)
                    if len(buf) > expected_len:
                        reason = (
                            f"Upstream ignored Range header for bytes={c_start}-{c_end}"
                            if resp.status_code == 200
                            else f"Upstream returned more than {expected_len} bytes for bytes={c_start}-{c_end}"
                        )
                        raise CacheMismatchError(reason)
                data = bytes(buf)
            finally:
                resp.close()

            if len(data) != expected_len:
                raise CacheMismatchError(
                    f"Upstream returned {len(data)} bytes for bytes={c_start}-{c_end}"
                )
            return data

        return _fetch_chunk

    async def _open_upstream_track(
        self,
        *,
        method: str,
        stream_spec: Dict[str, Any],
        range_header: Optional[str],
        max_chunk_bytes: int,
    ) -> httpx.Response:
        upstream_url = str(stream_spec.get("url") or "")
        if not upstream_url:
            raise HTTPException(status_code=502, detail="Upstream stream URL missing")
        current_url = self._validate_upstream_url(upstream_url)
        filesize = stream_spec.get("filesize")
        prepared_range = self._prepare_range_header(
            range_header,
            filesize=filesize if isinstance(filesize, int) else None,
            max_chunk_bytes=max_chunk_bytes,
        )
        headers = self._sanitize_upstream_headers(stream_spec.get("headers"), prepared_range)

        for _ in range(MAX_UPSTREAM_REDIRECTS + 1):
            req = self._client.build_request(method, current_url, headers=headers)
            try:
                resp = await self._client.send(req, stream=True)
            except httpx.HTTPError as exc:
                raise HTTPException(status_code=502, detail=f"Stream upstream error: {exc}") from exc

            if resp.status_code not in (301, 302, 303, 307, 308):
                return resp

            location = resp.headers.get("location")
            await resp.aclose()
            if not location:
                raise HTTPException(status_code=502, detail="Upstream stream redirect missing Location")
            next_url = self._validate_upstream_url(urljoin(current_url, location))
            headers = self._strip_cookie_on_cross_host_redirect(headers, current_url, next_url)
            current_url = next_url

        raise HTTPException(status_code=502, detail="Too many upstream stream redirects")

    async def _proxy_track_cached(
        self,
        video_id: str,
        track: str,
        stream_spec: Dict[str, Any],
        range_header: Optional[str],
        *,
        http_method: str,
        max_chunk: int,
    ) -> Response:
        assert self.cache is not None
        current_spec = stream_spec

        for attempt in range(2):
            identity = self._build_identity(video_id, track, current_spec)
            if not identity.is_cacheable or identity.filesize is None:
                if attempt > 0:
                    await asyncio.to_thread(self.cache.ensure_identity, identity)
                return await self._proxy_track_passthrough(
                    video_id,
                    track,
                    current_spec,
                    range_header,
                    http_method=http_method,
                    max_chunk=max_chunk,
                )

            try:
                start, end, status_code = _parse_client_range(
                    range_header,
                    filesize=identity.filesize,
                    max_chunk_bytes=max_chunk,
                )
            except HTTPException:
                if attempt > 0:
                    await asyncio.to_thread(self.cache.ensure_identity, identity)
                raise
            content_type = str(
                current_spec.get("mime_type") or ("video/mp4" if track == "video" else "audio/mp4")
            )
            relay_headers: Dict[str, str] = {
                "Accept-Ranges": "bytes",
                "Cache-Control": "private, no-store",
                "Content-Type": content_type,
                "Content-Length": str(end - start + 1),
            }
            if status_code == 206:
                relay_headers["Content-Range"] = f"bytes {start}-{end}/{identity.filesize}"

            if http_method == "HEAD":
                return Response(status_code=status_code, headers=relay_headers, media_type=content_type)

            active_spec = [current_spec]
            fetcher = self._make_chunk_fetcher(video_id, track, identity, active_spec)
            cancel_event = threading.Event()
            it = self.cache.iter_range(
                identity,
                start,
                end,
                fetch_chunk=fetcher,
                cancel_event=cancel_event,
            )
            reader = _AsyncSafeGeneratorReader(it, cancel_event)
            try:
                first_chunk = await asyncio.to_thread(reader.next_chunk)
            except _StreamIdentityChangedError as changed:
                await reader.aclose()
                if attempt == 0:
                    current_spec = changed.new_spec
                    continue
                assert self.cache is not None
                await asyncio.to_thread(
                    self.cache.ensure_identity,
                    self._build_identity(video_id, track, changed.new_spec),
                )
                raise HTTPException(status_code=502, detail="Stream format kept changing during refresh") from changed
            except CacheMismatchError as exc:
                await reader.aclose()
                raise HTTPException(status_code=502, detail=str(exc)) from exc
            except BaseException:
                await reader.aclose()
                raise

            async def _cached_body() -> AsyncIterator[bytes]:
                try:
                    if first_chunk is not _STREAM_DONE:
                        assert isinstance(first_chunk, bytes)
                        yield first_chunk
                    while True:
                        chunk = await asyncio.to_thread(reader.next_chunk)
                        if chunk is _STREAM_DONE:
                            break
                        assert isinstance(chunk, bytes)
                        yield chunk
                finally:
                    await reader.aclose()

            return StreamingResponse(
                _cached_body(),
                status_code=status_code,
                headers=relay_headers,
                media_type=content_type,
            )

        raise HTTPException(status_code=502, detail="Failed to stream cached track")

    async def _proxy_track_passthrough(
        self,
        video_id: str,
        track: str,
        stream_spec: Dict[str, Any],
        range_header: Optional[str],
        *,
        http_method: str,
        max_chunk: int,
    ) -> Response:
        upstream = await self._open_upstream_track(
            method=http_method,
            stream_spec=stream_spec,
            range_header=range_header,
            max_chunk_bytes=max_chunk,
        )

        if upstream.status_code in (403, 410):
            await upstream.aclose()
            stream_spec = await self._resolve_track_spec(video_id, track, force_refresh=True)
            upstream = await self._open_upstream_track(
                method=http_method,
                stream_spec=stream_spec,
                range_header=range_header,
                max_chunk_bytes=max_chunk,
            )

        if upstream.status_code >= 400:
            status_code = upstream.status_code
            extra_headers = {}
            if status_code == 416 and "content-range" in upstream.headers:
                extra_headers["Content-Range"] = upstream.headers["content-range"]
            await upstream.aclose()
            raise HTTPException(
                status_code=status_code,
                detail=f"Upstream stream returned HTTP {status_code}",
                headers=extra_headers or None,
            )

        content_type = upstream.headers.get("content-type") or str(
            stream_spec.get("mime_type") or ("video/mp4" if track == "video" else "audio/mp4")
        )
        relay_headers: Dict[str, str] = {
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, no-store",
            "Content-Type": content_type,
        }
        if "content-length" in upstream.headers:
            relay_headers["Content-Length"] = upstream.headers["content-length"]
        if "content-range" in upstream.headers:
            relay_headers["Content-Range"] = upstream.headers["content-range"]

        if http_method == "HEAD":
            await upstream.aclose()
            return Response(
                status_code=upstream.status_code,
                headers=relay_headers,
                media_type=content_type,
            )

        async def _stream_body() -> AsyncIterator[bytes]:
            try:
                async for chunk in upstream.aiter_bytes(chunk_size=65536):
                    yield chunk
            finally:
                await upstream.aclose()

        return StreamingResponse(
            _stream_body(),
            status_code=upstream.status_code,
            headers=relay_headers,
            media_type=content_type,
        )

    async def proxy_track(
        self,
        video_id: str,
        track: str,
        range_header: Optional[str],
        *,
        method: str = "GET",
    ) -> Response:
        """Stream a video or audio track via HTTP Range backed by cache and single-flight coalescing."""
        vid = self.validate_video_id(video_id)
        if track not in ("video", "audio"):
            raise HTTPException(status_code=400, detail="Track must be 'video' or 'audio'")

        http_method = "HEAD" if method.upper() == "HEAD" else "GET"
        max_chunk = VIDEO_CHUNK_LIMIT_BYTES if track == "video" else AUDIO_CHUNK_LIMIT_BYTES
        stream_spec = await self._resolve_track_spec(vid, track, force_refresh=False)

        if self.cache is not None and self._build_identity(vid, track, stream_spec).is_cacheable:
            return await self._proxy_track_cached(
                vid,
                track,
                stream_spec,
                range_header,
                http_method=http_method,
                max_chunk=max_chunk,
            )

        return await self._proxy_track_passthrough(
            vid,
            track,
            stream_spec,
            range_header,
            http_method=http_method,
            max_chunk=max_chunk,
        )

    def start_prefetch(self, video_id: str, start_time: float, end_time: float) -> Dict[str, Any]:
        """Start or replace bounded [start_time, end_time] background prefetch for a video."""
        vid = self.validate_video_id(video_id)
        if self.cache is None:
            return {"status": "skipped", "video_id": vid}
        if (
            not math.isfinite(start_time)
            or not math.isfinite(end_time)
            or start_time < 0
            or end_time <= start_time
        ):
            raise HTTPException(status_code=400, detail="Invalid prefetch window bounds")

        cancel_event = threading.Event()
        with self._prefetch_lock:
            prev = self._prefetch_events.get(vid)
            if prev is not None:
                prev.set()
            gen = self._prefetch_gen.get(vid, 0) + 1
            self._prefetch_gen[vid] = gen
            self._prefetch_events[vid] = cancel_event

        cache = self.cache

        def _worker() -> None:
            try:
                if cancel_event.is_set():
                    return
                streams = self._resolve_streams_sync(vid, force_refresh=False)
                duration = float(streams.get("duration") or 0.0)
                if duration <= 0.0 or cancel_event.is_set():
                    return

                tracks: List[Tuple[str, Dict[str, Any]]] = []
                if isinstance(streams.get("video"), dict):
                    tracks.append(("video", streams["video"]))
                if not streams.get("muxed") and isinstance(streams.get("audio"), dict):
                    tracks.append(("audio", streams["audio"]))

                per_track_tasks: List[List[_PrefetchTask]] = []
                for track_name, spec in tracks:
                    if cancel_event.is_set():
                        return
                    identity = self._build_identity(vid, track_name, spec)
                    if not identity.is_cacheable or identity.filesize is None:
                        continue
                    ranges = compute_prefetch_ranges(
                        start_time=start_time,
                        end_time=end_time,
                        duration=duration,
                        filesize=identity.filesize,
                        chunk_bytes=cache.chunk_size_for(track_name),
                    )
                    if not ranges:
                        continue
                    active_spec = [spec]
                    fetcher = self._make_chunk_fetcher(vid, track_name, identity, active_spec)
                    per_track_tasks.append([_PrefetchTask(identity, fetcher, r_start, r_end) for r_start, r_end in ranges])

                tasks: List[_PrefetchTask] = [
                    item
                    for row in zip_longest(*per_track_tasks)
                    for item in row
                    if item is not None
                ]
                if not tasks or cancel_event.is_set():
                    return

                task_iter = iter(tasks)
                task_lock = threading.Lock()
                worker_count = min(self._prefetch_max_workers, len(tasks))

                def _run_chunk_worker() -> None:
                    while not cancel_event.is_set():
                        with task_lock:
                            if cancel_event.is_set():
                                return
                            task = next(task_iter, None)
                        if task is None:
                            return
                        try:
                            for _ in cache.iter_range(
                                task.identity,
                                task.start,
                                task.end,
                                fetch_chunk=task.fetcher,
                                cancel_event=cancel_event,
                            ):
                                if cancel_event.is_set():
                                    return
                        except _StreamIdentityChangedError:
                            # Stop prefetching stale identity; next open/seek re-resolves cleanly.
                            cancel_event.set()
                            return
                        except Exception:
                            # Prefetch is best-effort; playback or Edit retries missing chunks on demand.
                            continue

                extra_threads: List[threading.Thread] = []
                try:
                    for idx in range(worker_count - 1):
                        extra = threading.Thread(
                            target=_run_chunk_worker,
                            name=f"stream-prefetch-{vid}-{idx + 1}",
                            daemon=True,
                        )
                        extra.start()
                        extra_threads.append(extra)
                    _run_chunk_worker()
                finally:
                    for extra in extra_threads:
                        extra.join()
            except Exception:
                return
            finally:
                with self._prefetch_lock:
                    if self._prefetch_gen.get(vid) == gen:
                        self._prefetch_events.pop(vid, None)

        thread = threading.Thread(target=_worker, name=f"stream-prefetch-{vid}", daemon=True)
        thread.start()
        return {"status": "started", "video_id": vid}

    def cancel_prefetch(self, video_id: str) -> Dict[str, Any]:
        vid = self.validate_video_id(video_id)
        with self._prefetch_lock:
            ev = self._prefetch_events.pop(vid, None)
            if ev is not None:
                ev.set()
            self._prefetch_gen[vid] = self._prefetch_gen.get(vid, 0) + 1
        return {"status": "cancelled", "video_id": vid}

    def cancel_all_prefetches(self) -> None:
        with self._prefetch_lock:
            for ev in self._prefetch_events.values():
                ev.set()
            self._prefetch_events.clear()

    def _ensure_loopback_server(self) -> int:
        with self._loopback_lock:
            if self._loopback_server is not None:
                return int(self._loopback_server.server_address[1])

            service = self

            class _LoopbackHandler(BaseHTTPRequestHandler):
                protocol_version = "HTTP/1.1"

                def log_message(self, format: str, *args: Any) -> None:
                    return

                def _handle_request(self, *, send_body: bool) -> None:
                    self.close_connection = True
                    parts = [p for p in urlsplit(self.path).path.split("/") if p]
                    if len(parts) != 2:
                        self.send_error(404)
                        return
                    req_token, track = parts
                    if track not in ("video", "audio"):
                        self.send_error(404)
                        return

                    session_data: Optional[Dict[str, Any]] = None
                    with service._loopback_lock:
                        for tok, payload in service._loopback_sessions.items():
                            if hmac.compare_digest(tok, req_token):
                                session_data = payload
                                break
                    if session_data is None or service.cache is None:
                        self.send_error(404)
                        return

                    bundle = session_data["bundle"]
                    spec = bundle.get(track)
                    if not isinstance(spec, dict) or (track == "audio" and bundle.get("muxed")):
                        self.send_error(404)
                        return

                    vid = session_data["video_id"]
                    active_spec = session_data["active_specs"][track]
                    spec_snapshot = active_spec[0]
                    identity = service._build_identity(vid, track, spec_snapshot)
                    if not identity.is_cacheable or identity.filesize is None:
                        self.send_error(502)
                        return

                    try:
                        start, end, status_code = _parse_client_range(
                            self.headers.get("Range"),
                            filesize=identity.filesize,
                            max_chunk_bytes=None,
                        )
                    except HTTPException as exc:
                        self.send_response(exc.status_code)
                        if exc.headers:
                            for k, v in exc.headers.items():
                                self.send_header(k, v)
                        self.send_header("Connection", "close")
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return

                    content_type = str(
                        spec_snapshot.get("mime_type")
                        or ("video/mp4" if track == "video" else "audio/mp4")
                    )
                    length = end - start + 1

                    def _send_ok_headers() -> None:
                        # Declare Connection: close on HTTP/1.1 loopback responses so sockets close
                        # cleanly and FFmpeg 8.1+ does not soft-seek by draining the full response.
                        self.close_connection = True
                        self.send_response(status_code)
                        self.send_header("Content-Type", content_type)
                        self.send_header("Accept-Ranges", "bytes")
                        self.send_header("Cache-Control", "no-store")
                        self.send_header("Connection", "close")
                        self.send_header("Content-Length", str(length))
                        if status_code == 206:
                            self.send_header("Content-Range", f"bytes {start}-{end}/{identity.filesize}")
                        self.end_headers()

                    def _send_close_error(code: int) -> None:
                        self.close_connection = True
                        self.send_response(code)
                        self.send_header("Connection", "close")
                        self.send_header("Content-Length", "0")
                        self.end_headers()

                    if not send_body:
                        _send_ok_headers()
                        return

                    on_miss = session_data.get("on_miss")
                    local_spec = [spec_snapshot]
                    fetcher = service._make_chunk_fetcher(vid, track, identity, local_spec)
                    range_iter = service.cache.iter_range(
                        identity,
                        start,
                        end,
                        fetch_chunk=fetcher,
                        on_miss=(lambda s, e: on_miss(track, s, e)) if on_miss else None,
                    )
                    try:
                        try:
                            first_chunk = next(range_iter)
                        except _StreamIdentityChangedError as changed:
                            active_spec[0] = changed.new_spec
                            _send_close_error(502)
                            return
                        except HTTPException as exc:
                            _send_close_error(exc.status_code)
                            return
                        except Exception:
                            _send_close_error(502)
                            return

                        _send_ok_headers()

                        try:
                            self.wfile.write(first_chunk)
                            for chunk in range_iter:
                                self.wfile.write(chunk)
                            self.wfile.flush()
                        except (BrokenPipeError, ConnectionResetError):
                            self.close_connection = True
                            return
                        except _StreamIdentityChangedError as changed:
                            active_spec[0] = changed.new_spec
                            self.close_connection = True
                            return
                        except Exception:
                            self.close_connection = True
                            return
                    finally:
                        range_iter.close()

                def do_GET(self) -> None:
                    self._handle_request(send_body=True)

                def do_HEAD(self) -> None:
                    self._handle_request(send_body=False)

            server = ThreadingHTTPServer(("127.0.0.1", 0), _LoopbackHandler)
            server.daemon_threads = True
            thread = threading.Thread(target=server.serve_forever, name="stream-loopback", daemon=True)
            thread.start()
            self._loopback_server = server
            self._loopback_thread = thread
            return int(server.server_address[1])

    def _shutdown_loopback_server(self) -> None:
        with self._loopback_lock:
            server = self._loopback_server
            thread = self._loopback_thread
            self._loopback_server = None
            self._loopback_thread = None
            self._loopback_sessions.clear()
        if server is not None:
            server.shutdown()
            server.server_close()
        if thread is not None:
            thread.join(timeout=2.0)

    @contextmanager
    def open_loopback_session(
        self,
        video_id: str,
        bundle: Dict[str, Any],
        *,
        start_time: float,
        end_time: float,
        on_miss: Optional[Callable[[str, int, int], None]] = None,
    ) -> Iterator[Optional[LoopbackSession]]:
        """Yield loopback HTTP URLs backed by PreviewStreamCache for FFmpeg, or None if uncacheable."""
        if self.cache is None or not VIDEO_ID_RE.match(video_id):
            yield None
            return

        video_spec = bundle.get("video")
        audio_spec = bundle.get("audio") if not bundle.get("muxed") and isinstance(bundle.get("audio"), dict) else None
        if not isinstance(video_spec, dict):
            yield None
            return

        v_identity = self._build_identity(video_id, "video", video_spec)
        if not v_identity.is_cacheable or v_identity.filesize is None:
            yield None
            return

        use_audio = False
        a_identity: Optional[StreamIdentity] = None
        if audio_spec is not None:
            candidate_a = self._build_identity(video_id, "audio", audio_spec)
            if not candidate_a.is_cacheable or candidate_a.filesize is None:
                # Keep audio on same loopback only when cacheable; otherwise fall back to raw URLs.
                yield None
                return
            use_audio = True
            a_identity = candidate_a

        duration = float(bundle.get("duration") or 0.0)
        video_ranges = (
            compute_prefetch_ranges(
                start_time=start_time,
                end_time=end_time,
                duration=duration,
                filesize=v_identity.filesize,
                chunk_bytes=self.cache.chunk_size_for("video"),
            )
            if duration > 0.0
            else []
        )
        audio_ranges = (
            compute_prefetch_ranges(
                start_time=start_time,
                end_time=end_time,
                duration=duration,
                filesize=a_identity.filesize,
                chunk_bytes=self.cache.chunk_size_for("audio"),
            )
            if use_audio and a_identity is not None and a_identity.filesize is not None and duration > 0.0
            else []
        )

        video_cached = bool(video_ranges) and self.cache.are_ranges_cached(v_identity, video_ranges)
        audio_cached = (not use_audio) or (
            bool(audio_ranges) and a_identity is not None and self.cache.are_ranges_cached(a_identity, audio_ranges)
        )

        port = self._ensure_loopback_server()
        token = secrets.token_urlsafe(24)
        active_specs: Dict[str, List[Dict[str, Any]]] = {"video": [video_spec]}
        if use_audio and audio_spec is not None:
            active_specs["audio"] = [audio_spec]

        with self._loopback_lock:
            self._loopback_sessions[token] = {
                "video_id": video_id,
                "bundle": bundle,
                "active_specs": active_specs,
                "on_miss": on_miss,
            }
        try:
            yield LoopbackSession(
                video_url=f"http://127.0.0.1:{port}/{token}/video",
                audio_url=f"http://127.0.0.1:{port}/{token}/audio" if use_audio else None,
                all_cached=video_cached and audio_cached,
            )
        finally:
            with self._loopback_lock:
                self._loopback_sessions.pop(token, None)
