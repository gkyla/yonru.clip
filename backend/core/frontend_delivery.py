"""HTTP delivery, selective GZip compression, static mounts, and SPA serving."""

from __future__ import annotations

import asyncio
import mimetypes
import os
import threading
import time
import zlib
from dataclasses import dataclass
from email.utils import parsedate
from typing import Any, Callable, Sequence
from urllib.parse import unquote

import anyio
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import PlainTextResponse
from starlette.staticfiles import NotModifiedResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

_RESERVED_SPA_PREFIXES = ("api", "static", "assets", "_nuxt")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("font/woff", ".woff")
_EXCLUDED_CONTENT_TYPES = frozenset(
    {
        "text/event-stream",
        "application/gzip",
        "application/x-gzip",
        "application/zip",
        "image/png",
        "image/jpeg",
        "image/jpg",
        "image/webp",
        "image/gif",
        "image/avif",
    }
)
_EXCLUDED_MEDIA_PREFIXES = ("video/", "audio/", "font/woff", "application/font-woff")


def _accepts_gzip(accept_encoding: str) -> bool:
    """Return True if Accept-Encoding enables gzip with a positive quality weight."""
    if not accept_encoding:
        return False
    for item in accept_encoding.split(","):
        parts = [part.strip().lower() for part in item.split(";")]
        if not parts or parts[0] != "gzip":
            continue
        q_value = 1.0
        for param in parts[1:]:
            if param.startswith("q="):
                try:
                    q_value = float(param[2:].strip())
                except ValueError:
                    q_value = 0.0
        if q_value > 0.0:
            return True
    return False


def _is_bypassed_path(path: str) -> bool:
    """Return True for paths that must always bypass GZip middleware buffering."""
    return (
        path == "/assets"
        or path.startswith("/assets/")
        or path == "/static"
        or path.startswith("/static/")
        or path == "/api/render-stream"
    )


def _is_excluded_content_type(content_type: str) -> bool:
    """Return True when a response media type is already compressed or streaming."""
    media_type = content_type.partition(";")[0].strip().lower()
    if not media_type:
        return False
    if media_type in _EXCLUDED_CONTENT_TYPES:
        return True
    return media_type.startswith(_EXCLUDED_MEDIA_PREFIXES)


def _append_vary_header(headers: MutableHeaders, token: str) -> None:
    """Add a Vary header token once without creating duplicate entries."""
    existing_values = headers.getlist("vary")
    existing_tokens: list[str] = []
    seen_lower: set[str] = set()
    for value in existing_values:
        for part in value.split(","):
            cleaned = part.strip()
            if cleaned and cleaned.lower() not in seen_lower:
                seen_lower.add(cleaned.lower())
                existing_tokens.append(cleaned)
    if "*" in seen_lower or token.lower() in seen_lower:
        return
    existing_tokens.append(token)
    headers["vary"] = ", ".join(existing_tokens)


def _has_unsafe_segments(value: str) -> bool:
    """Check a path string for null bytes or dot-dot traversal segments."""
    if "\x00" in value:
        return True
    parts = value.replace("\\", "/").split("/")
    return ".." in parts


def _scope_has_unsafe_path(scope: Scope, extra_path: str = "") -> bool:
    """Return True if raw or decoded ASGI request paths contain null bytes or '..' segments."""
    candidates: list[str] = []
    if extra_path:
        candidates.append(extra_path)
    scope_path = scope.get("path", "")
    if scope_path:
        candidates.append(scope_path)
    raw_path = scope.get("raw_path")
    if isinstance(raw_path, (bytes, bytearray)) and raw_path:
        candidates.append(bytes(raw_path).decode("latin-1"))

    for item in candidates:
        if _has_unsafe_segments(item):
            return True
        decoded = unquote(item)
        if _has_unsafe_segments(decoded):
            return True
    return False


def _resolve_contained_path(base_dir: str, relative_path: str) -> str | None:
    """Resolve a path under base_dir and return None if symlinks or traversal escape it."""
    base_real = os.path.realpath(base_dir)
    rel = relative_path.lstrip("/")
    candidate_real = os.path.realpath(os.path.join(base_real, rel))
    try:
        common = os.path.commonpath([base_real, candidate_real])
    except ValueError:
        return None
    if common != base_real:
        return None
    return candidate_real


def _is_not_modified(response_headers: Headers, request_headers: Headers) -> bool:
    """Return True if conditional request headers match the file ETag or Last-Modified."""
    if if_none_match := request_headers.get("if-none-match"):
        if if_none_match.strip() == "*":
            return True
        etag = response_headers.get("etag", "").removeprefix("W/")
        return bool(etag) and etag in [
            tag.strip().removeprefix("W/") for tag in if_none_match.split(",")
        ]

    if "if-modified-since" in request_headers and "last-modified" in response_headers:
        if_modified_since = parsedate(request_headers["if-modified-since"])
        last_modified = parsedate(response_headers["last-modified"])
        if if_modified_since is not None and last_modified is not None:
            return if_modified_since >= last_modified

    return False


@dataclass(frozen=True)
class _ActiveFileStream:
    norm_path: str
    loop: asyncio.AbstractEventLoop
    cancel_scope: anyio.CancelScope
    closed_event: threading.Event


class _ActiveFileStreamRegistry:
    """Tracks active FileResponse streams so deletion can cancel them before unlinking."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._entries: set[_ActiveFileStream] = set()

    @staticmethod
    def _normalize_path(path: str | os.PathLike[str]) -> str:
        return os.path.normcase(os.path.realpath(os.fspath(path)))

    def register(
        self,
        file_path: str | os.PathLike[str],
        loop: asyncio.AbstractEventLoop,
        cancel_scope: anyio.CancelScope,
        closed_event: threading.Event,
    ) -> _ActiveFileStream:
        entry = _ActiveFileStream(
            norm_path=self._normalize_path(file_path),
            loop=loop,
            cancel_scope=cancel_scope,
            closed_event=closed_event,
        )
        with self._lock:
            self._entries.add(entry)
        return entry

    def unregister(self, entry: _ActiveFileStream) -> None:
        with self._lock:
            self._entries.discard(entry)

    def abort(self, target_path: str | os.PathLike[str], *, timeout: float = 2.0) -> int:
        target_norm = self._normalize_path(target_path)
        with self._lock:
            matches: list[_ActiveFileStream] = []
            for entry in self._entries:
                if entry.norm_path == target_norm:
                    matches.append(entry)
                    continue
                try:
                    if os.path.commonpath([target_norm, entry.norm_path]) == target_norm:
                        matches.append(entry)
                except ValueError:
                    continue

        if not matches:
            return 0

        try:
            running_loop: asyncio.AbstractEventLoop | None = asyncio.get_running_loop()
        except RuntimeError:
            running_loop = None

        wait_events: list[threading.Event] = []
        for entry in matches:
            if entry.loop is running_loop:
                entry.cancel_scope.cancel()
            else:
                try:
                    entry.loop.call_soon_threadsafe(entry.cancel_scope.cancel)
                except RuntimeError:
                    continue
                wait_events.append(entry.closed_event)

        deadline = time.monotonic() + max(0.0, timeout)
        for event in wait_events:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            event.wait(timeout=remaining)

        return len(matches)


class _TrackedFileResponse(FileResponse):
    """FileResponse subclass that registers its active stream for cooperative cancellation."""

    def __init__(
        self,
        path: str | os.PathLike[str],
        *,
        status_code: int = 200,
        stat_result: os.stat_result | None = None,
        stream_registry: _ActiveFileStreamRegistry | None = None,
    ) -> None:
        super().__init__(path, status_code=status_code, stat_result=stat_result)
        self._stream_registry = stream_registry

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if self._stream_registry is None:
            await super().__call__(scope, receive, send)
            return

        response_started = False

        async def tracked_send(message: Message) -> None:
            nonlocal response_started
            if message.get("type") == "http.response.start":
                response_started = True
            await send(message)

        cancel_scope = anyio.CancelScope()
        closed_event = threading.Event()
        loop = asyncio.get_running_loop()
        entry = self._stream_registry.register(self.path, loop, cancel_scope, closed_event)
        not_found = False
        try:
            with cancel_scope:
                await super().__call__(scope, receive, tracked_send)
        except FileNotFoundError:
            not_found = True
        finally:
            self._stream_registry.unregister(entry)
            closed_event.set()

        if not_found and not response_started:
            await PlainTextResponse("Not Found", status_code=404)(scope, receive, send)
        elif cancel_scope.cancelled_caught and not response_started:
            await PlainTextResponse("Asset removed", status_code=410)(scope, receive, send)


def _build_file_response(
    file_path: str,
    stat_result: os.stat_result,
    request_headers: Headers,
    *,
    cache_control: str,
    status_code: int = 200,
    stream_registry: _ActiveFileStreamRegistry | None = None,
) -> Response:
    """Build a FileResponse or 304 NotModifiedResponse with the configured Cache-Control."""
    response: FileResponse
    if stream_registry is not None:
        response = _TrackedFileResponse(
            file_path,
            status_code=status_code,
            stat_result=stat_result,
            stream_registry=stream_registry,
        )
    else:
        response = FileResponse(file_path, status_code=status_code, stat_result=stat_result)
    if cache_control:
        response.headers["Cache-Control"] = cache_control
    if _is_not_modified(response.headers, request_headers):
        return NotModifiedResponse(response.headers)
    return response


class _SelectiveGZipResponder:
    """Per-request ASGI wrapper handling selective compression and Vary headers."""

    def __init__(
        self,
        app: ASGIApp,
        *,
        minimum_size: int,
        compresslevel: int,
        compress: bool,
    ) -> None:
        self.app = app
        self.minimum_size = minimum_size
        self.compresslevel = compresslevel
        self.compress = compress
        self._send: Send | None = None
        self._initial_message: Message = {}
        self._started = False
        self._bypass = False
        self._compressor: Any = None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        self._send = send
        await self.app(scope, receive, self._send_with_compression)

    async def _send_with_compression(self, message: Message) -> None:
        assert self._send is not None
        message_type = message["type"]

        if message_type == "http.response.start":
            status = int(message.get("status", 200))
            if status < 200:
                await self._send(message)
                return

            self._initial_message = message
            headers = Headers(raw=message.get("headers", []))
            content_type = headers.get("content-type", "")
            self._bypass = (
                status in (204, 206, 304)
                or "content-encoding" in headers
                or _is_excluded_content_type(content_type)
            )
            if self._bypass:
                # Forward headers right away so streaming responses like SSE never stall.
                self._started = True
                await self._send(message)
            return

        if message_type == "http.response.body" and self._bypass:
            await self._send(message)
            return

        if message_type == "http.response.body" and not self._started:
            self._started = True
            body = message.get("body", b"")
            more_body = bool(message.get("more_body", False))

            if len(body) < self.minimum_size and not more_body:
                await self._send(self._initial_message)
                await self._send(message)
                return

            headers = MutableHeaders(raw=self._initial_message["headers"])
            _append_vary_header(headers, "Accept-Encoding")

            if self.compress:
                compressed = self._compress_bytes(body, more_body=more_body)
                if more_body:
                    headers["Content-Encoding"] = "gzip"
                    if "content-length" in headers:
                        del headers["content-length"]
                    message = {**message, "body": compressed}
                elif compressed != body:
                    headers["Content-Encoding"] = "gzip"
                    headers["Content-Length"] = str(len(compressed))
                    message = {**message, "body": compressed}

            await self._send(self._initial_message)
            await self._send(message)
            return

        if message_type == "http.response.body":
            if self.compress:
                body = message.get("body", b"")
                more_body = bool(message.get("more_body", False))
                compressed = self._compress_bytes(body, more_body=more_body)
                message = {**message, "body": compressed}
            await self._send(message)
            return

        if message_type == "http.response.pathsend":
            if not self._started:
                self._started = True
                await self._send(self._initial_message)
            await self._send(message)

    def _compress_bytes(self, body: bytes, more_body: bool) -> bytes:
        if self._compressor is None:
            self._compressor = zlib.compressobj(
                self.compresslevel, zlib.DEFLATED, 16 + zlib.MAX_WBITS
            )
        if more_body:
            return self._compressor.compress(body) + self._compressor.flush(zlib.Z_SYNC_FLUSH)
        return self._compressor.compress(body) + self._compressor.flush()


class _SelectiveGZipMiddleware:
    """ASGI middleware that compresses compressible text/JSON/WASM responses selectively."""

    def __init__(
        self,
        app: ASGIApp,
        minimum_size: int = 500,
        compresslevel: int = 5,
    ) -> None:
        self.app = app
        self.minimum_size = minimum_size
        self.compresslevel = compresslevel

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        method = scope.get("method", "GET").upper()
        if method == "HEAD" or _is_bypassed_path(path):
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        responder = _SelectiveGZipResponder(
            self.app,
            minimum_size=self.minimum_size,
            compresslevel=self.compresslevel,
            compress=_accepts_gzip(headers.get("accept-encoding", "")),
        )
        await responder(scope, receive, send)


class _PolicyStaticFiles(StaticFiles):
    """StaticFiles mount with dynamic root lookup, traversal guard, and Cache-Control."""

    def __init__(
        self,
        *,
        directory: str | os.PathLike[str] | None = None,
        directory_resolver: Callable[[], str] | None = None,
        cache_control_resolver: Callable[[str], str],
        check_dir: bool = True,
        stream_registry: _ActiveFileStreamRegistry | None = None,
    ) -> None:
        super().__init__(
            directory=directory if directory_resolver is None else None,
            html=False,
            check_dir=check_dir if directory_resolver is None else False,
            follow_symlink=False,
        )
        self._directory_resolver = directory_resolver
        self._cache_control_resolver = cache_control_resolver
        self._stream_registry = stream_registry

    def _relative_scope_path(self, scope: Scope) -> str:
        normalized = self.get_path(scope).replace("\\", "/").lstrip("/")
        return "" if normalized == "." else normalized

    async def get_response(self, path: str, scope: Scope) -> Response:
        if _scope_has_unsafe_path(scope):
            raise HTTPException(status_code=404)
        return await super().get_response(path, scope)

    def lookup_path(self, path: str) -> tuple[str, os.stat_result | None]:
        if path.startswith(("/", "\\")):
            return "", None

        directories: Sequence[str | os.PathLike[str]]
        if self._directory_resolver is not None:
            resolved = self._directory_resolver()
            directories = [resolved] if resolved else []
        else:
            directories = self.all_directories

        for directory in directories:
            base_dir = os.fspath(directory)
            full_path = _resolve_contained_path(base_dir, path)
            if full_path is None or full_path == os.path.realpath(base_dir):
                continue
            try:
                return full_path, os.stat(full_path)
            except (FileNotFoundError, NotADirectoryError):
                continue
        return "", None

    def file_response(
        self,
        full_path: str | os.PathLike[str],
        stat_result: os.stat_result,
        scope: Scope,
        status_code: int = 200,
    ) -> Response:
        rel_path = self._relative_scope_path(scope)
        cache_control = self._cache_control_resolver(rel_path)
        return _build_file_response(
            os.fspath(full_path),
            stat_result,
            Headers(scope=scope),
            cache_control=cache_control,
            status_code=status_code,
            stream_registry=self._stream_registry,
        )


class FrontendDelivery:
    """Coordinates HTTP compression, static asset mounts, Cache-Control, and SPA serving."""

    def __init__(
        self,
        frontend_dist: str | Callable[[], str],
        *,
        static_dir: str = "static",
        assets_dir: str = "temp_assets",
        gzip_minimum_size: int = 500,
        gzip_compresslevel: int = 5,
    ) -> None:
        self._frontend_dist = frontend_dist
        self.static_dir = static_dir
        self.assets_dir = assets_dir
        self.gzip_minimum_size = gzip_minimum_size
        self.gzip_compresslevel = gzip_compresslevel
        self._active_file_streams = _ActiveFileStreamRegistry()

    def abort_active_streams(
        self,
        target_path: str | os.PathLike[str],
        *,
        timeout: float = 2.0,
    ) -> int:
        """Cancel in-flight static FileResponse streams under target_path and wait for OS handles to close."""
        return self._active_file_streams.abort(target_path, timeout=timeout)

    def resolve_frontend_dist(self) -> str:
        """Resolve the current frontend build directory path."""
        raw = self._frontend_dist() if callable(self._frontend_dist) else self._frontend_dist
        return os.path.abspath(os.fspath(raw))

    def resolve_nuxt_dist(self) -> str:
        """Resolve the current `_nuxt` build directory path dynamically."""
        return os.path.join(self.resolve_frontend_dist(), "_nuxt")

    @staticmethod
    def _nuxt_cache_control(relative_path: str) -> str:
        if relative_path.lower() == "builds/latest.json":
            return "no-cache"
        return "public, max-age=31536000, immutable"

    def install_middleware(self, app: FastAPI) -> None:
        """Install selective GZip middleware before CORSMiddleware so CORS stays outermost."""
        app.add_middleware(
            _SelectiveGZipMiddleware,
            minimum_size=self.gzip_minimum_size,
            compresslevel=self.gzip_compresslevel,
        )

    def mount_static_assets(self, app: FastAPI) -> None:
        """Create required asset directories and mount /_nuxt, /static, and /assets."""
        os.makedirs(os.path.join(self.static_dir, "output"), exist_ok=True)
        os.makedirs(os.path.join(self.assets_dir, "sources"), exist_ok=True)
        os.makedirs(os.path.join(self.assets_dir, "clips"), exist_ok=True)

        app.mount(
            "/_nuxt",
            _PolicyStaticFiles(
                directory_resolver=self.resolve_nuxt_dist,
                cache_control_resolver=self._nuxt_cache_control,
            ),
            name="_nuxt",
        )
        app.mount(
            "/static",
            _PolicyStaticFiles(
                directory=self.static_dir,
                cache_control_resolver=lambda _rel: "no-cache",
                stream_registry=self._active_file_streams,
            ),
            name="static",
        )
        app.mount(
            "/assets",
            _PolicyStaticFiles(
                directory=self.assets_dir,
                cache_control_resolver=lambda _rel: "no-cache",
                stream_registry=self._active_file_streams,
            ),
            name="assets",
        )

    def handle_root(self, request: Request) -> Response:
        """Serve the SPA root index.html or API readiness JSON when unbuilt."""
        dist_root = os.path.realpath(self.resolve_frontend_dist())
        index_raw = os.path.join(dist_root, "index.html")
        index_real = _resolve_contained_path(dist_root, "index.html")
        if index_real is None and os.path.lexists(index_raw):
            raise HTTPException(status_code=404, detail="Not Found")
        if index_real is not None and os.path.isfile(index_real):
            return _build_file_response(
                index_real,
                os.stat(index_real),
                request.headers,
                cache_control="no-cache",
            )

        json_res = JSONResponse(
            {"status": "ok", "service": "Yonru API v2"},
            headers={"Cache-Control": "no-cache"},
        )
        if request.method.upper() == "HEAD":
            return Response(status_code=json_res.status_code, headers=dict(json_res.headers))
        return json_res

    def handle_spa_fallback(self, full_path: str, request: Request) -> Response:
        """Serve exact static files, directory index.html, or root SPA fallback safely."""
        if _scope_has_unsafe_path(request.scope, full_path):
            raise HTTPException(status_code=404, detail="Not Found")

        stripped = full_path.lstrip("/")
        for prefix in _RESERVED_SPA_PREFIXES:
            if stripped == prefix or stripped.startswith(f"{prefix}/"):
                raise HTTPException(status_code=404, detail="Not Found")

        dist_root = os.path.realpath(self.resolve_frontend_dist())
        candidate_real = _resolve_contained_path(dist_root, stripped)
        if candidate_real is None:
            raise HTTPException(status_code=404, detail="Not Found")

        if os.path.isfile(candidate_real):
            return _build_file_response(
                candidate_real,
                os.stat(candidate_real),
                request.headers,
                cache_control="no-cache",
            )

        dir_index_rel = os.path.join(stripped, "index.html") if stripped else "index.html"
        dir_index_real = _resolve_contained_path(dist_root, dir_index_rel)
        if dir_index_real is None:
            raise HTTPException(status_code=404, detail="Not Found")
        if os.path.isfile(dir_index_real):
            return _build_file_response(
                dir_index_real,
                os.stat(dir_index_real),
                request.headers,
                cache_control="no-cache",
            )

        index_real = _resolve_contained_path(dist_root, "index.html")
        if index_real is not None and os.path.isfile(index_real):
            return _build_file_response(
                index_real,
                os.stat(index_real),
                request.headers,
                cache_control="no-cache",
            )

        raise HTTPException(status_code=404, detail="Frontend build not found")

    def register_spa_routes(self, app: FastAPI) -> None:
        """Register synchronous GET and HEAD routes for SPA serving and fallback."""
        delivery = self

        def serve_root(request: Request) -> Response:
            return delivery.handle_root(request)

        def serve_spa_fallback(full_path: str, request: Request) -> Response:
            return delivery.handle_spa_fallback(full_path, request)

        app.add_api_route("/", serve_root, methods=["GET", "HEAD"])
        app.add_api_route("/{full_path:path}", serve_spa_fallback, methods=["GET", "HEAD"])
