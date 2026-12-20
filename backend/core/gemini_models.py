from typing import Dict, List, Optional

DEFAULT_GEMINI_MODEL = "gemini-helium"
HIGH_QUOTA_FALLBACK_GEMINI_MODEL = "gemini-3.5-flash-lite"
LEGACY_DEPRECATED_GEMINI_MODELS = frozenset({"gemini-2.5-flash"})

HOOK_DISCOVERY_MODELS: List[Dict[str, str]] = [
    {
        "id": "gemini-helium",
        "provider": "gemini",
        "label": "Gemini Helium",
        "short_label": "HELIUM",
        "tier": "Default",
        "billing_access": "free_and_paid",
        "description": "Fast, high-efficiency reasoning for sharp hook nuance and tight start/end boundaries across long transcripts.",
    },
    {
        "id": "gemini-4-hydrogen",
        "provider": "gemini",
        "label": "Gemini 4 Hydrogen",
        "short_label": "4 HYDROGEN",
        "tier": "High Quality",
        "billing_access": "free_and_paid",
        "description": "Strong Gemini 4 reasoning for sharp hook nuance and tight start/end boundaries, trading some speed for precision.",
    },
    {
        "id": "gemini-3.8-flash",
        "provider": "gemini",
        "label": "Gemini 3.8 Flash",
        "short_label": "3.8 FLASH",
        "tier": "High Quality",
        "billing_access": "free_and_paid",
        "description": "Deep hook reasoning for complex long-form discussions with strong boundary accuracy at a deliberate pace.",
    },
    {
        "id": "gemini-3.6-flash",
        "provider": "gemini",
        "label": "Gemini 3.6 Flash",
        "short_label": "3.6 FLASH",
        "tier": "Balanced",
        "billing_access": "free_and_paid",
        "description": "Balanced narrative reasoning and high hook recall across long-form podcasts with fast analysis.",
    },
    {
        "id": "gemini-3.5-flash-lite",
        "provider": "gemini",
        "label": "Gemini 3.5 Flash-Lite",
        "short_label": "3.5 LITE",
        "tier": "Lightweight",
        "billing_access": "free_and_paid",
        "description": "Fastest, lightest hook scan for quick passes and straightforward transcripts.",
    },
    {
        "id": "gemini-4-carbon",
        "provider": "gemini",
        "label": "Gemini 4 Carbon",
        "short_label": "4 CARBON",
        "tier": "Flagship",
        "billing_access": "paid_only",
        "description": "Deepest Gemini 4 reasoning for subtle storytelling and layered debates, taking more time for maximum hook precision.",
    },
    {
        "id": "gemini-4-neon",
        "provider": "gemini",
        "label": "Gemini 4 Neon",
        "short_label": "4 NEON",
        "tier": "Frontier",
        "billing_access": "paid_only",
        "description": "Frontier Gemini 4 reasoning with high narrative recall and faster turnaround than Carbon on long transcripts.",
    },
]

ALLOWED_GEMINI_MODELS = frozenset(m["id"] for m in HOOK_DISCOVERY_MODELS)
PAID_ONLY_GEMINI_MODELS = frozenset(
    m["id"] for m in HOOK_DISCOVERY_MODELS if m["billing_access"] == "paid_only"
)
_MODEL_LABELS_BY_ID = {m["id"]: m["label"] for m in HOOK_DISCOVERY_MODELS}

DEFAULT_GEMINI_THINKING_LEVEL = "auto"
EXPLICIT_GEMINI_THINKING_LEVELS: tuple[str, ...] = ("minimal", "low", "medium", "high")
ALLOWED_GEMINI_THINKING_LEVELS = frozenset(
    (DEFAULT_GEMINI_THINKING_LEVEL, *EXPLICIT_GEMINI_THINKING_LEVELS)
)
SUPPORTED_THINKING_LEVELS_BY_MODEL: Dict[str, tuple[str, ...]] = {
    "gemini-helium": ("minimal", "low", "medium", "high"),
    "gemini-4-hydrogen": ("low", "medium", "high"),
    "gemini-4-carbon": ("low", "medium", "high"),
    "gemini-4-neon": ("low", "medium", "high"),
    "gemini-3.8-flash": ("low", "medium", "high"),
    "gemini-3.6-flash": ("minimal", "low", "medium", "high"),
    "gemini-3.5-flash-lite": ("minimal", "low", "medium", "high"),
}
_THINKING_LEVEL_LABELS: Dict[str, str] = {
    "auto": "Auto",
    "minimal": "Minimal",
    "low": "Low",
    "medium": "Medium",
    "high": "High",
}


def _clean_model_id(raw_model: str) -> str:
    return raw_model.strip().strip("\"'")


def is_paid_only_gemini_model(model_id: str) -> bool:
    """Return True when the given Hook Discovery Model requires a billed Gemini API key."""
    return _clean_model_id(model_id) in PAID_ONLY_GEMINI_MODELS


def get_gemini_model_label(model_id: str) -> str:
    """Return the creator-facing label for a Hook Discovery Model ID."""
    cleaned = _clean_model_id(model_id)
    return _MODEL_LABELS_BY_ID.get(cleaned, cleaned or model_id)


def normalize_gemini_model(raw_model: Optional[str]) -> str:
    """Normalize unset, deprecated, or unrecognized model values safely to the default model."""
    if not isinstance(raw_model, str):
        return DEFAULT_GEMINI_MODEL
    cleaned = _clean_model_id(raw_model)
    if not cleaned or cleaned in LEGACY_DEPRECATED_GEMINI_MODELS:
        return DEFAULT_GEMINI_MODEL
    if cleaned not in ALLOWED_GEMINI_MODELS:
        return DEFAULT_GEMINI_MODEL
    return cleaned


def validate_gemini_model(raw_model: Optional[str]) -> str:
    """Validate an explicit Hook Discovery Model selection, raising ValueError for unknown IDs."""
    if raw_model is None:
        return DEFAULT_GEMINI_MODEL
    if not isinstance(raw_model, str):
        raise ValueError("Hook Discovery Model must be a string.")
    cleaned = _clean_model_id(raw_model)
    if not cleaned or cleaned in LEGACY_DEPRECATED_GEMINI_MODELS:
        return DEFAULT_GEMINI_MODEL
    if cleaned in ALLOWED_GEMINI_MODELS:
        return cleaned
    allowed_list = ", ".join(m["id"] for m in HOOK_DISCOVERY_MODELS)
    raise ValueError(
        f"Unsupported Hook Discovery Model '{raw_model}'. Allowed models: {allowed_list}."
    )


def get_supported_thinking_levels(model_id: str) -> tuple[str, ...]:
    """Return the native explicit Thinking Level IDs supported by the given model."""
    cleaned = _clean_model_id(model_id).lower()
    return SUPPORTED_THINKING_LEVELS_BY_MODEL.get(cleaned, ())


def get_gemini_thinking_level_label(level: str) -> str:
    """Return the display label for a Thinking Level ID."""
    cleaned = level.strip().strip("\"'").lower()
    return _THINKING_LEVEL_LABELS.get(cleaned, cleaned.capitalize() if cleaned else "Auto")


def normalize_gemini_thinking_level(raw_level: Optional[str], model_id: str) -> str:
    """Normalize unset, unknown, or unsupported Thinking Level values safely to 'auto'."""
    if not isinstance(raw_level, str):
        return DEFAULT_GEMINI_THINKING_LEVEL
    cleaned = raw_level.strip().strip("\"'").lower()
    if not cleaned or cleaned == DEFAULT_GEMINI_THINKING_LEVEL:
        return DEFAULT_GEMINI_THINKING_LEVEL
    if cleaned not in get_supported_thinking_levels(model_id):
        return DEFAULT_GEMINI_THINKING_LEVEL
    return cleaned


def validate_gemini_thinking_level(raw_level: Optional[str], model_id: str) -> str:
    """Validate an explicit Thinking Level selection against the target model."""
    if raw_level is None:
        return DEFAULT_GEMINI_THINKING_LEVEL
    if not isinstance(raw_level, str):
        raise ValueError("Thinking Level must be a string.")
    cleaned = raw_level.strip().strip("\"'").lower()
    if not cleaned or cleaned == DEFAULT_GEMINI_THINKING_LEVEL:
        return DEFAULT_GEMINI_THINKING_LEVEL
    if cleaned not in ALLOWED_GEMINI_THINKING_LEVELS:
        allowed_list = ", ".join((DEFAULT_GEMINI_THINKING_LEVEL, *EXPLICIT_GEMINI_THINKING_LEVELS))
        raise ValueError(
            f"Unsupported Thinking Level '{raw_level}'. Allowed values: {allowed_list}."
        )
    supported = get_supported_thinking_levels(model_id)
    if cleaned not in supported:
        model_label = get_gemini_model_label(model_id)
        supported_list = ", ".join(supported) if supported else "none"
        raise ValueError(
            f"Thinking Level '{cleaned}' is not supported by {model_label} ({model_id}). "
            f"Supported levels: {supported_list}."
        )
    return cleaned
