import asyncio
import gzip
import json
import os
import sys
import threading

import anyio
import pytest
from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient
from starlette.types import Message, Scope

backend_path = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if backend_path not in sys.path:
    sys.path.insert(0, backend_path)

import main
from core.frontend_delivery import FrontendDelivery


def _build_isolated_app(tmp_path):
    dist_dir = tmp_path / "dist"
    static_dir = tmp_path / "static"
    assets_dir = tmp_path / "temp_assets"
    dist_dir.mkdir()

    state = {"dist": str(dist_dir)}
    delivery = FrontendDelivery(
        lambda: state["dist"],
        static_dir=str(static_dir),
        assets_dir=str(assets_dir),
        gzip_minimum_size=500,
        gzip_compresslevel=5,
    )

    test_app = FastAPI()
    delivery.install_middleware(test_app)
    test_app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    delivery.mount_static_assets(test_app)

    @test_app.get("/api")
    def api_root():
        return {"status": "ok"}

    @test_app.get("/api/large-json")
    def large_json():
        return {"items": [{"id": i, "label": f"clip-{i}-metadata"} for i in range(40)]}

    @test_app.get("/api/small-json")
    def small_json():
        return {"ok": True}

    @test_app.get("/api/media/{kind}")
    def media_payload(kind: str):
        payload = b"X" * 2048
        media_types = {
            "video": "video/mp4",
            "audio": "audio/mpeg",
            "woff": "font/woff",
            "woff2": "font/woff2",
            "app-woff2": "application/font-woff2",
            "png": "image/png",
            "jpeg": "image/jpeg",
            "jpg": "image/jpg",
            "webp": "image/webp",
            "gif": "image/gif",
            "avif": "image/avif",
            "gzip": "application/gzip",
            "zip": "application/zip",
        }
        return Response(content=payload, media_type=media_types[kind])

    @test_app.get("/api/precompressed")
    def precompressed():
        return Response(
            content=b"compressed-payload-" * 80,
            media_type="application/javascript",
            headers={"Content-Encoding": "br"},
        )

    @test_app.get("/api/no-content")
    def no_content():
        return Response(status_code=204)

    @test_app.get("/api/streaming-js")
    async def streaming_js():
        async def gen():
            yield b"export const part1 = '" + (b"a" * 300) + b"';\n"
            yield b"export const part2 = '" + (b"b" * 300) + b"';\n"
            yield b"export const part3 = '" + (b"c" * 300) + b"';\n"

        return StreamingResponse(gen(), media_type="application/javascript")

    @test_app.get("/api/custom-sse")
    async def custom_sse():
        async def gen():
            yield "data: {\"step\": 1}\n\n"
            await asyncio.sleep(0.01)
            yield "data: {\"step\": 2}\n\n"

        return StreamingResponse(gen(), media_type="text/event-stream")

    delivery.register_spa_routes(test_app)
    return test_app, state, dist_dir, static_dir, assets_dir


def _make_receive(disconnect_event: asyncio.Event, body: bytes = b""):
    body_sent = False

    async def receive() -> Message:
        nonlocal body_sent
        if not body_sent:
            body_sent = True
            return {"type": "http.request", "body": body, "more_body": False}
        await disconnect_event.wait()
        return {"type": "http.disconnect"}

    return receive


def _raw_http_get(app: FastAPI, path: str, headers: list[tuple[bytes, bytes]] | None = None):
    """Execute a raw ASGI GET request to inspect wire bytes without httpx auto-decompression."""
    sent_messages: list[Message] = []

    async def _run():
        disconnect_event = asyncio.Event()
        scope: Scope = {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": "2.3"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": path,
            "raw_path": path.encode("ascii"),
            "query_string": b"",
            "headers": headers or [(b"accept-encoding", b"gzip")],
            "client": ("127.0.0.1", 50000),
            "server": ("localhost", 8765),
        }

        async def send(message: Message) -> None:
            sent_messages.append(message)

        try:
            await app(scope, _make_receive(disconnect_event), send)
        finally:
            disconnect_event.set()

    anyio.run(_run)
    start = next(m for m in sent_messages if m["type"] == "http.response.start")
    body = b"".join(m.get("body", b"") for m in sent_messages if m["type"] == "http.response.body")
    resp_headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in start["headers"]}
    return start["status"], resp_headers, body


def test_gzip_compresses_js_css_wasm_and_json(tmp_path):
    app, _state, dist_dir, _static_dir, _assets_dir = _build_isolated_app(tmp_path)
    nuxt_dir = dist_dir / "_nuxt"
    nuxt_dir.mkdir(parents=True)

    raw_js = ("export const value = 'yonru-clip-bundle';\n" * 60).encode("utf-8")
    raw_css = (".editor-panel { color: #cfff50; background: #111; }\n" * 40).encode("utf-8")
    raw_wasm = (b"\x00asm\x01\x00\x00\x00" + b"\x01\x02\x03\x04" * 400)

    (nuxt_dir / "app.1234.js").write_bytes(raw_js)
    (nuxt_dir / "style.1234.css").write_bytes(raw_css)
    (nuxt_dir / "engine.1234.wasm").write_bytes(raw_wasm)

    for path, expected_bytes in [
        ("/_nuxt/app.1234.js", raw_js),
        ("/_nuxt/style.1234.css", raw_css),
        ("/_nuxt/engine.1234.wasm", raw_wasm),
    ]:
        status, headers, wire_body = _raw_http_get(app, path)
        assert status == 200
        assert headers.get("content-encoding") == "gzip"
        assert "accept-encoding" in headers.get("vary", "").lower()
        assert len(wire_body) < len(expected_bytes)
        assert gzip.decompress(wire_body) == expected_bytes

    status, headers, wire_body = _raw_http_get(app, "/api/large-json")
    assert status == 200
    assert headers.get("content-encoding") == "gzip"
    assert "accept-encoding" in headers.get("vary", "").lower()
    decoded = json.loads(gzip.decompress(wire_body).decode("utf-8"))
    assert len(decoded["items"]) == 40

    # Without Accept-Encoding: gzip, return uncompressed payload while preserving Vary: Accept-Encoding.
    status_id, headers_id, wire_id = _raw_http_get(
        app, "/_nuxt/app.1234.js", headers=[(b"accept-encoding", b"identity")]
    )
    assert status_id == 200
    assert "content-encoding" not in headers_id
    assert "accept-encoding" in headers_id.get("vary", "").lower()
    assert wire_id == raw_js


def test_gzip_streams_multi_chunk_compressible_response(tmp_path):
    app, _state, _dist_dir, _static_dir, _assets_dir = _build_isolated_app(tmp_path)
    status, headers, wire_body = _raw_http_get(app, "/api/streaming-js")

    assert status == 200
    assert headers.get("content-encoding") == "gzip"
    assert "accept-encoding" in headers.get("vary", "").lower()
    assert "content-length" not in headers
    expected = (
        b"export const part1 = '" + (b"a" * 300) + b"';\n"
        + b"export const part2 = '" + (b"b" * 300) + b"';\n"
        + b"export const part3 = '" + (b"c" * 300) + b"';\n"
    )
    assert gzip.decompress(wire_body) == expected


def test_gzip_skips_small_excluded_types_ranges_and_bypassed_prefixes(tmp_path):
    app, _state, dist_dir, static_dir, assets_dir = _build_isolated_app(tmp_path)
    nuxt_dir = dist_dir / "_nuxt"
    nuxt_dir.mkdir(parents=True)

    # <500 bytes must stay uncompressed
    small_js = b"console.log('tiny');"
    (nuxt_dir / "tiny.js").write_bytes(small_js)
    status, headers, body = _raw_http_get(app, "/_nuxt/tiny.js")
    assert status == 200
    assert "content-encoding" not in headers
    assert body == small_js

    status, headers, body = _raw_http_get(app, "/api/small-json")
    assert status == 200
    assert "content-encoding" not in headers
    assert json.loads(body.decode("utf-8")) == {"ok": True}

    # Media, fonts, compressed images, archives, pre-encoded, and 204 responses must skip gzip
    for kind in [
        "video",
        "audio",
        "woff",
        "woff2",
        "app-woff2",
        "png",
        "jpeg",
        "jpg",
        "webp",
        "gif",
        "avif",
        "gzip",
        "zip",
    ]:
        status, headers, _ = _raw_http_get(app, f"/api/media/{kind}")
        assert status == 200
        assert "content-encoding" not in headers, f"{kind} unexpectedly compressed"

    (nuxt_dir / "font.woff2").write_bytes(b"wOF2" + b"0" * 2048)
    status, headers, _ = _raw_http_get(app, "/_nuxt/font.woff2")
    assert status == 200
    assert "content-encoding" not in headers

    status, headers, _ = _raw_http_get(app, "/api/precompressed")
    assert status == 200
    assert headers.get("content-encoding") == "br"

    status, headers, _ = _raw_http_get(app, "/api/no-content")
    assert status == 204
    assert "content-encoding" not in headers

    # /assets/* and /static/* must bypass compression even for large JSON/text files
    large_text = ("{\"clip\": \"uncompressed-asset\"}\n" * 60).encode("utf-8")
    (assets_dir / "clips" / "transcript.json").write_bytes(large_text)
    (static_dir / "output" / "notes.txt").write_bytes(large_text)

    for path in ["/assets/clips/transcript.json", "/static/output/notes.txt"]:
        status, headers, body = _raw_http_get(app, path)
        assert status == 200
        assert "content-encoding" not in headers
        assert body == large_text

    # 206 Partial Content must bypass compression even on compressible JS files
    large_js = ("0123456789abcdef" * 100).encode("utf-8")
    (nuxt_dir / "range.js").write_bytes(large_js)
    status, headers, body = _raw_http_get(
        app,
        "/_nuxt/range.js",
        headers=[(b"accept-encoding", b"gzip"), (b"range", b"bytes=0-15")],
    )
    assert status == 206
    assert "content-encoding" not in headers
    assert headers.get("accept-ranges") == "bytes"
    assert body == large_js[:16]


@pytest.mark.anyio
async def test_sse_render_stream_streams_chunks_unbuffered_and_uncompressed(monkeypatch):
    first_chunk_arrived = anyio.Event()
    release_second_chunk = threading.Event()
    disconnect_event = asyncio.Event()
    headers_seen: dict[str, str] = {}
    body_chunks: list[bytes] = []

    def fake_get_job(job_id: str):
        return {"job_id": job_id, "status": "ready", "clip": {"path": "x.mp4"}}

    def fake_render_stream(job, req, output_name=None, cancel_event=None):
        yield {"stage": "render", "progress": 10}
        # Block event 2 until the ASGI client receives event 1 in real time.
        released = release_second_chunk.wait(timeout=3.0)
        assert released, "SSE chunk 1 was buffered instead of arriving immediately"
        yield {"stage": "done", "progress": 100}

    monkeypatch.setattr(main.jobs, "get_job", fake_get_job)
    monkeypatch.setattr(main.render_engine, "render_stream", fake_render_stream)

    body_bytes = json.dumps({"job_id": "stream_test_1"}).encode("utf-8")

    async def send(message: Message) -> None:
        if message["type"] == "http.response.start":
            headers_seen.update(
                {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in message["headers"]}
            )
        elif message["type"] == "http.response.body":
            chunk = message.get("body", b"")
            if chunk:
                body_chunks.append(chunk)
                first_chunk_arrived.set()

    scope: Scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/api/render-stream",
        "raw_path": b"/api/render-stream",
        "query_string": b"",
        "headers": [
            (b"content-type", b"application/json"),
            (b"accept-encoding", b"gzip"),
        ],
        "client": ("127.0.0.1", 51234),
        "server": ("localhost", 8765),
    }

    try:
        async with anyio.create_task_group() as tg:
            tg.start_soon(main.app, scope, _make_receive(disconnect_event, body_bytes), send)
            with anyio.fail_after(3.0):
                await first_chunk_arrived.wait()
            assert "content-encoding" not in headers_seen
            assert headers_seen.get("content-type", "").startswith("text/event-stream")
            assert len(body_chunks) == 1
            assert json.loads(body_chunks[0].decode("utf-8").strip().removeprefix("data: "))["progress"] == 10
            release_second_chunk.set()
    finally:
        release_second_chunk.set()
        disconnect_event.set()

    assert len(body_chunks) == 2
    assert json.loads(body_chunks[1].decode("utf-8").strip().removeprefix("data: "))["progress"] == 100


@pytest.mark.anyio
async def test_generic_text_event_stream_bypasses_gzip_without_buffering(tmp_path):
    chunk_seen = asyncio.Event()
    allow_next = asyncio.Event()
    disconnect_event = asyncio.Event()

    inner_app = FastAPI()
    FrontendDelivery(str(tmp_path)).install_middleware(inner_app)

    @inner_app.get("/events")
    async def events():
        async def gen():
            yield "data: first\n\n"
            await asyncio.wait_for(allow_next.wait(), timeout=2.0)
            yield "data: second\n\n"

        return StreamingResponse(gen(), media_type="text/event-stream")

    sent_chunks: list[bytes] = []
    started_headers: dict[str, str] = {}

    async def send(message: Message) -> None:
        if message["type"] == "http.response.start":
            started_headers.update(
                {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in message["headers"]}
            )
        elif message["type"] == "http.response.body":
            body = message.get("body", b"")
            if body:
                sent_chunks.append(body)
                chunk_seen.set()

    scope: Scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": "/events",
        "raw_path": b"/events",
        "query_string": b"",
        "headers": [(b"accept-encoding", b"gzip")],
        "client": ("127.0.0.1", 51234),
        "server": ("localhost", 8765),
    }

    try:
        async with anyio.create_task_group() as tg:
            tg.start_soon(inner_app, scope, _make_receive(disconnect_event), send)
            with anyio.fail_after(2.0):
                await chunk_seen.wait()
            assert sent_chunks == [b"data: first\n\n"]
            assert "content-encoding" not in started_headers
            allow_next.set()
    finally:
        allow_next.set()
        disconnect_event.set()

    assert sent_chunks == [b"data: first\n\n", b"data: second\n\n"]


def test_cache_control_matrix_exact(tmp_path):
    app, _state, dist_dir, static_dir, assets_dir = _build_isolated_app(tmp_path)

    (dist_dir / "index.html").write_text("<html>root</html>", encoding="utf-8")
    (dist_dir / "robots.txt").write_text("User-agent: *", encoding="utf-8")
    (dist_dir / "favicon.ico").write_bytes(b"ico-bytes")
    (dist_dir / "editor").mkdir()
    (dist_dir / "editor" / "index.html").write_text("<html>editor</html>", encoding="utf-8")
    (dist_dir / "settings").mkdir()
    (dist_dir / "settings" / "index.html").write_text("<html>settings</html>", encoding="utf-8")
    (dist_dir / "__nuxt_content" / "changelog").mkdir(parents=True)
    (dist_dir / "__nuxt_content" / "changelog" / "sql_dump.txt").write_text("sql", encoding="utf-8")

    (dist_dir / "_nuxt" / "builds" / "meta").mkdir(parents=True)
    (dist_dir / "_nuxt" / "builds" / "latest.json").write_text('{"id":"1"}', encoding="utf-8")
    (dist_dir / "_nuxt" / "builds" / "meta" / "abc.json").write_text('{"id":"abc"}', encoding="utf-8")
    (dist_dir / "_nuxt" / "chunk.abcd.js").write_text("console.log(1);", encoding="utf-8")
    (dist_dir / "_nuxt" / "app.abcd.css").write_text("body{}", encoding="utf-8")

    (static_dir / "output" / "render.mp4").write_bytes(b"mp4-bytes")
    (assets_dir / "sources" / "cover.jpg").write_bytes(b"jpg-bytes")

    client = TestClient(app)

    assert client.get("/_nuxt/builds/latest.json").headers.get("cache-control") == "no-cache"
    assert (
        client.get("/_nuxt/chunk.abcd.js").headers.get("cache-control")
        == "public, max-age=31536000, immutable"
    )
    assert (
        client.get("/_nuxt/app.abcd.css").headers.get("cache-control")
        == "public, max-age=31536000, immutable"
    )
    assert (
        client.get("/_nuxt/builds/meta/abc.json").headers.get("cache-control")
        == "public, max-age=31536000, immutable"
    )

    for path in [
        "/",
        "/editor",
        "/editor/",
        "/settings",
        "/unknown/spa/route",
        "/__nuxt_content/changelog/sql_dump.txt",
        "/robots.txt",
        "/favicon.ico",
        "/static/output/render.mp4",
        "/assets/sources/cover.jpg",
    ]:
        res = client.get(path)
        assert res.status_code == 200, f"Unexpected status for {path}: {res.status_code}"
        assert res.headers.get("cache-control") == "no-cache", f"Wrong Cache-Control for {path}"

    api_res = client.get("/api")
    assert api_res.status_code == 200
    assert "cache-control" not in api_res.headers


def test_cache_control_latest_json_case_insensitive(tmp_path):
    app, state, dist_dir, _static_dir, _assets_dir = _build_isolated_app(tmp_path)
    (dist_dir / "_nuxt" / "builds").mkdir(parents=True)
    (dist_dir / "_nuxt" / "builds" / "LATEST.json").write_text('{"id":"upper"}', encoding="utf-8")

    client = TestClient(app)
    res_upper = client.get("/_nuxt/builds/LATEST.json")
    assert res_upper.status_code == 200
    assert res_upper.headers.get("cache-control") == "no-cache"

    second_dist = tmp_path / "dist_mixed"
    (second_dist / "_nuxt" / "Builds").mkdir(parents=True)
    (second_dist / "_nuxt" / "Builds" / "Latest.JSON").write_text('{"id":"mixed"}', encoding="utf-8")
    state["dist"] = str(second_dist)

    res_mixed = client.get("/_nuxt/Builds/Latest.JSON")
    assert res_mixed.status_code == 200
    assert res_mixed.headers.get("cache-control") == "no-cache"


def test_304_not_modified_and_head_across_spa_and_static(tmp_path):
    app, _state, dist_dir, static_dir, assets_dir = _build_isolated_app(tmp_path)

    (dist_dir / "index.html").write_text("<html>root</html>", encoding="utf-8")
    (dist_dir / "robots.txt").write_text("User-agent: *", encoding="utf-8")
    (dist_dir / "editor").mkdir()
    (dist_dir / "editor" / "index.html").write_text("<html>editor</html>", encoding="utf-8")
    (dist_dir / "_nuxt" / "builds").mkdir(parents=True)
    (dist_dir / "_nuxt" / "builds" / "latest.json").write_text('{"id":"1"}', encoding="utf-8")
    (dist_dir / "_nuxt" / "app.hash.js").write_text("export default 1;", encoding="utf-8")
    (static_dir / "output" / "video.mp4").write_bytes(b"video-data")
    (assets_dir / "clips" / "thumb.jpg").write_bytes(b"thumb-data")

    client = TestClient(app)

    targets = [
        ("/", "no-cache"),
        ("/editor", "no-cache"),
        ("/unknown/route", "no-cache"),
        ("/robots.txt", "no-cache"),
        ("/_nuxt/builds/latest.json", "no-cache"),
        ("/_nuxt/app.hash.js", "public, max-age=31536000, immutable"),
        ("/static/output/video.mp4", "no-cache"),
        ("/assets/clips/thumb.jpg", "no-cache"),
    ]

    for path, expected_cc in targets:
        get_res = client.get(path)
        assert get_res.status_code == 200
        etag = get_res.headers.get("etag")
        last_modified = get_res.headers.get("last-modified")
        assert etag
        assert last_modified
        assert get_res.headers.get("cache-control") == expected_cc

        head_res = client.head(path)
        assert head_res.status_code == 200
        assert head_res.content == b""
        assert head_res.headers.get("etag") == etag
        assert head_res.headers.get("cache-control") == expected_cc
        assert head_res.headers.get("content-length") == str(len(get_res.content))

        res_304 = client.get(path, headers={"If-None-Match": etag})
        assert res_304.status_code == 304
        assert res_304.content == b""
        assert res_304.headers.get("etag") == etag
        assert res_304.headers.get("cache-control") == expected_cc

        res_304_weak = client.get(path, headers={"If-None-Match": f"W/{etag}"})
        assert res_304_weak.status_code == 304

        res_304_ims = client.get(path, headers={"If-Modified-Since": last_modified})
        assert res_304_ims.status_code == 304


def test_traversal_and_symlink_escapes_return_404(tmp_path):
    app, _state, dist_dir, static_dir, assets_dir = _build_isolated_app(tmp_path)

    (dist_dir / "index.html").write_text("<html>SPA</html>", encoding="utf-8")
    (dist_dir / "_nuxt").mkdir()
    (dist_dir / "_nuxt" / "app.js").write_text("console.log(1);", encoding="utf-8")

    secret_file = tmp_path / "secret.env"
    secret_file.write_text("GEMINI_API_KEY=secret", encoding="utf-8")

    os.symlink(str(secret_file), str(dist_dir / "leak.txt"))
    os.symlink(str(secret_file), str(dist_dir / "_nuxt" / "leak.js"))
    os.symlink(str(secret_file), str(static_dir / "leak.mp4"))
    os.symlink(str(secret_file), str(assets_dir / "leak.jpg"))

    client = TestClient(app)

    traversal_paths = [
        "/%2e%2e/%2e%2e/package.json",
        "/..%2f..%2fbackend/.env",
        "/editor/%2e%2e/%2e%2e/package.json",
        "/..%5c..%5csecret.env",
        "/foo%00bar",
        "/leak.txt",
        "/_nuxt/%2e%2e/index.html",
        "/_nuxt/..%2findex.html",
        "/_nuxt/sub/%2e%2e/app.js",
        "/_nuxt/leak.js",
        "/static/%2e%2e/secret.env",
        "/static/leak.mp4",
        "/assets/%2e%2e/secret.env",
        "/assets/leak.jpg",
    ]
    for path in traversal_paths:
        res = client.get(path)
        assert res.status_code == 404, f"Expected 404 for {path}, got {res.status_code}"
        assert "GEMINI_API_KEY" not in res.text
        assert "<html>SPA</html>" not in res.text


def test_missing_nuxt_dir_and_missing_chunk_return_404_never_html(tmp_path):
    app, state, dist_dir, _static_dir, _assets_dir = _build_isolated_app(tmp_path)
    (dist_dir / "index.html").write_text("<html>SPA</html>", encoding="utf-8")

    client = TestClient(app)

    # _nuxt directory does not exist yet
    for path in ["/_nuxt", "/_nuxt/", "/_nuxt/missing.js", "/static", "/assets", "/api/missing"]:
        res = client.get(path)
        assert res.status_code == 404, f"Expected 404 for {path}, got {res.status_code}"
        assert "<html>SPA</html>" not in res.text

    # Without an explicit /api endpoint, SPA fallback also rejects bare /api with 404.
    bare_app = FastAPI()
    FrontendDelivery(
        str(dist_dir),
        static_dir=str(tmp_path / "bare_static"),
        assets_dir=str(tmp_path / "bare_assets"),
    ).register_spa_routes(bare_app)
    bare_client = TestClient(bare_app)
    bare_api = bare_client.get("/api")
    assert bare_api.status_code == 404
    assert "<html>SPA</html>" not in bare_api.text

    # Build _nuxt/ dynamically after app startup
    nuxt_dir = dist_dir / "_nuxt"
    nuxt_dir.mkdir()
    (nuxt_dir / "built-later.js").write_text("console.log('ready');", encoding="utf-8")

    assert client.get("/_nuxt/built-later.js").status_code == 200
    missing_res = client.get("/_nuxt/missing.js")
    assert missing_res.status_code == 404
    assert "<html>SPA</html>" not in missing_res.text

    # Switch frontend_dist dynamically (like monkeypatching main.frontend_dist)
    second_dist = tmp_path / "dist2"
    (second_dist / "_nuxt").mkdir(parents=True)
    (second_dist / "_nuxt" / "v2.js").write_text("console.log('v2');", encoding="utf-8")
    state["dist"] = str(second_dist)

    assert client.get("/_nuxt/v2.js").status_code == 200
    assert client.get("/_nuxt/built-later.js").status_code == 404


def test_root_head_when_index_absent(tmp_path):
    app, _state, _dist_dir, _static_dir, _assets_dir = _build_isolated_app(tmp_path)
    client = TestClient(app)

    get_res = client.get("/")
    assert get_res.status_code == 200
    assert get_res.json() == {"status": "ok", "service": "Yonru API v2"}
    assert get_res.headers.get("cache-control") == "no-cache"

    head_res = client.head("/")
    assert head_res.status_code == 200
    assert head_res.content == b""
    assert head_res.headers.get("content-type") == "application/json"
    assert head_res.headers.get("cache-control") == "no-cache"


def test_main_app_cors_middleware_is_outermost_and_dynamic_nuxt_works(tmp_path, monkeypatch):
    dist_dir = tmp_path / "dist"
    (dist_dir / "_nuxt" / "builds").mkdir(parents=True)
    (dist_dir / "index.html").write_text("<html>Yonru</html>", encoding="utf-8")
    (dist_dir / "_nuxt" / "builds" / "latest.json").write_text('{"id":"live"}', encoding="utf-8")
    (dist_dir / "_nuxt" / "main-chunk.js").write_text("console.log('x');\n" * 60, encoding="utf-8")

    monkeypatch.setattr(main, "frontend_dist", str(dist_dir))
    client = TestClient(main.app)

    preflight = client.options(
        "/api/ready-clips",
        headers={
            "Origin": "http://localhost:3765",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == "http://localhost:3765"

    cors_get = client.get(
        "/_nuxt/main-chunk.js",
        headers={"Origin": "http://localhost:3765", "Accept-Encoding": "gzip"},
    )
    assert cors_get.status_code == 200
    assert cors_get.headers.get("access-control-allow-origin") == "http://localhost:3765"
    assert cors_get.headers.get("content-encoding") == "gzip"
    assert cors_get.headers.get("cache-control") == "public, max-age=31536000, immutable"
    vary_lower = cors_get.headers.get("vary", "").lower()
    assert "accept-encoding" in vary_lower
    assert "origin" in vary_lower

    latest = client.get("/_nuxt/builds/latest.json")
    assert latest.status_code == 200
    assert latest.headers.get("cache-control") == "no-cache"

    missing_cors = client.get(
        "/_nuxt/missing.js",
        headers={"Origin": "http://localhost:3765", "Accept-Encoding": "gzip"},
    )
    assert missing_cors.status_code == 404
    assert missing_cors.headers.get("access-control-allow-origin") == "http://localhost:3765"


def test_abort_active_streams_handles_empty_and_unrelated_paths(tmp_path):
    delivery = FrontendDelivery(
        str(tmp_path / "dist"),
        static_dir=str(tmp_path / "static"),
        assets_dir=str(tmp_path / "assets"),
    )
    assert delivery.abort_active_streams(tmp_path / "assets" / "clips" / "missing") == 0


def test_delete_clip_succeeds_while_range_video_stream_is_open(tmp_path):
    """End-to-end uvicorn repro: DELETE succeeds while a 206 Range stream holds video.mp4 open."""
    import http.client
    import socket
    import threading
    import time

    import uvicorn
    from core.clip_session_store import ClipSessionStore

    assets_dir = tmp_path / "assets"
    static_dir = tmp_path / "static"
    dist_dir = tmp_path / "dist"
    dist_dir.mkdir()
    folder_name = "Test_Source_aM0_dNkMVJ8"
    clip_id = "10_20_Sample_Clip"
    clip_dir = assets_dir / "clips" / folder_name / clip_id
    clip_dir.mkdir(parents=True)
    video_path = clip_dir / "video.mp4"
    video_path.write_bytes(b"\x00" * (8 * 1024 * 1024))
    (clip_dir / "thumbnail.jpg").write_bytes(b"jpg-bytes")
    (clip_dir / "transcript.json").write_text("[]", encoding="utf-8")

    delivery = FrontendDelivery(
        str(dist_dir),
        static_dir=str(static_dir),
        assets_dir=str(assets_dir),
    )
    store = ClipSessionStore(
        clips_dir=str(assets_dir / "clips"),
        output_dir=str(assets_dir),
        on_before_delete=delivery.abort_active_streams,
    )

    test_app = FastAPI()
    delivery.install_middleware(test_app)
    delivery.mount_static_assets(test_app)

    @test_app.delete("/api/ready-clips/{f_name}/{c_id}")
    def _delete_clip(f_name: str, c_id: str):
        try:
            ok = store.delete_clip(f_name, c_id)
            if not ok:
                raise HTTPException(status_code=404, detail="Clip not found")
            return {"status": "deleted", "clip_id": c_id}
        except PermissionError:
            raise HTTPException(status_code=409, detail="Locked")

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()

    config = uvicorn.Config(test_app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()

    try:
        deadline = time.monotonic() + 10.0
        while not server.started and time.monotonic() < deadline:
            time.sleep(0.05)
        assert server.started

        stream_conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            stream_conn.request(
                "GET",
                f"/assets/clips/{folder_name}/{clip_id}/video.mp4",
                headers={"Range": "bytes=0-"},
            )
            stream_resp = stream_conn.getresponse()
            assert stream_resp.status == 206
            first_chunk = stream_resp.read(65536)
            assert len(first_chunk) == 65536

            del_conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            try:
                del_conn.request("DELETE", f"/api/ready-clips/{folder_name}/{clip_id}")
                del_resp = del_conn.getresponse()
                del_body = del_resp.read()
                assert del_resp.status == 200, del_body
            finally:
                del_conn.close()

            assert not clip_dir.exists()
        finally:
            stream_conn.close()
    finally:
        server.should_exit = True
        thread.join(timeout=10)
