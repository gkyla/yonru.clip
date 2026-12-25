import os
import sys
import threading
import time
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


def test_mock_youtube_client_inherits_noop_validate_download_format():
    client = MockYouTubeClient()
    with patch.object(client, "get_video_info_fast", side_effect=AssertionError("should not call get_video_info_fast")):
        assert client.validate_download_format("https://youtube.com/watch?v=vid12345678", quality="360p") is None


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


def test_download_video_uses_resilient_format_specs_for_360p_and_1080p(tmp_path):
    url = "https://www.youtube.com/watch?v=fmt12345678"
    created_opts = []

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {},
        download_fn=lambda _opts, _urls: None,
        created_opts=created_opts,
    )

    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        client.download_video(url, str(tmp_path), quality="360p")
        client.download_video(url, str(tmp_path), quality="1080p")

    assert created_opts[0]["format"] == (
        "18/bestvideo[height<=360]+bestaudio/best[height<=360][vcodec!=?none]"
        "/worst[height<=720][vcodec!=?none][acodec!=?none]"
        "/worstvideo+bestaudio/worst[vcodec!=?none][acodec!=?none]/best[vcodec!=?none]"
    )
    assert created_opts[1]["format"] == (
        "bestvideo[height=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height=1080]+bestaudio"
        "/bestvideo[width<=1080][height<=1920]+bestaudio/bestvideo[height<=1080]+bestaudio"
        "/bestvideo+bestaudio/best[vcodec!=?none]"
    )


def test_get_video_info_fast_invalidates_cache_when_cookie_file_changes(tmp_path):
    url = "https://www.youtube.com/watch?v=ckchg123456"
    cookie_file = tmp_path / "cookies.txt"
    cookie_file.write_text("# Netscape\nold", encoding="utf-8")
    extract_calls = []

    def extract_fn(opts, target_url, download, process):
        extract_calls.append((opts.get("cookiefile"), target_url))
        return {
            "id": "ckchg123456",
            "title": f"Title {len(extract_calls)}",
            "channel": "Chan",
            "duration": 60,
            "formats": [{"format_id": "18"}],
        }

    fake_ydl = _make_fake_ydl_cls(extract_fn=extract_fn)
    client = YouTubeClient(cookie_path=str(cookie_file))
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        first = client.get_video_info_fast(url)
        second = client.get_video_info_fast(url)
        cookie_file.write_text("# Netscape\nfresh-updated-cookies", encoding="utf-8")
        third = client.get_video_info_fast(url)

    assert first["title"] == "Title 1"
    assert second["title"] == "Title 1"
    assert third["title"] == "Title 2"
    assert len(extract_calls) == 2


@pytest.mark.parametrize(
    "quality,formats",
    [
        (
            "360p",
            [
                {"format_id": "134", "ext": "mp4", "width": 360, "height": 640, "vcodec": "avc1", "acodec": "none", "url": "https://example.invalid/v"},
                {"format_id": "140", "ext": "m4a", "vcodec": "none", "acodec": "mp4a", "url": "https://example.invalid/a"},
            ],
        ),
        (
            "360p",
            [
                {"format_id": "135", "ext": "mp4", "width": 854, "height": 480, "vcodec": "avc1", "acodec": "none", "url": "https://example.invalid/v"},
                {"format_id": "140", "ext": "m4a", "vcodec": "none", "acodec": "mp4a", "url": "https://example.invalid/a"},
            ],
        ),
        (
            "360p",
            [
                {"format_id": "22", "ext": "mp4", "width": 1280, "height": 720, "vcodec": "avc1", "acodec": "mp4a", "url": "https://example.invalid/av"},
            ],
        ),
        (
            "360p",
            [{"format_id": "18", "ext": "mp4", "height": 360, "url": "https://example.invalid/18"}],
        ),
        (
            "1080p",
            [
                {"format_id": "137", "ext": "mp4", "width": 1080, "height": 1920, "vcodec": "avc1", "acodec": "none", "url": "https://example.invalid/v"},
                {"format_id": "140", "ext": "m4a", "vcodec": "none", "acodec": "mp4a", "url": "https://example.invalid/a"},
            ],
        ),
        (
            "1080p",
            [
                {"format_id": "136", "ext": "mp4", "width": 1280, "height": 720, "vcodec": "avc1", "acodec": "none", "url": "https://example.invalid/v"},
                {"format_id": "140", "ext": "m4a", "vcodec": "none", "acodec": "mp4a", "url": "https://example.invalid/a"},
            ],
        ),
    ],
)
def test_validate_download_format_with_real_yt_dlp_accepts_resilient_formats(quality, formats):
    import yt_dlp

    url = "https://www.youtube.com/watch?v=realfmt1234"
    extract_calls = []

    def fake_extract(self_ydl, target_url, download=True, process=True):
        extract_calls.append((target_url, download, process))
        return {
            "id": "realfmt1234",
            "title": "Real Format Video",
            "channel": "Real Chan",
            "duration": 42,
            "webpage_url": url,
            "extractor": "youtube",
            "extractor_key": "Youtube",
            "formats": formats,
        }

    client = YouTubeClient()
    with patch.object(yt_dlp.YoutubeDL, "extract_info", fake_extract):
        fast_info = client.get_video_info_fast(url)
        validated = client.validate_download_format(url, quality=quality)

    assert fast_info["title"] == "Real Format Video"
    assert validated == {
        "title": "Real Format Video",
        "id": "realfmt1234",
        "channel": "Real Chan",
        "duration": 42.0,
    }
    assert len(extract_calls) == 1


def test_validate_download_format_360p_prefers_720p_progressive_over_1080p_dash():
    import yt_dlp

    url = "https://www.youtube.com/watch?v=prog720dash"
    selected_format_ids = []
    original_process = yt_dlp.YoutubeDL.process_ie_result

    def fake_extract(self_ydl, target_url, download=True, process=True):
        return {
            "id": "prog720dash",
            "title": "Prog 720 + DASH 1080",
            "channel": "Test Chan",
            "duration": 30,
            "webpage_url": url,
            "extractor": "youtube",
            "extractor_key": "Youtube",
            "formats": [
                {"format_id": "22", "ext": "mp4", "width": 1280, "height": 720, "vcodec": "avc1", "acodec": "mp4a", "url": "https://example.invalid/22"},
                {"format_id": "137", "ext": "mp4", "width": 1920, "height": 1080, "vcodec": "avc1", "acodec": "none", "url": "https://example.invalid/137"},
                {"format_id": "140", "ext": "m4a", "vcodec": "none", "acodec": "mp4a", "url": "https://example.invalid/140"},
            ],
        }

    def wrapped_process(self_ydl, ie_result, *args, **kwargs):
        result = original_process(self_ydl, ie_result, *args, **kwargs)
        if isinstance(result, dict):
            selected_format_ids.append(result.get("format_id"))
        return result

    client = YouTubeClient()
    with (
        patch.object(yt_dlp.YoutubeDL, "extract_info", fake_extract),
        patch.object(yt_dlp.YoutubeDL, "process_ie_result", wrapped_process),
    ):
        client.get_video_info_fast(url)
        client.validate_download_format(url, quality="360p")

    assert selected_format_ids == ["22"]


@pytest.mark.parametrize(
    "formats",
    [
        [{"format_id": "sb0", "ext": "mhtml", "vcodec": "none", "acodec": "none", "url": "https://example.invalid/sb"}],
        [{"format_id": "140", "ext": "m4a", "vcodec": "none", "acodec": "mp4a", "url": "https://example.invalid/a"}],
    ],
)
def test_validate_download_format_with_real_yt_dlp_rejects_storyboard_and_audio_only(formats):
    import yt_dlp

    url = "https://www.youtube.com/watch?v=nofmt123456"
    extract_calls = []

    def fake_extract(self_ydl, target_url, download=True, process=True):
        extract_calls.append((target_url, download, process))
        return {
            "id": "nofmt123456",
            "title": "Unplayable Video",
            "channel": "Chan",
            "duration": 30,
            "webpage_url": url,
            "extractor": "youtube",
            "extractor_key": "Youtube",
            "formats": formats,
        }

    client = YouTubeClient()
    with patch.object(yt_dlp.YoutubeDL, "extract_info", fake_extract):
        client.get_video_info_fast(url)
        with pytest.raises(YouTubeDownloadError) as exc_info:
            client.validate_download_format(url, quality="360p")

    assert exc_info.value.detail.origin == "youtube"
    assert exc_info.value.detail.code == "youtube_download_error"
    assert exc_info.value.detail.title == "No downloadable video format available"
    assert len(extract_calls) == 1


def test_validate_download_format_happy_path_uses_cached_ie_result_with_zero_extra_extractions(tmp_path):
    url = "https://www.youtube.com/watch?v=pfhit123456"
    raw_ie = {
        "id": "pfhit123456",
        "title": "Cached Pre-flight",
        "channel": "Chan",
        "duration": 95,
        "formats": [{"format_id": "18", "ext": "mp4", "height": 360}],
    }
    extract_calls = []
    process_calls = []
    download_calls = []

    def extract_fn(opts, target_url, download, process):
        extract_calls.append((opts.get("cookiefile"), target_url, download, process))
        return raw_ie

    def process_fn(opts, ie_result, download):
        process_calls.append((opts.get("format"), download, len(ie_result.get("formats", []))))
        # Mutate in place to verify cached dict is deep-copied
        ie_result["formats"].clear()
        return ie_result

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=extract_fn,
        process_fn=process_fn,
        download_fn=lambda _opts, urls: download_calls.append(list(urls)),
    )

    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        fast = client.get_video_info_fast(url)
        validated = client.validate_download_format(url, quality="360p")
        client.download_video(url, str(tmp_path), quality="360p")
        client.download_video(url, str(tmp_path), quality="1080p")

    assert fast == validated
    assert len(extract_calls) == 1
    assert len(process_calls) == 3
    assert [c[1] for c in process_calls] == [False, True, True]
    assert [c[2] for c in process_calls] == [1, 1, 1]
    assert download_calls == []


def test_validate_download_format_recovers_cookieless_reuses_cache_and_resets_on_cookie_update(
    tmp_path, capsys
):
    url = "https://www.youtube.com/watch?v=pfck1234567"
    cookie_file = tmp_path / "cookies.txt"
    original_cookies = "# Netscape\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tstale"
    cookie_file.write_text(original_cookies, encoding="utf-8")

    extract_calls = []
    process_calls = []
    download_calls = []

    def extract_fn(opts, target_url, download, process):
        cf = opts.get("cookiefile")
        extract_calls.append((cf, target_url, download, process))
        if cf == str(cookie_file) and cookie_file.read_text(encoding="utf-8") == original_cookies:
            return {
                "id": "pfck1234567",
                "title": "Stale Cookie Video",
                "channel": "Chan",
                "duration": 120,
                "formats": [{"format_id": "sb0", "ext": "mhtml"}],
            }
        return {
            "id": "pfck1234567",
            "title": "Playable Video",
            "channel": "Chan",
            "duration": 120,
            "formats": [{"format_id": "18", "ext": "mp4", "height": 360}],
        }

    def process_fn(opts, ie_result, download):
        cf = opts.get("cookiefile")
        process_calls.append((cf, download, ie_result["formats"][0]["format_id"]))
        if ie_result["formats"][0]["format_id"] == "sb0":
            raise RuntimeError("ERROR: [youtube] pfck1234567: Requested format is not available.")
        return ie_result

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=extract_fn,
        process_fn=process_fn,
        download_fn=lambda _opts, urls: download_calls.append(list(urls)),
    )

    client = YouTubeClient(cookie_path=str(cookie_file))
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        validated = client.validate_download_format(url, quality="360p")
        client.download_video(url, str(tmp_path), quality="360p")
        client.download_video(url, str(tmp_path), quality="1080p")
        assert cookie_file.read_text(encoding="utf-8") == original_cookies

        # Replacing cookies.txt invalidates cookieless override and retries with new cookies
        cookie_file.write_text("# Netscape\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tfresh-updated", encoding="utf-8")
        revalidated = client.validate_download_format(url, quality="360p")

    assert validated is not None and validated["title"] == "Playable Video"
    assert revalidated is not None and revalidated["title"] == "Playable Video"
    assert [c[0] for c in extract_calls] == [str(cookie_file), None, str(cookie_file)]
    assert process_calls == [
        (str(cookie_file), False, "sb0"),
        (None, False, "18"),
        (None, True, "18"),
        (None, True, "18"),
        (str(cookie_file), False, "18"),
    ]
    assert download_calls == []
    out = capsys.readouterr().out
    assert "cookies.txt" in out
    assert "stale or expired" in out
    assert "file left untouched on disk" in out


def test_validate_download_format_consumes_fast_extract_error_once_and_retries_only_recoverable_errors(tmp_path):
    cookie_file = tmp_path / "cookies.txt"
    cookie_file.write_text("# Netscape\nstale", encoding="utf-8")

    # 1. 403 in get_video_info_fast -> validate_download_format skips bad cookie extract and recovers cookieless
    url_403 = "https://www.youtube.com/watch?v=err40312345"
    calls_403 = []

    def extract_403(opts, target_url, _dl, _proc):
        cf = opts.get("cookiefile")
        calls_403.append(cf)
        if cf is not None:
            raise RuntimeError("ERROR: HTTP Error 403: Forbidden")
        return {
            "id": "err40312345",
            "title": "Cookieless Recovered",
            "channel": "Chan",
            "duration": 55,
            "formats": [{"format_id": "18", "ext": "mp4", "height": 360}],
        }

    client = YouTubeClient(cookie_path=str(cookie_file))
    with patch("core.youtube_client._create_youtube_dl", _make_fake_ydl_cls(extract_fn=extract_403)):
        fast = client.get_video_info_fast(url_403)
        validated = client.validate_download_format(url_403, quality="360p")

    assert fast["title"] == "Unknown"
    assert validated is not None and validated["title"] == "Cookieless Recovered"
    assert calls_403 == [str(cookie_file), None]

    # 2. Empty formats in get_video_info_fast -> preserves metadata and retries cookieless
    url_empty = "https://www.youtube.com/watch?v=errempty123"
    calls_empty = []

    def extract_empty(opts, target_url, _dl, _proc):
        cf = opts.get("cookiefile")
        calls_empty.append(cf)
        if cf is not None:
            return {
                "id": "errempty123",
                "title": "Metadata Only",
                "channel": "Chan",
                "duration": 75,
                "formats": [],
            }
        return {
            "id": "errempty123",
            "title": "Metadata Only",
            "channel": "Chan",
            "duration": 75,
            "formats": [{"format_id": "18", "ext": "mp4", "height": 360}],
        }

    client_empty = YouTubeClient(cookie_path=str(cookie_file))
    with patch("core.youtube_client._create_youtube_dl", _make_fake_ydl_cls(extract_fn=extract_empty)):
        fast_empty = client_empty.get_video_info_fast(url_empty)
        validated_empty = client_empty.validate_download_format(url_empty, quality="360p")

    assert fast_empty["title"] == "Metadata Only"
    assert validated_empty is not None and validated_empty["title"] == "Metadata Only"
    assert calls_empty == [str(cookie_file), None]

    # 3. Private video error -> consumed once, no cookieless retry, next call re-extracts
    url_priv = "https://www.youtube.com/watch?v=errpriv1234"
    calls_priv = []

    def extract_priv(opts, target_url, _dl, _proc):
        calls_priv.append(opts.get("cookiefile"))
        raise RuntimeError("ERROR: [youtube] errpriv1234: Private video")

    client_priv = YouTubeClient(cookie_path=str(cookie_file))
    with patch("core.youtube_client._create_youtube_dl", _make_fake_ydl_cls(extract_fn=extract_priv)):
        client_priv.get_video_info_fast(url_priv)
        with pytest.raises(YouTubeDownloadError) as exc_1:
            client_priv.validate_download_format(url_priv, quality="360p")
        assert calls_priv == [str(cookie_file)]
        assert exc_1.value.detail.code == "youtube_unavailable"

        # Consume-once: next call must perform a fresh extraction
        with pytest.raises(YouTubeDownloadError) as exc_2:
            client_priv.validate_download_format(url_priv, quality="360p")
        assert calls_priv == [str(cookie_file), str(cookie_file)]
        assert exc_2.value.detail.code == "youtube_unavailable"


def test_download_video_format_unavailable_retries_cookieless_and_raises_structured_error_when_both_fail(
    tmp_path, capsys
):
    cookie_file = tmp_path / "cookies.txt"
    original_cookies = "# Netscape\nstale"
    cookie_file.write_text(original_cookies, encoding="utf-8")

    # 1. Recover cookieless on format-unavailable, keep cookies.txt untouched, and reuse override on 1080p
    url_ok = "https://www.youtube.com/watch?v=dlfmtok1234"
    attempts_ok = []

    def download_ok(opts, urls):
        cf = opts.get("cookiefile")
        attempts_ok.append((cf, list(urls)))
        if cf is not None:
            raise RuntimeError("ERROR: [youtube] dlfmtok1234: Requested format is not available.")

    client_ok = YouTubeClient(cookie_path=str(cookie_file))
    with patch("core.youtube_client._create_youtube_dl", _make_fake_ydl_cls(extract_fn=lambda *_: {}, download_fn=download_ok)):
        client_ok.download_video(url_ok, str(tmp_path), quality="360p")
        client_ok.download_video(url_ok, str(tmp_path), quality="1080p")

    assert attempts_ok == [(str(cookie_file), [url_ok]), (None, [url_ok]), (None, [url_ok])]
    assert cookie_file.read_text(encoding="utf-8") == original_cookies
    out = capsys.readouterr().out
    assert "cookies.txt" in out
    assert "stale or expired" in out
    assert "file left untouched on disk" in out

    # 2. Both cookie and cookieless fail -> structured YouTubeDownloadError with cookie-aware copy
    url_fail = "https://www.youtube.com/watch?v=dlfmtfail12"
    attempts_fail = []

    def download_fail(opts, urls):
        attempts_fail.append((opts.get("cookiefile"), list(urls)))
        raise RuntimeError("ERROR: [youtube] dlfmtfail12: Requested format is not available.")

    client_fail = YouTubeClient(cookie_path=str(cookie_file))
    with patch("core.youtube_client._create_youtube_dl", _make_fake_ydl_cls(extract_fn=lambda *_: {}, download_fn=download_fail)):
        with pytest.raises(YouTubeDownloadError) as exc_info:
            client_fail.download_video(url_fail, str(tmp_path), quality="360p")

    assert attempts_fail == [(str(cookie_file), [url_fail]), (None, [url_fail])]
    detail = exc_info.value.detail
    assert detail.origin == "youtube"
    assert detail.code == "youtube_download_error"
    assert detail.title == "No downloadable video format available"
    assert "even after retrying without saved cookies" in detail.message
    assert "cookies.txt may be stale" in detail.message
    assert "Settings > YouTube Cookies" in detail.hint
    assert cookie_file.read_text(encoding="utf-8") == original_cookies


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


def test_real_yt_dlp_with_cookies_leaves_cookie_file_untouched_and_preserves_cache_token(tmp_path):
    import yt_dlp

    url = "https://www.youtube.com/watch?v=realck12345"
    cookie_file = tmp_path / "cookies.txt"
    original_cookies = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tstale\n"
    cookie_file.write_text(original_cookies, encoding="utf-8")
    stat_before = cookie_file.stat()

    extract_calls = []

    def fake_extract(self_ydl, target_url, download=True, process=True):
        cf = self_ydl.params.get("cookiefile")
        # Force cookiejar loading just like real yt-dlp requests do
        _ = self_ydl.cookiejar
        extract_calls.append(cf)
        if cf is not None:
            return {
                "id": "realck12345",
                "title": "Storyboard With Stale Cookies",
                "channel": "Chan",
                "duration": 45,
                "webpage_url": target_url,
                "extractor": "youtube",
                "extractor_key": "Youtube",
                "formats": [{"format_id": "sb0", "ext": "mhtml", "vcodec": "none", "acodec": "none", "url": "https://example.invalid/sb"}],
            }
        return {
            "id": "realck12345",
            "title": "Playable Without Cookies",
            "channel": "Chan",
            "duration": 45,
            "webpage_url": target_url,
            "extractor": "youtube",
            "extractor_key": "Youtube",
            "formats": [{"format_id": "18", "ext": "mp4", "height": 360, "url": "https://example.invalid/18"}],
        }

    client = YouTubeClient(cookie_path=str(cookie_file))
    with patch.object(yt_dlp.YoutubeDL, "extract_info", fake_extract):
        fast = client.get_video_info_fast(url)
        validated = client.validate_download_format(url, quality="360p")

    stat_after = cookie_file.stat()
    assert fast["title"] == "Storyboard With Stale Cookies"
    assert validated is not None and validated["title"] == "Playable Without Cookies"
    assert extract_calls == [str(cookie_file), None]
    assert cookie_file.read_text(encoding="utf-8") == original_cookies
    assert (stat_after.st_mtime_ns, stat_after.st_size) == (stat_before.st_mtime_ns, stat_before.st_size)


def test_real_yt_dlp_subclass_with_cookies_leaves_cookie_file_untouched_and_reuses_cache(tmp_path):
    import yt_dlp

    url = "https://www.youtube.com/watch?v=subck123456"
    cookie_file = tmp_path / "cookies.txt"
    original_cookies = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tstale\n"
    cookie_file.write_text(original_cookies, encoding="utf-8")
    stat_before = cookie_file.stat()

    extract_calls = []

    class SubclassYoutubeDL(yt_dlp.YoutubeDL):
        def extract_info(self, target_url, download=True, ie_key=None, extra_info=None, process=True, force_generic_extractor=False):  # type: ignore[override]
            cf = self.params.get("cookiefile")
            _ = self.cookiejar
            extract_calls.append((cf, target_url))
            if cf is not None:
                raise RuntimeError("ERROR: HTTP Error 403: Forbidden")
            return {
                "id": "subck123456",
                "title": "Cookieless Subclass Video",
                "channel": "Chan",
                "duration": 60,
                "webpage_url": target_url,
                "extractor": "youtube",
                "extractor_key": "Youtube",
                "formats": [{"format_id": "18", "ext": "mp4", "height": 360, "url": "https://example.invalid/18"}],
            }

    client = YouTubeClient(cookie_path=str(cookie_file))
    with patch("core.youtube_client._create_youtube_dl", lambda opts: SubclassYoutubeDL(opts)):
        fast = client.get_video_info_fast(url)
        validated = client.validate_download_format(url, quality="360p")

    stat_after = cookie_file.stat()
    assert fast["title"] == "Unknown"
    assert validated is not None and validated["title"] == "Cookieless Subclass Video"
    assert extract_calls == [(str(cookie_file), url), (None, url)]
    assert cookie_file.read_text(encoding="utf-8") == original_cookies
    assert (stat_after.st_mtime_ns, stat_after.st_size) == (stat_before.st_mtime_ns, stat_before.st_size)


def test_get_video_metadata_parses_storyboards_and_validate_defaults_to_1080p():
    url = "https://www.youtube.com/watch?v=meta1234567"
    raw_ie_result = {
        "id": "meta1234567",
        "title": "Metadata Rich Video",
        "channel": "Studio Channel",
        "duration": 300,
        "thumbnail": "https://i.ytimg.com/vi/meta1234567/maxresdefault.jpg",
        "formats": [
            {
                "format_id": "sb1",
                "ext": "mhtml",
                "format_note": "storyboard",
                "width": 80,
                "height": 45,
                "rows": 10,
                "columns": 10,
                "fps": 0.5,
                "fragments": [{"url": "https://i.ytimg.com/sb/sb1_0.jpg", "duration": 200.0}],
            },
            {
                "format_id": "sb0",
                "ext": "mhtml",
                "format_note": "storyboard",
                "width": 160,
                "height": 90,
                "rows": 5,
                "columns": 5,
                "fps": 0.5,
                "fragments": [
                    {"url": "https://i.ytimg.com/sb/sb0_0.jpg", "duration": 150.0},
                    {"url": "https://i.ytimg.com/sb/sb0_1.jpg", "duration": 150.0},
                ],
            },
            {
                "format_id": "137",
                "ext": "mp4",
                "vcodec": "avc1.640028",
                "acodec": "none",
                "width": 1920,
                "height": 1080,
                "fps": 60,
                "url": "https://rr1.googlevideo.com/videoplayback?id=137",
            },
        ],
    }
    created_opts = []
    extract_calls = []

    def extract_fn(_opts, target_url, download, process):
        extract_calls.append((target_url, download, process))
        return raw_ie_result

    fake_ydl = _make_fake_ydl_cls(extract_fn=extract_fn, created_opts=created_opts)
    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        validated = client.validate_download_format(url)
        metadata = client.get_video_metadata(url)
        fast = client.get_video_info_fast(url)

    assert validated is not None and validated["id"] == "meta1234567"
    assert "height=1080" in (created_opts[0].get("format") or "")
    assert len(extract_calls) == 1
    assert fast == {
        "title": "Metadata Rich Video",
        "id": "meta1234567",
        "channel": "Studio Channel",
        "duration": 300.0,
    }
    assert metadata["id"] == "meta1234567"
    assert metadata["title"] == "Metadata Rich Video"
    assert metadata["channel"] == "Studio Channel"
    assert metadata["duration"] == 300.0
    assert metadata["width"] == 1920
    assert metadata["height"] == 1080
    assert metadata["fps"] == 60.0
    assert metadata["thumbnail"] == "https://i.ytimg.com/vi/meta1234567/maxresdefault.jpg"
    assert len(metadata["storyboards"]) == 2
    assert metadata["storyboards"][0]["format_id"] == "sb0"
    assert metadata["storyboards"][0]["width"] == 160
    assert metadata["storyboards"][0]["rows"] == 5
    assert metadata["storyboards"][0]["columns"] == 5


def test_resolve_preview_and_clip_streams_ranking_expiry_and_fallbacks():
    now_clock = [1000.0]
    url = "https://www.youtube.com/watch?v=strm1234567"
    extract_calls = []

    def extract_fn(_opts, target_url, download, process):
        extract_calls.append(len(extract_calls) + 1)
        expire_ts = int(time.time()) + 900  # 15m from wall clock
        return {
            "id": "strm1234567",
            "title": "Stream Ranked Video",
            "duration": 240,
            "http_headers": {"User-Agent": "TestUA/1.0"},
            "formats": [
                # HLS m3u8 must be skipped
                {
                    "format_id": "95",
                    "ext": "mp4",
                    "protocol": "m3u8_native",
                    "vcodec": "avc1",
                    "acodec": "mp4a",
                    "width": 1280,
                    "height": 720,
                    "url": "https://manifest.googlevideo.com/index.m3u8",
                },
                # 1080p DASH video (preferred for BOTH up-to-1080p preview and 1080p clip)
                {
                    "format_id": "137",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1.640028",
                    "acodec": "none",
                    "width": 1920,
                    "height": 1080,
                    "tbr": 4200,
                    "filesize": 90_000_000,
                    "url": f"https://rr1.googlevideo.com/v1080?expire={expire_ts}&c={len(extract_calls)}",
                },
                # 720p AV1 (lower preference than H.264/MP4)
                {
                    "format_id": "398",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "av01.0.05M.08",
                    "acodec": "none",
                    "width": 1280,
                    "height": 720,
                    "tbr": 1900,
                    "url": f"https://rr1.googlevideo.com/v720_av1?expire={expire_ts}",
                },
                # 720p H.264 MP4 (fallback when 1080p unavailable; filesize_approx must be ignored)
                {
                    "format_id": "136",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1.4d401f",
                    "acodec": "none",
                    "width": 1280,
                    "height": 720,
                    "tbr": 1800,
                    "filesize_approx": 44_000_000,
                    "url": f"https://rr1.googlevideo.com/v720_h264?expire={expire_ts}&c={len(extract_calls)}",
                },
                # Opus audio
                {
                    "format_id": "251",
                    "ext": "webm",
                    "protocol": "https",
                    "vcodec": "none",
                    "acodec": "opus",
                    "abr": 160,
                    "url": f"https://rr1.googlevideo.com/a_opus?expire={expire_ts}",
                },
                # M4A AAC audio (preferred)
                {
                    "format_id": "140",
                    "ext": "m4a",
                    "protocol": "https",
                    "vcodec": "none",
                    "acodec": "mp4a.40.2",
                    "abr": 128,
                    "filesize": 3_800_000,
                    "url": f"https://rr1.googlevideo.com/a_m4a?expire={expire_ts}&c={len(extract_calls)}",
                },
            ],
        }

    fake_ydl = _make_fake_ydl_cls(extract_fn=extract_fn)
    client = YouTubeClient(clock=lambda: now_clock[0])

    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        preview = client.resolve_preview_streams(url)
        preview_cached = client.resolve_preview_streams(url)
        clip_streams = client.resolve_clip_streams(url, quality="1080p")
        refreshed = client.resolve_preview_streams(url, force_refresh=True)

    assert len(extract_calls) == 2  # initial extract + force_refresh
    assert preview["muxed"] is False
    assert preview["video"]["format_id"] == "137"
    assert preview["video"]["width"] == 1920
    assert preview["video"]["height"] == 1080
    assert preview["video"]["mime_type"] == "video/mp4"
    assert "v1080" in preview["video"]["url"]
    assert preview["video"]["filesize"] == 90_000_000
    assert preview["video"]["headers"]["User-Agent"] == "TestUA/1.0"
    assert preview["audio"]["format_id"] == "140"
    assert preview["audio"]["mime_type"] == "audio/mp4"
    assert preview["audio"]["filesize"] == 3_800_000
    assert preview_cached["video"]["url"] == preview["video"]["url"]
    assert clip_streams["video"]["url"] == preview["video"]["url"]
    assert clip_streams["video"]["format_id"] == "137"
    assert "c=2" in refreshed["video"]["url"]


def test_resolve_preview_streams_falls_back_below_1080p_and_ignores_filesize_approx():
    url = "https://www.youtube.com/watch?v=fb720123456"
    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {
            "id": "fb720123456",
            "duration": 120,
            "formats": [
                {
                    "format_id": "136",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1.4d401f",
                    "acodec": "none",
                    "width": 1280,
                    "height": 720,
                    "tbr": 1800,
                    "filesize_approx": 44_000_000,
                    "url": "https://rr1.googlevideo.com/v720_h264",
                },
                {
                    "format_id": "140",
                    "ext": "m4a",
                    "protocol": "https",
                    "vcodec": "none",
                    "acodec": "mp4a.40.2",
                    "abr": 128,
                    "url": "https://rr1.googlevideo.com/a140",
                },
            ],
        }
    )
    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        preview = client.resolve_preview_streams(url)
    assert preview["video"]["format_id"] == "136"
    assert preview["video"]["height"] == 720
    assert preview["video"]["filesize"] is None
    assert preview["audio"]["format_id"] == "140"


def test_resolve_preview_streams_supports_portrait_shorts_and_muxed_fallback():
    url_portrait = "https://www.youtube.com/shorts/port1234567"
    fake_portrait = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {
            "id": "port1234567",
            "duration": 55,
            "formats": [
                {
                    "format_id": "v720p",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1",
                    "acodec": "none",
                    "width": 720,
                    "height": 1280,
                    "url": "https://rr1.googlevideo.com/portrait720",
                },
                {
                    "format_id": "140",
                    "ext": "m4a",
                    "protocol": "https",
                    "vcodec": "none",
                    "acodec": "mp4a",
                    "url": "https://rr1.googlevideo.com/audio140",
                },
            ],
        }
    )
    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_portrait):
        portrait = client.resolve_preview_streams(url_portrait)
    assert portrait["muxed"] is False
    assert portrait["video"]["width"] == 720
    assert portrait["video"]["height"] == 1280

    url_muxed = "https://www.youtube.com/watch?v=muxd1234567"
    fake_muxed = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _url, _dl, _proc: {
            "id": "muxd1234567",
            "duration": 40,
            "formats": [
                {
                    "format_id": "22",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1",
                    "acodec": "mp4a",
                    "width": 1280,
                    "height": 720,
                    "url": "https://rr1.googlevideo.com/muxed720",
                }
            ],
        }
    )
    with patch("core.youtube_client._create_youtube_dl", fake_muxed):
        muxed = client.resolve_preview_streams(url_muxed)
    assert muxed["muxed"] is True
    assert muxed["audio"] is None
    assert "muxed720" in muxed["video"]["url"]


def test_download_clip_segment_passes_download_ranges_and_retries_cookieless(tmp_path):
    url = "https://www.youtube.com/watch?v=segm1234567"
    cookie_file = tmp_path / "cookies.txt"
    cookie_file.write_text("# Netscape HTTP Cookie File\n", encoding="utf-8")
    out_file = tmp_path / "clip_segment.mp4"
    seen_opts = []

    def download_fn(opts, _urls):
        seen_opts.append(opts)
        if opts.get("cookiefile") is not None:
            raise RuntimeError("HTTP Error 403: Forbidden")
        out_file.write_bytes(b"mp4bytes")

    fake_ydl = _make_fake_ydl_cls(extract_fn=lambda *a: {}, download_fn=download_fn)
    client = YouTubeClient(cookie_path=str(cookie_file))
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        result_path = client.download_clip_segment(url, str(out_file), 12.5, 42.5, quality="1080p")

    assert result_path == str(out_file)
    assert len(seen_opts) == 2
    for opts in seen_opts:
        assert opts.get("force_keyframes_at_cuts") is True
        ranges = list(opts["download_ranges"]({}, None))
        assert ranges == [{"start_time": 12.5, "end_time": 42.5}]


def test_download_clip_segment_verifies_output_exists_and_cleans_fragments_on_error(tmp_path):
    url = "https://www.youtube.com/watch?v=segm1234567"
    out_file = tmp_path / "clip_segment.mp4"
    frag_file = tmp_path / "clip_segment.f137.mp4.part"

    def missing_download_fn(_opts, _urls):
        frag_file.write_bytes(b"partial-frag")

    fake_ydl = _make_fake_ydl_cls(extract_fn=lambda *a: {}, download_fn=missing_download_fn)
    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        with pytest.raises(YouTubeDownloadError):
            client.download_clip_segment(url, str(out_file), 0.0, 10.0, quality="1080p")

    assert not frag_file.exists()


def test_resolve_thumbnail_stream_prefers_720p_video_only_dash_without_audio():
    url = "https://www.youtube.com/watch?v=thmb1234567"
    seen_formats = []
    expire_ts = 1_900_000_000

    def extract_fn(opts, _target_url, _dl, _proc):
        seen_formats.append(opts.get("format"))
        return {
            "id": "thmb1234567",
            "duration": 180,
            "http_headers": {"User-Agent": "TestUA/1.0"},
            "formats": [
                {
                    "format_id": "137",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1.640028",
                    "acodec": "none",
                    "width": 1920,
                    "height": 1080,
                    "tbr": 4200,
                    "url": f"https://rr1.googlevideo.com/v1080?expire={expire_ts}",
                },
                {
                    "format_id": "136",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1.4d401f",
                    "acodec": "none",
                    "width": 1280,
                    "height": 720,
                    "tbr": 1800,
                    "url": f"https://rr1.googlevideo.com/v720_h264?expire={expire_ts}",
                },
            ],
        }

    fake_ydl = _make_fake_ydl_cls(extract_fn=extract_fn)
    client = YouTubeClient(clock=lambda: 1_899_999_000.0)

    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        bundle = client.resolve_thumbnail_stream(url)

    assert len(seen_formats) == 1
    assert "height<=720" in (seen_formats[0] or "")
    assert bundle["muxed"] is False
    assert bundle["audio"] is None
    assert bundle["video"]["format_id"] == "136"
    assert bundle["video"]["height"] == 720
    assert bundle["video"]["width"] == 1280
    assert "v720_h264" in bundle["video"]["url"]


def test_resolve_thumbnail_stream_reuses_ie_cache_and_force_refreshes():
    url = "https://www.youtube.com/watch?v=cach1234567"
    extract_calls = []
    expire_ts = 1_900_000_000

    def extract_fn(opts, _target_url, _dl, process):
        extract_calls.append((opts.get("format"), process))
        call_num = len(extract_calls)
        return {
            "id": "cach1234567",
            "duration": 150,
            "formats": [
                {
                    "format_id": "137",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1",
                    "acodec": "none",
                    "width": 1920,
                    "height": 1080,
                    "url": f"https://rr1.googlevideo.com/v1080?expire={expire_ts}&c={call_num}",
                },
                {
                    "format_id": "136",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1",
                    "acodec": "none",
                    "width": 1280,
                    "height": 720,
                    "url": f"https://rr1.googlevideo.com/v720?expire={expire_ts}&c={call_num}",
                },
            ],
        }

    fake_ydl = _make_fake_ydl_cls(extract_fn=extract_fn)
    client = YouTubeClient(clock=lambda: 1_899_999_000.0)

    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        client.validate_download_format(url, quality="1080p")
        assert len(extract_calls) == 1
        thumb = client.resolve_thumbnail_stream(url)
        thumb_cached = client.resolve_thumbnail_stream(url)
        assert len(extract_calls) == 1
        thumb_refreshed = client.resolve_thumbnail_stream(url, force_refresh=True)

    assert len(extract_calls) == 2
    assert "c=1" in thumb["video"]["url"]
    assert thumb_cached["video"]["url"] == thumb["video"]["url"]
    assert "c=2" in thumb_refreshed["video"]["url"]


def test_resolve_thumbnail_stream_falls_back_to_muxed_when_no_dash_video():
    url = "https://www.youtube.com/watch?v=mux72012345"
    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _target_url, _dl, _proc: {
            "id": "mux72012345",
            "duration": 90,
            "formats": [
                {
                    "format_id": "137",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1",
                    "acodec": "none",
                    "width": 1920,
                    "height": 1080,
                    "url": "https://rr1.googlevideo.com/v1080_only",
                },
                {
                    "format_id": "22",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1",
                    "acodec": "mp4a",
                    "width": 1280,
                    "height": 720,
                    "url": "https://rr1.googlevideo.com/muxed720",
                },
            ],
        }
    )
    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        bundle = client.resolve_thumbnail_stream(url)

    assert bundle["muxed"] is True
    assert bundle["audio"] is None
    assert bundle["video"]["format_id"] == "22"
    assert bundle["video"]["height"] == 720
    assert "muxed720" in bundle["video"]["url"]


def test_concurrent_thumbnail_and_preview_streams_single_flight_and_cleans_locks():
    url = "https://www.youtube.com/watch?v=sflt1234567"
    expire_ts = 1_900_000_000
    entered = threading.Event()
    release = threading.Event()
    count_lock = threading.Lock()
    extract_count = 0

    def extract_fn(_opts, _target_url, _dl, _proc):
        nonlocal extract_count
        with count_lock:
            extract_count += 1
            call_num = extract_count
        if call_num == 1:
            entered.set()
            assert release.wait(timeout=3.0)
        return {
            "id": "sflt1234567",
            "title": "Single Flight Video",
            "duration": 180,
            "http_headers": {"User-Agent": "TestUA/1.0"},
            "formats": [
                {
                    "format_id": "137",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1.640028",
                    "acodec": "none",
                    "width": 1920,
                    "height": 1080,
                    "tbr": 4200,
                    "url": f"https://rr1.googlevideo.com/v1080?expire={expire_ts}&c={call_num}",
                },
                {
                    "format_id": "136",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1.4d401f",
                    "acodec": "none",
                    "width": 1280,
                    "height": 720,
                    "tbr": 1800,
                    "url": f"https://rr1.googlevideo.com/v720?expire={expire_ts}&c={call_num}",
                },
                {
                    "format_id": "140",
                    "ext": "m4a",
                    "protocol": "https",
                    "vcodec": "none",
                    "acodec": "mp4a.40.2",
                    "abr": 128,
                    "url": f"https://rr1.googlevideo.com/a140?expire={expire_ts}&c={call_num}",
                },
            ],
        }

    fake_ydl = _make_fake_ydl_cls(extract_fn=extract_fn)
    client = YouTubeClient(clock=lambda: 1_899_999_000.0)
    results = {}
    errors = []

    def run_thumb():
        try:
            results["thumb"] = client.resolve_thumbnail_stream(url)
        except Exception as exc:
            errors.append(exc)

    def run_preview():
        try:
            results["preview"] = client.resolve_preview_streams(url)
        except Exception as exc:
            errors.append(exc)

    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        t1 = threading.Thread(target=run_thumb)
        t2 = threading.Thread(target=run_preview)
        t1.start()
        assert entered.wait(timeout=3.0)
        t2.start()
        time.sleep(0.05)
        release.set()
        t1.join(timeout=5.0)
        t2.join(timeout=5.0)

    assert not t1.is_alive() and not t2.is_alive()
    assert errors == []
    assert extract_count == 1
    assert results["thumb"]["muxed"] is False
    assert results["thumb"]["audio"] is None
    assert results["thumb"]["video"]["height"] == 720
    assert results["preview"]["video"]["height"] == 1080
    assert results["preview"]["audio"] is not None
    assert client._stream_locks == {}


def test_single_flight_locks_do_not_block_distinct_video_ids():
    url_a = "https://www.youtube.com/watch?v=vidA1234567"
    url_b = "https://www.youtube.com/watch?v=vidB1234567"
    expire_ts = 1_900_000_000
    barrier = threading.Barrier(2, timeout=3.0)
    count_lock = threading.Lock()
    extract_count = 0

    def extract_fn(_opts, target_url, _dl, _proc):
        nonlocal extract_count
        with count_lock:
            extract_count += 1
        barrier.wait()
        vid = "vidA1234567" if "vidA1234567" in target_url else "vidB1234567"
        return {
            "id": vid,
            "duration": 120,
            "formats": [
                {
                    "format_id": "137",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1",
                    "acodec": "none",
                    "width": 1920,
                    "height": 1080,
                    "url": f"https://rr1.googlevideo.com/{vid}_1080?expire={expire_ts}",
                },
                {
                    "format_id": "136",
                    "ext": "mp4",
                    "protocol": "https",
                    "vcodec": "avc1",
                    "acodec": "none",
                    "width": 1280,
                    "height": 720,
                    "url": f"https://rr1.googlevideo.com/{vid}_720?expire={expire_ts}",
                },
                {
                    "format_id": "140",
                    "ext": "m4a",
                    "protocol": "https",
                    "vcodec": "none",
                    "acodec": "mp4a.40.2",
                    "abr": 128,
                    "url": f"https://rr1.googlevideo.com/{vid}_a140?expire={expire_ts}",
                },
            ],
        }

    fake_ydl = _make_fake_ydl_cls(extract_fn=extract_fn)
    client = YouTubeClient(clock=lambda: 1_899_999_000.0)
    errors = []

    def run_call(fn, target_url):
        try:
            fn(target_url)
        except Exception as exc:
            errors.append(exc)

    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        t1 = threading.Thread(target=run_call, args=(client.resolve_thumbnail_stream, url_a))
        t2 = threading.Thread(target=run_call, args=(client.resolve_preview_streams, url_b))
        t1.start()
        t2.start()
        t1.join(timeout=5.0)
        t2.join(timeout=5.0)

    assert not t1.is_alive() and not t2.is_alive()
    assert errors == []
    assert extract_count == 2
    assert client._stream_locks == {}


def test_raw_info_cache_prunes_bulky_fields_and_skips_deepcopy_for_readonly_formatters(tmp_path):
    import copy

    url = "https://www.youtube.com/watch?v=prne1234567"
    raw_source = {
        "id": "prne1234567",
        "title": "Pruned Video",
        "channel": "Clean Channel",
        "duration": 240,
        "thumbnail": "https://i.ytimg.com/vi/prne1234567/hqdefault.jpg",
        "automatic_captions": {"en": [{"url": "https://example.invalid/auto"}]},
        "subtitles": {"en": [{"url": "https://example.invalid/sub"}]},
        "comments": [{"text": "huge comment list"}],
        "heatmap": [{"start_time": 0.0, "end_time": 1.0, "value": 0.5}],
        "formats": [
            {
                "format_id": "sb0",
                "ext": "mhtml",
                "format_note": "storyboard",
                "width": 160,
                "height": 90,
                "rows": 5,
                "columns": 5,
                "fps": 0.5,
                "fragments": [{"url": "https://i.ytimg.com/sb/sb0_0.jpg", "duration": 240.0}],
            },
            {
                "format_id": "137",
                "ext": "mp4",
                "vcodec": "avc1.640028",
                "acodec": "none",
                "width": 1920,
                "height": 1080,
                "fps": 30,
                "url": "https://rr1.googlevideo.com/v1080",
            },
        ],
    }
    seen_process_keys = []

    def process_fn(_opts, ie_result, download):
        seen_process_keys.append((download, set(ie_result.keys())))
        ie_result["title"] = "MUTATED"
        ie_result["formats"].clear()
        return {
            "id": "prne1234567",
            "title": "Pruned Video",
            "channel": "Clean Channel",
            "duration": 240,
        }

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=lambda _opts, _u, _dl, _proc: raw_source,
        process_fn=process_fn,
    )
    client = YouTubeClient()
    deepcopy_calls = 0
    real_deepcopy = copy.deepcopy

    def counting_deepcopy(obj, memo=None):
        nonlocal deepcopy_calls
        deepcopy_calls += 1
        return real_deepcopy(obj) if memo is None else real_deepcopy(obj, memo)

    with (
        patch("core.youtube_client._create_youtube_dl", fake_ydl),
        patch("core.youtube_client.copy.deepcopy", side_effect=counting_deepcopy),
    ):
        client.get_video_info_fast(url)

        for bulky_key in ("automatic_captions", "subtitles", "comments", "heatmap"):
            assert bulky_key in raw_source
        assert len(client._info_cache) == 1
        cached_payload = next(iter(client._info_cache.values()))[1]
        for bulky_key in ("automatic_captions", "subtitles", "comments"):
            assert bulky_key not in cached_payload
        assert cached_payload["heatmap"] == raw_source["heatmap"]

        deepcopy_calls = 0
        fast_hit = client.get_video_info_fast(url)
        assert deepcopy_calls == 0
        assert fast_hit["title"] == "Pruned Video"

        deepcopy_calls = 0
        meta_hit = client.get_video_metadata(url)
        assert deepcopy_calls == 0
        assert meta_hit["title"] == "Pruned Video"
        assert len(meta_hit["storyboards"]) == 1
        assert meta_hit["heatmap"] == [{"start_time": 0.0, "end_time": 1.0, "value": 0.5}]

        deepcopy_calls = 0
        validated = client.validate_download_format(url, quality="1080p")
        assert deepcopy_calls == 1
        assert validated is not None and validated["title"] == "Pruned Video"

        client.download_video(url, str(tmp_path), quality="1080p")

        # Mutating ie_result inside process_ie_result (validate + download) must not corrupt cache.
        assert client.get_video_info_fast(url)["title"] == "Pruned Video"
        assert len(client.get_video_metadata(url)["storyboards"]) == 1
        assert len(seen_process_keys) == 2
        for _, keys in seen_process_keys:
            for bulky_key in ("automatic_captions", "subtitles", "comments"):
                assert bulky_key not in keys
            assert "heatmap" in keys


def test_get_video_metadata_surfaces_normalized_heatmap_and_chapters():
    url = "https://www.youtube.com/watch?v=heat1234567"
    raw_info = {
        "id": "heat1234567",
        "title": "Ranked Highlight VOD",
        "channel": "Streamer",
        "duration": 300,
        "heatmap": [
            {"start_time": 60.0, "end_time": 65.0, "value": 2.0},
            {"start_time": 10.0, "end_time": 15.0, "value": 0.5},
            {"start_time": -5.0, "end_time": 5.0, "value": 1.0},
            {"start_time": 20.0, "end_time": 20.0, "value": 0.8},
        ],
        "chapters": [
            {"start_time": 120.0, "title": "  Boss Fight  "},
            {"start_time": 0.0, "end_time": 120.0, "title": "Intro"},
            {"start_time": 30.0, "title": "   "},
        ],
        "formats": [
            {"format_id": "137", "ext": "mp4", "vcodec": "avc1", "acodec": "none", "width": 1920, "height": 1080}
        ],
    }
    fake_ydl = _make_fake_ydl_cls(extract_fn=lambda _opts, _u, _dl, _proc: raw_info)
    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        meta = client.get_video_metadata(url)

    assert meta["heatmap"] == [
        {"start_time": 10.0, "end_time": 15.0, "value": 0.25},
        {"start_time": 60.0, "end_time": 65.0, "value": 1.0},
    ]
    assert meta["chapters"] == [
        {"start_time": 0.0, "end_time": 120.0, "title": "Intro"},
        {"start_time": 120.0, "end_time": 120.0, "title": "Boss Fight"},
    ]

    mock_client = MockYouTubeClient(
        mock_info={
            "id": "heat1234567",
            "title": "Mock VOD",
            "channel": "Mock",
            "duration": 180.0,
            "heatmap": [{"start_time": 30.0, "end_time": 40.0, "value": 0.9}],
            "chapters": [{"start_time": 0.0, "end_time": 60.0, "title": "Match 1"}],
        }
    )
    mock_meta = mock_client.get_video_metadata(url)
    assert mock_meta["heatmap"] == [{"start_time": 30.0, "end_time": 40.0, "value": 0.9}]
    assert mock_meta["chapters"] == [{"start_time": 0.0, "end_time": 60.0, "title": "Match 1"}]


def test_low_bitrate_audio_selector_is_audio_only_and_warns_above_cap(tmp_path, capsys):
    import yt_dlp
    from core.youtube_client import _format_spec_for_low_bitrate_audio

    spec = _format_spec_for_low_bitrate_audio(64)
    assert "abr<=64" in spec
    assert "vcodec=none" in spec
    selector = yt_dlp.YoutubeDL({"format": spec}).build_format_selector(spec)

    formats = [
        {"format_id": "137", "vcodec": "avc1", "acodec": "none", "height": 1080, "tbr": 4000},
        {"format_id": "18", "vcodec": "avc1", "acodec": "mp4a", "height": 360, "abr": 48},
        {"format_id": "140", "vcodec": "none", "acodec": "mp4a", "abr": 128},
        {"format_id": "139", "vcodec": "none", "acodec": "mp4a", "abr": 48},
    ]
    picked = list(selector({"formats": formats, "incomplete_formats": False}))
    assert [f["format_id"] for f in picked] == ["139"]

    high_only = [f for f in formats if f["format_id"] in ("18", "140")]
    assert [f["format_id"] for f in selector({"formats": high_only, "incomplete_formats": False})] == ["140"]

    muxed_only = [f for f in formats if f["format_id"] == "18"]
    assert list(selector({"formats": muxed_only, "incomplete_formats": False})) == []

    # download_low_bitrate_audio warns when fallback stream exceeds max_abr_kbps
    url = "https://www.youtube.com/watch?v=warn1234567"

    def extract_fn(opts, _target_url, _download, _process):
        out_path = opts["outtmpl"].replace("%(ext)s", "m4a")
        with open(out_path, "wb") as f:
            f.write(b"fallback-128k-audio")
        return {
            "id": "warn1234567",
            "ext": "m4a",
            "format_id": "140",
            "abr": 128.0,
            "requested_downloads": [{"filepath": out_path, "format_id": "140", "ext": "m4a", "abr": 128.0}],
        }

    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", _make_fake_ydl_cls(extract_fn=extract_fn)):
        res = client.download_low_bitrate_audio(url, str(tmp_path / "dl"), max_abr_kbps=64)
    assert res is not None and res["abr"] == 128.0
    out_text = capsys.readouterr().out
    assert "WARNING" in out_text
    assert "128.0 kbps" in out_text


def test_download_low_bitrate_audio_reuses_cache_retries_cookieless_and_cancels(tmp_path):
    url = "https://www.youtube.com/watch?v=dlaud123456"
    raw_info = {
        "id": "dlaud123456",
        "title": "Captionless Stream",
        "channel": "Gamer",
        "duration": 300,
        "formats": [
            {
                "format_id": "139",
                "ext": "m4a",
                "vcodec": "none",
                "acodec": "mp4a.40.2",
                "abr": 48,
                "filesize": 1200,
                "url": "https://rr1.googlevideo.com/a48",
            }
        ],
    }
    cookie_file = tmp_path / "cookies.txt"
    cookie_file.write_text("# Netscape HTTP Cookie File\n", encoding="utf-8")
    created_opts = []
    process_calls = []
    extract_calls = []

    def extract_fn(opts, _target_url, download, _process):
        extract_calls.append((opts.get("cookiefile"), download))
        if download and opts.get("cookiefile") is not None:
            raise RuntimeError("HTTP Error 403: Forbidden")
        if download:
            out_path = opts["outtmpl"].replace("%(ext)s", "m4a")
            with open(out_path, "wb") as f:
                f.write(b"audio-bytes")
            return {
                **raw_info,
                "ext": "m4a",
                "format_id": "139",
                "abr": 48,
                "requested_downloads": [{"filepath": out_path, "format_id": "139", "ext": "m4a", "abr": 48}],
            }
        return raw_info

    def process_fn(opts, _ie, download):
        process_calls.append((opts.get("cookiefile"), download))
        out_path = opts["outtmpl"].replace("%(ext)s", "m4a")
        with open(out_path, "wb") as f:
            f.write(b"cached-audio-bytes")
        return {
            **raw_info,
            "ext": "m4a",
            "format_id": "139",
            "abr": 48,
            "requested_downloads": [{"filepath": out_path, "format_id": "139", "ext": "m4a", "abr": 48}],
        }

    fake_ydl = _make_fake_ydl_cls(
        extract_fn=extract_fn,
        process_fn=process_fn,
        created_opts=created_opts,
    )
    client = YouTubeClient()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        client.get_video_info_fast(url)
        result = client.download_low_bitrate_audio(url, str(tmp_path / "dl1"), max_abr_kbps=64)

    assert result is not None
    assert os.path.isfile(result["file_path"])
    assert result["format_id"] == "139"
    assert result["ext"] == "m4a"
    assert result["abr"] == 48.0
    assert result["filesize"] == len(b"cached-audio-bytes")
    assert len(process_calls) == 1
    dl_opts = created_opts[-1]
    assert "abr<=64" in dl_opts["format"]
    assert "vcodec=none" in dl_opts["format"]
    assert "merge_output_format" not in dl_opts
    assert "postprocessors" not in dl_opts

    # Cookieless retry on 403
    cookie_client = YouTubeClient(cookie_path=str(cookie_file))
    extract_calls.clear()
    with patch("core.youtube_client._create_youtube_dl", fake_ydl):
        retry_res = cookie_client.download_low_bitrate_audio(
            url, str(tmp_path / "dl2"), max_abr_kbps=64
        )
    assert retry_res is not None
    assert os.path.isfile(retry_res["file_path"])
    assert extract_calls == [(str(cookie_file), True), (None, True)]

    # Cancellation raises immediately
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(YouTubeDownloadCancelledError):
        client.download_low_bitrate_audio(url, str(tmp_path / "dl3"), cancel_event=cancel)

    # MockYouTubeClient writes bytes when configured
    mock_client = MockYouTubeClient(mock_low_bitrate_audio_bytes=b"mock-low-audio")
    mock_res = mock_client.download_low_bitrate_audio(url, str(tmp_path / "dl4"), max_abr_kbps=64)
    assert mock_res is not None
    assert os.path.isfile(mock_res["file_path"])
    assert open(mock_res["file_path"], "rb").read() == b"mock-low-audio"








