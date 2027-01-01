import importlib.util
import os
import sys
import subprocess
import threading
import json
import datetime
from typing import Optional, Dict, Any, List, Callable
from core.config_store import ConfigStore
from core.exporter_browser import (
    find_remotion_browser_binary,
    inspect_exporter_browser,
    write_remotion_browser_hash,
)
from core.hardware_profiler import HardwareProfiler
from core.tool_runtime_resolver import ToolRuntimeResolver
from core.whisper_model_manager import WhisperModelManager


class ExporterBrowserBusyError(RuntimeError):
    """Raised when an exporter browser download is already running in this backend."""


class SystemRepository:
    """Encapsulates system settings, Netscape cookie persistence, diagnostics, and face tracking caching."""

    def __init__(
        self,
        config_store: ConfigStore,
        cookies_path: Optional[str] = None,
        hardware_profiler: Optional[HardwareProfiler] = None,
        tool_runtime_resolver: Optional[ToolRuntimeResolver] = None,
        remotion_dir: Optional[str] = None,
        whisper_model_manager: Optional[WhisperModelManager] = None,
    ):
        self.config_store = config_store
        self.cookies_path = os.path.abspath(
            cookies_path or os.path.join(os.path.dirname(__file__), "..", "cookies.txt")
        )
        self.hardware_profiler = hardware_profiler or HardwareProfiler()
        self.tool_runtime_resolver = tool_runtime_resolver or ToolRuntimeResolver(
            config_store=config_store
        )
        self.remotion_dir = os.path.abspath(
            remotion_dir or os.path.join(os.path.dirname(__file__), "..", "..", "shared", "remotion")
        )
        self.whisper_model_manager = whisper_model_manager or WhisperModelManager()
        self._exporter_browser_lock = threading.Lock()
        self._exporter_browser_downloading = False

    def get_whisper_model(self) -> str:
        """Retrieve the configured Whisper transcription model, falling back to default if unset or legacy."""
        from core.transcription_engines import resolve_effective_transcription_config

        resolved = resolve_effective_transcription_config(
            self.config_store.get("TRANSCRIPTION_ENGINE", ""),
            self.config_store.get("WHISPER_MODEL", ""),
        )
        return str(resolved["whisper_model"])

    def get_transcription_engine(self) -> str:
        """Retrieve the effective transcription engine, migrating legacy tiny/base/small configs to TinyASR."""
        from core.transcription_engines import resolve_effective_transcription_config

        resolved = resolve_effective_transcription_config(
            self.config_store.get("TRANSCRIPTION_ENGINE", ""),
            self.config_store.get("WHISPER_MODEL", ""),
        )
        return str(resolved["engine"])

    def get_whisper_models_status(self) -> Dict[str, Any]:
        """Return local cache readiness, sizes, and active download state for optional Whisper models."""
        return self.whisper_model_manager.get_models_status()

    def is_whisper_model_downloaded(self, model_id: Optional[str]) -> bool:
        """Return True if the specified optional Whisper model is completely cached locally."""
        return self.whisper_model_manager.is_model_downloaded(model_id)

    def wait_for_whisper_download_state_change(
        self, last_version: int, timeout: float = 0.5
    ) -> tuple[int, Dict[str, Any]]:
        """Wait until Whisper model download state changes or timeout expires."""
        return self.whisper_model_manager.wait_for_state_change(
            last_version, timeout=timeout
        )

    def start_whisper_model_download(
        self,
        model_id: str,
        *,
        auto_activate: bool = True,
        on_activated: Optional[Callable[[], None]] = None,
    ) -> Dict[str, Any]:
        """Download an optional Whisper model in the background and activate it once complete."""

        def _on_complete(completed_model_id: str) -> None:
            self.update_settings(
                transcription_engine="faster-whisper",
                whisper_model=completed_model_id,
            )
            if on_activated is not None:
                on_activated()

        return self.whisper_model_manager.start_download(
            model_id,
            auto_activate=auto_activate,
            on_complete=_on_complete if auto_activate else None,
        )

    def cancel_whisper_model_download(self) -> Dict[str, Any]:
        """Cancel the active background Whisper model download without changing the active engine."""
        return self.whisper_model_manager.cancel_download()

    def delete_whisper_model(
        self,
        model_id: str,
        *,
        before_delete: Optional[Callable[[], None]] = None,
    ) -> Dict[str, Any]:
        """Unload and delete a cached Whisper model, reverting to TinyASR if it was active."""

        def _on_active_deleted(deleted_model_id: str) -> bool:
            if (
                self.get_transcription_engine() == "faster-whisper"
                and self.get_whisper_model() == deleted_model_id
            ):
                self.update_settings(transcription_engine="tinyasr")
                return True
            return False

        return self.whisper_model_manager.delete_model(
            model_id,
            before_delete=before_delete,
            on_active_deleted=_on_active_deleted,
        )

    def get_tinyasr_cache_status(self) -> Dict[str, Any]:
        """Inspect locally cached TinyASR runtime and language packs."""
        from core.transcription_engines import inspect_tinyasr_cache

        return inspect_tinyasr_cache()

    def clear_tinyasr_cache(
        self, *, before_clear: Optional[Callable[[], None]] = None
    ) -> Dict[str, Any]:
        """Unload any active TinyASR worker before safely clearing cached TinyASR packs."""
        if before_clear is not None:
            before_clear()
        from core.transcription_engines import clear_tinyasr_cache as _clear_tinyasr_cache

        return _clear_tinyasr_cache()

    def get_settings(self) -> Dict[str, str]:
        """Retrieve system settings from config store, sanitizing placeholder API keys."""
        from core.genai_client import sanitize_gemini_api_key_config
        from core.gemini_models import (
            normalize_gemini_model,
            normalize_gemini_thinking_level,
        )
        from core.transcription_engines import resolve_effective_transcription_config

        raw_gemini = self.config_store.get("GEMINI_API_KEY", "") or ""
        sanitized_gemini = sanitize_gemini_api_key_config(raw_gemini)
        active_model = normalize_gemini_model(self.config_store.get("GEMINI_MODEL", ""))
        thinking_level = normalize_gemini_thinking_level(
            self.config_store.get("GEMINI_THINKING_LEVEL", ""),
            active_model,
        )
        resolved_transcription = resolve_effective_transcription_config(
            self.config_store.get("TRANSCRIPTION_ENGINE", ""),
            self.config_store.get("WHISPER_MODEL", ""),
        )
        engine_setting = (
            str(resolved_transcription["engine"])
            if resolved_transcription["engine_configured"]
            else ""
        )
        whisper_setting = (
            str(resolved_transcription["whisper_model"])
            if resolved_transcription["whisper_configured"]
            else ""
        )

        return {
            "GEMINI_API_KEY": sanitized_gemini,
            "GEMINI_MODEL": active_model,
            "GEMINI_THINKING_LEVEL": thinking_level,
            "TRANSCRIPTION_ENGINE": engine_setting,
            "WHISPER_MODEL": whisper_setting,
            "FFMPEG_PATH": self.config_store.get("FFMPEG_PATH", "") or "",
            "NODE_PATH": self.config_store.get("NODE_PATH", "") or "",
        }

    def update_settings(
        self,
        gemini_api_key: Optional[str] = None,
        gemini_model: Optional[str] = None,
        gemini_thinking_level: Optional[str] = None,
        transcription_engine: Optional[str] = None,
        whisper_model: Optional[str] = None,
        ffmpeg_path: Optional[str] = None,
        node_path: Optional[str] = None,
    ) -> None:
        """Update system settings in config store atomically for validated model and thinking level fields."""
        from core.gemini_models import (
            DEFAULT_GEMINI_THINKING_LEVEL,
            normalize_gemini_model,
            normalize_gemini_thinking_level,
            validate_gemini_model,
            validate_gemini_thinking_level,
        )

        validated_model = validate_gemini_model(gemini_model) if gemini_model is not None else None
        effective_model = (
            validated_model
            if validated_model is not None
            else normalize_gemini_model(self.config_store.get("GEMINI_MODEL", ""))
        )
        validated_thinking_level = (
            validate_gemini_thinking_level(gemini_thinking_level, effective_model)
            if gemini_thinking_level is not None
            else None
        )
        validated_engine: Optional[str] = None
        if transcription_engine is not None:
            from core.transcription_engines import validate_transcription_engine

            validated_engine = validate_transcription_engine(transcription_engine)
        validated_whisper: Optional[str] = None
        if whisper_model is not None:
            from core.whisper_models import validate_whisper_model

            validated_whisper = validate_whisper_model(whisper_model)

        if gemini_api_key is not None:
            from core.genai_client import sanitize_gemini_api_key_config

            self.config_store.set(
                "GEMINI_API_KEY", sanitize_gemini_api_key_config(gemini_api_key)
            )
        if validated_model is not None:
            self.config_store.set("GEMINI_MODEL", validated_model)
        if validated_thinking_level is not None:
            self.config_store.set("GEMINI_THINKING_LEVEL", validated_thinking_level)
        elif validated_model is not None:
            raw_thinking = self.config_store.get("GEMINI_THINKING_LEVEL", "") or ""
            cleaned_thinking = raw_thinking.strip().strip("\"'").lower()
            if (
                cleaned_thinking
                and normalize_gemini_thinking_level(raw_thinking, effective_model)
                != cleaned_thinking
            ):
                self.config_store.set("GEMINI_THINKING_LEVEL", DEFAULT_GEMINI_THINKING_LEVEL)
        if validated_engine is not None:
            self.config_store.set("TRANSCRIPTION_ENGINE", validated_engine)
        if validated_whisper is not None:
            self.config_store.set("WHISPER_MODEL", validated_whisper)
        if ffmpeg_path is not None:
            self.config_store.set("FFMPEG_PATH", ffmpeg_path)
        if node_path is not None:
            self.config_store.set("NODE_PATH", node_path)

    def validate_gemini_keys(
        self,
        api_key_string: str,
        model_name: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Verify Gemini API key authentication and model availability via zero-quota metadata lookup."""
        from google import genai
        from core.genai_client import GeminiGenAIClient
        from core.gemini_errors import (
            check_model_metadata_error,
            classify_validation_exception,
            redact_api_keys,
            validate_api_key_characters,
        )
        from core.hook_discovery_engine import (
            get_gemini_model_label,
            normalize_gemini_model,
            validate_gemini_model,
        )

        if model_name is not None:
            active_model = validate_gemini_model(model_name)
        else:
            active_model = normalize_gemini_model(self.config_store.get("GEMINI_MODEL", ""))

        temp_client = GeminiGenAIClient(api_key=api_key_string)
        keys = temp_client.api_keys

        if not keys:
            return {
                "status": "invalid",
                "error": "No API keys provided.",
                "model": active_model,
                "results": [],
            }

        active_model_label = get_gemini_model_label(active_model)
        results = []
        has_invalid = False
        has_unavailable = False

        for key in keys:
            try:
                validate_api_key_characters(key)
                client = genai.Client(api_key=key)
                model_info = client.models.get(model=active_model)
                metadata_error = check_model_metadata_error(
                    model_info,
                    model_name=active_model,
                    model_label=active_model_label,
                )
                if metadata_error is None:
                    GeminiGenAIClient.clear_degradation(key, permanent_only=True)
                    results.append({"key": key, "status": "valid", "error": None, "raw_error": None})
                else:
                    key_status, user_msg, detail = metadata_error
                    has_invalid = True
                    results.append({
                        "key": key,
                        "status": key_status,
                        "error": user_msg,
                        "raw_error": detail.raw_error,
                        "error_detail": detail.to_dict(),
                    })
            except Exception as e:
                raw_err = redact_api_keys(str(e))
                key_status, user_msg, detail = classify_validation_exception(
                    e,
                    model_name=active_model,
                    model_label=active_model_label,
                )
                if key_status == "unavailable":
                    has_unavailable = True
                else:
                    has_invalid = True

                results.append({
                    "key": key,
                    "status": key_status,
                    "error": user_msg,
                    "raw_error": raw_err,
                    "error_detail": detail.to_dict(),
                })

        overall_status = "invalid" if has_invalid else ("unavailable" if has_unavailable else "valid")
        return {
            "status": overall_status,
            "model": active_model,
            "results": results,
        }

    def get_cookies_status(self) -> Dict[str, Any]:
        """Check if cookies.txt exists and return metadata."""
        exists = os.path.exists(self.cookies_path)
        size_bytes = 0
        last_modified = None

        if exists:
            try:
                size_bytes = os.path.getsize(self.cookies_path)
                mtime = os.path.getmtime(self.cookies_path)
                last_modified = datetime.datetime.fromtimestamp(mtime).isoformat()
            except Exception:
                pass

        return {
            "exists": exists,
            "size_bytes": size_bytes,
            "last_modified": last_modified,
            "path": self.cookies_path,
        }

    def save_cookies(self, cookies_text: str) -> None:
        """Validate and write cookies.txt locally."""
        content = cookies_text.strip()
        if not content:
            raise ValueError("Cookie content cannot be empty.")

        first_chunk = content[:150]
        if "# Netscape" not in first_chunk:
            raise ValueError(
                "Invalid cookie format. Please ensure you upload/paste a Netscape format cookies.txt file."
            )

        os.makedirs(os.path.dirname(self.cookies_path), exist_ok=True)
        with open(self.cookies_path, "w", encoding="utf-8", newline="\n") as f:
            f.write(content + "\n")
        print(f"[system] Saved cookies.txt at {self.cookies_path} (size: {len(content)} bytes)")

    def delete_cookies(self) -> bool:
        """Safely delete cookies.txt locally."""
        if os.path.exists(self.cookies_path):
            os.remove(self.cookies_path)
            print(f"[system] Deleted cookies.txt at {self.cookies_path}")
            return True
        return False

    def check_system_health(self) -> Dict[str, Any]:
        """Perform a diagnostic check on system dependencies."""
        # 1. FFmpeg
        ffmpeg_bin = self.tool_runtime_resolver.resolve_binary("ffmpeg", refresh=True) or ""
        ffmpeg_ok = bool(ffmpeg_bin)

        # 2. Node.js
        node_bin = self.tool_runtime_resolver.resolve_binary("node", refresh=True) or ""
        node_ok = bool(node_bin)

        # 3. Python virtual environment dependencies
        venv_ok = True
        try:
            for dep_name in ("fastapi", "uvicorn", "google.genai"):
                if importlib.util.find_spec(dep_name) is None:
                    venv_ok = False
                    break
        except (ImportError, ValueError):
            venv_ok = False

        # 4. Check GEMINI_API_KEY, GEMINI_MODEL, GEMINI_THINKING_LEVEL, and WHISPER_MODEL
        from core.genai_client import extract_valid_gemini_keys
        from core.gemini_models import (
            normalize_gemini_model,
            normalize_gemini_thinking_level,
        )
        from core.transcription_engines import resolve_effective_transcription_config

        gemini_key = self.config_store.get("GEMINI_API_KEY") or ""
        valid_keys = extract_valid_gemini_keys(gemini_key)
        has_key = len(valid_keys) > 0
        gemini_model = normalize_gemini_model(self.config_store.get("GEMINI_MODEL", ""))
        gemini_thinking_level = normalize_gemini_thinking_level(
            self.config_store.get("GEMINI_THINKING_LEVEL", ""),
            gemini_model,
        )
        resolved_transcription = resolve_effective_transcription_config(
            self.config_store.get("TRANSCRIPTION_ENGINE", ""),
            self.config_store.get("WHISPER_MODEL", ""),
        )
        engine_configured = bool(resolved_transcription["engine_configured"])
        whisper_configured = bool(resolved_transcription["whisper_configured"])
        effective_engine = str(resolved_transcription["engine"])
        effective_whisper = str(resolved_transcription["whisper_model"])

        # 5. Check cookies.txt
        cookies_configured = os.path.exists(self.cookies_path)

        # 6. Check Video Exporter Browser (Remotion chrome-headless-shell)
        exporter_browser = inspect_exporter_browser(self.remotion_dir)
        exporter_browser["downloading"] = self._exporter_browser_downloading

        return {
            "ffmpeg": {
                "status": "OK" if ffmpeg_ok else "Missing",
                "path": ffmpeg_bin or "Not Found",
            },
            "node": {
                "status": "OK" if node_ok else "Missing",
                "path": node_bin or "Not Found",
            },
            "python_env": {
                "status": "OK" if venv_ok else "Degraded",
                "active": True,
            },
            "exporter_browser": exporter_browser,
            "gemini_api": {
                "status": "Configured" if has_key else "Not Configured",
                "has_key": has_key,
                "model": gemini_model,
                "thinking_level": gemini_thinking_level,
            },
            "transcription_engine": {
                "status": "Configured" if engine_configured else "Default",
                "engine": effective_engine,
                "configured": engine_configured,
            },
            "whisper": {
                "status": "Configured" if whisper_configured else "Default",
                "model": effective_whisper,
                "configured": whisper_configured,
            },
            "cookies": {
                "status": "Configured" if cookies_configured else "Not Configured",
                "exists": cookies_configured,
            },
        }

    def validate_binary_path(self, tool: str, path: str) -> Dict[str, Any]:
        """Validate whether a path contains a usable binary for the specified tool ('ffmpeg' or 'node')."""
        return self.tool_runtime_resolver.validate_binary_path(tool, path)

    def ensure_exporter_browser(self, *, runner: Any = None) -> Dict[str, Any]:
        """Download and verify the Remotion Video Exporter Browser with single-flight locking."""
        if not self._exporter_browser_lock.acquire(blocking=False):
            raise ExporterBrowserBusyError("Video Exporter Browser download is already in progress.")

        try:
            self._exporter_browser_downloading = True
            if not self.tool_runtime_resolver.resolve_binary("node", refresh=True):
                raise ValueError(
                    "Node.js (18+) is required before downloading the Video Exporter Browser."
                )
            if not os.path.isdir(self.remotion_dir):
                raise ValueError("Video exporter directory is missing in this workspace.")

            env = self.tool_runtime_resolver.resolve_env(refresh=True)
            remotion_cmd = self.tool_runtime_resolver.resolve_remotion_command(
                self.remotion_dir,
                env_path=env.get("PATH"),
            )
            cmd = [*remotion_cmd, "browser", "ensure"]
            use_shell = (
                sys.platform.startswith("win")
                and bool(cmd)
                and cmd[0].lower().endswith((".cmd", ".bat"))
            )
            exec_runner = runner or subprocess.run

            try:
                result = exec_runner(
                    cmd,
                    cwd=self.remotion_dir,
                    env=env,
                    shell=use_shell,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=300,
                )
            except subprocess.TimeoutExpired as exc:
                raise TimeoutError("Timed out while downloading the Video Exporter Browser.") from exc
            except OSError as exc:
                raise RuntimeError(f"Could not start Video Exporter Browser download: {exc}") from exc

            if int(getattr(result, "returncode", 1)) != 0:
                raw_out = (getattr(result, "stderr", "") or getattr(result, "stdout", "") or "").strip()
                last_lines = [ln.strip() for ln in raw_out.splitlines() if ln.strip()][-3:]
                detail = " | ".join(last_lines) if last_lines else f"exit code {result.returncode}"
                raise RuntimeError(f"Video Exporter Browser download failed ({detail}).")

            if not find_remotion_browser_binary(self.remotion_dir):
                raise RuntimeError(
                    "Video Exporter Browser download finished, but the executable was not found."
                )

            write_remotion_browser_hash(self.remotion_dir)
            self._exporter_browser_downloading = False
            health = self.check_system_health()
            return {
                "status": "ok",
                "message": "Video Exporter Browser downloaded and ready.",
                "exporter_browser": health["exporter_browser"],
                "health": health,
            }
        finally:
            self._exporter_browser_downloading = False
            self._exporter_browser_lock.release()

    def detect_hardware_profile(self, *, refresh: bool = True) -> Dict[str, Any]:
        """Detect local CPU, physical RAM, and GPU capability to recommend an optimal Whisper model."""
        return self.hardware_profiler.detect(refresh=refresh)

    def reveal_in_file_manager(self, target_path: str, base_dir: str = "static/output") -> Dict[str, Any]:
        """Safely reveal a file or directory in the native OS file manager with anti-traversal validation."""
        try:
            abs_base = os.path.abspath(base_dir)
            os.makedirs(abs_base, exist_ok=True)

            # Extract clean filename to strictly prevent directory traversal
            clean_name = os.path.basename(target_path.strip().replace("\\", "/"))
            resolved_target = os.path.abspath(os.path.join(abs_base, clean_name))

            # Security: Validate with commonpath
            if os.path.commonpath([abs_base, resolved_target]) != abs_base:
                return {
                    "status": "error",
                    "message": "Invalid target path: directory traversal attempt blocked.",
                    "revealed_target": abs_base,
                    "fallback_directory": True
                }

            is_file = os.path.isfile(resolved_target)
            fallback = not is_file
            path_to_open = resolved_target if is_file else abs_base

            current_platform = sys.platform
            if current_platform == "darwin":
                if is_file:
                    subprocess.run(["open", "-R", path_to_open], check=True)
                else:
                    subprocess.run(["open", path_to_open], check=True)
            elif current_platform == "win32":
                norm_path = os.path.normpath(path_to_open)
                if is_file:
                    result = subprocess.run(["explorer", "/select,", norm_path])
                else:
                    result = subprocess.run(["explorer", norm_path])
                # Explorer commonly exits with 1 after handing off to the shell.
                if result.returncode not in (0, 1):
                    raise subprocess.CalledProcessError(result.returncode, "explorer")
            else:
                # Linux or other POSIX
                open_target = os.path.dirname(path_to_open) if is_file else path_to_open
                subprocess.run(["xdg-open", open_target], check=True)

            return {
                "status": "ok",
                "message": f"Revealed {'file' if is_file else 'directory'} in file manager.",
                "revealed_target": path_to_open,
                "fallback_directory": fallback
            }
        except Exception as e:
            return {
                "status": "error",
                "message": f"Could not open file manager: {str(e)}",
                "revealed_target": "",
                "fallback_directory": False
            }


