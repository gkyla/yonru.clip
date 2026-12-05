from dataclasses import dataclass
import os
import shutil
import sys
import threading
from typing import Any, Dict, List, Optional, Tuple


_TOOL_CONFIG_KEYS: Dict[str, str] = {
    "ffmpeg": "FFMPEG_PATH",
    "node": "NODE_PATH",
}
_TOOL_BASENAMES: Dict[str, Tuple[str, ...]] = {
    "ffmpeg": ("ffmpeg", "ffmpeg.exe"),
    "node": ("node", "node.exe"),
}
_WIN_DEFAULT_PATHS: Tuple[str, ...] = (
    "C:\\Program Files\\ffmpeg\\bin",
    "C:\\ffmpeg\\bin",
    "C:\\Program Files\\nodejs",
)
_POSIX_DEFAULT_PATHS: Tuple[str, ...] = (
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
)


@dataclass(frozen=True)
class _ResolvedPathSpec:
    computed_path: str
    tool_envs: Tuple[Tuple[str, Optional[str]], ...]


def resolve_remotion_command(
    remotion_dir: str, env_path: Optional[str] = None
) -> List[str]:
    """Resolve local node_modules/.bin/remotion first, falling back to npx."""
    bin_name = "remotion.cmd" if sys.platform == "win32" else "remotion"
    local_bin = os.path.abspath(
        os.path.join(remotion_dir, "node_modules", ".bin", bin_name)
    )
    if os.path.isfile(local_bin):
        return [local_bin]

    def _which(name: str) -> Optional[str]:
        return shutil.which(name) if env_path is None else shutil.which(name, path=env_path)

    if sys.platform == "win32":
        npx_bin = _which("npx.cmd") or _which("npx") or "npx.cmd"
    else:
        npx_bin = _which("npx") or "npx"
    return [npx_bin, "--package=@remotion/cli", "remotion"]


class ToolRuntimeResolver:
    """Centralized, config-keyed runtime resolver for FFmpeg, Node.js, Remotion CLI, and subprocess PATH."""

    def __init__(self, config_store: Optional[Any] = None):
        self.config_store = config_store
        self._lock = threading.Lock()
        self._path_cache_key: Optional[Tuple[Any, ...]] = None
        self._cached_path_spec: Optional[_ResolvedPathSpec] = None
        self._binary_cache: Dict[Tuple[str, Tuple[Any, ...]], str] = {}

    def _get_config_value(self, key: str) -> Optional[str]:
        raw = self.config_store.get(key) if self.config_store is not None else os.environ.get(key)
        if raw is None:
            return None
        val = str(raw).strip()
        return val or None

    @staticmethod
    def _resolve_bin_dir(raw_path: str, tool_names: Tuple[str, ...]) -> str:
        expanded = os.path.expanduser(raw_path.strip())
        if os.path.isdir(expanded):
            return expanded
        if os.path.isfile(expanded) or os.path.basename(expanded).lower() in tool_names:
            return os.path.dirname(expanded)
        return expanded

    @staticmethod
    def _candidate_names(normalized_tool: str) -> Tuple[str, ...]:
        if sys.platform.startswith("win"):
            return (f"{normalized_tool}.exe", normalized_tool)
        return (normalized_tool, f"{normalized_tool}.exe")

    @classmethod
    def _find_tool_in_dir(cls, normalized_tool: str, dir_path: str) -> Optional[str]:
        for name in cls._candidate_names(normalized_tool):
            candidate = os.path.join(dir_path, name)
            if os.path.exists(candidate) and os.path.isfile(candidate):
                return candidate
        return None

    @classmethod
    def _inspect_explicit_path(
        cls, normalized_tool: str, expanded_path: str
    ) -> Tuple[str, str]:
        if os.path.isfile(expanded_path):
            basename = os.path.basename(expanded_path).lower()
            allowed_basenames = _TOOL_BASENAMES.get(normalized_tool, (normalized_tool,))
            status = "valid_file" if basename in allowed_basenames else "wrong_file"
            return (status, expanded_path)

        if os.path.isdir(expanded_path):
            found = cls._find_tool_in_dir(normalized_tool, expanded_path)
            return ("valid_dir", found) if found else ("empty_dir", "")

        return ("missing", "")

    def _cache_key(self) -> Tuple[Any, ...]:
        config_vals = tuple(
            self._get_config_value(config_key) for config_key in _TOOL_CONFIG_KEYS.values()
        )
        env_vals = tuple(
            os.environ.get(config_key) for config_key in _TOOL_CONFIG_KEYS.values()
        )
        return (
            *config_vals,
            os.environ.get("PATH", ""),
            *env_vals,
            sys.platform,
        )

    @staticmethod
    def _join_unique_paths(prefix_parts: List[str]) -> str:
        is_win = sys.platform.startswith("win")
        sep = ";" if is_win else ":"
        default_paths = _WIN_DEFAULT_PATHS if is_win else _POSIX_DEFAULT_PATHS
        existing_parts = [p for p in os.environ.get("PATH", "").split(sep) if p]

        deduped_prefix: List[str] = []
        for path_entry in prefix_parts:
            if path_entry and path_entry not in deduped_prefix:
                deduped_prefix.append(path_entry)

        middle_parts = [p for p in existing_parts if p not in deduped_prefix]
        seen = set(deduped_prefix) | set(middle_parts)
        suffix_parts: List[str] = []
        for path_entry in default_paths:
            if os.path.exists(path_entry) and path_entry not in seen:
                suffix_parts.append(path_entry)
                seen.add(path_entry)

        return sep.join(deduped_prefix + middle_parts + suffix_parts)

    def _compute_path_spec(
        self, *, refresh: bool = False
    ) -> Tuple[Tuple[Any, ...], _ResolvedPathSpec]:
        key = self._cache_key()
        with self._lock:
            if not refresh and self._path_cache_key == key and self._cached_path_spec is not None:
                return (key, self._cached_path_spec)

        extra_dirs: List[str] = []
        tool_envs: List[Tuple[str, Optional[str]]] = []

        for tool_name, config_key in _TOOL_CONFIG_KEYS.items():
            raw_val = self._get_config_value(config_key)
            if raw_val:
                expanded = os.path.expanduser(raw_val)
                tool_envs.append((config_key, expanded))
                bin_dir = self._resolve_bin_dir(expanded, _TOOL_BASENAMES[tool_name])
                if bin_dir:
                    extra_dirs.append(bin_dir)
            else:
                tool_envs.append((config_key, None))

        spec = _ResolvedPathSpec(
            computed_path=self._join_unique_paths(extra_dirs),
            tool_envs=tuple(tool_envs),
        )

        with self._lock:
            self._path_cache_key = key
            self._cached_path_spec = spec

        return (key, spec)

    def resolve_env(
        self,
        *,
        extra_env: Optional[Dict[str, str]] = None,
        refresh: bool = False,
    ) -> Dict[str, str]:
        """Build a scoped subprocess environment dict without mutating global os.environ."""
        _, spec = self._compute_path_spec(refresh=refresh)
        env = os.environ.copy()
        env["PATH"] = spec.computed_path

        for config_key, tool_env in spec.tool_envs:
            if tool_env is not None:
                env[config_key] = tool_env
            elif self.config_store is not None:
                env.pop(config_key, None)

        if extra_env:
            env.update(extra_env)

        return env

    def resolve_binary(self, tool: str, *, refresh: bool = False) -> Optional[str]:
        """Resolve an executable path from ConfigStore overrides or unified PATH (positive-only cache)."""
        normalized = tool.strip().lower()
        key, spec = self._compute_path_spec(refresh=refresh)
        cache_key = (normalized, key)

        if not refresh:
            with self._lock:
                cached = self._binary_cache.get(cache_key)
            if cached and os.path.isfile(cached):
                return cached

        resolved: Optional[str] = None
        config_key = _TOOL_CONFIG_KEYS.get(normalized)
        if config_key is not None:
            raw_override = self._get_config_value(config_key)
            if raw_override:
                status, inspected_path = self._inspect_explicit_path(
                    normalized, os.path.expanduser(raw_override)
                )
                if status in ("valid_file", "valid_dir"):
                    resolved = inspected_path

        if not resolved:
            resolved = shutil.which(normalized, path=spec.computed_path)

        if resolved:
            with self._lock:
                self._binary_cache[cache_key] = resolved
        elif refresh:
            with self._lock:
                self._binary_cache.pop(cache_key, None)

        return resolved

    def validate_binary_path(self, tool: str, path: str) -> Dict[str, Any]:
        """Validate whether a user-supplied binary or directory path provides a runnable tool."""
        normalized_tool = tool.strip().lower()
        if normalized_tool not in _TOOL_CONFIG_KEYS:
            return {
                "valid": False,
                "detected_path": "",
                "message": f"Unsupported tool '{tool}'. Expected 'ffmpeg' or 'node'.",
            }

        clean_path = path.strip()
        if not clean_path:
            # Search system PATH + OS defaults only; ignore saved ConfigStore overrides
            system_path = self._join_unique_paths([])
            system_bin = shutil.which(normalized_tool, path=system_path)
            if system_bin:
                return {
                    "valid": True,
                    "detected_path": system_bin,
                    "is_system_default": True,
                    "message": f"Auto-detected system default at {system_bin}.",
                }
            return {
                "valid": False,
                "detected_path": "",
                "is_system_default": True,
                "message": f"No {normalized_tool} executable found in system PATH.",
            }

        expanded_path = os.path.expanduser(clean_path)
        status, inspected_path = self._inspect_explicit_path(normalized_tool, expanded_path)

        if status == "valid_file":
            return {
                "valid": True,
                "detected_path": inspected_path,
                "is_system_default": False,
                "message": f"Valid {normalized_tool} executable found at {inspected_path}.",
            }

        if status == "wrong_file":
            basename = os.path.basename(inspected_path).lower()
            return {
                "valid": False,
                "detected_path": inspected_path,
                "is_system_default": False,
                "message": f"File '{basename}' does not match expected '{normalized_tool}' binary.",
            }

        if status == "valid_dir":
            return {
                "valid": True,
                "detected_path": inspected_path,
                "is_system_default": False,
                "message": f"Valid {normalized_tool} binary found in directory: {inspected_path}.",
            }

        if status == "empty_dir":
            return {
                "valid": False,
                "detected_path": "",
                "is_system_default": False,
                "message": f"Directory exists, but no '{normalized_tool}' or '{normalized_tool}.exe' executable was found inside.",
            }

        return {
            "valid": False,
            "detected_path": "",
            "is_system_default": False,
            "message": f"Path '{clean_path}' does not exist on this machine.",
        }

    def resolve_remotion_command(
        self, remotion_dir: str, env_path: Optional[str] = None
    ) -> List[str]:
        """Resolve local node_modules/.bin/remotion first, falling back to npx using configured PATH."""
        effective_path = (
            env_path if env_path is not None else self._compute_path_spec()[1].computed_path
        )
        return resolve_remotion_command(remotion_dir, env_path=effective_path)
