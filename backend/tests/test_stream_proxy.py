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
