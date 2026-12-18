import asyncio
import ipaddress
import re
from typing import Any, AsyncIterator, Dict, Optional, TYPE_CHECKING
from urllib.parse import urljoin, urlsplit

import httpx
from fastapi import HTTPException
from fastapi.responses import Response, StreamingResponse

from core.youtube_errors import YouTubeDownloadError

if TYPE_CHECKING:
    from core.youtube_client import AbstractYouTubeClient

VIDEO_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{11}$")
OPEN_RANGE_RE = re.compile(r"^bytes=(\d+)-$", re.IGNORECASE)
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


class StreamProxyService:
    """Proxies YouTube preview video/audio streams via HTTP Range with zero disk writes."""

    def __init__(
        self,
        youtube_client: "AbstractYouTubeClient",
        http_client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        self.youtube_client = youtube_client
        self._owns_client = http_client is None
        self._client = http_client or httpx.AsyncClient(
            timeout=httpx.Timeout(15.0, read=30.0),
            follow_redirects=False,
            limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
        )

    async def aclose(self) -> None:
        if self._owns_client and not self._client.is_closed:
            await self._client.aclose()

    @staticmethod
    def validate_video_id(video_id: str) -> str:
        if not isinstance(video_id, str) or not VIDEO_ID_RE.match(video_id):
            raise HTTPException(status_code=400, detail="Invalid YouTube video ID")
        return video_id

    @staticmethod
    def _build_watch_url(video_id: str) -> str:
        return f"https://www.youtube.com/watch?v={video_id}"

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
        if not match:
            return stripped
        start = int(match.group(1))
        if start >= filesize:
            raise HTTPException(
                status_code=416,
                detail="Requested range is outside stream bounds",
                headers={"Content-Range": f"bytes */{filesize}"},
            )
        end = min(start + max_chunk_bytes - 1, filesize - 1)
        return f"bytes={start}-{end}"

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
        """Resolve preview stream metadata synchronously for FastAPI threadpool routes."""
        vid = self.validate_video_id(video_id)
        streams = self._resolve_streams_sync(vid, force_refresh=False)
        return self._build_stream_info_payload(vid, streams)

    async def _resolve_track_spec(
        self,
        video_id: str,
        track: str,
        *,
        force_refresh: bool,
    ) -> Dict[str, Any]:
        streams = await self._resolve_streams(video_id, force_refresh=force_refresh)
        stream_spec = streams.get(track)
        if not isinstance(stream_spec, dict) or (track == "audio" and streams.get("muxed")):
            raise HTTPException(status_code=404, detail=f"{track.capitalize()} track not available")
        return stream_spec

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
            current_url = self._validate_upstream_url(urljoin(current_url, location))

        raise HTTPException(status_code=502, detail="Too many upstream stream redirects")

    async def proxy_track(
        self,
        video_id: str,
        track: str,
        range_header: Optional[str],
        *,
        method: str = "GET",
    ) -> Response:
        """Stream a video or audio track via HTTP Range forwarding and automatic expiry refresh."""
        vid = self.validate_video_id(video_id)
        if track not in ("video", "audio"):
            raise HTTPException(status_code=400, detail="Track must be 'video' or 'audio'")

        http_method = "HEAD" if method.upper() == "HEAD" else "GET"
        max_chunk = VIDEO_CHUNK_LIMIT_BYTES if track == "video" else AUDIO_CHUNK_LIMIT_BYTES

        stream_spec = await self._resolve_track_spec(vid, track, force_refresh=False)
        upstream = await self._open_upstream_track(
            method=http_method,
            stream_spec=stream_spec,
            range_header=range_header,
            max_chunk_bytes=max_chunk,
        )

        if upstream.status_code in (403, 410):
            await upstream.aclose()
            stream_spec = await self._resolve_track_spec(vid, track, force_refresh=True)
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
