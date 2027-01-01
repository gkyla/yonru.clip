from __future__ import annotations

import os
from typing import Any, Dict, List, Optional

DEFAULT_TRANSCRIPTION_ENGINE = "tinyasr"

TRANSCRIPTION_ENGINES = ("faster-whisper", "tinyasr")
ALLOWED_TRANSCRIPTION_ENGINES = frozenset(TRANSCRIPTION_ENGINES)

TINYASR_PINNED_GITHUB_SHA = "c2e03f26442ab2e4b9e14c3919a85eede2f86d84"
TINYASR_PINNED_HF_REVISION = "0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239"
TINYASR_CACHE_REV_DIR = f"rev-{TINYASR_PINNED_HF_REVISION[:12]}"
TINYASR_HF_BASE_URL = (
    f"https://huggingface.co/TelegramMessenger/TinyASR/resolve/{TINYASR_PINNED_HF_REVISION}/models/"
)

TINYASR_PACK_LABELS: Dict[str, str] = {
    "silero_vad.onnx.gz": "Voice Activity Detection (Silero VAD)",
    "tinylid.bin.gz": "Language Identifier (tinylid)",
    "en-ru-uk.tzf.gz": "English, Russian, Ukrainian",
    "en-es-it-pt.tzf.gz": "Spanish, Italian, Portuguese",
    "uz.tzf.gz": "Uzbek",
    "fa.tzf.gz": "Persian",
    "en-km.tzf.gz": "Khmer",
    "ar.tzf.gz": "Arabic (Standard + Dialects)",
    "id-ms.tzf.gz": "Indonesian, Malay",
    "fr-de.tzf.gz": "French, German",
    "zh.tzf.gz": "Chinese (Simplified, Traditional)",
    "tr-az.tzf.gz": "Turkish, Azerbaijani",
    "hi-mr-ur.tzf.gz": "Hindi, Marathi, Urdu",
    "pl-cs-sk.tzf.gz": "Polish, Czech, Slovak",
    "bg-sr-hr-bs-sl-mk.tzf.gz": "Bulgarian, Serbian, Croatian, Bosnian, Slovenian, Macedonian",
    "ko.tzf.gz": "Korean",
    "vi.tzf.gz": "Vietnamese",
    "nl-sv-no-da-is-af.tzf.gz": "Dutch, Swedish, Norwegian, Danish, Icelandic, Afrikaans",
    "ja.tzf.gz": "Japanese",
    "he.tzf.gz": "Hebrew",
    "kk-ky.tzf.gz": "Kazakh, Kyrgyz",
    "th-lo.tzf.gz": "Thai, Lao",
    "my.tzf.gz": "Burmese",
    "gu-bn-pa-si-or-as.tzf.gz": "Gujarati, Bengali, Punjabi, Sinhala, Odia, Assamese",
    "ta-te-kn-ml.tzf.gz": "Tamil, Telugu, Kannada, Malayalam",
    "hu-fi-et.tzf.gz": "Hungarian, Finnish, Estonian",
    "ro-sq.tzf.gz": "Romanian, Albanian",
    "el.tzf.gz": "Greek",
    "ka-hy.tzf.gz": "Georgian, Armenian",
    "yue.tzf.gz": "Cantonese",
    "lt-lv.tzf.gz": "Lithuanian, Latvian",
    "ku.tzf.gz": "Kurdish (Kurmanji, Sorani)",
    "tt-ba.tzf.gz": "Tatar, Bashkir",
    "mn.tzf.gz": "Mongolian",
    "tg.tzf.gz": "Tajik",
    "tk.tzf.gz": "Turkmen",
    "am.tzf.gz": "Amharic",
    "be.tzf.gz": "Belarusian",
    "bn.tzf.gz": "Bengali",
}

_RUNTIME_PACK_FILES = frozenset({"silero_vad.onnx.gz", "tinylid.bin.gz"})


def _clean_engine_id(raw_engine: str) -> str:
    return raw_engine.strip().strip("\"'").lower()


def parse_configured_transcription_engine(raw_engine: Optional[str]) -> Optional[str]:
    """Return a canonical transcription engine ID when configured, or None if unset/invalid."""
    if not isinstance(raw_engine, str):
        return None
    cleaned = _clean_engine_id(raw_engine)
    return cleaned if cleaned in ALLOWED_TRANSCRIPTION_ENGINES else None


def normalize_transcription_engine(raw_engine: Optional[str]) -> str:
    """Normalize unset or unrecognized transcription engine values safely to the default."""
    return parse_configured_transcription_engine(raw_engine) or DEFAULT_TRANSCRIPTION_ENGINE


def validate_transcription_engine(raw_engine: Optional[str]) -> str:
    """Validate an explicit transcription engine selection, raising ValueError for unknown IDs."""
    if raw_engine is None:
        return DEFAULT_TRANSCRIPTION_ENGINE
    if not isinstance(raw_engine, str):
        raise ValueError("Transcription engine must be a string.")
    cleaned = _clean_engine_id(raw_engine)
    if not cleaned:
        return DEFAULT_TRANSCRIPTION_ENGINE
    if cleaned in ALLOWED_TRANSCRIPTION_ENGINES:
        return cleaned
    allowed_list = ", ".join(TRANSCRIPTION_ENGINES)
    raise ValueError(
        f"Unsupported transcription engine '{raw_engine}'. Allowed engines: {allowed_list}."
    )


def resolve_effective_transcription_config(
    raw_engine: Optional[str],
    raw_whisper: Optional[str],
) -> Dict[str, Any]:
    """Resolve effective transcription engine and Whisper tier, migrating legacy tiny/base/small safely."""
    from core.whisper_models import (
        DEFAULT_WHISPER_MODEL,
        is_legacy_whisper_model,
        parse_configured_whisper_model,
    )

    configured_engine = parse_configured_transcription_engine(raw_engine)
    configured_whisper = parse_configured_whisper_model(raw_whisper)
    legacy_whisper = is_legacy_whisper_model(raw_whisper)

    if legacy_whisper and (
        configured_engine is None or configured_engine == "faster-whisper"
    ):
        return {
            "engine": "tinyasr",
            "whisper_model": DEFAULT_WHISPER_MODEL,
            "engine_configured": True,
            "whisper_configured": False,
            "migrated_from_legacy": True,
        }

    if configured_engine is None and configured_whisper is not None:
        return {
            "engine": "faster-whisper",
            "whisper_model": configured_whisper,
            "engine_configured": True,
            "whisper_configured": True,
            "migrated_from_legacy": False,
        }

    return {
        "engine": configured_engine or DEFAULT_TRANSCRIPTION_ENGINE,
        "whisper_model": configured_whisper or DEFAULT_WHISPER_MODEL,
        "engine_configured": bool(configured_engine),
        "whisper_configured": bool(configured_whisper),
        "migrated_from_legacy": False,
    }


def get_tinyasr_cache_dir(cache_dir: Optional[str] = None) -> str:
    """Resolve the TinyASR cache root directory."""
    if cache_dir:
        return os.path.realpath(cache_dir)
    env_dir = (os.environ.get("YONRU_TINYASR_CACHE_DIR") or "").strip()
    if env_dir:
        return os.path.realpath(env_dir)
    return os.path.realpath(os.path.join(os.path.expanduser("~"), ".cache", "yonru-clip", "tinyasr"))


def inspect_tinyasr_cache(cache_dir: Optional[str] = None) -> Dict[str, Any]:
    """Inspect downloaded TinyASR packs inside the revision-scoped cache directory."""
    root = get_tinyasr_cache_dir(cache_dir)
    rev_dir = os.path.realpath(os.path.join(root, TINYASR_CACHE_REV_DIR))
    packs: List[Dict[str, Any]] = []
    total_size_bytes = 0

    if os.path.isdir(rev_dir) and os.path.commonpath([root, rev_dir]) == root:
        for entry in sorted(os.scandir(rev_dir), key=lambda e: e.name):
            if not entry.is_file():
                continue
            if entry.name.endswith(".tmp") or ".tmp." in entry.name:
                continue
            try:
                size_bytes = entry.stat().st_size
            except OSError:
                continue
            kind = "runtime" if entry.name in _RUNTIME_PACK_FILES else "language"
            label = TINYASR_PACK_LABELS.get(entry.name, entry.name.replace(".tzf.gz", ""))
            packs.append({
                "file": entry.name,
                "label": label,
                "kind": kind,
                "size_bytes": size_bytes,
            })
            total_size_bytes += size_bytes

    return {
        "cache_dir": rev_dir,
        "revision": TINYASR_PINNED_HF_REVISION,
        "packs": packs,
        "pack_count": len(packs),
        "total_size_bytes": total_size_bytes,
    }


def clear_tinyasr_cache(cache_dir: Optional[str] = None) -> Dict[str, Any]:
    """Safely delete cached TinyASR files inside the cache root using commonpath validation."""
    root = get_tinyasr_cache_dir(cache_dir)
    deleted_count = 0

    if os.path.isdir(root):
        for current_root, dirnames, filenames in os.walk(root, topdown=False):
            abs_current = os.path.realpath(current_root)
            if os.path.commonpath([root, abs_current]) != root:
                continue
            for filename in filenames:
                target = os.path.realpath(os.path.join(abs_current, filename))
                if os.path.commonpath([root, target]) != root:
                    continue
                try:
                    os.remove(target)
                    deleted_count += 1
                except FileNotFoundError:
                    pass
            if abs_current != root:
                for dirname in dirnames:
                    subdir = os.path.realpath(os.path.join(abs_current, dirname))
                    if os.path.commonpath([root, subdir]) != root:
                        continue
                    try:
                        os.rmdir(subdir)
                    except OSError:
                        pass
                try:
                    os.rmdir(abs_current)
                except OSError:
                    pass

    status = inspect_tinyasr_cache(root)
    return {
        "status": "ok",
        "deleted_count": deleted_count,
        **status,
    }
