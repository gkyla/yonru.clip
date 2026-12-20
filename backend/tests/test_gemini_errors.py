import os
import sys
import httpx
import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.gemini_errors import (
    HookDiscoveryQuotaError,
    InvalidApiKeyFormatError,
    classify_gemini_exception,
    classify_validation_exception,
    is_5xx_or_overload_error,
    is_auth_error,
    is_deadline_timeout_error,
    is_invalid_request_error,
    is_network_error,
    is_quota_error,
    validate_api_key_characters,
)


def test_validate_api_key_characters_accepts_printable_ascii():
    """Standard printable ASCII API keys pass validation without raising."""
    validate_api_key_characters("AIzaSyTest_123-abc.XYZ")


def test_validate_api_key_characters_rejects_non_ascii_without_secret_leak():
    """Non-ASCII symbols raise InvalidApiKeyFormatError with code points/positions and no key leak."""
    bad_key = "AQ.Ab8RN" + ("x" * 45) + "\u00e5\u222b"
    with pytest.raises(InvalidApiKeyFormatError) as exc_info:
        validate_api_key_characters(bad_key)

    msg = str(exc_info.value)
    assert "non-ASCII" in msg
    assert "U+00E5" in msg
    assert "position 54" in msg
    assert "U+222B" in msg
    assert "position 55" in msg
    assert "AQ.Ab8RN" not in msg


def test_validate_api_key_characters_caps_sample_list_at_three():
    """More than three invalid characters caps the sample list at three and notes remaining count."""
    bad_key = "AIzaSy" + "\u00e5\u222b\u00e9\u00f1\u00fc"
    with pytest.raises(InvalidApiKeyFormatError) as exc_info:
        validate_api_key_characters(bad_key)

    msg = str(exc_info.value)
    assert "U+00E5 at position 7" in msg
    assert "U+222B at position 8" in msg
    assert "U+00E9 at position 9" in msg
    assert "U+00F1" not in msg
    assert "(+2 more)" in msg
    assert "AIzaSy" not in msg


@pytest.mark.parametrize(
    ("bad_key", "expected_code", "expected_pos"),
    [
        ("AIzaSy123 456", "U+0020", "position 10"),
        ("AIzaSy123\n456", "U+000A", "position 10"),
    ],
)
def test_validate_api_key_characters_rejects_spaces_and_control_chars(
    bad_key, expected_code, expected_pos
):
    """Embedded whitespace and control characters raise InvalidApiKeyFormatError without leaking key."""
    with pytest.raises(InvalidApiKeyFormatError) as exc_info:
        validate_api_key_characters(bad_key)

    msg = str(exc_info.value)
    assert "spaces or control characters" in msg
    assert expected_code in msg
    assert expected_pos in msg
    assert "AIzaSy" not in msg


@pytest.mark.parametrize("position", [404, 429, 503])
def test_invalid_api_key_format_error_avoids_status_code_collisions(position):
    """InvalidApiKeyFormatError classifies as config/auth_error even if position matches 404/429/503."""
    exc = InvalidApiKeyFormatError(
        f"API key contains non-ASCII characters: U+00E5 at position {position}."
    )

    assert is_auth_error(exc) is True
    assert is_quota_error(exc) is False
    assert is_5xx_or_overload_error(exc) is False
    assert is_network_error(exc) is False

    classified = classify_gemini_exception(exc, model_name="gemini-4-hydrogen")
    assert classified.detail.origin == "config"
    assert classified.detail.code == "auth_error"
    assert classified.detail.retryable is False
    assert "invalid characters" in classified.detail.title.lower()
    assert "unsupported characters" in classified.detail.message.lower()
    assert "google ai studio" in classified.detail.hint.lower()
    assert classified.detail.raw_error == str(exc)

    status, user_msg, detail = classify_validation_exception(
        exc, model_name="gemini-4-hydrogen"
    )
    assert status == "invalid"
    assert "unsupported characters" in user_msg.lower()
    assert detail.origin == "config"
    assert detail.code == "auth_error"


def test_raw_ascii_unicode_encode_error_classifies_as_config_auth_error():
    """Defensive fallback: raw ASCII UnicodeEncodeError classifies as config/auth_error and invalid."""
    exc = UnicodeEncodeError("ascii", "key\u00e5\u222b", 53, 55, "ordinal not in range(128)")

    assert is_auth_error(exc) is True
    assert is_quota_error(exc) is False
    assert is_5xx_or_overload_error(exc) is False
    assert is_network_error(exc) is False

    classified = classify_gemini_exception(exc, model_name="gemini-4-hydrogen")
    assert classified.detail.origin == "config"
    assert classified.detail.code == "auth_error"
    assert classified.detail.retryable is False

    status, user_msg, detail = classify_validation_exception(
        exc, model_name="gemini-4-hydrogen"
    )
    assert status == "invalid"
    assert "unsupported characters" in user_msg.lower()
    assert detail.origin == "config"
    assert detail.code == "auth_error"


@pytest.mark.parametrize(
    ("model_id", "model_label"),
    [
        ("gemini-4-carbon", "Gemini 4 Carbon"),
        ("gemini-4-neon", "Gemini 4 Neon"),
    ],
)
def test_quota_error_paid_only_models_require_billing_and_avoid_free_tier(
    model_id, model_label
):
    """429 error on paid-only models guides billing verification and free-available fallback without free-tier assumptions."""
    err = HookDiscoveryQuotaError(model_name=model_id, raw_error="429 RESOURCE_EXHAUSTED")
    msg = str(err)
    hint = err.detail.hint

    assert model_label in msg
    assert model_id in msg
    assert "billing" in msg.lower()
    assert "Gemini Helium" in msg
    assert "Gemini 3.5 Flash-Lite" in msg
    assert "billing" in hint.lower()
    assert "Gemini Helium" in hint
    assert "Gemini 3.5 Flash-Lite" in hint
    assert "free-tier" not in msg.lower()
    assert "free tier" not in msg.lower()
    assert "free-tier" not in hint.lower()
    assert "free tier" not in hint.lower()


@pytest.mark.parametrize(
    ("model_id", "model_label"),
    [
        ("gemini-helium", "Gemini Helium"),
        ("gemini-4-hydrogen", "Gemini 4 Hydrogen"),
        ("gemini-3.8-flash", "Gemini 3.8 Flash"),
        ("gemini-3.6-flash", "Gemini 3.6 Flash"),
    ],
)
def test_quota_error_free_available_models_recommend_flash_lite_without_free_tier_copy(
    model_id, model_label
):
    """429 error on free-available non-fallback models recommends Flash-Lite without claiming free-tier caps."""
    err = HookDiscoveryQuotaError(model_name=model_id, raw_error="429 RESOURCE_EXHAUSTED")
    msg = str(err)
    hint = err.detail.hint

    assert model_label in msg
    assert "Gemini 3.5 Flash-Lite" in msg
    assert "Gemini 3.5 Flash-Lite" in hint
    assert "free-tier" not in msg.lower()
    assert "free tier" not in msg.lower()
    assert "free-tier" not in hint.lower()
    assert "free tier" not in hint.lower()


def test_quota_error_fallback_model_avoids_self_recommendation_and_free_tier_copy():
    """429 error on gemini-3.5-flash-lite avoids recommending switching to itself or assuming free tier."""
    err = HookDiscoveryQuotaError(
        model_name="gemini-3.5-flash-lite",
        raw_error="429 RESOURCE_EXHAUSTED",
    )
    msg = str(err)
    hint = err.detail.hint

    assert "Gemini 3.5 Flash-Lite" in msg
    assert "Switch to" not in msg
    assert "Switch to" not in hint
    assert "free-tier" not in msg.lower()
    assert "free tier" not in msg.lower()
    assert "free-tier" not in hint.lower()
    assert "free tier" not in hint.lower()


@pytest.mark.parametrize(
    ("model_id", "expected_snippets"),
    [
        (
            "gemini-4-carbon",
            ["Quota exceeded", "paid-only", "billing", "Gemini Helium", "Gemini 3.5 Flash-Lite"],
        ),
        (
            "gemini-4-hydrogen",
            ["Quota exceeded", "Gemini 3.5 Flash-Lite"],
        ),
        (
            "gemini-3.5-flash-lite",
            ["Quota exceeded", "Gemini 3.5 Flash-Lite"],
        ),
    ],
)
def test_classify_validation_exception_429_across_billing_groups_avoids_free_tier_assumptions(
    model_id, expected_snippets
):
    """Validation 429 messages are billing-aware per billing group and preserve 'Quota exceeded' without free-tier copy."""
    status, user_msg, detail = classify_validation_exception(
        RuntimeError("429 RESOURCE_EXHAUSTED Quota exceeded"),
        model_name=model_id,
    )
    assert status == "invalid"
    assert detail.code == "quota_exceeded"
    for snippet in expected_snippets:
        assert snippet in user_msg
    assert "free-tier" not in user_msg.lower()
    assert "free tier" not in user_msg.lower()
    assert "free-tier" not in detail.message.lower()
    assert "free tier" not in detail.message.lower()
    if model_id == "gemini-3.5-flash-lite":
        assert "Switch to" not in user_msg


def test_deadline_timeout_504_and_httpx_read_timeout_classification():
    """504 DEADLINE_EXCEEDED and httpx.ReadTimeout classify as retryable provider timeout, while TimeoutError/ConnectionError stay network_error."""
    class Status504Error(Exception):
        def __init__(self, msg: str):
            super().__init__(msg)
            self.code = 504

    exc_with_code = Status504Error("504 DEADLINE_EXCEEDED. Deadline expired before operation could complete.")
    exc_str_only = RuntimeError("504 DEADLINE_EXCEEDED. {'error': {'code': 504, 'status': 'DEADLINE_EXCEEDED'}}")
    exc_read_timeout = httpx.ReadTimeout("The read operation timed out")

    for exc in (exc_with_code, exc_str_only, exc_read_timeout):
        assert is_deadline_timeout_error(exc) is True
        err = classify_gemini_exception(exc, model_name="gemini-4-hydrogen")
        assert err.detail.origin == "provider"
        assert err.detail.code == "provider_error"
        assert err.detail.retryable is True
        assert err.detail.title == "Gemini timed out analyzing transcript"
        assert "gemini-4-hydrogen" in err.detail.message
        assert "504" in err.detail.message or "timed out" in err.detail.message.lower()
        assert "Gemini 3.6 Flash" in err.detail.hint
        assert "Gemini 3.5 Flash-Lite" in err.detail.hint
        assert "Settings > AI Model" in err.detail.hint

        status, _, detail = classify_validation_exception(exc, model_name="gemini-4-hydrogen")
        assert status == "unavailable"
        assert detail.code == "provider_error"

    conn_err = ConnectionError("Connection timed out while contacting generativelanguage.googleapis.com")
    timeout_err = TimeoutError("Read timed out after 5000ms")
    for net_exc in (conn_err, timeout_err):
        assert is_deadline_timeout_error(net_exc) is False
        net_classified = classify_gemini_exception(net_exc, model_name="gemini-4-hydrogen")
        assert net_classified.detail.origin == "network"
        assert net_classified.detail.code == "network_error"


def test_deadline_timeout_hint_suggests_lowering_thinking_level_when_explicit_high():
    """Explicit High Thinking Level timeouts hint at lowering to Medium or Low; other levels keep default hint."""
    class Status504Error(Exception):
        def __init__(self, msg: str):
            super().__init__(msg)
            self.code = 504

    for exc in (
        Status504Error("504 DEADLINE_EXCEEDED. Deadline expired before operation could complete."),
        httpx.ReadTimeout("The read operation timed out"),
    ):
        for level in ("high", "HIGH"):
            err = classify_gemini_exception(exc, model_name="gemini-4-hydrogen", thinking_level=level)
            assert err.detail.hint == (
                "Lower Thinking Level to Medium or Low in Settings > AI Model, "
                "or switch to a faster Hook Discovery Model and retry."
            )

        for level in (None, "auto", "medium", "low"):
            err = classify_gemini_exception(exc, model_name="gemini-4-hydrogen", thinking_level=level)
            assert err.detail.hint == (
                "Retry analysis, or switch to a faster Hook Discovery Model such as "
                "Gemini 3.6 Flash or Gemini 3.5 Flash-Lite in Settings > AI Model."
            )


def test_non_key_400_invalid_argument_separates_from_auth_errors():
    """Non-key 400 INVALID_ARGUMENT classifies as non-retryable provider_error, while key/401/403 errors remain config/auth_error."""
    for config_msg in (
        "400 INVALID_ARGUMENT. Thinking level MINIMAL is not supported for this model.",
        "400 INVALID_ARGUMENT. Requested feature is unavailable for this model.",
    ):
        config_400 = RuntimeError(config_msg)
        assert is_auth_error(config_400) is False
        assert is_invalid_request_error(config_400) is True
        classified_400 = classify_gemini_exception(config_400, model_name="gemini-4-hydrogen")
        assert classified_400.detail.origin == "provider"
        assert classified_400.detail.code == "provider_error"
        assert classified_400.detail.retryable is False
        assert classified_400.detail.title == "Gemini rejected the request configuration"

    for auth_msg in (
        "400 API_KEY_INVALID",
        "400 INVALID_ARGUMENT. API key not valid. Please pass a valid API key.",
        "401 UNAUTHENTICATED",
        "403 PERMISSION_DENIED",
    ):
        auth_exc = RuntimeError(auth_msg)
        assert is_auth_error(auth_exc) is True
        assert is_invalid_request_error(auth_exc) is False
        classified_auth = classify_gemini_exception(auth_exc, model_name="gemini-4-hydrogen")
        assert classified_auth.detail.origin == "config"
        assert classified_auth.detail.code == "auth_error"
        assert classified_auth.detail.retryable is False


def test_403_permission_denied_project_unavailable_url_not_misclassified_as_high_demand():
    """403 PERMISSION_DENIED mentioning #project-unavailable must classify as config/auth_error, never high_demand."""
    class Status403Error(Exception):
        def __init__(self, msg: str):
            super().__init__(msg)
            self.code = 403

    raw_billing_403 = (
        "403 PERMISSION_DENIED. {'error': {'code': 403, 'message': "
        "'The Gemini API free tier is not available for this project. "
        "To use the Gemini API, please set up billing to upgrade to the paid tier at "
        "https://aistudio.google.com/billing. For more information, see "
        "https://aistudio.google.com/docs/troubleshooting#project-unavailable.', "
        "'status': 'PERMISSION_DENIED'}}"
    )

    for exc in (RuntimeError(raw_billing_403), Status403Error(raw_billing_403)):
        assert is_auth_error(exc) is True
        assert is_5xx_or_overload_error(exc) is False

        classified = classify_gemini_exception(exc, model_name="gemini-4-hydrogen")
        assert classified.detail.origin == "config"
        assert classified.detail.code == "auth_error"
        assert classified.detail.retryable is False
        assert classified.detail.title == "Gemini API billing required for this project"
        assert "high demand" not in classified.detail.title.lower()
        assert "free tier is not available" in classified.detail.message.lower()
        assert "billing" in classified.detail.message.lower()
        assert "aistudio.google.com/billing" in classified.detail.hint
        assert "Settings > AI Model" in classified.detail.hint

        status, _, val_detail = classify_validation_exception(
            exc, model_name="gemini-4-hydrogen"
        )
        assert status == "invalid"
        assert val_detail.code == "auth_error"

    generic_403 = RuntimeError(
        "403 PERMISSION_DENIED. See https://aistudio.google.com/docs/troubleshooting#project-unavailable"
    )
    classified_generic = classify_gemini_exception(generic_403, model_name="gemini-4-hydrogen")
    assert classified_generic.detail.origin == "config"
    assert classified_generic.detail.code == "auth_error"
    assert classified_generic.detail.retryable is False
    assert classified_generic.detail.title == "Gemini API permission denied"

    err_404 = RuntimeError("404 NOT_FOUND. Model is unavailable in this region.")
    assert is_5xx_or_overload_error(err_404) is False
    classified_404 = classify_gemini_exception(err_404, model_name="gemini-4-hydrogen")
    assert classified_404.detail.origin == "provider"
    assert classified_404.detail.code == "model_unavailable"
    assert classified_404.detail.retryable is False

    assert is_5xx_or_overload_error(
        RuntimeError("403 PERMISSION_DENIED https://example.com/UNAVAILABLE?status=UNAVAILABLE")
    ) is False

    for msg_503 in ("503 UNAVAILABLE", "Service Unavailable"):
        exc_503 = RuntimeError(msg_503)
        assert is_5xx_or_overload_error(exc_503) is True
        classified_503 = classify_gemini_exception(exc_503, model_name="gemini-4-hydrogen")
        assert classified_503.detail.origin == "provider"
        assert classified_503.detail.code == "high_demand"
        assert classified_503.detail.retryable is True
        status_503, _, val_503 = classify_validation_exception(exc_503, model_name="gemini-4-hydrogen")
        assert status_503 == "unavailable"
        assert val_503.code == "high_demand"


