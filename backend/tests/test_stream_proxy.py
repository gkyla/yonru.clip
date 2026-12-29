import os
import sys
from unittest.mock import MagicMock

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.stream_proxy import StreamProxyService


def _build_http_app(proxy: StreamProxyService) -> FastAPI:
    from fastapi import Request

    api = FastAPI()

    @api.get("/api/stream/{video_id}/info")
    def stream_info(video_id: str):
        return proxy.get_stream_info_sync(video_id)

    @api.api_route("/api/stream/{video_id}/{track}", methods=["GET", "HEAD"])
    async def stream_track(video_id: str, track: str, request: Request):
        return await proxy.proxy_track(
            video_id,
            track,
            request.headers.get("range"),
            method=request.method,
        )

    return api


def test_stream_proxy_info_validates_id_and_returns_relative_urls():
    mock_yt = MagicMock()
    mock_yt.resolve_preview_streams.return_value = {
        "video_id": "dQw4w9WgXcQ",
        "mode": "dash",
        "muxed": False,
        "duration": 212.0,
        "video": {
            "url": "https://rr1.googlevideo.com/secret-video-url",
            "headers": {"User-Agent": "Mozilla/5.0"},
            "mime_type": "video/mp4",
            "width": 1280,
            "height": 720,
            "filesize": 10_000_000,
        },
        "audio": {
            "url": "https://rr1.googlevideo.com/secret-audio-url",
            "headers": {"User-Agent": "Mozilla/5.0"},
            "mime_type": "audio/mp4",
            "filesize": 2_000_000,
        },
    }
    proxy = StreamProxyService(youtube_client=mock_yt)
    client = TestClient(_build_http_app(proxy))

    bad_res = client.get("/api/stream/not-valid-id/info")
    assert bad_res.status_code == 400

    ok_res = client.get("/api/stream/dQw4w9WgXcQ/info")
    assert ok_res.status_code == 200
    payload = ok_res.json()
    assert payload == {
        "video_id": "dQw4w9WgXcQ",
        "mode": "dash",
        "video_url": "/api/stream/dQw4w9WgXcQ/video",
        "audio_url": "/api/stream/dQw4w9WgXcQ/audio",
        "video_mime": "video/mp4",
        "audio_mime": "audio/mp4",
        "width": 1280,
        "height": 720,
        "duration": 212.0,
    }
    assert "googlevideo.com" not in ok_res.text


def test_stream_proxy_clamps_open_ended_range_retries_on_403_and_handles_head():
    seen_upstream_requests = []
    full_video_size = 5_000_000

    def handler(request: httpx.Request) -> httpx.Response:
        seen_upstream_requests.append((request.method, str(request.url), request.headers.get("range"), request.headers.get("user-agent")))
        if "expired=1" in str(request.url):
            return httpx.Response(403, content=b"Forbidden")
        range_hdr = request.headers.get("range")
        assert range_hdr == "bytes=0-2097151"
        body = b"" if request.method == "HEAD" else b"0123456789"
        return httpx.Response(
            206,
            headers={
                "Content-Type": "video/mp4",
                "Content-Length": str(2097152),
                "Content-Range": f"bytes 0-2097151/{full_video_size}",
                "Accept-Ranges": "bytes",
            },
            content=body,
        )

    mock_yt = MagicMock()
    mock_yt.resolve_preview_streams.side_effect = [
        {
            "video_id": "dQw4w9WgXcQ",
            "muxed": False,
            "duration": 212.0,
            "video": {
                "url": "https://rr1.googlevideo.com/v?expired=1",
                "headers": {"User-Agent": "TestAgent/1.0", "Host": "evil.override"},
                "mime_type": "video/mp4",
                "filesize": full_video_size,
            },
            "audio": {
                "url": "https://rr1.googlevideo.com/a?ok=1",
                "headers": {},
                "mime_type": "audio/mp4",
                "filesize": 1_000_000,
            },
        },
        {
            "video_id": "dQw4w9WgXcQ",
            "muxed": False,
            "duration": 212.0,
            "video": {
                "url": "https://rr1.googlevideo.com/v?fresh=1",
                "headers": {"User-Agent": "FreshAgent/2.0"},
                "mime_type": "video/mp4",
                "filesize": full_video_size,
            },
            "audio": {
                "url": "https://rr1.googlevideo.com/a?ok=1",
                "headers": {},
                "mime_type": "audio/mp4",
                "filesize": 1_000_000,
            },
        },
        {
            "video_id": "dQw4w9WgXcQ",
            "muxed": False,
            "duration": 212.0,
            "video": {
                "url": "https://rr1.googlevideo.com/v?fresh=1",
                "headers": {"User-Agent": "FreshAgent/2.0"},
                "mime_type": "video/mp4",
                "filesize": full_video_size,
            },
            "audio": {
                "url": "https://rr1.googlevideo.com/a?ok=1",
                "headers": {},
                "mime_type": "audio/mp4",
                "filesize": 1_000_000,
            },
        },
    ]

    async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    proxy = StreamProxyService(youtube_client=mock_yt, http_client=async_client)
    client = TestClient(_build_http_app(proxy))

    res = client.get("/api/stream/dQw4w9WgXcQ/video", headers={"Range": "bytes=0-"})
    assert res.status_code == 206
    assert res.headers["content-range"] == f"bytes 0-2097151/{full_video_size}"
    assert res.headers["accept-ranges"] == "bytes"
    assert res.content == b"0123456789"
    assert len(seen_upstream_requests) == 2
    assert seen_upstream_requests[1][3] == "FreshAgent/2.0"

    # HEAD request returns 206 with metadata headers and empty body
    head_res = client.head("/api/stream/dQw4w9WgXcQ/video", headers={"Range": "bytes=0-"})
    assert head_res.status_code == 206
    assert head_res.headers["content-range"] == f"bytes 0-2097151/{full_video_size}"
    assert head_res.content == b""

    # Verify force_refresh=True was requested once on the 403 retry
    refresh_calls = [call.kwargs.get("force_refresh") for call in mock_yt.resolve_preview_streams.call_args_list]
    assert refresh_calls == [False, True, False]


def test_stream_proxy_blocks_ssrf_hosts_ip_literals_and_disallowed_redirects():
    requested_urls = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested_urls.append(str(request.url))
        if "redirect-bad" in str(request.url):
            return httpx.Response(302, headers={"Location": "http://127.0.0.1:8000/internal"})
        if "redirect-good" in str(request.url):
            return httpx.Response(302, headers={"Location": "https://rr2.googlevideo.com/final-chunk"})
        return httpx.Response(206, headers={"Content-Type": "video/mp4"}, content=b"ok-bytes")

    async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    mock_yt = MagicMock()

    # 1. Disallowed initial host is blocked before any upstream HTTP call
    mock_yt.resolve_preview_streams.return_value = {
        "video_id": "dQw4w9WgXcQ",
        "muxed": True,
        "video": {"url": "https://169.254.169.254/latest/meta-data", "headers": {}},
        "audio": None,
    }
    proxy = StreamProxyService(youtube_client=mock_yt, http_client=async_client)
    client = TestClient(_build_http_app(proxy))
    res_ip = client.get("/api/stream/dQw4w9WgXcQ/video")
    assert res_ip.status_code == 502
    assert requested_urls == []

    # 2. Disallowed redirect target is blocked before following
    mock_yt.resolve_preview_streams.return_value = {
        "video_id": "dQw4w9WgXcQ",
        "muxed": True,
        "video": {"url": "https://rr1.googlevideo.com/redirect-bad", "headers": {}},
        "audio": None,
    }
    res_bad_redir = client.get("/api/stream/dQw4w9WgXcQ/video")
    assert res_bad_redir.status_code == 502
    assert requested_urls == ["https://rr1.googlevideo.com/redirect-bad"]

    # 3. Allowlisted googlevideo redirect target succeeds
    requested_urls.clear()
    mock_yt.resolve_preview_streams.return_value = {
        "video_id": "dQw4w9WgXcQ",
        "muxed": True,
        "video": {"url": "https://rr1.googlevideo.com/redirect-good", "headers": {}},
        "audio": None,
    }
    res_good_redir = client.get("/api/stream/dQw4w9WgXcQ/video")
    assert res_good_redir.status_code == 206
    assert res_good_redir.content == b"ok-bytes"
    assert requested_urls == [
        "https://rr1.googlevideo.com/redirect-good",
        "https://rr2.googlevideo.com/final-chunk",
    ]


def test_stream_proxy_caches_ranges_invalidates_on_format_mismatch_and_serves_loopback(tmp_path):
    from core.preview_stream_cache import PreviewStreamCache, StreamIdentity

    video_payload = bytes([i % 251 for i in range(64)])
    audio_payload = bytes([(i * 3) % 251 for i in range(32)])
    upstream_hits = []
    active_format = ["137"]

    def handler(request: httpx.Request) -> httpx.Response:
        url_str = str(request.url)
        rng = request.headers.get("range")
        upstream_hits.append((url_str, rng))
        if "fmt=137" in url_str and active_format[0] != "137":
            return httpx.Response(403, content=b"Expired")
        data = audio_payload if "/audio" in url_str else (
            bytes([255 - (i % 251) for i in range(64)]) if "fmt=248" in url_str else video_payload
        )
        total = len(data)
        if rng and rng.startswith("bytes="):
            s_str, e_str = rng[6:].split("-", 1)
            s = int(s_str)
            e = int(e_str) if e_str else total - 1
            e = min(e, total - 1)
            chunk = data[s : e + 1]
            return httpx.Response(
                206,
                headers={
                    "Content-Type": "video/mp4" if "/video" in url_str else "audio/mp4",
                    "Content-Length": str(len(chunk)),
                    "Content-Range": f"bytes {s}-{e}/{total}",
                    "Accept-Ranges": "bytes",
                },
                content=b"" if request.method == "HEAD" else chunk,
            )
        return httpx.Response(
            200,
            headers={"Content-Type": "video/mp4", "Content-Length": str(total)},
            content=data,
        )

    def resolve_fn(_url: str, *, force_refresh: bool = False):
        fmt = active_format[0]
        return {
            "video_id": "dQw4w9WgXcQ",
            "muxed": False,
            "duration": 10.0,
            "video": {
                "url": f"https://rr1.googlevideo.com/video?fmt={fmt}",
                "format_id": fmt,
                "headers": {"User-Agent": "CacheTest/1.0"},
                "mime_type": "video/mp4",
                "width": 1920,
                "height": 1080,
                "filesize": len(video_payload),
            },
            "audio": {
                "url": "https://rr1.googlevideo.com/audio?fmt=140",
                "format_id": "140",
                "headers": {},
                "mime_type": "audio/mp4",
                "filesize": len(audio_payload),
            },
        }

    mock_yt = MagicMock()
    mock_yt.resolve_preview_streams.side_effect = resolve_fn

    cache = PreviewStreamCache(
        cache_dir=str(tmp_path / "stream_cache"),
        video_chunk_bytes=16,
        audio_chunk_bytes=16,
    )
    sync_client = httpx.Client(transport=httpx.MockTransport(handler))
    proxy = StreamProxyService(
        youtube_client=mock_yt,
        cache=cache,
        sync_http_client=sync_client,
    )
    client = TestClient(_build_http_app(proxy))

    # First read populates chunks 0 and 1 (bytes 0..31)
    r1 = client.get("/api/stream/dQw4w9WgXcQ/video", headers={"Range": "bytes=0-31"})
    assert r1.status_code == 206
    assert r1.content == video_payload[:32]
    assert len(upstream_hits) == 2  # two 16-byte chunks

    # Second read of overlapping slice serves 100% from cache (zero upstream requests)
    upstream_hits.clear()
    r2 = client.get("/api/stream/dQw4w9WgXcQ/video", headers={"Range": "bytes=8-23"})
    assert r2.status_code == 206
    assert r2.content == video_payload[8:24]
    assert upstream_hits == []

    # Loopback session reuses cached chunks for 0..31 and fetches only missing chunks
    bundle = resolve_fn("https://youtube.com/watch?v=dQw4w9WgXcQ")
    misses = []
    with proxy.open_loopback_session(
        "dQw4w9WgXcQ",
        bundle,
        start_time=0.0,
        end_time=4.0,
        on_miss=lambda _t, s, e: misses.append((s, e)),
    ) as session:
        assert session is not None
        with httpx.Client() as local_http:
            cached_res = local_http.get(session.video_url, headers={"Range": "bytes=0-31"})
            assert cached_res.status_code == 206
            assert cached_res.content == video_payload[:32]
            assert misses == []

            tail_res = local_http.get(session.video_url, headers={"Range": "bytes=32-47"})
            assert tail_res.status_code == 206
            assert tail_res.content == video_payload[32:48]
            assert len(misses) == 1

    # 403 refresh returning a new format_id invalidates old cache and never mixes bytes
    active_format[0] = "248"
    r3 = client.get("/api/stream/dQw4w9WgXcQ/video", headers={"Range": "bytes=0-15"})
    assert r3.status_code == 206
    expected_new = bytes([255 - (i % 251) for i in range(16)])
    assert r3.content == expected_new
    old_id = StreamIdentity("dQw4w9WgXcQ", "video", "137", len(video_payload))
    assert cache.are_ranges_cached(old_id, [(0, 15)]) is False

    sync_client.close()
    import asyncio
    asyncio.run(proxy.aclose())


def test_stream_proxy_prefetch_and_cancel_populate_window(tmp_path):
    import time
    from core.preview_stream_cache import PreviewStreamCache, StreamIdentity

    video_payload = b"V" * 64
    audio_payload = b"A" * 32

    def handler(request: httpx.Request) -> httpx.Response:
        rng = request.headers.get("range")
        data = audio_payload if "/audio" in str(request.url) else video_payload
        total = len(data)
        s_str, e_str = rng[6:].split("-", 1)
        s, e = int(s_str), int(e_str)
        chunk = data[s : e + 1]
        return httpx.Response(
            206,
            headers={
                "Content-Type": "video/mp4" if "/video" in str(request.url) else "audio/mp4",
                "Content-Length": str(len(chunk)),
                "Content-Range": f"bytes {s}-{e}/{total}",
                "Accept-Ranges": "bytes",
            },
            content=chunk,
        )

    mock_yt = MagicMock()
    mock_yt.resolve_preview_streams.return_value = {
        "video_id": "dQw4w9WgXcQ",
        "muxed": False,
        "duration": 10.0,
        "video": {
            "url": "https://rr1.googlevideo.com/video?fmt=137",
            "format_id": "137",
            "headers": {},
            "mime_type": "video/mp4",
            "width": 1920,
            "height": 1080,
            "filesize": len(video_payload),
        },
        "audio": {
            "url": "https://rr1.googlevideo.com/audio?fmt=140",
            "format_id": "140",
            "headers": {},
            "mime_type": "audio/mp4",
            "filesize": len(audio_payload),
        },
    }
    cache = PreviewStreamCache(
        cache_dir=str(tmp_path / "stream_cache"),
        video_chunk_bytes=16,
        audio_chunk_bytes=16,
    )
    sync_client = httpx.Client(transport=httpx.MockTransport(handler))
    proxy = StreamProxyService(
        youtube_client=mock_yt,
        cache=cache,
        sync_http_client=sync_client,
    )
    res = proxy.start_prefetch("dQw4w9WgXcQ", 0.0, 10.0)
    assert res["status"] == "started"

    # Wait briefly for background daemon prefetch to complete
    v_id = StreamIdentity("dQw4w9WgXcQ", "video", "137", len(video_payload))
    a_id = StreamIdentity("dQw4w9WgXcQ", "audio", "140", len(audio_payload))
    deadline = time.time() + 3.0
    while time.time() < deadline:
        if cache.are_ranges_cached(v_id, [(0, 63)]) and cache.are_ranges_cached(a_id, [(0, 31)]):
            break
        time.sleep(0.02)

    assert cache.are_ranges_cached(v_id, [(0, 63)]) is True
    assert cache.are_ranges_cached(a_id, [(0, 31)]) is True
    cancel_res = proxy.cancel_prefetch("dQw4w9WgXcQ")
    assert cancel_res["status"] == "cancelled"
    sync_client.close()


def test_stream_proxy_disconnect_mid_chunk_does_not_raise_generator_error(tmp_path):
    import asyncio
    import threading
    import time
    from fastapi.responses import StreamingResponse
    from core.preview_stream_cache import PreviewStreamCache, StreamIdentity

    payload = bytes([i % 251 for i in range(64)])
    chunk_started = threading.Event()
    release_chunk = threading.Event()

    def handler(request: httpx.Request) -> httpx.Response:
        rng = request.headers.get("range", "bytes=0-15")
        s_str, e_str = rng[6:].split("-", 1)
        s, e = int(s_str), int(e_str)
        if s >= 16:
            chunk_started.set()
            release_chunk.wait(timeout=2.0)
        chunk = payload[s : e + 1]
        return httpx.Response(
            206,
            headers={
                "Content-Type": "video/mp4",
                "Content-Length": str(len(chunk)),
                "Content-Range": f"bytes {s}-{e}/{len(payload)}",
                "Accept-Ranges": "bytes",
            },
            content=chunk,
        )

    mock_yt = MagicMock()
    mock_yt.resolve_preview_streams.return_value = {
        "video_id": "dQw4w9WgXcQ",
        "muxed": False,
        "duration": 10.0,
        "video": {
            "url": "https://rr1.googlevideo.com/video?fmt=137",
            "format_id": "137",
            "headers": {},
            "mime_type": "video/mp4",
            "width": 1920,
            "height": 1080,
            "filesize": len(payload),
        },
        "audio": {
            "url": "https://rr1.googlevideo.com/audio?fmt=140",
            "format_id": "140",
            "headers": {},
            "mime_type": "audio/mp4",
            "filesize": 32,
        },
    }
    cache = PreviewStreamCache(
        cache_dir=str(tmp_path / "stream_cache"),
        video_chunk_bytes=16,
        audio_chunk_bytes=16,
    )
    sync_client = httpx.Client(transport=httpx.MockTransport(handler))
    proxy = StreamProxyService(
        youtube_client=mock_yt,
        cache=cache,
        sync_http_client=sync_client,
    )

    async def _run() -> None:
        response = await proxy.proxy_track("dQw4w9WgXcQ", "video", "bytes=0-31", method="GET")
        assert isinstance(response, StreamingResponse)

        async def receive():
            await asyncio.to_thread(chunk_started.wait, 2.0)
            await asyncio.sleep(0.05)
            return {"type": "http.disconnect"}

        async def send(_message):
            return None

        try:
            await response(
                {"type": "http", "method": "GET", "path": "/api/stream/dQw4w9WgXcQ/video", "headers": []},
                receive,
                send,
            )
        finally:
            release_chunk.set()
            await asyncio.sleep(0.05)

        await proxy.aclose()

    try:
        asyncio.run(_run())
        # Once the in-flight chunk finishes, the cache entry must be unpinned.
        v_id = StreamIdentity("dQw4w9WgXcQ", "video", "137", len(payload))
        assert cache.are_ranges_cached(v_id, [(0, 15)]) is True
        deadline = time.time() + 2.0
        invalidated = False
        while time.time() < deadline:
            if cache.invalidate_track("dQw4w9WgXcQ", "video"):
                invalidated = True
                break
            time.sleep(0.02)
        assert invalidated is True
    finally:
        release_chunk.set()
        sync_client.close()


def test_stream_proxy_cancel_during_first_chunk_unpins_without_generator_error(tmp_path):
    import asyncio
    import threading
    import time
    from core.preview_stream_cache import PreviewStreamCache, StreamIdentity

    payload = bytes([i % 251 for i in range(64)])
    chunk_started = threading.Event()
    release_chunk = threading.Event()

    def handler(request: httpx.Request) -> httpx.Response:
        rng = request.headers.get("range", "bytes=0-15")
        s_str, e_str = rng[6:].split("-", 1)
        s, e = int(s_str), int(e_str)
        chunk_started.set()
        release_chunk.wait(timeout=2.0)
        chunk = payload[s : e + 1]
        return httpx.Response(
            206,
            headers={
                "Content-Type": "video/mp4",
                "Content-Length": str(len(chunk)),
                "Content-Range": f"bytes {s}-{e}/{len(payload)}",
                "Accept-Ranges": "bytes",
            },
            content=chunk,
        )

    mock_yt = MagicMock()
    mock_yt.resolve_preview_streams.return_value = {
        "video_id": "dQw4w9WgXcQ",
        "muxed": False,
        "duration": 10.0,
        "video": {
            "url": "https://rr1.googlevideo.com/video?fmt=137",
            "format_id": "137",
            "headers": {},
            "mime_type": "video/mp4",
            "width": 1920,
            "height": 1080,
            "filesize": len(payload),
        },
        "audio": {
            "url": "https://rr1.googlevideo.com/audio?fmt=140",
            "format_id": "140",
            "headers": {},
            "mime_type": "audio/mp4",
            "filesize": 32,
        },
    }
    cache = PreviewStreamCache(
        cache_dir=str(tmp_path / "stream_cache"),
        video_chunk_bytes=16,
        audio_chunk_bytes=16,
    )
    sync_client = httpx.Client(transport=httpx.MockTransport(handler))
    proxy = StreamProxyService(
        youtube_client=mock_yt,
        cache=cache,
        sync_http_client=sync_client,
    )

    async def _run() -> None:
        task = asyncio.create_task(
            proxy.proxy_track("dQw4w9WgXcQ", "video", "bytes=0-31", method="GET")
        )
        await asyncio.to_thread(chunk_started.wait, 2.0)
        await asyncio.sleep(0.05)
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
        finally:
            release_chunk.set()
            await asyncio.sleep(0.05)
        await proxy.aclose()

    try:
        asyncio.run(_run())
        v_id = StreamIdentity("dQw4w9WgXcQ", "video", "137", len(payload))
        assert cache.are_ranges_cached(v_id, [(0, 15)]) is True
        deadline = time.time() + 2.0
        invalidated = False
        while time.time() < deadline:
            if cache.invalidate_track("dQw4w9WgXcQ", "video"):
                invalidated = True
                break
            time.sleep(0.02)
        assert invalidated is True
    finally:
        release_chunk.set()
        sync_client.close()


def test_stream_proxy_rejects_oversized_200_response_without_buffering_full_body(tmp_path):
    import pytest
    from core.preview_stream_cache import CacheMismatchError, PreviewStreamCache, StreamIdentity

    bytes_read = 0

    class CountingStream(httpx.SyncByteStream):
        def __iter__(self):
            nonlocal bytes_read
            for _ in range(100):
                bytes_read += 1024
                yield b"x" * 1024

    def handler(_request: httpx.Request) -> httpx.Response:
        # Upstream ignores Range bytes=16-31 and returns 200 with a huge stream (no Content-Length)
        return httpx.Response(
            200,
            headers={"Content-Type": "video/mp4"},
            stream=CountingStream(),
        )

    cache = PreviewStreamCache(
        cache_dir=str(tmp_path / "stream_cache"),
        video_chunk_bytes=16,
        audio_chunk_bytes=16,
    )
    sync_client = httpx.Client(transport=httpx.MockTransport(handler))
    proxy = StreamProxyService(
        youtube_client=MagicMock(),
        cache=cache,
        sync_http_client=sync_client,
    )
    try:
        identity = StreamIdentity("dQw4w9WgXcQ", "video", "137", 64)
        spec = {
            "url": "https://rr1.googlevideo.com/video?fmt=137",
            "format_id": "137",
            "headers": {},
            "mime_type": "video/mp4",
            "filesize": 64,
        }
        fetcher = proxy._make_chunk_fetcher("dQw4w9WgXcQ", "video", identity, [spec])
        with pytest.raises(CacheMismatchError):
            fetcher(16, 31)
        assert bytes_read == 0

        # Also cap when c_start == 0 and upstream returns 200 without Content-Length
        with pytest.raises(CacheMismatchError):
            fetcher(0, 15)
        assert bytes_read <= 1024
    finally:
        sync_client.close()


def test_loopback_handler_returns_502_close_on_first_chunk_identity_change_and_closes_on_mid_stream_error(tmp_path):
    import http.client
    import pytest
    from urllib.parse import urlsplit
    from core.preview_stream_cache import PreviewStreamCache

    payload = bytes([i % 251 for i in range(64)])
    call_count = [0]

    def handler(request: httpx.Request) -> httpx.Response:
        call_count[0] += 1
        if call_count[0] == 1:
            return httpx.Response(403)
        rng = request.headers.get("range", "bytes=0-15")
        s_str, e_str = rng[6:].split("-", 1)
        s, e = int(s_str), int(e_str)
        if s >= 16:
            return httpx.Response(500)
        chunk = payload[s : e + 1]
        return httpx.Response(
            206,
            headers={
                "Content-Type": "video/mp4",
                "Content-Length": str(len(chunk)),
                "Content-Range": f"bytes {s}-{e}/{len(payload)}",
                "Accept-Ranges": "bytes",
            },
            content=chunk,
        )

    bundle_v1 = {
        "video_id": "dQw4w9WgXcQ",
        "muxed": True,
        "duration": 10.0,
        "video": {
            "url": "https://rr1.googlevideo.com/video?fmt=137",
            "format_id": "137",
            "headers": {},
            "mime_type": "video/mp4",
            "width": 1920,
            "height": 1080,
            "filesize": len(payload),
        },
        "audio": None,
    }
    bundle_v2 = {
        **bundle_v1,
        "video": {
            **bundle_v1["video"],
            "url": "https://rr1.googlevideo.com/video?fmt=248",
            "format_id": "248",
            "filesize": len(payload) + 16,
        },
    }
    mock_yt = MagicMock()
    mock_yt.resolve_preview_streams.return_value = bundle_v2
    cache = PreviewStreamCache(
        cache_dir=str(tmp_path / "stream_cache"),
        video_chunk_bytes=16,
        audio_chunk_bytes=16,
    )
    sync_client = httpx.Client(transport=httpx.MockTransport(handler))
    proxy = StreamProxyService(
        youtube_client=mock_yt,
        cache=cache,
        sync_http_client=sync_client,
    )
    try:
        with proxy.open_loopback_session("dQw4w9WgXcQ", bundle_v1, start_time=0.0, end_time=10.0) as session:
            assert session is not None
            parsed = urlsplit(session.video_url)
            assert parsed.hostname is not None
            conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=5)
            try:
                conn.request("GET", parsed.path, headers={"Range": "bytes=0-31"})
                resp = conn.getresponse()
                resp.read()
                assert resp.status == 502
                assert (resp.getheader("Connection") or "").lower() == "close"
            finally:
                conn.close()

        # Mid-stream failure on chunk 2 must send Connection: close and close the socket immediately
        call_count[0] = 1  # Next call returns chunk 0 ok, chunk 1 returns 500
        with proxy.open_loopback_session("dQw4w9WgXcQ", bundle_v1, start_time=0.0, end_time=10.0) as session:
            import socket
            assert session is not None
            parsed = urlsplit(session.video_url)
            assert parsed.hostname is not None
            assert parsed.port is not None
            conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=5)
            try:
                conn.request("GET", parsed.path, headers={"Range": "bytes=0-31"})
                resp = conn.getresponse()
                assert resp.status == 206
                assert (resp.getheader("Connection") or "").lower() == "close"
                with pytest.raises(http.client.IncompleteRead) as exc_info:
                    resp.read()
                assert len(exc_info.value.partial) == 16
            finally:
                conn.close()

            # Raw socket check verifies the server actually closed the TCP connection (EOF)
            # instead of leaving a keep-alive socket reusable after a mid-stream failure.
            call_count[0] = 1
            with socket.create_connection((parsed.hostname, parsed.port), timeout=2.0) as sock:
                sock.settimeout(2.0)
                req = (
                    f"GET {parsed.path} HTTP/1.1\r\n"
                    f"Host: {parsed.hostname}:{parsed.port}\r\n"
                    "Range: bytes=0-31\r\n"
                    "Connection: keep-alive\r\n\r\n"
                ).encode("ascii")
                sock.sendall(req)
                chunks = []
                while True:
                    part = sock.recv(4096)
                    if not part:
                        break
                    chunks.append(part)
                raw = b"".join(chunks)
            raw_headers, raw_body = raw.split(b"\r\n\r\n", 1)
            headers_lower = raw_headers.decode("latin-1").lower()
            assert "http/1.1 206" in headers_lower
            assert "connection: close" in headers_lower
            assert len(raw_body) == 16
    finally:
        proxy._shutdown_loopback_server()
        sync_client.close()


def test_stream_proxy_strips_cookie_across_redirect_hosts_and_clamps_closed_range():
    import asyncio
    from core.stream_proxy import _parse_client_range

    # Closed Range must be clamped to max_chunk_bytes when set
    start, end, status = _parse_client_range("bytes=10-999999", filesize=5000, max_chunk_bytes=100)
    assert (start, end, status) == (10, 109, 206)
    # Loopback (max_chunk_bytes=None) stays unclamped
    start2, end2, status2 = _parse_client_range("bytes=10-499", filesize=5000, max_chunk_bytes=None)
    assert (start2, end2, status2) == (10, 499, 206)

    seen_cookies = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_cookies.append((request.url.host, request.headers.get("cookie")))
        if request.url.path == "/start":
            return httpx.Response(302, headers={"location": "https://rr2.googlevideo.com/final"})
        if request.url.path == "/same-host":
            return httpx.Response(302, headers={"location": "https://rr1.googlevideo.com/final"})
        return httpx.Response(206, content=b"x" * 16, headers={"Content-Range": "bytes 0-15/16", "Content-Length": "16"})

    async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    sync_client = httpx.Client(transport=httpx.MockTransport(handler))
    proxy = StreamProxyService(
        youtube_client=MagicMock(),
        http_client=async_client,
        sync_http_client=sync_client,
    )
    spec_cross = {
        "url": "https://rr1.googlevideo.com/start",
        "headers": {"Cookie": "SID=secret", "User-Agent": "TestUA"},
    }
    spec_same = {
        "url": "https://rr1.googlevideo.com/same-host",
        "headers": {"Cookie": "SID=secret", "User-Agent": "TestUA"},
    }
    try:
        # Sync cross-host strips cookie; same-host keeps it
        r1 = proxy._open_upstream_track_sync(stream_spec=spec_cross, start=0, end=15)
        r1.close()
        assert seen_cookies == [
            ("rr1.googlevideo.com", "SID=secret"),
            ("rr2.googlevideo.com", None),
        ]
        seen_cookies.clear()
        r2 = proxy._open_upstream_track_sync(stream_spec=spec_same, start=0, end=15)
        r2.close()
        assert seen_cookies == [
            ("rr1.googlevideo.com", "SID=secret"),
            ("rr1.googlevideo.com", "SID=secret"),
        ]

        # Async cross-host strips cookie
        seen_cookies.clear()
        r3 = asyncio.run(
            proxy._open_upstream_track(
                method="GET",
                stream_spec=spec_cross,
                range_header="bytes=0-15",
                max_chunk_bytes=1024,
            )
        )
        asyncio.run(r3.aclose())
        assert seen_cookies == [
            ("rr1.googlevideo.com", "SID=secret"),
            ("rr2.googlevideo.com", None),
        ]
    finally:
        sync_client.close()
        asyncio.run(async_client.aclose())


def test_stream_proxy_identity_refresh_and_reader_close_do_not_block_event_loop(tmp_path):
    import asyncio
    import threading
    from core.preview_stream_cache import PreviewStreamCache, StreamIdentity

    payload_v1 = bytes([i % 251 for i in range(64)])
    payload_v2 = bytes([255 - (i % 251) for i in range(64)])
    active_format = ["137"]
    expire_v1 = [False]

    def handler(request: httpx.Request) -> httpx.Response:
        url_str = str(request.url)
        if "fmt=137" in url_str and expire_v1[0]:
            return httpx.Response(403, content=b"Expired")
        data = payload_v2 if "fmt=248" in url_str else payload_v1
        rng = request.headers.get("range", "bytes=0-15")
        s_str, e_str = rng[6:].split("-", 1)
        s, e = int(s_str), int(e_str)
        chunk = data[s : e + 1]
        return httpx.Response(
            206,
            headers={
                "Content-Type": "video/mp4",
                "Content-Length": str(len(chunk)),
                "Content-Range": f"bytes {s}-{e}/{len(data)}",
                "Accept-Ranges": "bytes",
            },
            content=chunk,
        )

    def resolve_fn(_url: str, *, force_refresh: bool = False):
        if force_refresh:
            active_format[0] = "248"
        fmt = active_format[0]
        return {
            "video_id": "dQw4w9WgXcQ",
            "muxed": True,
            "duration": 10.0,
            "video": {
                "url": f"https://rr1.googlevideo.com/video?fmt={fmt}",
                "format_id": fmt,
                "headers": {},
                "mime_type": "video/mp4",
                "width": 1920,
                "height": 1080,
                "filesize": len(payload_v1),
            },
            "audio": None,
        }

    mock_yt = MagicMock()
    mock_yt.resolve_preview_streams.side_effect = resolve_fn
    cache = PreviewStreamCache(
        cache_dir=str(tmp_path / "stream_cache"),
        video_chunk_bytes=16,
        audio_chunk_bytes=16,
    )
    ensure_calls = []
    orig_ensure_identity = cache.ensure_identity

    def spy_ensure_identity(identity: StreamIdentity) -> bool:
        ensure_calls.append((threading.get_ident(), identity))
        return orig_ensure_identity(identity)

    cache.ensure_identity = spy_ensure_identity  # type: ignore[method-assign]
    sync_client = httpx.Client(transport=httpx.MockTransport(handler))
    proxy = StreamProxyService(
        youtube_client=mock_yt,
        cache=cache,
        sync_http_client=sync_client,
    )

    async def _run_body(response) -> bytes:
        chunks = []
        async for chunk in response.body_iterator:
            chunks.append(chunk)
        return b"".join(chunks)

    async def _run() -> None:
        from fastapi.responses import StreamingResponse

        loop_thread = threading.get_ident()
        try:
            # (a) Populate fmt=137 chunk 0, then trigger 403 -> fmt=248 refresh on chunk 1
            r1 = await proxy.proxy_track("dQw4w9WgXcQ", "video", "bytes=0-15", method="GET")
            assert await _run_body(r1) == payload_v1[:16]

            ensure_calls.clear()
            expire_v1[0] = True
            r2 = await proxy.proxy_track("dQw4w9WgXcQ", "video", "bytes=16-31", method="GET")
            assert await _run_body(r2) == payload_v2[16:32]

            assert ensure_calls
            assert all(tid != loop_thread for tid, _ in ensure_calls)
            v2_calls = [ident for _, ident in ensure_calls if ident.format_id == "248"]
            assert len(v2_calls) == 2
            old_id = StreamIdentity("dQw4w9WgXcQ", "video", "137", len(payload_v1))
            assert cache.are_ranges_cached(old_id, [(0, 15)]) is False

            # (b) Hold cache._lock while closing a suspended cached response body off-loop
            from typing import Any

            r3 = await proxy.proxy_track("dQw4w9WgXcQ", "video", "bytes=0-31", method="GET")
            assert isinstance(r3, StreamingResponse)
            body_iter: Any = r3.body_iterator
            first = await body_iter.__anext__()
            assert first == payload_v2[:16]

            lock_acquired = threading.Event()
            release_lock = threading.Event()

            def hold_lock() -> None:
                with cache._lock:
                    lock_acquired.set()
                    release_lock.wait(timeout=3.0)

            holder = threading.Thread(target=hold_lock, daemon=True)
            holder.start()
            assert await asyncio.to_thread(lock_acquired.wait, 2.0) is True

            close_task = asyncio.create_task(body_iter.aclose())
            ticks = 0
            try:
                for _ in range(5):
                    await asyncio.sleep(0.015)
                    ticks += 1
                    assert not close_task.done()
                assert ticks == 5
            finally:
                release_lock.set()
                await close_task
                holder.join(timeout=2.0)

            assert cache.invalidate_track("dQw4w9WgXcQ", "video") is True
        finally:
            await proxy.aclose()

    try:
        asyncio.run(_run())
    finally:
        sync_client.close()


def test_stream_proxy_concurrent_prefetch_respects_worker_bound_coalescing_and_cancel(tmp_path):
    import threading
    import time
    from core.preview_stream_cache import PreviewStreamCache, StreamIdentity

    video_payload = bytes([i % 251 for i in range(96)])
    audio_payload = bytes([(i * 3 + 7) % 251 for i in range(96)])

    def make_bundle(vid: str) -> dict:
        return {
            "video_id": vid,
            "muxed": False,
            "duration": 10.0,
            "video": {
                "url": f"https://rr1.googlevideo.com/video?v={vid}",
                "format_id": "137",
                "headers": {},
                "mime_type": "video/mp4",
                "width": 1920,
                "height": 1080,
                "filesize": len(video_payload),
            },
            "audio": {
                "url": f"https://rr1.googlevideo.com/audio?v={vid}",
                "format_id": "140",
                "headers": {},
                "mime_type": "audio/mp4",
                "filesize": len(audio_payload),
            },
        }

    # (a) Video and audio chunk 0 run concurrently under prefetch_max_workers=2
    state_lock = threading.Lock()
    active_fetches = [0]
    max_active_fetches = [0]
    barrier = threading.Barrier(2, timeout=2.0)

    def concurrent_handler(request: httpx.Request) -> httpx.Response:
        url_str = str(request.url)
        data = audio_payload if "/audio" in url_str else video_payload
        rng = request.headers.get("range", "bytes=0-15")
        s_str, e_str = rng[6:].split("-", 1)
        s, e = int(s_str), int(e_str)
        with state_lock:
            active_fetches[0] += 1
            max_active_fetches[0] = max(max_active_fetches[0], active_fetches[0])
        try:
            if s == 0:
                barrier.wait()
            time.sleep(0.02)
            chunk = data[s : e + 1]
            return httpx.Response(
                206,
                headers={
                    "Content-Type": "video/mp4" if "/video" in url_str else "audio/mp4",
                    "Content-Length": str(len(chunk)),
                    "Content-Range": f"bytes {s}-{e}/{len(data)}",
                    "Accept-Ranges": "bytes",
                },
                content=chunk,
            )
        finally:
            with state_lock:
                active_fetches[0] -= 1

    mock_yt_a = MagicMock()
    mock_yt_a.resolve_preview_streams.return_value = make_bundle("aaaaaaaaaaa")
    cache_a = PreviewStreamCache(
        cache_dir=str(tmp_path / "cache_a"),
        video_chunk_bytes=16,
        audio_chunk_bytes=16,
    )
    sync_client_a = httpx.Client(transport=httpx.MockTransport(concurrent_handler))
    proxy_a = StreamProxyService(
        youtube_client=mock_yt_a,
        cache=cache_a,
        sync_http_client=sync_client_a,
        prefetch_max_workers=2,
    )
    try:
        assert proxy_a.start_prefetch("aaaaaaaaaaa", 0.0, 10.0)["status"] == "started"
        v_id_a = StreamIdentity("aaaaaaaaaaa", "video", "137", len(video_payload))
        a_id_a = StreamIdentity("aaaaaaaaaaa", "audio", "140", len(audio_payload))
        deadline = time.time() + 3.0
        while time.time() < deadline:
            if cache_a.are_ranges_cached(v_id_a, [(0, 95)]) and cache_a.are_ranges_cached(a_id_a, [(0, 95)]):
                break
            time.sleep(0.02)
        assert cache_a.are_ranges_cached(v_id_a, [(0, 95)]) is True
        assert cache_a.are_ranges_cached(a_id_a, [(0, 95)]) is True
        assert max_active_fetches[0] == 2
        assert not barrier.broken
    finally:
        proxy_a.cancel_all_prefetches()
        for t in threading.enumerate():
            if t.name.startswith("stream-prefetch-aaaaaaaaaaa"):
                t.join(timeout=2.0)
        sync_client_a.close()

    # (b) Single-flight coalescing + cancel_prefetch skips unstarted chunks
    fetch_count = [0]
    fetch_lock = threading.Lock()
    both_started = threading.Event()
    release_gate = threading.Event()

    def gated_handler(request: httpx.Request) -> httpx.Response:
        url_str = str(request.url)
        data = audio_payload if "/audio" in url_str else video_payload
        rng = request.headers.get("range", "bytes=0-15")
        s_str, e_str = rng[6:].split("-", 1)
        s, e = int(s_str), int(e_str)
        with fetch_lock:
            fetch_count[0] += 1
            if fetch_count[0] == 2:
                both_started.set()
        release_gate.wait(timeout=3.0)
        chunk = data[s : e + 1]
        return httpx.Response(
            206,
            headers={
                "Content-Type": "video/mp4" if "/video" in url_str else "audio/mp4",
                "Content-Length": str(len(chunk)),
                "Content-Range": f"bytes {s}-{e}/{len(data)}",
                "Accept-Ranges": "bytes",
            },
            content=chunk,
        )

    mock_yt_b = MagicMock()
    mock_yt_b.resolve_preview_streams.return_value = make_bundle("bbbbbbbbbbb")
    cache_b = PreviewStreamCache(
        cache_dir=str(tmp_path / "cache_b"),
        video_chunk_bytes=16,
        audio_chunk_bytes=16,
    )
    sync_client_b = httpx.Client(transport=httpx.MockTransport(gated_handler))
    proxy_b = StreamProxyService(
        youtube_client=mock_yt_b,
        cache=cache_b,
        sync_http_client=sync_client_b,
        prefetch_max_workers=2,
    )
    try:
        assert proxy_b.start_prefetch("bbbbbbbbbbb", 0.0, 10.0)["status"] == "started"
        assert both_started.wait(timeout=2.0) is True

        v_id_b = StreamIdentity("bbbbbbbbbbb", "video", "137", len(video_payload))
        a_id_b = StreamIdentity("bbbbbbbbbbb", "audio", "140", len(audio_payload))
        reader_result = []
        reader_errors = []

        def coalesced_reader() -> None:
            try:
                data = cache_b.read_range(
                    v_id_b,
                    0,
                    15,
                    fetch_chunk=lambda _s, _e: (_ for _ in ()).throw(AssertionError("unexpected duplicate fetch")),
                )
                reader_result.append(data)
            except BaseException as exc:
                reader_errors.append(exc)

        reader_thread = threading.Thread(target=coalesced_reader, daemon=True)
        reader_thread.start()
        time.sleep(0.05)

        assert proxy_b.cancel_prefetch("bbbbbbbbbbb")["status"] == "cancelled"
        release_gate.set()

        reader_thread.join(timeout=2.0)
        for t in threading.enumerate():
            if t.name.startswith("stream-prefetch-bbbbbbbbbbb"):
                t.join(timeout=2.0)

        assert not reader_errors
        assert reader_result == [video_payload[:16]]
        assert fetch_count[0] == 2
        assert cache_b.are_ranges_cached(v_id_b, [(0, 15)]) is True
        assert cache_b.are_ranges_cached(a_id_b, [(0, 15)]) is True
        assert cache_b.are_ranges_cached(v_id_b, [(16, 31)]) is False
        assert cache_b.are_ranges_cached(a_id_b, [(16, 31)]) is False
    finally:
        release_gate.set()
        proxy_b.cancel_all_prefetches()
        for t in threading.enumerate():
            if t.name.startswith("stream-prefetch-bbbbbbbbbbb"):
                t.join(timeout=2.0)
        sync_client_b.close()


def test_loopback_handler_sends_connection_close_and_closes_socket(tmp_path):
    import http.client
    import socket
    from urllib.parse import urlsplit
    from core.preview_stream_cache import PreviewStreamCache

    payload = bytes([i % 251 for i in range(64)])

    def handler(request: httpx.Request) -> httpx.Response:
        rng = request.headers.get("range", "bytes=0-15")
        s_str, e_str = rng[6:].split("-", 1)
        s, e = int(s_str), int(e_str)
        chunk = payload[s : e + 1]
        return httpx.Response(
            206,
            headers={
                "Content-Type": "video/mp4",
                "Content-Length": str(len(chunk)),
                "Content-Range": f"bytes {s}-{e}/{len(payload)}",
                "Accept-Ranges": "bytes",
            },
            content=chunk,
        )

    bundle = {
        "video_id": "dQw4w9WgXcQ",
        "muxed": True,
        "duration": 10.0,
        "video": {
            "url": "https://rr1.googlevideo.com/video?fmt=137",
            "format_id": "137",
            "headers": {},
            "mime_type": "video/mp4",
            "width": 1920,
            "height": 1080,
            "filesize": len(payload),
        },
        "audio": None,
    }
    cache = PreviewStreamCache(
        cache_dir=str(tmp_path / "stream_cache"),
        video_chunk_bytes=16,
        audio_chunk_bytes=16,
    )
    sync_client = httpx.Client(transport=httpx.MockTransport(handler))
    proxy = StreamProxyService(
        youtube_client=MagicMock(),
        cache=cache,
        sync_http_client=sync_client,
    )
    try:
        with proxy.open_loopback_session("dQw4w9WgXcQ", bundle, start_time=0.0, end_time=10.0) as session:
            assert session is not None
            parsed = urlsplit(session.video_url)
            assert parsed.hostname is not None
            assert parsed.port is not None

            conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=5)
            try:
                conn.request("HEAD", parsed.path, headers={"Range": "bytes=0-15"})
                head_resp = conn.getresponse()
                head_resp.read()
                assert head_resp.status == 206
                assert (head_resp.getheader("Connection") or "").lower() == "close"
            finally:
                conn.close()

            with socket.create_connection((parsed.hostname, parsed.port), timeout=2.0) as sock:
                sock.settimeout(2.0)
                req = (
                    f"GET {parsed.path} HTTP/1.1\r\n"
                    f"Host: {parsed.hostname}:{parsed.port}\r\n"
                    "Range: bytes=0-15\r\n"
                    "Connection: keep-alive\r\n\r\n"
                ).encode("ascii")
                sock.sendall(req)
                chunks = []
                while True:
                    part = sock.recv(4096)
                    if not part:
                        break
                    chunks.append(part)
                raw = b"".join(chunks)
            raw_headers, raw_body = raw.split(b"\r\n\r\n", 1)
            headers_lower = raw_headers.decode("latin-1").lower()
            assert "http/1.1 206" in headers_lower
            assert "connection: close" in headers_lower
            assert raw_body == payload[:16]
    finally:
        proxy._shutdown_loopback_server()
        sync_client.close()


def test_loopback_handler_prevents_ffmpeg_soft_seek_even_without_short_seek_flag(tmp_path):
    import shutil
    import subprocess
    import pytest
    from core.preview_stream_cache import PreviewStreamCache

    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        pytest.skip("ffmpeg not available")

    sample_mp4 = tmp_path / "sample.mp4"
    gen = subprocess.run(
        [
            ffmpeg_bin, "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "testsrc2=size=320x180:duration=10:rate=15",
            "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "1M",
            "-g", "15", "-movflags", "+faststart", str(sample_mp4),
        ],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert gen.returncode == 0, gen.stderr
    payload = sample_mp4.read_bytes()
    fsize = len(payload)

    def handler(request: httpx.Request) -> httpx.Response:
        rng = request.headers.get("range", f"bytes=0-{fsize - 1}")
        s_str, e_str = rng[6:].split("-", 1)
        s = int(s_str)
        e = int(e_str) if e_str else fsize - 1
        chunk = payload[s : e + 1]
        return httpx.Response(
            206,
            headers={
                "Content-Type": "video/mp4",
                "Content-Length": str(len(chunk)),
                "Content-Range": f"bytes {s}-{e}/{fsize}",
                "Accept-Ranges": "bytes",
            },
            content=chunk,
        )

    bundle = {
        "video_id": "dQw4w9WgXcQ",
        "muxed": True,
        "duration": 10.0,
        "video": {
            "url": "https://rr1.googlevideo.com/video?fmt=137",
            "format_id": "137",
            "headers": {},
            "mime_type": "video/mp4",
            "width": 320,
            "height": 180,
            "filesize": fsize,
        },
        "audio": None,
    }
    cache = PreviewStreamCache(
        cache_dir=str(tmp_path / "stream_cache"),
        video_chunk_bytes=262144,
        audio_chunk_bytes=131072,
    )
    sync_client = httpx.Client(transport=httpx.MockTransport(handler))
    proxy = StreamProxyService(
        youtube_client=MagicMock(),
        cache=cache,
        sync_http_client=sync_client,
    )
    try:
        with proxy.open_loopback_session("dQw4w9WgXcQ", bundle, start_time=0.0, end_time=10.0) as session:
            assert session is not None
            proc = subprocess.run(
                [
                    ffmpeg_bin, "-hide_banner", "-loglevel", "debug", "-y",
                    "-rw_timeout", "5000000",
                    "-reconnect", "1",
                    "-reconnect_streamed", "1",
                    "-reconnect_delay_max", "2",
                    "-ss", "8.0",
                    "-i", session.video_url,
                    "-frames:v", "1",
                    "-f", "null", "-",
                ],
                capture_output=True,
                text=True,
                timeout=30,
            )
            assert proc.returncode == 0, proc.stderr[-1000:]
            assert "Soft-seeking to offset" not in proc.stderr
    finally:
        proxy._shutdown_loopback_server()
        sync_client.close()
