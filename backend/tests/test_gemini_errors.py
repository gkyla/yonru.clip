import os
import sys
import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.gemini_errors import (
    InvalidApiKeyFormatError,
    classify_gemini_exception,
    classify_validation_exception,
    is_5xx_or_overload_error,
    is_auth_error,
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

