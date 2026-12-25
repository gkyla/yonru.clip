from typing import Dict, Optional, Tuple

CONTENT_MODE_PODCAST = "podcast"
CONTENT_MODE_GAMING = "gaming"
DEFAULT_CONTENT_MODE = CONTENT_MODE_PODCAST
VALID_CONTENT_MODES: frozenset[str] = frozenset(
    {CONTENT_MODE_PODCAST, CONTENT_MODE_GAMING}
)

MIN_HOOK_DURATION_SECONDS = 5
DEFAULT_DURATION_BOUNDS_BY_MODE: Dict[str, Tuple[int, int]] = {
    CONTENT_MODE_PODCAST: (30, 180),
    CONTENT_MODE_GAMING: (15, 60),
}
DEFAULT_PRESET_ID_BY_MODE: Dict[str, str] = {
    CONTENT_MODE_PODCAST: "auto",
    CONTENT_MODE_GAMING: "gaming_all",
}


def normalize_content_mode(value: Optional[str]) -> str:
    """Normalize a stored or optional content mode, defaulting unknown/missing values to podcast."""
    if isinstance(value, str) and value.strip().lower() == CONTENT_MODE_GAMING:
        return CONTENT_MODE_GAMING
    return CONTENT_MODE_PODCAST


def validate_content_mode(value: Optional[str]) -> str:
    """Validate an explicit API content_mode value, defaulting None/blank to podcast."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return DEFAULT_CONTENT_MODE
    if isinstance(value, str):
        cleaned = value.strip().lower()
        if cleaned in VALID_CONTENT_MODES:
            return cleaned
    raise ValueError(
        f"Unsupported content_mode '{value}'. Expected '{CONTENT_MODE_PODCAST}' or '{CONTENT_MODE_GAMING}'."
    )


def default_preset_id_for_mode(content_mode: Optional[str]) -> str:
    """Return the default read-only preset ID for a content mode."""
    return DEFAULT_PRESET_ID_BY_MODE[normalize_content_mode(content_mode)]


def resolve_duration_bounds(
    min_duration: Optional[int],
    max_duration: Optional[int],
    content_mode: Optional[str] = None,
) -> Tuple[int, int]:
    """Resolve mode-aware duration defaults and enforce the 5-second minimum and ordering."""
    default_min, default_max = DEFAULT_DURATION_BOUNDS_BY_MODE[
        normalize_content_mode(content_mode)
    ]

    if isinstance(min_duration, bool):
        raise ValueError("min_duration must be an integer.")
    if isinstance(max_duration, bool):
        raise ValueError("max_duration must be an integer.")

    raw_min = default_min if min_duration is None else min_duration
    raw_max = default_max if max_duration is None else max_duration

    try:
        resolved_min = int(raw_min)
        resolved_max = int(raw_max)
    except (TypeError, ValueError) as exc:
        raise ValueError("min_duration and max_duration must be integers.") from exc

    if resolved_min < MIN_HOOK_DURATION_SECONDS:
        raise ValueError(
            f"min_duration must be at least {MIN_HOOK_DURATION_SECONDS} seconds."
        )
    if resolved_max < resolved_min:
        raise ValueError("max_duration must be greater than or equal to min_duration.")

    return resolved_min, resolved_max


def resolve_analysis_config(
    content_mode: Optional[str],
    preset_id: Optional[str],
    min_duration: Optional[int],
    max_duration: Optional[int],
    *,
    fallback_mode: Optional[str] = None,
) -> Tuple[str, str, int, int]:
    """Validate and resolve (content_mode, preset_id, min_duration, max_duration) together."""
    resolved_mode = (
        validate_content_mode(content_mode)
        if content_mode is not None
        else normalize_content_mode(fallback_mode)
    )
    resolved_min, resolved_max = resolve_duration_bounds(
        min_duration, max_duration, resolved_mode
    )
    resolved_preset = preset_id or default_preset_id_for_mode(resolved_mode)
    return resolved_mode, resolved_preset, resolved_min, resolved_max
