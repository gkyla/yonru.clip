import os
import sys

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import core.gemini_models as gemini_models


def test_hook_discovery_models_catalog_order_billing_and_copy():
    """Catalog lists Free Tier Available then Paid Only models without free-tier copy."""
    assert [m["id"] for m in gemini_models.HOOK_DISCOVERY_MODELS] == [
        "gemini-4-hydrogen",
        "gemini-3.8-flash",
        "gemini-3.6-flash",
        "gemini-3.5-flash-lite",
        "gemini-4-carbon",
        "gemini-4-neon",
    ]

    by_id = {m["id"]: m for m in gemini_models.HOOK_DISCOVERY_MODELS}
    assert by_id["gemini-4-hydrogen"]["billing_access"] == "free_and_paid"
    assert by_id["gemini-3.8-flash"]["billing_access"] == "free_and_paid"
    assert by_id["gemini-3.6-flash"]["billing_access"] == "free_and_paid"
    assert by_id["gemini-3.5-flash-lite"]["billing_access"] == "free_and_paid"
    assert by_id["gemini-4-carbon"]["billing_access"] == "paid_only"
    assert by_id["gemini-4-neon"]["billing_access"] == "paid_only"

    assert by_id["gemini-3.5-flash-lite"]["tier"] == "Lightweight"
    assert by_id["gemini-4-carbon"]["tier"] == "Flagship"
    assert by_id["gemini-4-neon"]["tier"] == "Frontier"

    assert by_id["gemini-4-carbon"]["short_label"] == "4 CARBON"
    assert by_id["gemini-4-neon"]["short_label"] == "4 NEON"

    for model in gemini_models.HOOK_DISCOVERY_MODELS:
        desc_lower = model["description"].lower()
        assert "free-tier" not in desc_lower
        assert "free tier" not in desc_lower


def test_paid_only_gemini_model_helpers():
    """Paid-only set and helper identify Carbon and Neon without flagging free-available models."""
    assert gemini_models.PAID_ONLY_GEMINI_MODELS == frozenset(
        {"gemini-4-carbon", "gemini-4-neon"}
    )
    assert gemini_models.is_paid_only_gemini_model("gemini-4-carbon") is True
    assert gemini_models.is_paid_only_gemini_model(' "gemini-4-neon" ') is True

    for model_id in (
        "gemini-4-hydrogen",
        "gemini-3.8-flash",
        "gemini-3.6-flash",
        "gemini-3.5-flash-lite",
        "unknown-model",
    ):
        assert gemini_models.is_paid_only_gemini_model(model_id) is False


def test_validate_and_normalize_accept_paid_only_and_preserve_fallback():
    """Validation and normalization support Carbon/Neon while preserving default and fallback constants."""
    assert gemini_models.DEFAULT_GEMINI_MODEL == "gemini-4-hydrogen"
    assert gemini_models.HIGH_QUOTA_FALLBACK_GEMINI_MODEL == "gemini-3.5-flash-lite"

    assert gemini_models.validate_gemini_model("gemini-4-carbon") == "gemini-4-carbon"
    assert gemini_models.validate_gemini_model(' "gemini-4-neon" ') == "gemini-4-neon"
    assert gemini_models.normalize_gemini_model("gemini-4-carbon") == "gemini-4-carbon"
    assert gemini_models.normalize_gemini_model("gemini-4-neon") == "gemini-4-neon"
    assert gemini_models.normalize_gemini_model("gemini-2.5-flash") == "gemini-4-hydrogen"

    assert gemini_models.get_gemini_model_label("gemini-4-carbon") == "Gemini 4 Carbon"
    assert gemini_models.get_gemini_model_label("gemini-4-neon") == "Gemini 4 Neon"
    assert gemini_models.get_gemini_model_label(' "gemini-4-neon" ') == "Gemini 4 Neon"
    assert gemini_models.get_gemini_model_label("unknown-model") == "unknown-model"

    with pytest.raises(ValueError, match="Unsupported Hook Discovery Model"):
        gemini_models.validate_gemini_model("gemini-4-argon")
