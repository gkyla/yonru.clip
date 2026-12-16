from __future__ import annotations

import time
import json
import re
from typing import TYPE_CHECKING, Optional, List, Dict, Any
from abc import ABC, abstractmethod
from core.gemini_errors import (
    is_5xx_or_overload_error,
    is_auth_error,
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
_FLAGSHIP_TIMEOUT_MODELS = frozenset({"gemini-4-carbon", "gemini-4-neon"})


def resolve_gemini_http_timeout_ms(model_name: str) -> int:
    """Return per-request HTTP timeout in milliseconds for the given Gemini model tier."""
    cleaned = model_name.strip().strip("\"'").lower()
    if cleaned in _FLAGSHIP_TIMEOUT_MODELS:
        return GEMINI_FLAGSHIP_HTTP_TIMEOUT_MS
    return GEMINI_DEFAULT_HTTP_TIMEOUT_MS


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
    ) -> str:
        active_keys = self._get_active_keys()
        if not active_keys:
            raise ValueError("No Gemini API keys provided.")

        config_kwargs: Dict[str, Any] = {"response_mime_type": "application/json"}
        if temperature is not None and not model_name.startswith("gemini-4-"):
            config_kwargs["temperature"] = temperature
        if response_schema is not None:
            config_kwargs["response_schema"] = response_schema

        from google.genai import types

        config_kwargs["http_options"] = types.HttpOptions(
            timeout=resolve_gemini_http_timeout_ms(model_name)
        )
        config = types.GenerateContentConfig(**config_kwargs)

        last_exception = None
        for key in active_keys:
            client: Any = None
            try:
                validate_api_key_characters(key)
                client = _create_genai_client(api_key=key)
                response = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=config,
                )
                
                # Success! Clear degradation if it was marked
                if key in self._degradation_cache:
                    del self._degradation_cache[key]
                    
                text = response.text
                if text is None:
                    raise ValueError("Gemini API returned an empty text response.")
                return text
            except Exception as e:
                last_exception = e
                error_msg = str(e)

                # 503 / 5xx overloads and network/timeout errors are transient external failures,
                # not key failures: never degrade or rotate keys.
                if is_5xx_or_overload_error(e) or is_network_error(e):
                    print(f"[gemini] Transient Gemini/network error (key not degraded): {error_msg}")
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
    def __init__(self, mock_response: str = "[]"):
        self.mock_response = mock_response
        self.last_prompt: Optional[str] = None
        self.last_model_name: Optional[str] = None
        self.last_response_schema: Optional[Any] = None
        self.last_temperature: Optional[float] = None

    def generate_json(
        self,
        prompt: str,
        model_name: str,
        response_schema: Optional[Any] = None,
        temperature: Optional[float] = None,
    ) -> str:
        self.last_prompt = prompt
        self.last_model_name = model_name
        self.last_response_schema = response_schema
        self.last_temperature = temperature
        return self.mock_response
