import re

from core.gemini_errors import ErrorDetail, is_network_error

_ANSI_ESCAPE_RE = re.compile(r"\x1b\[[0-9;]*m")


class YouTubeDownloadCancelledError(RuntimeError):
    """Raised when cooperative cancellation aborts an in-flight YouTube download."""


class YouTubeDownloadError(RuntimeError):
    """Structured exception raised when a YouTube download fails with a known Error Origin."""

    def __init__(self, detail: ErrorDetail):
        self.detail = detail
        self.raw_error = detail.raw_error or ""
        super().__init__(detail.message)


def _strip_ansi(text: str) -> str:
    return _ANSI_ESCAPE_RE.sub("", text).strip()


def _first_line(text: str, max_len: int = 160) -> str:
    for line in text.splitlines():
        stripped = line.strip()
        if stripped:
            return stripped[:max_len]
    return ""


def _extract_status_code(exc: Exception) -> int | None:
    for attr in ("code", "status_code"):
        val = getattr(exc, attr, None)
        if isinstance(val, int) and not isinstance(val, bool):
            return val
    return None


def is_youtube_403_error(exc: Exception) -> bool:
    """Return True when a YouTube/yt-dlp error indicates HTTP 403 Forbidden."""
    if _extract_status_code(exc) == 403:
        return True
    lower = _strip_ansi(str(exc)).lower()
    return (
        re.search(r"\b403\b", lower) is not None
        or "http error 403" in lower
        or "forbidden" in lower
    )


def is_youtube_format_unavailable_error(exc: Exception) -> bool:
    """Return True when a YouTube/yt-dlp error indicates no playable video format was found."""
    lower = _strip_ansi(str(exc)).lower()
    return any(
        token in lower
        for token in (
            "requested format is not available",
            "no video formats found",
            "only images are available",
        )
    )


def classify_youtube_download_exception(
    exc: Exception,
    *,
    used_cookies: bool = False,
) -> YouTubeDownloadError:
    """Map any yt-dlp, HTTP, or network download exception into a YouTubeDownloadError."""
    if isinstance(exc, YouTubeDownloadError):
        return exc

    raw_text = _strip_ansi(str(exc))
    lower = raw_text.lower()

    # 1. Auth / bot / age-restricted / members-only
    if (
        any(
            token in lower
            for token in (
                "sign in to confirm",
                "not a bot",
                "confirm your age",
                "age-restricted",
                "age restricted",
                "login required",
                "members-only",
                "members only",
                "join this channel",
                "cookies are no longer valid",
                "authentication",
                "unauthorized",
            )
        )
        or re.search(r"\b401\b", lower) is not None
    ):
        message = (
            "YouTube rejected your saved cookies or asked for sign-in verification to download this video."
            if used_cookies
            else "YouTube requires sign-in verification or browser cookies to access this video."
        )
        return YouTubeDownloadError(
            ErrorDetail(
                origin="youtube",
                code="youtube_auth_required",
                title="YouTube requires sign-in or fresh cookies",
                message=message,
                hint="Open Settings > YouTube Cookies to upload a fresh cookies.txt file exported from your browser, then retry.",
                model=None,
                raw_error=raw_text or None,
                retryable=True,
            )
        )

    # 2. HTTP 403 Forbidden
    if is_youtube_403_error(exc):
        message = (
            "YouTube blocked the video stream with HTTP 403 Forbidden, even after retrying without saved cookies. "
            "Your cookies.txt may be expired, or YouTube may be restricting this stream."
            if used_cookies
            else "YouTube blocked the video stream with HTTP 403 Forbidden. "
            "YouTube may be rate-limiting or restricting downloads for this video right now."
        )
        return YouTubeDownloadError(
            ErrorDetail(
                origin="youtube",
                code="youtube_forbidden",
                title="YouTube blocked this download (403 Forbidden)",
                message=message,
                hint="Open Settings > YouTube Cookies to update or remove cookies.txt, or try again later after updating yt-dlp.",
                model=None,
                raw_error=raw_text or None,
                retryable=True,
            )
        )

    # 3. Unavailable / private / removed / geo-blocked
    if (
        any(
            token in lower
            for token in (
                "private video",
                "video unavailable",
                "this video is unavailable",
                "removed by the uploader",
                "account associated with this video",
                "copyright",
                "not available in your country",
                "geo-restricted",
                "premieres in",
                "live event will begin",
                "incomplete youtube id",
            )
        )
        or re.search(r"\b404\b", lower) is not None
        or re.search(r"\b410\b", lower) is not None
    ):
        return YouTubeDownloadError(
            ErrorDetail(
                origin="youtube",
                code="youtube_unavailable",
                title="YouTube video is unavailable",
                message="This YouTube video is private, removed, region-restricted, or not available to download.",
                hint="Confirm the video is public and playable in your browser, then try another URL.",
                model=None,
                raw_error=raw_text or None,
                retryable=False,
            )
        )

    # 4. Network / DNS / SSL / timeout
    if is_network_error(exc) or any(
        token in lower
        for token in (
            "urlopen error",
            "getaddrinfo",
            "remote end closed",
            "reset by peer",
            "broken pipe",
            "eof occurred",
        )
    ):
        return YouTubeDownloadError(
            ErrorDetail(
                origin="network",
                code="network_error",
                title="Could not reach YouTube servers",
                message="Yonru Clip could not download the video due to a network, proxy, or connection timeout error.",
                hint="Check your internet connection, VPN, or proxy settings and retry.",
                model=None,
                raw_error=raw_text or None,
                retryable=True,
            )
        )

    # 5. Format unavailable / storyboard-only / no playable video formats
    if is_youtube_format_unavailable_error(exc):
        message = (
            "YouTube did not return a playable video format for this download, even after retrying without saved cookies. "
            "Your cookies.txt may be stale, or yt-dlp may need an update."
            if used_cookies
            else "YouTube did not return a playable video format for this download."
        )
        hint = (
            "Open Settings > YouTube Cookies to upload fresh cookies or remove cookies.txt, update yt-dlp, then retry."
            if used_cookies
            else "Retry the download, upload fresh cookies in Settings > YouTube Cookies, or update yt-dlp."
        )
        return YouTubeDownloadError(
            ErrorDetail(
                origin="youtube",
                code="youtube_download_error",
                title="No downloadable video format available",
                message=message,
                hint=hint,
                model=None,
                raw_error=raw_text or None,
                retryable=True,
            )
        )

    # 6. Generic YouTube download fallback
    summary = _first_line(raw_text) or "Unexpected YouTube download error"
    return YouTubeDownloadError(
        ErrorDetail(
            origin="youtube",
            code="youtube_download_error",
            title="YouTube download failed",
            message=f"Yonru Clip could not download this video from YouTube: {summary}",
            hint="Retry the download, or inspect Technical details below.",
            model=None,
            raw_error=raw_text or None,
            retryable=True,
        )
    )
