import os
import sys
import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.gemini_errors import is_network_error
from core.youtube_errors import (
    YouTubeDownloadCancelledError,
    YouTubeDownloadError,
    classify_youtube_download_exception,
    is_youtube_403_error,
)


class _FakeReadTimeout(Exception):
    pass


class ReadTimeout(Exception):
    pass


class ConnectTimeout(Exception):
    pass


class NetworkError(Exception):
    pass


def test_is_network_error_matches_empty_message_timeout_class_names():
    """HTTP client timeout/network classes classify as network errors even with empty str(exc)."""
    assert is_network_error(ReadTimeout("")) is True
    assert is_network_error(ConnectTimeout("")) is True
    assert is_network_error(NetworkError("")) is True
    assert is_network_error(_FakeReadTimeout("")) is True


def test_is_youtube_403_error_checks_status_code_and_message():
    class _StatusErr(Exception):
        def __init__(self, msg: str, status_code: int):
            super().__init__(msg)
            self.status_code = status_code

    assert is_youtube_403_error(_StatusErr("blocked", 403)) is True
    assert is_youtube_403_error(RuntimeError("ERROR: unable to download video data: HTTP Error 403: Forbidden")) is True
    assert is_youtube_403_error(RuntimeError("access forbidden by host")) is True
    assert is_youtube_403_error(RuntimeError("Video unavailable")) is False
    assert is_youtube_403_error(_StatusErr("not found", 404)) is False


def test_classify_youtube_auth_required_with_and_without_cookies():
    raw_exc = RuntimeError(
        "\x1b[0;31mERROR:\x1b[0m Sign in to confirm you're not a bot. Use --cookies-from-browser."
    )
    without_cookies = classify_youtube_download_exception(raw_exc, used_cookies=False)
    with_cookies = classify_youtube_download_exception(raw_exc, used_cookies=True)

    assert isinstance(without_cookies, YouTubeDownloadError)
    assert without_cookies.detail.origin == "youtube"
    assert without_cookies.detail.code == "youtube_auth_required"
    assert without_cookies.detail.title == "YouTube requires sign-in or fresh cookies"
    assert without_cookies.detail.retryable is True
    assert without_cookies.detail.model is None
    assert "requires sign-in verification" in without_cookies.detail.message
    assert "Settings > YouTube Cookies" in without_cookies.detail.hint
    assert "\x1b[" not in (without_cookies.detail.raw_error or "")
    assert "ERROR: Sign in to confirm you're not a bot." in (without_cookies.detail.raw_error or "")

    assert with_cookies.detail.code == "youtube_auth_required"
    assert "rejected your saved cookies" in with_cookies.detail.message


def test_classify_youtube_403_forbidden_with_and_without_cookies():
    raw_exc = RuntimeError("ERROR: unable to download video data: HTTP Error 403: Forbidden")
    without_cookies = classify_youtube_download_exception(raw_exc, used_cookies=False)
    with_cookies = classify_youtube_download_exception(raw_exc, used_cookies=True)

    assert without_cookies.detail.origin == "youtube"
    assert without_cookies.detail.code == "youtube_forbidden"
    assert without_cookies.detail.title == "YouTube blocked this download (403 Forbidden)"
    assert without_cookies.detail.retryable is True
    assert "retrying without saved cookies" not in without_cookies.detail.message
    assert "Open Settings > YouTube Cookies" in without_cookies.detail.hint
    assert without_cookies.detail.raw_error == "ERROR: unable to download video data: HTTP Error 403: Forbidden"

    assert with_cookies.detail.origin == "youtube"
    assert with_cookies.detail.code == "youtube_forbidden"
    assert "retrying without saved cookies" in with_cookies.detail.message


@pytest.mark.parametrize(
    "msg",
    [
        "ERROR: [youtube] abc123: Private video",
        "ERROR: Video unavailable",
        "ERROR: This video has been removed by the uploader",
        "ERROR: HTTP Error 404: Not Found",
        "ERROR: HTTP Error 410: Gone",
        "ERROR: not available in your country",
    ],
)
def test_classify_youtube_unavailable(msg):
    classified = classify_youtube_download_exception(RuntimeError(msg), used_cookies=False)
    assert classified.detail.origin == "youtube"
    assert classified.detail.code == "youtube_unavailable"
    assert classified.detail.title == "YouTube video is unavailable"
    assert classified.detail.retryable is False
    assert classified.detail.raw_error == msg


@pytest.mark.parametrize(
    "exc",
    [
        RuntimeError("urlopen error [Errno 8] nodename nor servname provided"),
        RuntimeError("Connection reset by peer"),
        RuntimeError("EOF occurred in violation of protocol"),
        TimeoutError("timed out"),
    ],
)
def test_classify_youtube_network_errors_map_to_network_origin(exc):
    classified = classify_youtube_download_exception(exc, used_cookies=False)
    assert classified.detail.origin == "network"
    assert classified.detail.code == "network_error"
    assert classified.detail.title == "Could not reach YouTube servers"
    assert classified.detail.retryable is True


def test_classify_youtube_generic_fallback_and_idempotency():
    raw_exc = RuntimeError("\x1b[31mUnexpected extractor crash\x1b[0m\nsecond line details")
    classified = classify_youtube_download_exception(raw_exc, used_cookies=False)
    assert classified.detail.origin == "youtube"
    assert classified.detail.code == "youtube_download_error"
    assert classified.detail.title == "YouTube download failed"
    assert "Unexpected extractor crash" in classified.detail.message
    assert "second line details" not in classified.detail.message
    assert "second line details" in (classified.detail.raw_error or "")
    assert classified.detail.retryable is True

    # Already classified error returns as-is
    assert classify_youtube_download_exception(classified, used_cookies=True) is classified
    assert issubclass(YouTubeDownloadCancelledError, RuntimeError)
