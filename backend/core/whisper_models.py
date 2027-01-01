from typing import Optional

DEFAULT_WHISPER_MODEL = "medium"

WHISPER_MODELS = ("medium", "large-v3")
ALLOWED_WHISPER_MODELS = frozenset(WHISPER_MODELS)
LEGACY_WHISPER_MODELS = frozenset({"tiny", "base", "small"})


def _clean_model_id(raw_model: str) -> str:
    return raw_model.strip().strip("\"'").lower()


def is_legacy_whisper_model(raw_model: Optional[str]) -> bool:
    """Return True when raw_model is one of the retired Whisper tiers (tiny, base, small)."""
    if not isinstance(raw_model, str):
        return False
    return _clean_model_id(raw_model) in LEGACY_WHISPER_MODELS


def parse_configured_whisper_model(raw_model: Optional[str]) -> Optional[str]:
    """Return a canonical Whisper model ID when explicitly configured, or None if unset/invalid."""
    if not isinstance(raw_model, str):
        return None
    cleaned = _clean_model_id(raw_model)
    return cleaned if cleaned in ALLOWED_WHISPER_MODELS else None


def normalize_whisper_model(raw_model: Optional[str]) -> str:
    """Normalize unset or unrecognized Whisper model values safely to the default model."""
    return parse_configured_whisper_model(raw_model) or DEFAULT_WHISPER_MODEL


def validate_whisper_model(raw_model: Optional[str]) -> str:
    """Validate an explicit Whisper model selection, raising ValueError for unknown IDs."""
    if raw_model is None:
        return DEFAULT_WHISPER_MODEL
    if not isinstance(raw_model, str):
        raise ValueError("Whisper model must be a string.")
    cleaned = _clean_model_id(raw_model)
    if not cleaned:
        return DEFAULT_WHISPER_MODEL
    if cleaned in ALLOWED_WHISPER_MODELS:
        return cleaned
    allowed_list = ", ".join(WHISPER_MODELS)
    raise ValueError(
        f"Unsupported Whisper model '{raw_model}'. Allowed models: {allowed_list}."
    )
