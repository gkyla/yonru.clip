import math
from typing import Any, Dict, Optional

GAMING_SPLIT_RATIO_MIN = 0.30
GAMING_SPLIT_RATIO_MAX = 0.50
GAMING_SPLIT_RATIO_DEFAULT = 0.35

FACECAM_POSITION_TOP = "top"
FACECAM_POSITION_BOTTOM = "bottom"
DEFAULT_FACECAM_POSITION = FACECAM_POSITION_TOP

FACECAM_MODE_FILL = "fill"
FACECAM_MODE_FIT = "fit"
DEFAULT_FACECAM_MODE = FACECAM_MODE_FILL

GAMEPLAY_MODE_FILL = "fill"
GAMEPLAY_MODE_FIT = "fit"
DEFAULT_GAMEPLAY_MODE = GAMEPLAY_MODE_FILL

GAMEPLAY_PAN_X_MIN = 0.0
GAMEPLAY_PAN_X_MAX = 100.0
GAMEPLAY_PAN_X_DEFAULT = 50.0

GAMING_VERTICAL_Y_MIN = 0.0
GAMING_VERTICAL_Y_MAX = 100.0

_FIXED_FRAMING_LAYOUTS = frozenset({"gaming_split", "landscape"})

_EPSILON = 1e-6


def layout_uses_face_tracking(video_layout: Any) -> bool:
    """Return True when a clip layout uses full-frame face tracking (crop_map)."""
    if isinstance(video_layout, str):
        return video_layout.strip().lower() not in _FIXED_FRAMING_LAYOUTS
    return True


def _require_finite_number(value: Any, field_name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"facecam_box.{field_name} must be a finite number.")
    num = float(value)
    if not math.isfinite(num):
        raise ValueError(f"facecam_box.{field_name} must be a finite number.")
    return num


def validate_facecam_box(raw: Any) -> Dict[str, float]:
    """Validate and round a normalized facecam_box dict {x, y, w, h} strictly inside [0..1]."""
    if not isinstance(raw, dict):
        raise ValueError("facecam_box must be an object with numeric x, y, w, and h fields.")
    for key in ("x", "y", "w", "h"):
        if key not in raw:
            raise ValueError(f"facecam_box is missing required field '{key}'.")

    x = _require_finite_number(raw["x"], "x")
    y = _require_finite_number(raw["y"], "y")
    w = _require_finite_number(raw["w"], "w")
    h = _require_finite_number(raw["h"], "h")

    if x < -_EPSILON or x >= 1.0:
        raise ValueError("facecam_box.x must be in [0, 1).")
    if y < -_EPSILON or y >= 1.0:
        raise ValueError("facecam_box.y must be in [0, 1).")
    if w <= 0.0 or w > 1.0 + _EPSILON:
        raise ValueError("facecam_box.w must be in (0, 1].")
    if h <= 0.0 or h > 1.0 + _EPSILON:
        raise ValueError("facecam_box.h must be in (0, 1].")
    if x + w > 1.0 + _EPSILON:
        raise ValueError("facecam_box.x + facecam_box.w must not exceed 1.0.")
    if y + h > 1.0 + _EPSILON:
        raise ValueError("facecam_box.y + facecam_box.h must not exceed 1.0.")

    safe_x = max(0.0, min(1.0, x))
    safe_y = max(0.0, min(1.0, y))
    safe_w = max(0.0, min(1.0 - safe_x, w))
    safe_h = max(0.0, min(1.0 - safe_y, h))
    if safe_w <= 0.0 or safe_h <= 0.0:
        raise ValueError("facecam_box width and height must be positive.")

    return {
        "x": round(safe_x, 4),
        "y": round(safe_y, 4),
        "w": round(safe_w, 4),
        "h": round(safe_h, 4),
    }


def normalize_facecam_box(raw: Any) -> Optional[Dict[str, float]]:
    """Return a validated facecam_box dict or None if missing or invalid."""
    if raw is None:
        return None
    try:
        return validate_facecam_box(raw)
    except ValueError:
        return None


def normalize_gaming_split_ratio(value: Any) -> float:
    """Clamp gamingSplitRatio to [0.30, 0.50], defaulting to 0.35."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return GAMING_SPLIT_RATIO_DEFAULT
    num = float(value)
    if not math.isfinite(num):
        return GAMING_SPLIT_RATIO_DEFAULT
    clamped = max(GAMING_SPLIT_RATIO_MIN, min(GAMING_SPLIT_RATIO_MAX, num))
    return round(clamped, 2)


def normalize_facecam_position(value: Any) -> str:
    """Normalize facecamPosition to 'top' or 'bottom', defaulting to 'top'."""
    if isinstance(value, str) and value.strip().lower() == FACECAM_POSITION_BOTTOM:
        return FACECAM_POSITION_BOTTOM
    return DEFAULT_FACECAM_POSITION


def normalize_facecam_mode(value: Any) -> str:
    """Normalize facecamMode to 'fill' or 'fit', defaulting to 'fill'."""
    if isinstance(value, str) and value.strip().lower() == FACECAM_MODE_FIT:
        return FACECAM_MODE_FIT
    return DEFAULT_FACECAM_MODE


def normalize_gameplay_mode(value: Any) -> str:
    """Normalize gameplayMode to 'fill' or 'fit', defaulting to 'fill'."""
    if isinstance(value, str) and value.strip().lower() == GAMEPLAY_MODE_FIT:
        return GAMEPLAY_MODE_FIT
    return DEFAULT_GAMEPLAY_MODE


def normalize_gameplay_pan_x(value: Any) -> float:
    """Clamp gameplayPanX to [0.0, 100.0], defaulting to 50.0."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return GAMEPLAY_PAN_X_DEFAULT
    num = float(value)
    if not math.isfinite(num):
        return GAMEPLAY_PAN_X_DEFAULT
    clamped = max(GAMEPLAY_PAN_X_MIN, min(GAMEPLAY_PAN_X_MAX, num))
    return round(clamped, 2)


def normalize_gaming_vertical_y(value: Any) -> Optional[float]:
    """Clamp nullable Gaming Split Fit vertical placement to [0.0, 100.0], preserving None."""
    if value is None or isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    num = float(value)
    if not math.isfinite(num):
        return None
    clamped = max(GAMING_VERTICAL_Y_MIN, min(GAMING_VERTICAL_Y_MAX, num))
    return round(clamped, 2)
