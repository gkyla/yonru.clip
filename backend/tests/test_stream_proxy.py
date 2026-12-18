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
