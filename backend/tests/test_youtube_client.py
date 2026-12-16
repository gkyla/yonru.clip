import os
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import MagicMock, patch

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.youtube_client import MockYouTubeClient, YouTubeClient
from core.youtube_errors import YouTubeDownloadCancelledError, YouTubeDownloadError


def _make_fake_ydl_cls(
    *,
    extract_fn,
    process_fn=None,
    download_fn=None,
    created_opts=None,
):
    class FakeYoutubeDL:
        def __init__(self, opts):
            self.opts = opts
            if created_opts is not None:
                created_opts.append(opts)

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def extract_info(self, target_url, download=True, process=True):
            return extract_fn(self.opts, target_url, download, process)

        def process_ie_result(self, ie_result, download=True):
            if process_fn is None:
                return ie_result
            return process_fn(self.opts, ie_result, download)

        def download(self, urls):
            if download_fn is not None:
                download_fn(self.opts, urls)

    return FakeYoutubeDL


def test_fetch_transcript_normalizes_overlapping_captions_monotonically():
    """Rolling YouTube captions are clamped to prevent overlapping or backward word timestamps."""
    raw_captions = [
        {"start": 0.12, "duration": 3.68, "text": "Yuk sekarang kita mulai"},
        {"start": 1.80, "duration": 3.40, "text": "makannya kita atur"},
        {"start": 3.80, "duration": 2.32, "text": "kalimat terakhir"},
    ]

    mock_transcript = MagicMock()
    mock_transcript.language = "Indonesian"
    mock_transcript.fetch.return_value = raw_captions

    mock_list = MagicMock()
    mock_list.find_transcript.return_value = mock_transcript

    with patch("youtube_transcript_api.YouTubeTranscriptApi") as mock_api_cls:
        mock_api_cls.return_value.list.return_value = mock_list
        words = YouTubeClient().fetch_transcript("video_123")

    assert [w["text"] for w in words] == [
        "Yuk", "sekarang", "kita", "mulai",
        "makannya", "kita", "atur",
        "kalimat", "terakhir",
    ]

    for i, word in enumerate(words):
        assert word["duration"] >= 0.0
        if i > 0:
            prev_end = words[i - 1]["start"] + words[i - 1]["duration"]
            assert word["start"] >= words[i - 1]["start"]
            assert word["start"] >= prev_end - 1e-6

    # First caption's words fit before second caption starts at 1.80s
    assert words[3]["start"] + words[3]["duration"] <= 1.80 + 1e-6
    # Second caption's words start at 1.80s and end before third caption starts at 3.80s
    assert abs(words[4]["start"] - 1.80) < 1e-6
    assert words[6]["start"] + words[6]["duration"] <= 3.80 + 1e-6


def test_get_video_info_fast_passes_noplaylist_returns_duration_and_reuses_cache_across_qualities(tmp_path):
    """One raw extract_info feeds get_video_info_fast + 360p + 1080p even if yt-dlp mutates ie_result."""
    url = "https://www.youtube.com/watch?v=abc123def45"
    raw_ie_result = {
        "id": "abc123def45",
        "title": "Deep Module Talk",
        "channel": "Tech Channel",
        "duration": 185,
        "formats": [{"format_id": "18", "ext": "mp4", "height": 360}],
    }
    created_ydl_opts = []
    extract_calls = []
    process_calls = []
    download_calls = []

    def extract_fn(_opts, target_url, download, process):
        extract_calls.append((target_url, download, process))
        return raw_ie_result

    def process_fn(opts, ie_result, download):
        process_calls.append((download, opts.get("format"), ie_result["formats"][0]["format_id"]))
        # Simulate yt-dlp mutating ie_result in place during download processing
        ie_result["formats"].clear()
        ie_result["requested_formats"] = [{"format_id": "mutated"}]
        return ie_result

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=extract_fn,
        process_fn=process_fn,
        download_fn=lambda _opts, urls: download_calls.append(list(urls)),
        created_opts=created_ydl_opts,
    )

    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        info = client.get_video_info_fast(url)
        client.download_video(url, str(tmp_path), quality="360p")
        client.download_video(url, str(tmp_path), quality="1080p")

    assert info == {
        "title": "Deep Module Talk",
        "id": "abc123def45",
        "channel": "Tech Channel",
        "duration": 185.0,
    }
    assert extract_calls == [(url, False, False)]
    assert len(process_calls) == 2
    assert process_calls[0][0] is True
    assert process_calls[1][0] is True
    assert download_calls == []
    assert len(created_ydl_opts) == 3
    for opts in created_ydl_opts:
        assert opts.get("noplaylist") is True
        assert "no_playlist" not in opts


def test_download_video_evicts_all_keys_on_corrupt_cache_and_falls_back_to_download(tmp_path):
    """If process_ie_result raises, download_video evicts primary and secondary ID keys and falls back to ydl.download."""
    redirect_url = "https://example.invalid/custom-redirect"
    canonical_url = "https://www.youtube.com/watch?v=abc123def45"
    raw_ie_result = {
        "id": "abc123def45",
        "title": "Fallback Video",
        "channel": "Chan",
        "duration": 90.0,
        "formats": [{"format_id": "18"}],
    }
    process_attempts = 0
    download_calls = []

    def process_fn(_opts, _ie_result, _download):
        nonlocal process_attempts
        process_attempts += 1
        raise RuntimeError("stale stream signature")

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: raw_ie_result,
        process_fn=process_fn,
        download_fn=lambda _opts, urls: download_calls.append(list(urls)),
    )

    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        client.get_video_info_fast(redirect_url)
        client.download_video(redirect_url, str(tmp_path), quality="360p")
        # Subsequent download by canonical ID URL also sees secondary key evicted
        client.download_video(canonical_url, str(tmp_path), quality="1080p")

    assert process_attempts == 1
    assert download_calls == [[redirect_url], [canonical_url]]


def test_download_video_ignores_expired_cached_ie_result(tmp_path):
    """Expired cached ie_result entries are evicted and download_video falls back to ydl.download."""
    url = "https://www.youtube.com/watch?v=ttl12345678"
    now = [100.0]
    process_calls = []
    download_calls = []

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {
            "id": "ttl12345678",
            "title": "TTL Video",
            "channel": "TTL Chan",
            "duration": 60,
            "formats": [{"format_id": "18"}],
        },
        process_fn=lambda _opts, ie_result, download: (process_calls.append(download), ie_result)[1],
        download_fn=lambda _opts, urls: download_calls.append(list(urls)),
    )

    client = YouTubeClient(info_cache_ttl_seconds=30.0, clock=lambda: now[0])
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        client.get_video_info_fast(url)
        now[0] = 135.0
        client.download_video(url, str(tmp_path), quality="360p")

    assert process_calls == []
    assert download_calls == [[url]]


def test_youtube_client_info_cache_evicts_lru_and_is_thread_safe(tmp_path):
    """Cache enforces info_cache_max_entries via LRU eviction and safely handles concurrent lookups/downloads."""
    urls = [
        "https://www.youtube.com/watch?v=vid00000001",
        "https://www.youtube.com/watch?v=vid00000002",
        "https://www.youtube.com/watch?v=vid00000003",
    ]
    process_ids = []
    download_calls = []

    def extract_fn(_opts, target_url, _dl, _proc):
        vid = target_url.split("v=")[-1]
        return {"id": vid, "title": vid, "channel": "C", "duration": 60, "formats": [{"format_id": "18"}]}

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=extract_fn,
        process_fn=lambda _opts, ie_result, _dl: (process_ids.append(ie_result["id"]), ie_result)[1],
        download_fn=lambda _opts, dl_urls: download_calls.append(list(dl_urls)),
    )

    client = YouTubeClient(info_cache_max_entries=2)
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        client.get_video_info_fast(urls[0])
        client.get_video_info_fast(urls[1])
        # Refresh vid1 via download_video so vid2 becomes least-recently-used
        client.download_video(urls[0], str(tmp_path), quality="360p")
        client.get_video_info_fast(urls[2])

        # vid2 was evicted when vid3 arrived; vid1 and vid3 stay cached
        client.download_video(urls[1], str(tmp_path), quality="360p")
        with ThreadPoolExecutor(max_workers=4) as pool:
            f1 = pool.submit(client.download_video, urls[0], str(tmp_path), "1080p")
            f2 = pool.submit(client.download_video, urls[2], str(tmp_path), "1080p")
            f3 = pool.submit(client.get_video_info_fast, urls[0])
            f1.result()
            f2.result()
            assert f3.result()["id"] == "vid00000001"

    assert download_calls == [[urls[1]]]
    assert sorted(process_ids) == ["vid00000001", "vid00000001", "vid00000003"]


def test_get_video_info_fast_resolves_non_video_type_without_caching(tmp_path):
    """Non-video _type responses (playlist/url) resolve via process_ie_result(download=False) and are not cached."""
    url = "https://www.youtube.com/watch?v=lst12345678"
    process_calls = []
    download_calls = []

    def process_fn(_opts, ie_result, download):
        process_calls.append((ie_result.get("_type"), download))
        if not download:
            return {
                "id": "lst12345678",
                "title": "Resolved Redirect",
                "uploader": "Uploader Name",
                "duration": 240.5,
            }
        raise AssertionError("Non-video result should not be re-processed for download")

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {
            "_type": "url",
            "url": "https://www.youtube.com/watch?v=lst12345678",
            "id": "lst12345678",
        },
        process_fn=process_fn,
        download_fn=lambda _opts, urls: download_calls.append(list(urls)),
    )

    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        info = client.get_video_info_fast(url)
        client.download_video(url, str(tmp_path), quality="360p")

    assert info == {
        "title": "Resolved Redirect",
        "id": "lst12345678",
        "channel": "Uploader Name",
        "duration": 240.5,
    }
    assert process_calls == [("url", False)]
    assert download_calls == [[url]]


def test_mock_youtube_client_preserves_optional_duration():
    client_with_dur = MockYouTubeClient(
        mock_info={"title": "Mock", "id": "vid12345678", "channel": "Chan", "duration": 142.5}
    )
    assert client_with_dur.get_video_info_fast("https://youtube.com/watch?v=vid12345678") == {
        "title": "Mock",
        "id": "vid12345678",
        "channel": "Chan",
        "duration": 142.5,
    }

    client_without_dur = MockYouTubeClient()
    assert client_without_dur.get_video_info_fast("https://youtube.com/watch?v=vid12345678") == {
        "title": "Mock Video",
        "id": "mock_id_123",
        "channel": "Mock Channel",
        "duration": None,
    }


def test_download_video_reports_fragment_progress_when_total_bytes_missing(tmp_path):
    """Fragmented streams without total_bytes fall back to fragment_index/fragment_count and emit finished ticks."""
    url = "https://www.youtube.com/watch?v=frag1234567"
    recorded_progress = []

    def download_fn(opts, _urls):
        hook = opts["progress_hooks"][0]
        hook({
            "status": "downloading",
            "filename": "full.f137.mp4",
            "downloaded_bytes": 1024,
            "fragment_index": 5,
            "fragment_count": 10,
        })
        hook({
            "status": "finished",
            "filename": "full.f137.mp4",
        })
        hook({
            "status": "downloading",
            "filename": "full.f140.m4a",
            "downloaded_bytes": 512,
            "fragment_index": 5,
            "fragment_count": 10,
        })

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {},
        download_fn=download_fn,
    )

    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        client.download_video(url, str(tmp_path), quality="1080p", progress_callback=recorded_progress.append)

    assert recorded_progress == [45.0, 90.0, 94.5]


def test_download_video_configures_mp4_remux_postprocessor(tmp_path):
    """download_video configures FFmpegVideoRemuxer to remux single-stream non-MP4 fallbacks into MP4."""
    url = "https://www.youtube.com/watch?v=remux123456"
    created_opts = []

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {},
        download_fn=lambda _opts, _urls: None,
        created_opts=created_opts,
    )

    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        client.download_video(url, str(tmp_path), quality="1080p")

    assert created_opts
    assert {"key": "FFmpegVideoRemuxer", "preferedformat": "mp4"} in created_opts[0].get("postprocessors", [])


def test_get_video_info_fast_reuses_info_cache_on_repeated_calls():
    url = "https://www.youtube.com/watch?v=dup12345678"
    extract_calls = []

    def extract_fn(_opts, target_url, download, process):
        extract_calls.append((target_url, download, process))
        return {
            "id": "dup12345678",
            "title": "Cached Fast Info",
            "channel": "Studio Channel",
            "duration": 312,
            "formats": [{"format_id": "18", "ext": "mp4", "height": 360}],
        }

    fake_ydl = _make_fake_ydl_cls(extract_fn=extract_fn)
    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        first = client.get_video_info_fast(url)
        second = client.get_video_info_fast("https://youtu.be/dup12345678")

    assert extract_calls == [(url, False, False)]
    expected = {
        "title": "Cached Fast Info",
        "id": "dup12345678",
        "channel": "Studio Channel",
        "duration": 312.0,
    }
    assert first == expected
    assert second == expected


def test_download_video_forwards_rich_eta_detail_to_two_arg_callbacks_only(tmp_path):
    url = "https://www.youtube.com/watch?v=eta12345678"
    rich_events = []
    one_arg_events = []

    def two_arg_cb(percent, detail):
        rich_events.append((percent, detail))

    def one_arg_cb(percent):
        one_arg_events.append(percent)

    def download_fn(opts, _urls):
        hook = opts["progress_hooks"][0]
        hook({
            "status": "downloading",
            "filename": "preview.mp4",
            "downloaded_bytes": 500_000,
            "total_bytes": 1_000_000,
            "eta": 8.4,
            "speed": 60_000.0,
        })
        # Missing explicit eta -> derived from (total - downloaded) / speed
        hook({
            "status": "downloading",
            "filename": "preview.mp4",
            "downloaded_bytes": 750_000,
            "total_bytes": 1_000_000,
            "speed": 50_000.0,
        })
        hook({
            "status": "finished",
            "filename": "preview.mp4",
        })

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {},
        download_fn=download_fn,
    )

    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        client.download_video(url, str(tmp_path), quality="360p", progress_callback=two_arg_cb)
        client.download_video(url, str(tmp_path), quality="360p", progress_callback=one_arg_cb)

    assert len(rich_events) == 3
    assert rich_events[0][0] == 45.0
    assert rich_events[0][1]["eta_seconds"] == 8.4
    assert rich_events[0][1]["downloaded_bytes"] == 500_000
    assert rich_events[0][1]["total_bytes"] == 1_000_000
    assert rich_events[1][0] == 67.5
    assert rich_events[1][1]["eta_seconds"] == 5.0
    assert rich_events[2][0] == 90.0
    assert rich_events[2][1]["eta_seconds"] == 0.0
    assert one_arg_events == [45.0, 67.5, 90.0]


def test_download_video_cached_403_evicts_cache_and_reextracts_once(tmp_path):
    url = "https://www.youtube.com/watch?v=c4031234567"
    process_calls = 0
    download_calls = []

    def process_fn(_opts, _ie_result, _download):
        nonlocal process_calls
        process_calls += 1
        raise RuntimeError("ERROR: unable to download video data: HTTP Error 403: Forbidden")

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {
            "id": "c4031234567",
            "title": "Cached 403",
            "channel": "Chan",
            "duration": 60,
            "formats": [{"format_id": "18"}],
        },
        process_fn=process_fn,
        download_fn=lambda opts, urls: download_calls.append((opts.get("cookiefile"), list(urls))),
    )

    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        client.get_video_info_fast(url)
        client.download_video(url, str(tmp_path), quality="360p")
        # Cache should now be evicted so second download goes straight to ydl.download
        client.download_video(url, str(tmp_path), quality="360p")

    assert process_calls == 1
    assert download_calls == [(None, [url]), (None, [url])]


@pytest.mark.parametrize("quality", ["360p", "1080p"])
def test_download_video_403_with_cookies_retries_cookieless_once_and_keeps_cookie_file(
    tmp_path, capsys, quality
):
    url = "https://www.youtube.com/watch?v=ck403123456"
    cookie_file = tmp_path / "cookies.txt"
    original_cookie_content = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tstale"
    cookie_file.write_text(original_cookie_content, encoding="utf-8")

    attempts = []

    def download_fn(opts, urls):
        attempts.append((opts.get("cookiefile"), list(urls)))
        if opts.get("cookiefile") is not None:
            raise RuntimeError("ERROR: unable to download video data: HTTP Error 403: Forbidden")

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {},
        download_fn=download_fn,
    )

    client = YouTubeClient(cookie_path=str(cookie_file))
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        client.download_video(url, str(tmp_path), quality=quality)

    assert attempts == [(str(cookie_file), [url]), (None, [url])]
    assert cookie_file.exists()
    assert cookie_file.read_text(encoding="utf-8") == original_cookie_content
    captured = capsys.readouterr()
    assert "cookies.txt" in captured.out
    assert "stale" in captured.out.lower() or "expired" in captured.out.lower()


def test_download_video_403_after_cookieless_retry_raises_structured_error(tmp_path):
    url = "https://www.youtube.com/watch?v=both4031234"
    cookie_file = tmp_path / "cookies.txt"
    cookie_file.write_text("# Netscape HTTP Cookie File\n", encoding="utf-8")
    attempts = []

    def download_fn(opts, urls):
        attempts.append((opts.get("cookiefile"), list(urls)))
        raise RuntimeError("ERROR: unable to download video data: HTTP Error 403: Forbidden")

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {},
        download_fn=download_fn,
    )

    client = YouTubeClient(cookie_path=str(cookie_file))
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        with pytest.raises(YouTubeDownloadError) as exc_info:
            client.download_video(url, str(tmp_path), quality="360p")

    assert attempts == [(str(cookie_file), [url]), (None, [url])]
    err = exc_info.value
    assert err.detail.origin == "youtube"
    assert err.detail.code == "youtube_forbidden"
    assert "retrying without saved cookies" in err.detail.message
    assert "HTTP Error 403: Forbidden" in (err.detail.raw_error or "")
    assert cookie_file.exists()
    assert cookie_file.read_text(encoding="utf-8") == "# Netscape HTTP Cookie File\n"


def test_download_video_non_403_with_cookies_does_not_retry_cookieless(tmp_path):
    url = "https://www.youtube.com/watch?v=priv1234567"
    cookie_file = tmp_path / "cookies.txt"
    cookie_file.write_text("# Netscape HTTP Cookie File\n", encoding="utf-8")
    attempts = []

    def download_fn(opts, urls):
        attempts.append((opts.get("cookiefile"), list(urls)))
        raise RuntimeError("ERROR: [youtube] priv1234567: Private video")

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {},
        download_fn=download_fn,
    )

    client = YouTubeClient(cookie_path=str(cookie_file))
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        with pytest.raises(YouTubeDownloadError) as exc_info:
            client.download_video(url, str(tmp_path), quality="1080p")

    assert attempts == [(str(cookie_file), [url])]
    assert exc_info.value.detail.origin == "youtube"
    assert exc_info.value.detail.code == "youtube_unavailable"


def test_download_video_cancel_event_aborts_before_start_and_in_progress_hook(tmp_path):
    url = "https://www.youtube.com/watch?v=cncl1234567"
    cookie_file = tmp_path / "cookies.txt"
    cookie_file.write_text("# Netscape HTTP Cookie File\n", encoding="utf-8")
    download_calls = []

    fake_ydl_never = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {},
        download_fn=lambda _opts, urls: download_calls.append(list(urls)),
    )

    # 1. Pre-cancelled event never calls yt-dlp
    pre_cancel = threading.Event()
    pre_cancel.set()
    client = YouTubeClient(cookie_path=str(cookie_file))
    with patch("core.youtube_client._create_youtube_dl", fake_ydl_never):
        with pytest.raises(YouTubeDownloadCancelledError):
            client.download_video(url, str(tmp_path), quality="360p", cancel_event=pre_cancel)
    assert download_calls == []

    # 2. Mid-download cancel with progress_callback=None still attaches progress_hooks and aborts cleanly
    hook_cancel = threading.Event()
    hook_attempts = []

    def download_with_hook(opts, urls):
        hook_attempts.append(opts.get("cookiefile"))
        assert opts.get("progress_hooks"), "progress_hooks must be attached when cancel_event is provided"
        hook_cancel.set()
        opts["progress_hooks"][0]({"status": "downloading", "downloaded_bytes": 100, "total_bytes": 1000})
        raise AssertionError("yt-dlp download should have been aborted by DownloadCancelled")

    fake_ydl_hook = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {},
        download_fn=download_with_hook,
    )

    with patch("core.youtube_client._create_youtube_dl", fake_ydl_hook):
        with pytest.raises(YouTubeDownloadCancelledError):
            client.download_video(url, str(tmp_path), quality="360p", progress_callback=None, cancel_event=hook_cancel)
    assert hook_attempts == [str(cookie_file)]

    # 3. Mid-download cancel with progress_callback stops emitting callbacks
    cb_cancel = threading.Event()
    emitted = []

    def download_with_cb(opts, _urls):
        opts["progress_hooks"][0]({"status": "downloading", "filename": "p.mp4", "downloaded_bytes": 100, "total_bytes": 1000})
        cb_cancel.set()
        opts["progress_hooks"][0]({"status": "downloading", "filename": "p.mp4", "downloaded_bytes": 200, "total_bytes": 1000})

    fake_ydl_cb = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {},
        download_fn=download_with_cb,
    )

    with patch("core.youtube_client._create_youtube_dl", fake_ydl_cb):
        with pytest.raises(YouTubeDownloadCancelledError):
            client.download_video(url, str(tmp_path), quality="360p", progress_callback=emitted.append, cancel_event=cb_cancel)
    assert emitted == [9.0]



