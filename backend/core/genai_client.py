from __future__ import annotations

import time
import json
import re
import threading
from dataclasses import dataclass
from typing import TYPE_CHECKING, Optional, List, Dict, Any, Sequence
from abc import ABC, abstractmethod
from core.gemini_models import (
    DEFAULT_GEMINI_THINKING_LEVEL,
    SUPPORTED_THINKING_LEVELS_BY_MODEL,
    normalize_gemini_thinking_level,
)
from core.gemini_errors import (
    HookDiscoveryCancelledError,
    is_5xx_or_overload_error,
    is_auth_error,
    is_invalid_request_error,
    is_network_error,
    is_quota_error,
    validate_api_key_characters,
)

if TYPE_CHECKING:
    from google.genai import types

    HOOK_DISCOVERY_RESPONSE_SCHEMA: types.Schema

PLACEHOLDER_EXACT_MATCHES = {
    "your_gemini_api_key_here",
    "your_api_key_here",
    "your_key_here",
    "your_api_key",
    "your_gemini_api_key",
    "changeme",
    "placeholder",
    "dummy",
    "default",
    "none",
    "null",
}


def is_placeholder_api_key(key: Optional[str]) -> bool:
    """Return True if the key is empty, whitespace, or a common template placeholder."""
    if not key:
        return True
    cleaned = key.strip().strip("\"'")
    if not cleaned:
        return True
    lower = cleaned.lower()
    if lower in PLACEHOLDER_EXACT_MATCHES:
        return True
    # Matches patterns like your_..._here or <your_...>
    if re.match(r"^your_.*_here$", lower):
        return True
    if lower.startswith("<") and lower.endswith(">"):
        return True
    return False


def _extract_key_entries(raw_config: Optional[str]) -> List[tuple[str, str]]:
    """Parse raw GEMINI_API_KEY configuration into ordered (key, title) pairs."""
    if not raw_config:
        return []
    stripped = raw_config.strip()
    if not stripped:
        return []

    entries: List[tuple[str, str]] = []
    if stripped.startswith("[") and stripped.endswith("]"):
        try:
            data = json.loads(stripped)
            if isinstance(data, list):
                for index, item in enumerate(data):
                    if isinstance(item, dict) and item.get("value"):
                        val = str(item["value"]).strip()
                        if not is_placeholder_api_key(val):
                            title = str(item.get("title") or "").strip() or f"Key #{index + 1}"
                            entries.append((val, title))
                    elif isinstance(item, str):
                        val = item.strip()
                        if not is_placeholder_api_key(val):
                            entries.append((val, f"Key #{index + 1}"))
                return entries
        except Exception as e:
            print(f"[gemini] Failed to parse key JSON metadata: {e}")

    # Comma-separated or single string fallback
    parts = [k.strip() for k in stripped.split(",") if k.strip()]
    for index, part in enumerate(parts):
        if not is_placeholder_api_key(part):
            entries.append((part, f"Key #{index + 1}"))
    return entries


def extract_valid_gemini_keys(raw_config: Optional[str]) -> List[str]:
    """Parse raw GEMINI_API_KEY configuration and return only valid, non-placeholder keys."""
    return [key for key, _ in _extract_key_entries(raw_config)]


def sanitize_gemini_api_key_config(raw_config: Optional[str]) -> str:
    """Return a sanitized string for GEMINI_API_KEY with all placeholder keys removed."""
    if not raw_config:
        return ""
    stripped = raw_config.strip()
    if not stripped:
        return ""
    if stripped.startswith("[") and stripped.endswith("]"):
        try:
            data = json.loads(stripped)
            if isinstance(data, list):
                filtered = [
                    item
                    for item in data
                    if isinstance(item, dict) and not is_placeholder_api_key(str(item.get("value", "")))
                ]
                return json.dumps(filtered) if filtered else ""
        except Exception:
            pass

    parts = [k.strip() for k in stripped.split(",") if k.strip() and not is_placeholder_api_key(k)]
    return ",".join(parts) if parts else ""


@dataclass(frozen=True)
class GenAIContentPart:
    """Provider-agnostic text or inline binary content part for multimodal prompts."""

    text: Optional[str] = None
    data: Optional[bytes] = None
    mime_type: Optional[str] = None

    def __post_init__(self) -> None:
        has_text = self.text is not None
        has_media = self.data is not None or self.mime_type is not None
        if has_text == has_media:
            raise ValueError(
                "GenAIContentPart requires exactly one of text or (data, mime_type)."
            )
        if not has_text:
            if not isinstance(self.data, bytes) or len(self.data) == 0:
                raise ValueError("GenAIContentPart inline data must be non-empty bytes.")
            if not isinstance(self.mime_type, str) or not self.mime_type.strip():
                raise ValueError("GenAIContentPart mime_type must be a non-empty string.")

    @classmethod
    def from_text(cls, text: str) -> "GenAIContentPart":
        return cls(text=text)

    @classmethod
    def from_bytes(cls, data: bytes, mime_type: str) -> "GenAIContentPart":
        return cls(data=data, mime_type=mime_type)


def build_genai_contents(
    prompt: str,
    content_parts: Optional[Sequence[GenAIContentPart]] = None,
) -> Any:
    """Return raw prompt string for text-only calls or types.Content for multimodal calls."""
    if not content_parts:
        return prompt

    from google.genai import types

    sdk_parts: List[types.Part] = []
    if prompt:
        sdk_parts.append(types.Part.from_text(text=prompt))
    for part in content_parts:
        if part.text is not None:
            sdk_parts.append(types.Part.from_text(text=part.text))
        else:
            raw_data = part.data
            raw_mime = part.mime_type
            if raw_data is None or raw_mime is None:
                raise ValueError("GenAIContentPart inline data and mime_type are required.")
            sdk_parts.append(types.Part.from_bytes(data=raw_data, mime_type=raw_mime.strip()))
    return types.Content(role="user", parts=sdk_parts)


class GenAIClient(ABC):
    @abstractmethod
    def generate_json(self, prompt: str, model_name: str) -> str:
        """Sends the prompt to GenAI provider and returns the raw JSON text response."""
        pass


def build_hook_discovery_response_schema() -> types.Schema:
    """Return the structured JSON array schema used for hook discovery outputs."""
    from google.genai import types

    return types.Schema(
        type=types.Type.ARRAY,
        items=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "theme": types.Schema(type=types.Type.STRING),
                "start_id": types.Schema(type=types.Type.INTEGER),
                "end_id": types.Schema(type=types.Type.INTEGER),
                "virality_score": types.Schema(type=types.Type.INTEGER),
                "virality_reason": types.Schema(type=types.Type.STRING),
            },
            required=["theme", "start_id", "end_id", "virality_score", "virality_reason"],
            property_ordering=["theme", "start_id", "end_id", "virality_score", "virality_reason"],
        ),
    )


_HOOK_DISCOVERY_RESPONSE_SCHEMA_CACHE: Optional[types.Schema] = None


def get_hook_discovery_response_schema() -> types.Schema:
    """Return a lazily-built, cached structured JSON schema for hook discovery."""
    global _HOOK_DISCOVERY_RESPONSE_SCHEMA_CACHE
    if _HOOK_DISCOVERY_RESPONSE_SCHEMA_CACHE is None:
        _HOOK_DISCOVERY_RESPONSE_SCHEMA_CACHE = build_hook_discovery_response_schema()
    return _HOOK_DISCOVERY_RESPONSE_SCHEMA_CACHE


def __getattr__(name: str) -> Any:
    if name == "HOOK_DISCOVERY_RESPONSE_SCHEMA":
        return get_hook_discovery_response_schema()
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


GEMINI_DEFAULT_HTTP_TIMEOUT_MS = 120_000
GEMINI_FLAGSHIP_HTTP_TIMEOUT_MS = 180_000
GEMINI_HIGH_THINKING_HTTP_TIMEOUT_MS = 240_000
GEMINI_FLAGSHIP_HIGH_THINKING_HTTP_TIMEOUT_MS = 300_000
_FLAGSHIP_TIMEOUT_MODELS = frozenset({"gemini-4-carbon", "gemini-4-neon"})

_GEMINI_4_MODELS = frozenset({"gemini-4-hydrogen", "gemini-4-carbon", "gemini-4-neon"})
_AUTO_MEDIUM_THINKING_MODELS = frozenset({"gemini-helium", *_GEMINI_4_MODELS})
_NO_TEMPERATURE_MODELS = frozenset({"gemini-helium", *_GEMINI_4_MODELS})
_THINKING_LOW_CAPABLE_MODELS = frozenset({
    "gemini-helium",
    "gemini-4-hydrogen",
    "gemini-4-carbon",
    "gemini-4-neon",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
})
_SUPPORTED_THINKING_LEVELS_BY_MODEL: Dict[str, frozenset[str]] = {
    model_id: frozenset(level.upper() for level in levels)
    for model_id, levels in SUPPORTED_THINKING_LEVELS_BY_MODEL.items()
}


def resolve_gemini_http_timeout_ms(
    model_name: str,
    thinking_level: Optional[str] = None,
) -> int:
    """Return per-request HTTP timeout in milliseconds scaled by model tier and Thinking Level."""
    cleaned = model_name.strip().strip("\"'").lower()
    is_flagship = cleaned in _FLAGSHIP_TIMEOUT_MODELS
    normalized_level = (
        thinking_level.strip().strip("\"'").lower()
        if isinstance(thinking_level, str)
        else ""
    )
    if normalized_level in ("minimal", "low"):
        return GEMINI_DEFAULT_HTTP_TIMEOUT_MS
    if normalized_level == "high":
        return (
            GEMINI_FLAGSHIP_HIGH_THINKING_HTTP_TIMEOUT_MS
            if is_flagship
            else GEMINI_HIGH_THINKING_HTTP_TIMEOUT_MS
        )
    if is_flagship:
        return GEMINI_FLAGSHIP_HTTP_TIMEOUT_MS
    return GEMINI_DEFAULT_HTTP_TIMEOUT_MS


def resolve_gemini_thinking_level(
    model_name: str,
    *,
    step_down: bool = False,
    configured_level: Optional[str] = None,
) -> Optional[str]:
    """Return the ThinkingLevel name for a Gemini model, respecting explicit settings or auto step-down."""
    cleaned = model_name.strip().strip("\"'").lower()
    normalized_configured = normalize_gemini_thinking_level(configured_level, cleaned)
    if normalized_configured != DEFAULT_GEMINI_THINKING_LEVEL:
        return normalized_configured.upper()
    if step_down:
        return "LOW" if cleaned in _THINKING_LOW_CAPABLE_MODELS else None
    return "MEDIUM" if cleaned in _AUTO_MEDIUM_THINKING_MODELS else None


def build_gemini_thinking_config(
    model_name: str,
    thinking_level: Optional[str],
) -> Optional[types.ThinkingConfig]:
    """Build a ThinkingConfig when the model supports the requested thinking level."""
    if not thinking_level:
        return None
    cleaned = model_name.strip().strip("\"'").lower()
    supported = _SUPPORTED_THINKING_LEVELS_BY_MODEL.get(cleaned, frozenset())
    normalized = thinking_level.strip().upper()
    if normalized not in supported:
        return None

    from google.genai import types

    level_enum = getattr(types.ThinkingLevel, normalized, None)
    if level_enum is None:
        return None
    return types.ThinkingConfig(thinking_level=level_enum)


def _raise_if_cancelled(cancel_event: Optional[threading.Event]) -> None:
    """Raise HookDiscoveryCancelledError immediately if cooperative cancellation was requested."""
    if cancel_event is not None and cancel_event.is_set():
        raise HookDiscoveryCancelledError("Hook discovery cancelled.")


def _create_genai_client(api_key: str) -> Any:
    from google import genai

    return genai.Client(api_key=api_key)


class GeminiGenAIClient(GenAIClient):
    # Class-level state to track key degradation: key_string -> { "degraded_until": float, "permanent": bool }
    _degradation_cache = {}

    def __init__(self, api_key: Optional[str] = None):
        self.api_keys = []
        self.key_titles = {}

        for key, title in _extract_key_entries(api_key):
            self.api_keys.append(key)
            self.key_titles[key] = title

    @classmethod
    def clear_degradation(cls, key: str, *, permanent_only: bool = False):
        """Reset degradation status for a key, or only permanent auth failures when permanent_only=True."""
        key_stripped = key.strip()
        entry = cls._degradation_cache.get(key_stripped)
        if not entry:
            return
        if permanent_only and not entry.get("permanent"):
            return
        del cls._degradation_cache[key_stripped]
        print(f"[gemini] Cleared degradation status for key: {key_stripped[:6]}...")

    def _get_active_keys(self) -> list[str]:
        """Filter list of keys to find non-degraded or recovered keys."""
        now = time.time()
        active = []
        for key in self.api_keys:
            status = self._degradation_cache.get(key)
            if not status:
                active.append(key)
                continue
            
            if status.get("permanent"):
                continue
                
            if status.get("degraded_until", 0) > now:
                continue
                
            # Cooldown has expired, remove from cache dynamically
            del self._degradation_cache[key]
            active.append(key)
            
        # If all keys are degraded/skipped, fall back to trying all keys as a last resort
        if not active:
            return self.api_keys
        return active

    def generate_json(
        self,
        prompt: str,
        model_name: str,
        response_schema: Optional[Any] = None,
        temperature: Optional[float] = None,
        thinking_level: Optional[str] = None,
        cancel_event: Optional[threading.Event] = None,
        content_parts: Optional[Sequence[GenAIContentPart]] = None,
    ) -> str:
        _raise_if_cancelled(cancel_event)

        active_keys = self._get_active_keys()
        if not active_keys:
            raise ValueError("No Gemini API keys provided.")

        config_kwargs: Dict[str, Any] = {"response_mime_type": "application/json"}
        cleaned_model = model_name.strip().strip("\"'").lower()
        if (
            temperature is not None
            and cleaned_model not in _NO_TEMPERATURE_MODELS
            and not cleaned_model.startswith("gemini-4-")
        ):
            config_kwargs["temperature"] = temperature
        if response_schema is not None:
            config_kwargs["response_schema"] = response_schema

        from google.genai import types

        requested_level = (
            thinking_level.strip().strip("\"'").lower()
            if isinstance(thinking_level, str)
            else ""
        )
        effective_thinking_level = (
            thinking_level
            if requested_level and requested_level != DEFAULT_GEMINI_THINKING_LEVEL
            else resolve_gemini_thinking_level(model_name, step_down=False)
        )
        thinking_cfg = build_gemini_thinking_config(model_name, effective_thinking_level)
        if thinking_cfg is not None:
            config_kwargs["thinking_config"] = thinking_cfg
        timeout_level = effective_thinking_level if thinking_cfg is not None else None
        config_kwargs["http_options"] = types.HttpOptions(
            timeout=resolve_gemini_http_timeout_ms(model_name, thinking_level=timeout_level)
        )
        config_kwargs["automatic_function_calling"] = (
            types.AutomaticFunctionCallingConfig(disable=True)
        )
        config = types.GenerateContentConfig(**config_kwargs)
        contents = build_genai_contents(prompt, content_parts)

        last_exception = None
        for key in active_keys:
            _raise_if_cancelled(cancel_event)
            client: Any = None
            stream: Any = None
            try:
                validate_api_key_characters(key)
                client = _create_genai_client(api_key=key)
                stream = client.models.generate_content_stream(
                    model=model_name,
                    contents=contents,
                    config=config,
                )
                chunks: List[str] = []
                for chunk in stream:
                    _raise_if_cancelled(cancel_event)
                    chunk_text = getattr(chunk, "text", None)
                    if isinstance(chunk_text, str) and chunk_text:
                        chunks.append(chunk_text)

                _raise_if_cancelled(cancel_event)

                text = "".join(chunks)
                if not text:
                    raise ValueError("Gemini API returned an empty text response.")

                # Success! Clear degradation if it was marked
                if key in self._degradation_cache:
                    del self._degradation_cache[key]

                return text
            except HookDiscoveryCancelledError:
                raise
            except Exception as e:
                if cancel_event is not None and cancel_event.is_set():
                    raise HookDiscoveryCancelledError("Hook discovery cancelled.") from e
                last_exception = e
                error_msg = str(e)

                # 503 / 5xx overloads and network/timeout errors are transient external failures,
                # not key failures: never degrade or rotate keys.
                if is_5xx_or_overload_error(e) or is_network_error(e):
                    print(f"[gemini] Transient Gemini/network error (key not degraded): {error_msg}")
                    raise

                # Non-key 400 INVALID_ARGUMENT request configuration errors must not degrade or rotate keys.
                if is_invalid_request_error(e):
                    print(f"[gemini] Request configuration error (key not degraded): {error_msg}")
                    raise

                # Parse standard Gemini error types for degradation classification
                is_quota = is_quota_error(e)
                is_auth = is_auth_error(e)

                key_title = self.key_titles.get(key, f"key {key[:6]}...")
                if is_auth:
                    # Permanent failure
                    self._degradation_cache[key] = {"degraded_until": 0, "permanent": True}
                    print(f"[gemini] Key '{key_title}' permanently degraded due to authentication failure: {error_msg}")
                elif is_quota:
                    # Transient failure, 5 minutes cooldown
                    self._degradation_cache[key] = {"degraded_until": time.time() + 300, "permanent": False}
                    print(f"[gemini] Key '{key_title}' degraded for 5m (quota limits): {error_msg}")
                else:
                    # Other internal errors, 1 minute cooldown
                    self._degradation_cache[key] = {"degraded_until": time.time() + 60, "permanent": False}
                    print(f"[gemini] Key '{key_title}' degraded for 1m (unexpected error): {error_msg}")
            finally:
                stream_close_fn = getattr(stream, "close", None)
                if callable(stream_close_fn):
                    try:
                        stream_close_fn()
                    except Exception:
                        pass
                close_fn = getattr(client, "close", None)
                if callable(close_fn):
                    try:
                        close_fn()
                    except Exception:
                        pass
                    
        # If all keys failed, raise the final exception
        if last_exception:
            raise last_exception
        raise ValueError("Gemini content generation failed with all available keys.")


class MockGenAIClient(GenAIClient):
    def __init__(
        self,
        mock_response: str = "[]",
        responses: Optional[Sequence[str]] = None,
    ):
        self.mock_response = mock_response
        self._responses: Optional[List[str]] = list(responses) if responses is not None else None
        self._call_index: int = 0
        self.last_prompt: Optional[str] = None
        self.last_model_name: Optional[str] = None
        self.last_response_schema: Optional[Any] = None
        self.last_temperature: Optional[float] = None
        self.last_thinking_level: Optional[str] = None
        self.last_cancel_event: Optional[threading.Event] = None
        self.last_content_parts: Optional[List[GenAIContentPart]] = None
        self.calls: List[Dict[str, Any]] = []

    def generate_json(
        self,
        prompt: str,
        model_name: str,
        response_schema: Optional[Any] = None,
        temperature: Optional[float] = None,
        thinking_level: Optional[str] = None,
        cancel_event: Optional[threading.Event] = None,
        content_parts: Optional[Sequence[GenAIContentPart]] = None,
    ) -> str:
        recorded_parts = list(content_parts) if content_parts else None
        self.last_prompt = prompt
        self.last_model_name = model_name
        self.last_response_schema = response_schema
        self.last_temperature = temperature
        self.last_thinking_level = thinking_level
        self.last_cancel_event = cancel_event
        self.last_content_parts = recorded_parts
        self.calls.append({
            "prompt": prompt,
            "model_name": model_name,
            "response_schema": response_schema,
            "temperature": temperature,
            "thinking_level": thinking_level,
            "cancel_event": cancel_event,
            "content_parts": recorded_parts,
        })
        if self._responses:
            idx = min(self._call_index, len(self._responses) - 1)
            self._call_index += 1
            return self._responses[idx]
        return self.mock_response
