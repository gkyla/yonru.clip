import json
import re
from dataclasses import dataclass
from typing import Any, Dict, Literal, Optional, Tuple

from core.gemini_models import (
    DEFAULT_GEMINI_MODEL,
    HIGH_QUOTA_FALLBACK_GEMINI_MODEL,
    get_gemini_model_label,
    is_paid_only_gemini_model,
)

ErrorOrigin = Literal["provider", "config", "network", "output", "pipeline", "youtube"]
ErrorCode = Literal[
    "high_demand",
    "quota_exceeded",
    "provider_error",
    "model_unavailable",
    "missing_api_key",
    "auth_error",
    "network_error",
    "invalid_response",
    "no_hooks_found",
    "pipeline_error",
    "youtube_forbidden",
    "youtube_auth_required",
    "youtube_unavailable",
    "youtube_download_error",
]

_API_KEY_PATTERN = re.compile(r"AIza[0-9A-Za-z_-]{10,}")
_QUERY_KEY_PATTERN = re.compile(r"([?&]key=)[^&\s\"']+", re.IGNORECASE)


def redact_api_keys(text: str) -> str:
    """Mask any Google/Gemini API keys inside raw error strings before surfacing them to the UI."""
    if not text:
        return ""
    masked = _API_KEY_PATTERN.sub("AIza***REDACTED***", text)
    return _QUERY_KEY_PATTERN.sub(r"\1***REDACTED***", masked)


def _first_line(text: str, max_len: int = 160) -> str:
    for line in text.splitlines():
        stripped = line.strip()
        if stripped:
            return stripped[:max_len]
    return ""


def _extract_status_code(exc: Exception) -> Optional[int]:
    for attr in ("code", "status_code"):
        val = getattr(exc, attr, None)
        if isinstance(val, int):
            return val
    return None


def _has_status_code(text: str, status_code: int) -> bool:
    return re.search(rf"\b{status_code}\b", text) is not None


_URL_PATTERN = re.compile(r"https?://\S+", re.IGNORECASE)
_SERVICE_UNAVAILABLE_TOKEN_RE = re.compile(
    r"(?:^|[^A-Za-z0-9_#-])UNAVAILABLE(?:[^A-Za-z0-9_-]|$)"
)
_STATUS_UNAVAILABLE_JSON_RE = re.compile(
    r"""['"]status['"]\s*:\s*['"]unavailable['"]""",
    re.IGNORECASE,
)


def _is_service_unavailable_text(raw_text: str) -> bool:
    """Match explicit 503/service unavailable signals without matching URL path/query/fragment tokens."""
    cleaned = _URL_PATTERN.sub(" ", raw_text)
    lower = cleaned.lower()
    return (
        "service unavailable" in lower
        or "temporarily unavailable" in lower
        or _STATUS_UNAVAILABLE_JSON_RE.search(cleaned) is not None
        or _SERVICE_UNAVAILABLE_TOKEN_RE.search(cleaned) is not None
    )


def _is_billing_or_free_tier_403(lower: str) -> bool:
    """Return True when a 403 PERMISSION_DENIED payload indicates project billing/free-tier setup is needed."""
    return any(
        token in lower
        for token in (
            "free tier is not available",
            "set up billing",
            "upgrade to the paid tier",
            "aistudio.google.com/billing",
            "billing must be enabled",
            "enable billing",
        )
    )


@dataclass(frozen=True)
class ErrorDetail:
    """Structured failure payload attributed by Error Origin for UI and API responses."""

    origin: ErrorOrigin
    code: ErrorCode
    title: str
    message: str
    hint: str
    model: Optional[str] = None
    raw_error: Optional[str] = None
    retryable: bool = False

    def to_dict(self) -> Dict[str, Any]:
        return {
            "origin": self.origin,
            "code": self.code,
            "title": self.title,
            "message": self.message,
            "hint": self.hint,
            "model": self.model,
            "raw_error": self.raw_error,
            "retryable": self.retryable,
        }


class HookDiscoveryCancelledError(RuntimeError):
    """Raised when cooperative cancellation aborts an in-flight Hook Discovery run."""


class HookDiscoveryError(RuntimeError):
    """Structured exception raised when Hook Discovery fails with a known Error Origin."""

    def __init__(self, detail: ErrorDetail):
        self.detail = detail
        self.model_name = detail.model or DEFAULT_GEMINI_MODEL
        self.raw_error = detail.raw_error or ""
        super().__init__(detail.message)


@dataclass(frozen=True)
class _QuotaGuidance:
    """Unified runtime and Settings validation copy for 429 quota/billing failures."""

    message: str
    hint: str
    validation_message: str


def _resolve_quota_guidance(model_name: str, label: str) -> _QuotaGuidance:
    default_label = get_gemini_model_label(DEFAULT_GEMINI_MODEL)
    fallback_label = get_gemini_model_label(HIGH_QUOTA_FALLBACK_GEMINI_MODEL)
    cleaned_model = model_name.strip().strip("\"'")

    if is_paid_only_gemini_model(cleaned_model):
        return _QuotaGuidance(
            message=(
                f"Quota, rate limit, or billing access exceeded (429) for paid-only model {label} ({model_name}) "
                "across all configured Gemini API keys. Confirm Google Cloud billing is enabled for your API key "
                f"in Google AI Studio, add a billed fallback key, or switch to {default_label} or "
                f"{fallback_label} in Settings > AI Model."
            ),
            hint=(
                "Verify Google Cloud billing and paid quota for your API key, "
                f"or switch to {default_label} or {fallback_label} in Settings > AI Model."
            ),
            validation_message=(
                f"Rate Limit / Quota exceeded (429) for paid-only model {label} ({model_name}): "
                "Confirm Google Cloud billing and paid quota in Google AI Studio, "
                f"or switch to {default_label} or {fallback_label}."
            ),
        )

    if cleaned_model != HIGH_QUOTA_FALLBACK_GEMINI_MODEL:
        return _QuotaGuidance(
            message=(
                f"Quota or rate limit exceeded (429) for {label} ({model_name}) "
                f"across all configured Gemini API keys. Switch to {fallback_label} "
                "in Settings > AI Model for higher request headroom, add a fallback API key, "
                "or check your Google AI Studio rate limits."
            ),
            hint=(
                f"Switch to {fallback_label} in Settings > AI Model, "
                "add a fallback API key, or wait for your API quota to reset."
            ),
            validation_message=(
                f"Rate Limit / Quota exceeded (429) for {label} ({model_name}): "
                f"API rate limit or quota reached. Switch to {fallback_label}, "
                "use a fallback key, or wait for your quota to reset."
            ),
        )

    return _QuotaGuidance(
        message=(
            f"Quota or rate limit exceeded (429) for {label} ({model_name}) "
            "across all configured Gemini API keys. Wait for your API quota to reset, add a fallback API key "
            "in Settings > AI Model, or check your Google AI Studio rate limits."
        ),
        hint=(
            "Wait for your API quota to reset, add a fallback API key "
            "in Settings > AI Model, or check Google AI Studio rate limits."
        ),
        validation_message=(
            f"Rate Limit / Quota exceeded (429) for {label} ({model_name}): "
            "API rate limit reached. Please wait a moment or use a fallback key."
        ),
    )


class HookDiscoveryQuotaError(HookDiscoveryError):
    """Raised when all configured API keys hit quota or rate limits (429) for the active model."""

    def __init__(
        self,
        model_name: str,
        raw_error: str = "",
        model_label: Optional[str] = None,
    ):
        label = model_label or get_gemini_model_label(model_name)
        redacted_raw = redact_api_keys(raw_error)
        guidance = _resolve_quota_guidance(model_name, label)

        detail = ErrorDetail(
            origin="provider",
            code="quota_exceeded",
            title="Gemini quota or rate limit reached",
            message=guidance.message,
            hint=guidance.hint,
            model=model_name,
            raw_error=redacted_raw or None,
            retryable=True,
        )
        super().__init__(detail)


class InvalidApiKeyFormatError(ValueError):
    """Raised when an API key contains non-ASCII, whitespace, or control characters."""


def validate_api_key_characters(api_key: str) -> None:
    """Reject API keys with non-ASCII, space, or control characters before HTTP header encoding."""
    invalid = [
        (idx + 1, ch)
        for idx, ch in enumerate(api_key)
        if ord(ch) < 0x21 or ord(ch) > 0x7E
    ]
    if not invalid:
        return

    has_non_ascii = any(ord(ch) >= 128 for _, ch in invalid)
    has_ws_or_ctrl = any(ord(ch) < 0x21 or ord(ch) == 0x7F for _, ch in invalid)
    if has_non_ascii and has_ws_or_ctrl:
        kind = "non-ASCII and whitespace/control characters"
    elif has_non_ascii:
        kind = "non-ASCII characters"
    else:
        kind = "spaces or control characters"

    samples = [f"U+{ord(ch):04X} at position {pos}" for pos, ch in invalid[:3]]
    suffix = f" (+{len(invalid) - 3} more)" if len(invalid) > 3 else ""
    raise InvalidApiKeyFormatError(
        f"API key contains {kind}: {', '.join(samples)}{suffix}."
    )


def _is_invalid_api_key_format_error(exc: Exception) -> bool:
    """Return True for invalid API key characters or ASCII HTTP-header encoding failures."""
    return isinstance(exc, InvalidApiKeyFormatError) or (
        isinstance(exc, UnicodeEncodeError) and "ascii" in exc.encoding.lower()
    )


def is_quota_error(exc: Exception) -> bool:
    """Return True when the provider returned a 429 quota or rate-limit failure."""
    if _is_invalid_api_key_format_error(exc):
        return False
    if isinstance(exc, HookDiscoveryQuotaError):
        return True
    code = _extract_status_code(exc)
    if code == 429:
        return True
    lower = str(exc).lower()
    return (
        _has_status_code(lower, 429)
        or "quota" in lower
        or "resource_exhausted" in lower
    )


def is_auth_error(exc: Exception) -> bool:
    """Return True when the provider rejected the API key or project permissions."""
    if isinstance(exc, json.JSONDecodeError):
        return False
    if _is_invalid_api_key_format_error(exc):
        return True
    code = _extract_status_code(exc)
    if code in (401, 403):
        return True
    if code is not None and code not in (400, 401, 403):
        return False
    lower = str(exc).lower()
    if _has_status_code(lower, 401) or _has_status_code(lower, 403):
        return True
    return any(
        token in lower
        for token in (
            "api_key_invalid",
            "api key not valid",
            "api_key_expired",
            "api key expired",
            "invalid api key",
            "key expired",
            "key not valid",
            "unauthenticated",
            "permission_denied",
        )
    )


def is_invalid_request_error(exc: Exception) -> bool:
    """Return True for non-auth 400 INVALID_ARGUMENT request/config errors."""
    if isinstance(exc, json.JSONDecodeError) or _is_invalid_api_key_format_error(exc):
        return False
    if is_auth_error(exc):
        return False
    if _extract_status_code(exc) == 400:
        return True
    lower = str(exc).lower()
    return _has_status_code(lower, 400) or "invalid_argument" in lower


def is_deadline_timeout_error(exc: Exception) -> bool:
    """Return True for Gemini 504 DEADLINE_EXCEEDED or httpx ReadTimeout errors."""
    if _is_invalid_api_key_format_error(exc):
        return False
    if isinstance(exc, (json.JSONDecodeError, ConnectionError, TimeoutError)):
        return False
    if _extract_status_code(exc) == 504:
        return True
    if type(exc).__name__ == "ReadTimeout":
        return True
    lower = str(exc).lower()
    return _has_status_code(lower, 504) or "deadline_exceeded" in lower


def is_5xx_or_overload_error(exc: Exception) -> bool:
    """Return True when the provider returned 503 high demand or another 5xx server outage."""
    if _is_invalid_api_key_format_error(exc):
        return False
    code = _extract_status_code(exc)
    if isinstance(exc, (json.JSONDecodeError, TimeoutError, ConnectionError)) and code is None:
        return False
    if code is not None and 400 <= code < 500:
        return False
    if code in (500, 502, 503, 504):
        return True
    if is_auth_error(exc) or is_quota_error(exc) or is_invalid_request_error(exc):
        return False
    raw_text = str(exc)
    lower = raw_text.lower()
    if _has_status_code(lower, 404) or "not_found" in lower:
        return False
    if any(_has_status_code(lower, s) for s in (500, 502, 503, 504)):
        return True
    return _is_service_unavailable_text(raw_text) or any(
        token in lower
        for token in (
            "high demand",
            "overloaded",
            "deadline_exceeded",
            "internal server error",
        )
    )


def is_network_error(exc: Exception) -> bool:
    """Return True for connection, DNS, SSL, or socket timeout errors."""
    if _is_invalid_api_key_format_error(exc):
        return False
    if isinstance(exc, (TimeoutError, ConnectionError)):
        return True
    lower = f"{type(exc).__name__} {exc}".lower()
    return any(
        token in lower
        for token in (
            "timeout",
            "timed out",
            "connect",
            "connection",
            "ssl",
            "dns",
            "name or service not known",
            "network",
            "unreachable",
            "nodename nor servname",
        )
    )


def _network_error(model_name: str, raw_text: str) -> HookDiscoveryError:
    return HookDiscoveryError(
        ErrorDetail(
            origin="network",
            code="network_error",
            title="Could not reach Gemini servers",
            message=(
                "Yonru Clip could not connect to Google's Gemini API due to a network or timeout error."
            ),
            hint="Check your internet connection, proxy, or firewall and retry.",
            model=model_name,
            raw_error=raw_text or None,
            retryable=True,
        )
    )


def missing_api_key_error(model_name: str = DEFAULT_GEMINI_MODEL) -> HookDiscoveryError:
    """Create a structured config error when no valid Gemini API key is configured."""
    return HookDiscoveryError(
        ErrorDetail(
            origin="config",
            code="missing_api_key",
            title="Gemini API key not configured",
            message=(
                "No valid Gemini API key is configured in Settings. "
                "Yonru Clip needs a Gemini API key to discover hooks from transcripts."
            ),
            hint="Open Settings > AI Model and add at least one valid Gemini API key.",
            model=model_name,
            raw_error=None,
            retryable=False,
        )
    )


def invalid_api_key_format_error(
    model_name: str = DEFAULT_GEMINI_MODEL,
    raw_error: str = "",
) -> HookDiscoveryError:
    """Create a structured config error when an API key has non-ASCII, space, or control characters."""
    return HookDiscoveryError(
        ErrorDetail(
            origin="config",
            code="auth_error",
            title="Gemini API key has invalid characters",
            message=(
                "Your Gemini API key contains unsupported characters "
                "(such as non-ASCII symbols, spaces, or line breaks). "
                "Remove any stray characters and paste only the plain API key from Google AI Studio."
            ),
            hint=(
                "Open Settings > AI Model, re-copy your Gemini API key from Google AI Studio, "
                "and test the connection again."
            ),
            model=model_name,
            raw_error=redact_api_keys(raw_error) or None,
            retryable=False,
        )
    )


def no_hooks_found_error(model_name: str = DEFAULT_GEMINI_MODEL) -> HookDiscoveryError:
    """Create a structured output error when Gemini succeeded but returned no usable hooks."""
    label = get_gemini_model_label(model_name)
    return HookDiscoveryError(
        ErrorDetail(
            origin="output",
            code="no_hooks_found",
            title="No usable hooks found in transcript",
            message=(
                f"{label} ({model_name}) analyzed the transcript, but none of the returned "
                "moments matched your clip duration or prompt filters."
            ),
            hint="Try adjusting Min/Max Duration, clearing Specific Topic Focus, or switching prompt presets.",
            model=model_name,
            raw_error=None,
            retryable=True,
        )
    )


def invalid_response_error(
    model_name: str,
    raw_error: str = "",
) -> HookDiscoveryError:
    """Create a structured output error when Gemini returns empty, blocked, or invalid JSON."""
    label = get_gemini_model_label(model_name)
    return HookDiscoveryError(
        ErrorDetail(
            origin="output",
            code="invalid_response",
            title="Gemini returned an unusable response",
            message=(
                f"{label} ({model_name}) returned an empty, blocked, or malformed response "
                "instead of valid hook timestamps."
            ),
            hint="Retry analysis, or try another Hook Discovery Model or prompt preset.",
            model=model_name,
            raw_error=redact_api_keys(raw_error) or None,
            retryable=True,
        )
    )


def extract_retry_status_code(
    exc: Exception,
    classified: Optional[HookDiscoveryError] = None,
) -> Optional[int]:
    """Return an explicit HTTP status code from the exception without exposing raw error text."""
    code = _extract_status_code(exc)
    if isinstance(code, int) and 400 <= code <= 599:
        return code
    if classified is not None and (
        classified.detail.code == "high_demand"
        or (
            classified.detail.code == "provider_error"
            and is_5xx_or_overload_error(exc)
        )
    ):
        lower = str(exc).lower()
        for candidate in (504, 503, 502, 500):
            if _has_status_code(lower, candidate):
                return candidate
    return None


def classify_gemini_exception(
    exc: Exception,
    model_name: str = DEFAULT_GEMINI_MODEL,
    model_label: Optional[str] = None,
    thinking_level: Optional[str] = None,
) -> HookDiscoveryError:
    """Map any Gemini SDK, HTTP, network, or parsing exception into a HookDiscoveryError."""
    if isinstance(exc, HookDiscoveryError):
        return exc

    label = model_label or get_gemini_model_label(model_name)
    raw_text = redact_api_keys(str(exc))
    lower = raw_text.lower()
    code = _extract_status_code(exc)

    # 1. Malformed JSON output (check before HTTP code substrings like "column 400 (char 500)")
    if isinstance(exc, json.JSONDecodeError):
        return invalid_response_error(model_name=model_name, raw_error=raw_text)

    # 1b. Invalid API key characters / ASCII header encoding failure (before numeric position substring matches)
    if _is_invalid_api_key_format_error(exc):
        return invalid_api_key_format_error(model_name=model_name, raw_error=raw_text)

    # 2. Missing API key error (including placeholder-only / empty configs)
    if "no gemini api keys provided" in lower:
        return missing_api_key_error(model_name=model_name)

    # 3. Direct network/timeout exceptions without an HTTP status code
    if isinstance(exc, (TimeoutError, ConnectionError)) and code is None:
        return _network_error(model_name=model_name, raw_text=raw_text)

    # 4b. Non-key 400 INVALID_ARGUMENT (check before substring scans like "unavailable" / "not_found")
    if is_invalid_request_error(exc):
        return HookDiscoveryError(
            ErrorDetail(
                origin="provider",
                code="provider_error",
                title="Gemini rejected the request configuration",
                message=(
                    f"{label} ({model_name}) rejected the request configuration (400 INVALID_ARGUMENT)."
                ),
                hint="Switch to another Hook Discovery Model in Settings > AI Model or inspect Technical details below.",
                model=model_name,
                raw_error=raw_text or None,
                retryable=False,
            )
        )

    # 5. Auth / permission errors (403, then 401/key rejection) before 5xx substring scans
    if code == 403 or (
        code is None and (_has_status_code(lower, 403) or "permission_denied" in lower)
    ):
        if _is_billing_or_free_tier_403(lower):
            return HookDiscoveryError(
                ErrorDetail(
                    origin="config",
                    code="auth_error",
                    title="Gemini API billing required for this project",
                    message=(
                        "Permission denied (403): the Gemini API free tier is not available for this Google Cloud project. "
                        "Google requires billing to be enabled on this project before it can call the Gemini API."
                    ),
                    hint=(
                        "Enable billing in Google AI Studio (https://aistudio.google.com/billing) "
                        "or switch to an API key from another project in Settings > AI Model."
                    ),
                    model=model_name,
                    raw_error=raw_text or None,
                    retryable=False,
                )
            )
        return HookDiscoveryError(
            ErrorDetail(
                origin="config",
                code="auth_error",
                title="Gemini API permission denied",
                message=(
                    "Permission denied (403): your API key or Google Cloud project cannot access the Gemini API."
                ),
                hint="Enable the Generative Language API in Google AI Studio or replace the key in Settings > AI Model.",
                model=model_name,
                raw_error=raw_text or None,
                retryable=False,
            )
        )

    if is_auth_error(exc):
        return HookDiscoveryError(
            ErrorDetail(
                origin="config",
                code="auth_error",
                title="Gemini API key rejected",
                message=(
                    "Your Gemini API key was rejected as invalid or unauthorized. "
                    "Check that the full key was copied from Google AI Studio."
                ),
                hint="Update or test your Gemini API key in Settings > AI Model.",
                model=model_name,
                raw_error=raw_text or None,
                retryable=False,
            )
        )

    # 6. Model not found / unavailable for key or region (404)
    if code == 404 or (
        code is None and (_has_status_code(lower, 404) or "not_found" in lower)
    ):
        return HookDiscoveryError(
            ErrorDetail(
                origin="provider",
                code="model_unavailable",
                title="Selected Gemini model is unavailable",
                message=(
                    f"{label} ({model_name}) is currently not available for this API key or region (404)."
                ),
                hint="Choose another Hook Discovery Model in Settings > AI Model.",
                model=model_name,
                raw_error=raw_text or None,
                retryable=False,
            )
        )

    # 7. Quota / rate limit (429)
    if is_quota_error(exc):
        return HookDiscoveryQuotaError(
            model_name=model_name,
            raw_error=raw_text,
            model_label=label,
        )

    # 8. High demand / 503 UNAVAILABLE on Gemini's side
    if (
        code == 503
        or _has_status_code(lower, 503)
        or _is_service_unavailable_text(raw_text)
        or "high demand" in lower
        or "overloaded" in lower
    ):
        return HookDiscoveryError(
            ErrorDetail(
                origin="provider",
                code="high_demand",
                title="Gemini is experiencing high demand",
                message=(
                    f"Google's Gemini service is temporarily overloaded for {label} ({model_name}) (503). "
                    "This is an issue on Gemini's side, not a bug in Yonru Clip."
                ),
                hint="Wait a moment and retry, or switch to another Hook Discovery Model in Settings > AI Model.",
                model=model_name,
                raw_error=raw_text or None,
                retryable=True,
            )
        )

    # 9. Gemini 504 DEADLINE_EXCEEDED or streaming ReadTimeout
    if is_deadline_timeout_error(exc):
        is_read_timeout = type(exc).__name__ == "ReadTimeout" and code != 504 and "504" not in lower
        reason_label = "before completing transcript analysis" if is_read_timeout else "(504 DEADLINE_EXCEEDED) before completing transcript analysis"
        normalized_level = (thinking_level or "").strip().lower()
        hint = (
            "Lower Thinking Level to Medium or Low in Settings > AI Model, "
            "or switch to a faster Hook Discovery Model and retry."
            if normalized_level == "high"
            else (
                "Retry analysis, or switch to a faster Hook Discovery Model such as "
                "Gemini 3.6 Flash or Gemini 3.5 Flash-Lite in Settings > AI Model."
            )
        )
        return HookDiscoveryError(
            ErrorDetail(
                origin="provider",
                code="provider_error",
                title="Gemini timed out analyzing transcript",
                message=(
                    f"{label} ({model_name}) timed out {reason_label}. "
                    "This is a timeout on Gemini's side, not a bug in Yonru Clip."
                ),
                hint=hint,
                model=model_name,
                raw_error=raw_text or None,
                retryable=True,
            )
        )

    # 10. Other temporary Gemini 5xx server errors
    if (
        code in (500, 502)
        or _has_status_code(lower, 500)
        or _has_status_code(lower, 502)
        or "internal server error" in lower
        or ("internal" in lower and "error" in lower)
    ):
        return HookDiscoveryError(
            ErrorDetail(
                origin="provider",
                code="provider_error",
                title="Gemini service temporarily unavailable",
                message=(
                    f"Google's Gemini service returned a temporary server error for {label} ({model_name}). "
                    "This is an issue on Gemini's side, not a bug in Yonru Clip."
                ),
                hint="Wait a few seconds and retry.",
                model=model_name,
                raw_error=raw_text or None,
                retryable=True,
            )
        )

    # 9. Network / timeout / SSL errors
    if is_network_error(exc):
        return _network_error(model_name=model_name, raw_text=raw_text)

    # 10. Empty / blocked / malformed response
    if (
        "json" in type(exc).__name__.lower()
        or "empty text response" in lower
        or "blocked" in lower
        or "safety" in lower
        or "finish_reason" in lower
        or isinstance(exc, ValueError)
    ):
        return invalid_response_error(model_name=model_name, raw_error=raw_text)

    # 11. Unclassified provider/runtime error with concise detail preserved
    summary = _first_line(raw_text) or "Unexpected Gemini API error"
    return HookDiscoveryError(
        ErrorDetail(
            origin="provider",
            code="provider_error",
            title="Gemini request failed",
            message=f"Gemini ({label}) returned an unexpected error: {summary}",
            hint="Wait a moment and retry, or inspect Technical details below.",
            model=model_name,
            raw_error=raw_text or None,
            retryable=True,
        )
    )


def classify_validation_exception(
    exc: Exception,
    model_name: str = DEFAULT_GEMINI_MODEL,
    model_label: Optional[str] = None,
) -> Tuple[Literal["invalid", "unavailable"], str, ErrorDetail]:
    """Classify a Settings API key validation error without marking healthy keys invalid on 503/network outages."""
    err = classify_gemini_exception(exc, model_name=model_name, model_label=model_label)
    detail = err.detail
    if detail.code in ("high_demand", "provider_error", "network_error"):
        status: Literal["invalid", "unavailable"] = "unavailable"
        if detail.code == "high_demand":
            user_msg = (
                f"Gemini is experiencing high demand (503) for {model_label or get_gemini_model_label(model_name)} "
                f"({model_name}). Your key may still be valid; wait a moment and test again."
            )
        elif detail.code == "network_error":
            user_msg = "Connection Timeout: Unable to reach Google AI servers. Check your network or proxy and test again."
        else:
            user_msg = f"{detail.message} Your key could not be verified right now."
        return status, user_msg, detail

    if detail.code == "quota_exceeded":
        label = model_label or get_gemini_model_label(model_name)
        guidance = _resolve_quota_guidance(model_name, label)
        return "invalid", guidance.validation_message, detail

    if detail.code == "model_unavailable":
        label = model_label or get_gemini_model_label(model_name)
        return (
            "invalid",
            f"Model Not Found (404): {label} ({model_name}) is not available for this API key or region.",
            detail,
        )

    return "invalid", detail.message, detail


def check_model_metadata_error(
    model_info: Any,
    model_name: str,
    model_label: Optional[str] = None,
) -> Optional[Tuple[Literal["invalid"], str, ErrorDetail]]:
    """Return a structured validation error if models.get metadata is empty or lacks generateContent."""
    label = model_label or get_gemini_model_label(model_name)
    if model_info is None:
        user_msg = f"Empty model metadata received from Gemini API for {label} ({model_name})."
        detail = ErrorDetail(
            origin="provider",
            code="model_unavailable",
            title="Selected Gemini model metadata unavailable",
            message=user_msg,
            hint="Try again or choose another Hook Discovery Model in Settings > AI Model.",
            model=model_name,
            raw_error="Model metadata response was empty.",
            retryable=True,
        )
        return "invalid", user_msg, detail

    supported_actions = getattr(model_info, "supported_actions", None)
    if (
        isinstance(supported_actions, (list, tuple, set, frozenset))
        and len(supported_actions) > 0
        and "generateContent" not in supported_actions
    ):
        actions_list = ", ".join(str(action) for action in supported_actions)
        user_msg = (
            f"{label} ({model_name}) does not support text generation (generateContent) "
            "and cannot be used for Hook Discovery."
        )
        detail = ErrorDetail(
            origin="provider",
            code="model_unavailable",
            title="Selected Gemini model does not support generation",
            message=user_msg,
            hint="Choose another Hook Discovery Model in Settings > AI Model.",
            model=model_name,
            raw_error=f"Model supported_actions [{actions_list}] does not include generateContent.",
            retryable=False,
        )
        return "invalid", user_msg, detail

    return None
