#!/usr/bin/env python3
import errno
import os
import platform
import posixpath
import re
import sys
import json
import shutil
import socket
import ssl
import stat
import subprocess
import threading
import time
import signal
import hashlib
import urllib.error
import urllib.request
import zipfile
from abc import ABC, abstractmethod
from collections import deque
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable, Sequence
from urllib.parse import urlparse

from launcher_display import (
    FailureReport,
    LauncherDisplay,
    LauncherLogSink,
    LauncherWarning,
    StageSpec,
    TerminalLauncherDisplay,
    extract_meaningful_error_lines,
    format_ready_dashboard,
    parse_font_progress,
    parse_python_install_progress,
    parse_remotion_progress,
    read_installed_version,
)

# --- Port & Runtime Configuration Constants ---
DEFAULT_PORT = 8765
DEFAULT_FRONTEND_PORT = 3765
PORT_FALLBACK_START = 8766
PORT_FALLBACK_END = 8775
MIN_PYTHON_VERSION = (3, 10)
MAX_PYTHON_EXCLUSIVE = (3, 13)
MIN_NODE_MAJOR = 18

# --- Release Archive Self-Update Constants ---
DEFAULT_GITHUB_REPO = "gkyla/yonru.clip"
ALLOWED_ARCHIVE_HOSTS = frozenset({
    "github.com",
    "codeload.github.com",
    "objects.githubusercontent.com",
})
MAX_ARCHIVE_DOWNLOAD_BYTES = 100 * 1024 * 1024
MAX_ARCHIVE_EXTRACTED_BYTES = 250 * 1024 * 1024
_ARCHIVE_SEMVER_RE = re.compile(r"^[vV]?(\d+)\.(\d+)\.(\d+)$")

_PROTECTED_EXACT_FILES = frozenset({
    "backend/.env",
    "backend/cookies.txt",
    "backend/prompts/prompt.json",
})
_PROTECTED_DIR_PREFIXES = (
    ".git",
    "backend/temp_assets",
    "backend/static/output",
    "backend/models",
    "backend/venv",
    "backend/venv_win",
    "backend/.venv",
    "frontend/node_modules",
    "frontend/.output",
    "frontend/.nuxt",
    "shared/remotion/node_modules",
    "shared/remotion/src/assets/fonts",
    "shared/remotion/.remotion",
)
_FIRST_HOP_CLEANUP_DIRS = (
    "frontend/app",
    "frontend/content",
    "backend/core",
    "shared/remotion/src",
)

# --- Formatting Helpers ---
IS_WIN = (sys.platform == "win32")

def enable_colors():
    """Enable ANSI escape sequences on Windows 10/11 if applicable."""
    if IS_WIN:
        try:
            import ctypes
            kernel32 = ctypes.windll.kernel32
            # 7 = ENABLE_PROCESSED_OUTPUT | ENABLE_WRAP_AT_EOL_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING
            kernel32.SetConsoleMode(kernel32.GetStdHandle(-11), 7)
        except Exception:
            pass

def _safe_write(stream, msg: str) -> None:
    if stream is None:
        return
    try:
        stream.write(msg)
        stream.flush()
    except (OSError, ValueError):
        pass

def log_system(msg):
    _safe_write(sys.stdout, f"\033[33m[SYSTEM]\033[0m {msg}\n")

def log_error(msg):
    _safe_write(sys.stderr, f"\033[31m[ERROR]\033[0m {msg}\n")

def clear_console():
    """Clears the terminal screen cleanly on all platforms."""
    if IS_WIN:
        os.system("cls")
    else:
        os.system("clear")

def print_dashboard(
    target,
    dev: bool = False,
    port: int = DEFAULT_PORT,
    frontend_port: int = DEFAULT_FRONTEND_PORT,
    *,
    warnings: Sequence[LauncherWarning] | None = None,
    version: str | None = None,
    stream_logs: bool = True,
):
    """Print the Brand Gold Yonru Clip Launcher Ready Dashboard."""
    clear_console()
    rendered = format_ready_dashboard(
        target=target,
        dev=dev,
        port=port,
        frontend_port=frontend_port,
        browser_opened=False,
        version=version or read_installed_version(),
        warnings=warnings or (),
        stream_logs=stream_logs,
    )
    _safe_write(sys.stdout, rendered)


class LauncherCommandError(subprocess.CalledProcessError):
    """Subprocess failure carrying the recent output lines for error display."""

    def __init__(
        self,
        returncode: int,
        cmd: Any,
        recent_lines: Sequence[str] = (),
        stderr: str | None = None,
    ) -> None:
        super().__init__(returncode=returncode, cmd=cmd, stderr=stderr)
        self.recent_lines = list(recent_lines)


class UnexpectedServiceExitError(RuntimeError):
    """Raised when a supervised backend or frontend process exits unexpectedly."""

    def __init__(
        self,
        service_name: str,
        returncode: int,
        recent_lines: Sequence[str] = (),
    ) -> None:
        super().__init__(f"{service_name} stopped unexpectedly (exit code {returncode}).")
        self.service_name = service_name
        self.returncode = returncode
        self.recent_lines = list(recent_lines)


class PortConflictError(RuntimeError):
    """Raised when a requested port is occupied by another application or workspace."""

    def __init__(
        self,
        heading: str,
        action_lines: Sequence[str] = (),
    ) -> None:
        super().__init__(heading)
        self.heading = heading
        self.action_lines = list(action_lines)


def compute_workspace_id(workspace_root: str) -> str:
    """Return a stable short hash identifying a Yonru workspace directory."""
    canonical = os.path.normcase(os.path.realpath(workspace_root))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


def probe_yonru_api(port: int, timeout: float = 0.5) -> dict[str, Any] | None:
    """Probe localhost:<port>/api bypassing system proxies and return parsed JSON if Yonru responds."""
    url = f"http://127.0.0.1:{int(port)}/api"
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req, timeout=timeout) as resp:
            if getattr(resp, "status", 200) != 200:
                return None
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
        return payload if isinstance(payload, dict) else None
    except Exception:
        return None


def _is_yonru_api_info(info: Any) -> bool:
    return (
        isinstance(info, dict)
        and info.get("status") == "ok"
        and "yonru" in str(info.get("service", "")).lower()
    )


class LauncherInstanceStore:
    """File-backed session record tracking active supervisor, service PIDs, port, and workspace."""

    def __init__(self, path: str) -> None:
        self.path = os.path.abspath(path)

    def read(self) -> dict[str, Any] | None:
        if not os.path.isfile(self.path):
            return None
        try:
            with open(self.path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            return data if isinstance(data, dict) else None
        except Exception:
            return None

    def write(self, record: dict[str, Any]) -> None:
        try:
            _atomic_write_json(self.path, record)
        except OSError:
            pass

    def clear(self, *, expected_supervisor_pid: int | None = None) -> None:
        if expected_supervisor_pid is not None:
            existing = self.read()
            if existing is not None:
                stored_pid = existing.get("supervisorPid")
                if isinstance(stored_pid, int) and stored_pid != expected_supervisor_pid:
                    return
        _remove_file_if_exists(self.path)


# --- Runtime Discovery & Version Helpers ---
_TOOL_ENV_KEYS: dict[str, str] = {
    "ffmpeg": "FFMPEG_PATH",
    "node": "NODE_PATH",
}
_TOOL_BASENAMES: dict[str, tuple[str, ...]] = {
    "ffmpeg": ("ffmpeg", "ffmpeg.exe"),
    "node": ("node", "node.exe"),
}
_WIN_DEFAULT_TOOL_DIRS: tuple[str, ...] = (
    "C:\\Program Files\\ffmpeg\\bin",
    "C:\\ffmpeg\\bin",
    "C:\\Program Files\\nodejs",
)
_POSIX_DEFAULT_TOOL_DIRS: tuple[str, ...] = (
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
)


def _read_dotenv_values(env_path: str) -> dict[str, str]:
    values: dict[str, str] = {}
    if not os.path.isfile(env_path):
        return values
    try:
        with open(env_path, "r", encoding="utf-8") as fh:
            for raw_line in fh:
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, val = line.split("=", 1)
                values[key.strip()] = val.strip().strip("'\"")
    except OSError:
        pass
    return values


def _standard_os_tool_dirs() -> list[str]:
    return list(_WIN_DEFAULT_TOOL_DIRS if IS_WIN else _POSIX_DEFAULT_TOOL_DIRS)


def _parse_semver_tuple(name: str) -> tuple[int, ...]:
    cleaned = name.strip().lstrip("vV")
    parts: list[int] = []
    for chunk in cleaned.split("."):
        digits = ""
        for ch in chunk:
            if ch.isdigit():
                digits += ch
            else:
                break
        if not digits:
            break
        parts.append(int(digits))
    return tuple(parts)


def _discover_version_manager_dirs() -> list[str]:
    home = os.path.expanduser("~")
    candidates: list[str] = []
    volta_home = (os.environ.get("VOLTA_HOME") or "").strip()
    if volta_home:
        candidates.append(os.path.join(volta_home, "bin"))

    if IS_WIN:
        candidates.append(os.path.join(home, ".volta", "bin"))
        nvm_symlink = (os.environ.get("NVM_SYMLINK") or "").strip()
        if nvm_symlink:
            candidates.append(nvm_symlink)
        fnm_dir = (os.environ.get("FNM_DIR") or "").strip()
        if fnm_dir:
            candidates.append(os.path.join(fnm_dir, "aliases", "default"))
        candidates.extend([
            os.path.join(home, ".fnm", "aliases", "default"),
            os.path.join(home, "scoop", "shims"),
        ])
        local_app_data = (os.environ.get("LOCALAPPDATA") or "").strip()
        if local_app_data:
            candidates.append(os.path.join(local_app_data, "Programs", "nodejs"))
    else:
        candidates.extend([
            os.path.join(home, ".volta", "bin"),
            os.path.join(home, ".fnm", "current", "bin"),
            os.path.join(home, ".local", "share", "fnm", "aliases", "default", "bin"),
            os.path.join(home, ".fnm", "aliases", "default", "bin"),
            os.path.join(home, ".nvm", "current", "bin"),
        ])
        nvm_versions = os.path.join(home, ".nvm", "versions", "node")
        if os.path.isdir(nvm_versions):
            try:
                version_bins: list[tuple[tuple[int, ...], str]] = []
                for entry in os.listdir(nvm_versions):
                    bin_dir = os.path.join(nvm_versions, entry, "bin")
                    if os.path.isdir(bin_dir):
                        version_bins.append((_parse_semver_tuple(entry), bin_dir))
                version_bins.sort(key=lambda item: item[0], reverse=True)
                if version_bins:
                    candidates.append(version_bins[0][1])
            except OSError:
                pass

    candidates.extend([
        os.path.join(home, ".bun", "bin"),
        os.path.join(home, ".local", "bin"),
    ])

    existing: list[str] = []
    seen: set[str] = set()
    for entry in candidates:
        expanded = os.path.expanduser(entry)
        if expanded and expanded not in seen and os.path.isdir(expanded):
            seen.add(expanded)
            existing.append(expanded)
    return existing


def _tool_candidate_names(tool: str) -> tuple[str, ...]:
    if IS_WIN:
        return (f"{tool}.exe", tool)
    return (tool, f"{tool}.exe")


def _find_executable_in_dir(tool: str, dir_path: str) -> str | None:
    for name in _tool_candidate_names(tool):
        candidate = os.path.join(dir_path, name)
        if os.path.isfile(candidate) and (IS_WIN or os.access(candidate, os.X_OK)):
            return candidate
    return None


def _find_executable_in_dirs(tool: str, dirs: Sequence[str]) -> str | None:
    for dir_path in dirs:
        found = _find_executable_in_dir(tool, dir_path)
        if found:
            return found
    return None


def _inspect_override_path(tool: str, expanded_path: str) -> tuple[str, str]:
    if os.path.isfile(expanded_path):
        basename = os.path.basename(expanded_path).lower()
        allowed = _TOOL_BASENAMES.get(tool, (tool,))
        return ("valid_file" if basename in allowed else "wrong_file", expanded_path)
    if os.path.isdir(expanded_path):
        found = _find_executable_in_dir(tool, expanded_path)
        return ("valid_dir", found) if found else ("empty_dir", "")
    return ("missing", "")


def _parse_major_minor(text: str) -> tuple[int, int] | None:
    match = re.search(r"(\d+)\.(\d+)", text)
    if not match:
        return None
    return (int(match.group(1)), int(match.group(2)))


def _get_host_python_version() -> tuple[int, int]:
    return (sys.version_info[0], sys.version_info[1])


def _get_node_version(node_bin: str) -> tuple[int, int] | None:
    try:
        res = subprocess.run(
            [node_bin, "--version"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if res.returncode != 0 or not isinstance(res.stdout, str):
            return None
        return _parse_major_minor(res.stdout)
    except Exception:
        return None


# --- Process Execution Modeling ---

class ServiceDef:
    def __init__(self, name, cmd, cwd, prefix, color_code, ready_signal, env: dict[str, str] | None = None):
        self.name = name
        self.cmd = cmd
        self.cwd = cwd
        self.prefix = prefix
        self.color_code = color_code
        self.ready_signal = ready_signal
        self.env = env

class PortSweeper(ABC):
    """Seam for probing, checking ownership of, and sweeping workspace-owned zombie ports."""

    @abstractmethod
    def clean_ports(self, ports: list[int]) -> None:
        pass

    @abstractmethod
    def is_port_busy(self, port: int) -> bool:
        pass

    @abstractmethod
    def port_ownership(self, port: int) -> str:
        """Return 'free', 'owned', or 'foreign' for the given loopback port."""
        pass


class OSPortSweeper(PortSweeper):
    """Production adapter verifying process ownership before terminating zombie Yonru listeners."""

    _RUNTIME_MARKERS = (
        "uvicorn",
        "main:app",
        "run.py",
        "nuxt",
        "vite",
        "backend/venv",
        "backend/venv_win",
        "backend/.venv",
        "frontend/node_modules",
    )

    def __init__(
        self,
        workspace_root: str | None = None,
        known_pids: Sequence[int] | set[int] | None = None,
    ) -> None:
        self.workspace_root = os.path.abspath(workspace_root) if workspace_root else None
        self.known_pids: set[int] = {
            int(pid) for pid in (known_pids or ()) if isinstance(pid, int) and pid > 0
        }

    @staticmethod
    def _loopback_targets(port: int) -> list[tuple[int, tuple[Any, ...]]]:
        targets: list[tuple[int, tuple[Any, ...]]] = [(socket.AF_INET, ("127.0.0.1", port))]
        if getattr(socket, "has_ipv6", False):
            targets.append((socket.AF_INET6, ("::1", port, 0, 0)))
        return targets

    @classmethod
    def _probe_port_windows(cls, port: int) -> bool:
        ignored_errnos = {errno.EADDRNOTAVAIL, errno.EAFNOSUPPORT, errno.EPROTONOSUPPORT}
        for family, addr in cls._loopback_targets(port):
            try:
                with socket.socket(family, socket.SOCK_STREAM) as sock:
                    exclusive = getattr(socket, "SO_EXCLUSIVEADDRUSE", None)
                    if exclusive is not None:
                        try:
                            sock.setsockopt(socket.SOL_SOCKET, exclusive, 1)
                        except OSError:
                            pass
                    sock.bind(addr)
            except OSError as exc:
                if exc.errno in ignored_errnos:
                    continue
                return True
        return False

    @classmethod
    def _probe_port_posix(cls, port: int, timeout: float = 0.05) -> bool:
        free_errnos = {
            errno.ECONNREFUSED,
            errno.EADDRNOTAVAIL,
            errno.EAFNOSUPPORT,
            errno.ENETUNREACH,
            errno.EHOSTUNREACH,
        }
        ignored_create_errnos = {errno.EAFNOSUPPORT, errno.EPROTONOSUPPORT, errno.EADDRNOTAVAIL}
        for family, addr in cls._loopback_targets(port):
            try:
                with socket.socket(family, socket.SOCK_STREAM) as sock:
                    sock.settimeout(timeout)
                    result = sock.connect_ex(addr)
                    if result == 0 or result not in free_errnos:
                        return True
            except OSError as exc:
                if exc.errno in ignored_create_errnos:
                    continue
                return True
        return False

    def is_port_busy(self, port: int) -> bool:
        if IS_WIN:
            return self._probe_port_windows(port)
        return self._probe_port_posix(port)

    @staticmethod
    def _get_listening_pids_posix(port: int) -> list[int]:
        try:
            pids_str = subprocess.check_output(
                ["lsof", "-t", "-nP", f"-iTCP:{port}", "-sTCP:LISTEN"]
            ).decode().strip()
        except Exception:
            return []
        pids: list[int] = []
        seen: set[int] = set()
        self_pid = os.getpid()
        for pid_str in pids_str.split():
            try:
                pid = int(pid_str)
            except ValueError:
                continue
            if pid > 0 and pid != self_pid and pid not in seen:
                seen.add(pid)
                pids.append(pid)
        return pids

    @staticmethod
    def _get_listening_pids_windows(ports: list[int]) -> dict[int, list[int]]:
        by_port: dict[int, list[int]] = {port: [] for port in ports}
        try:
            output = subprocess.check_output("netstat -ano", shell=True).decode(errors="ignore")
        except Exception:
            return by_port

        port_patterns = [(port, re.compile(rf":{port}(?:\s|$)")) for port in ports]
        self_pid = os.getpid()
        for line in output.splitlines():
            if "LISTENING" not in line:
                continue
            matched_port = next((port for port, pat in port_patterns if pat.search(line)), None)
            if matched_port is None:
                continue
            parts = line.strip().split()
            if not parts:
                continue
            try:
                pid = int(parts[-1])
            except ValueError:
                continue
            if pid > 0 and pid != self_pid and pid not in by_port[matched_port]:
                by_port[matched_port].append(pid)
        return by_port

    @staticmethod
    def _get_process_cmdline(pid: int) -> str | None:
        try:
            if IS_WIN:
                cmd = [
                    "powershell",
                    "-NoProfile",
                    "-Command",
                    f"(Get-CimInstance Win32_Process -Filter 'ProcessId={int(pid)}').CommandLine",
                ]
                timeout = 3.0
            else:
                cmd = ["ps", "-p", str(int(pid)), "-o", "command="]
                timeout = 2.0
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
            if res.returncode != 0:
                return None
            out = (res.stdout or "").strip()
            return out or None
        except Exception:
            return None

    @classmethod
    def _cmdline_matches_workspace(cls, cmdline: str, workspace_root: str) -> bool:
        norm_cmd = cmdline.replace("\\", "/")
        cmd_cmp = norm_cmd.lower() if IS_WIN else norm_cmd
        if not any(marker in norm_cmd.lower() for marker in cls._RUNTIME_MARKERS):
            return False

        raw_roots = {
            os.path.abspath(workspace_root).replace("\\", "/").rstrip("/"),
            os.path.realpath(workspace_root).replace("\\", "/").rstrip("/"),
        }
        for root in raw_roots:
            if not root:
                continue
            root_cmp = root.lower() if IS_WIN else root
            pattern = re.compile(re.escape(root_cmp) + r'(?:$|[/"\'\s])')
            if pattern.search(cmd_cmp):
                return True
        return False

    @classmethod
    def is_owned_yonru_process(
        cls,
        pid: int,
        workspace_root: str | None,
        known_pids: set[int] | None = None,
    ) -> bool:
        if pid <= 0 or pid == os.getpid():
            return False
        cmdline = cls._get_process_cmdline(pid)
        if cmdline is not None:
            return bool(workspace_root and cls._cmdline_matches_workspace(cmdline, workspace_root))
        return bool(known_pids and pid in known_pids)

    def port_ownership(self, port: int) -> str:
        if not self.is_port_busy(port):
            return "free"
        if IS_WIN:
            pids = self._get_listening_pids_windows([port]).get(port, [])
        else:
            pids = self._get_listening_pids_posix(port)
        if not pids:
            return "foreign"
        if all(self.is_owned_yonru_process(pid, self.workspace_root, self.known_pids) for pid in pids):
            return "owned"
        return "foreign"

    def _sweep_ports_windows(self, ports: list[int]) -> None:
        pids_by_port = self._get_listening_pids_windows(ports)
        killed_pids: set[int] = set()
        for port in ports:
            for pid in pids_by_port.get(port, []):
                if pid in killed_pids:
                    continue
                if not self.is_owned_yonru_process(pid, self.workspace_root, self.known_pids):
                    log_system(f"Skipping process {pid} on port {port} (belongs to another app or workspace).")
                    continue
                killed_pids.add(pid)
                log_system(f"Terminating zombie Yonru process {pid} on port {port}...")
                subprocess.run(["taskkill", "/F", "/PID", str(pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def _sweep_port_posix(self, port: int) -> None:
        for pid in self._get_listening_pids_posix(port):
            if not self.is_owned_yonru_process(pid, self.workspace_root, self.known_pids):
                log_system(f"Skipping process {pid} on port {port} (belongs to another app or workspace).")
                continue
            try:
                log_system(f"Terminating zombie Yonru process {pid} on port {port}...")
                os.kill(pid, getattr(signal, "SIGKILL", 9))
            except OSError:
                pass

    def clean_ports(self, ports: list[int]) -> None:
        if IS_WIN:
            busy_ports = [port for port in ports if self._probe_port_windows(port)]
            if busy_ports:
                self._sweep_ports_windows(busy_ports)
            return
        for port in ports:
            if self._probe_port_posix(port):
                self._sweep_port_posix(port)


class MockPortSweeper(PortSweeper):
    """Mock adapter recording swept ports without executing OS-level side effects."""

    def __init__(
        self,
        *,
        busy_ports: Sequence[int] | set[int] = (),
        owned_ports: Sequence[int] | set[int] = (),
    ):
        self.swept_ports: list[int] = []
        self.busy_ports: set[int] = set(busy_ports)
        self.owned_ports: set[int] = set(owned_ports)

    def is_port_busy(self, port: int) -> bool:
        return port in self.busy_ports or port in self.owned_ports

    def port_ownership(self, port: int) -> str:
        if port in self.owned_ports:
            return "owned"
        if port in self.busy_ports:
            return "foreign"
        return "free"

    def clean_ports(self, ports: list[int]) -> None:
        self.swept_ports.extend(ports)
        for port in ports:
            self.owned_ports.discard(port)


class BrowserOpener(ABC):
    """Seam for opening URLs in the default browser."""
    @abstractmethod
    def open_url(self, url: str) -> bool:
        pass


class OSBrowserOpener(BrowserOpener):
    """Production adapter opening browser tabs via Python's webbrowser standard library."""
    def open_url(self, url: str, *, quiet: bool = False, wait: bool = False) -> bool:
        import webbrowser
        try:
            if not quiet:
                log_system(f"Opening Yonru Studio in your browser: \033[1;36m{url}\033[0m")
            t = threading.Thread(target=webbrowser.open_new_tab, args=(url,), daemon=True)
            t.start()
            if wait:
                t.join(timeout=1.5)
            return True
        except Exception as e:
            log_system(f"Note: Could not automatically open browser ({e}). Please open {url} manually.")
            return False


class MockBrowserOpener(BrowserOpener):
    """Mock adapter recording opened URLs for testing without opening real browser tabs."""
    def __init__(self):
        self.opened_urls = []

    def open_url(self, url: str) -> bool:
        self.opened_urls.append(url)
        return True


class NoopBrowserOpener(BrowserOpener):
    """Browser opener adapter used under --no-browser (e.g., post-update restarts)."""

    def open_url(self, url: str) -> bool:
        return False


def _resolve_cors_origin(origin: str | None) -> str:
    if not origin:
        return "*"
    parsed = urlparse(origin.strip())
    if parsed.scheme in ("http", "https") and parsed.hostname and parsed.hostname.lower() in ("localhost", "127.0.0.1", "::1"):
        return origin.strip()
    return "*"


def _utc_now_iso() -> str:
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).isoformat()


def _atomic_write_json(path: str, payload: dict) -> None:
    """Atomically write JSON payload to disk using write + fsync + replace."""
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    tmp_path = f"{path}.tmp.{os.getpid()}.{threading.get_ident()}"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp_path, path)


def _remove_file_if_exists(path: str) -> None:
    if os.path.isfile(path):
        try:
            os.remove(path)
        except OSError:
            pass


def _format_update_error(exc: Exception) -> str:
    if isinstance(exc, subprocess.CalledProcessError):
        detail = (exc.stderr or exc.stdout or "").strip()
        if detail:
            return f"{exc} | {detail}"
    return str(exc) or exc.__class__.__name__


def _build_update_steps(
    tag: str,
    dev_mode: bool,
    active_step: str,
    failed_step: str | None = None,
    install_mode: str = "git",
) -> list[dict[str, str]]:
    """Build ordered progress stepper matching SelfUpdateService steps."""
    if install_mode == "archive":
        raw_steps = [
            ("stopping_services", "Stopping services"),
            ("downloading_archive", f"Downloading release archive {tag}"),
            ("backing_up_files", "Creating rollback snapshot"),
            ("applying_archive", f"Applying release files for {tag}"),
            ("installing_dependencies", "Updating dependencies"),
        ]
    else:
        raw_steps = [
            ("stopping_services", "Stopping services"),
            ("backing_up_prompts", "Preserving local prompts"),
            ("fetching_tags", f"Fetching release tag {tag}"),
            ("merging_tag", f"Updating repository to {tag}"),
            ("installing_dependencies", "Updating dependencies"),
        ]
    if not dev_mode:
        raw_steps.append(("building_frontend", "Building interface"))
    raw_steps.append(("restarting", "Restarting Yonru"))

    steps: list[dict[str, str]] = []
    seen_target = False
    for step_id, label in raw_steps:
        if failed_step and step_id == failed_step:
            status = "failed"
            seen_target = True
        elif not failed_step and step_id == active_step:
            status = "active"
            seen_target = True
        elif not seen_target:
            status = "done"
        else:
            status = "pending"
        steps.append({"id": step_id, "label": label, "status": status})
    return steps


class _AllowedArchiveRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Block HTTP redirects that downgrade TLS or leave trusted GitHub archive hosts."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urlparse(newurl)
        host = (parsed.hostname or "").lower()
        if parsed.scheme != "https" or host not in ALLOWED_ARCHIVE_HOSTS:
            raise urllib.error.HTTPError(
                newurl,
                403,
                f"Blocked redirect to untrusted host: {host or newurl}",
                headers,
                fp,
            )
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _normalize_archive_semver(raw: str) -> tuple[str, str]:
    """Validate and return (normalized_semver, canonical_tag) for archive updates."""
    match = _ARCHIVE_SEMVER_RE.match(raw.strip())
    if not match:
        raise RuntimeError(f"Invalid target release version: {raw!r}")
    version = f"{int(match.group(1))}.{int(match.group(2))}.{int(match.group(3))}"
    return version, f"v{version}"


def _is_protected_archive_path(rel_posix: str) -> bool:
    """Return True for user data, credentials, caches, and runtime dirs shielded from archive sync."""
    low = rel_posix.strip("/").lower()
    if not low:
        return True
    if low in _PROTECTED_EXACT_FILES:
        return True
    for prefix in _PROTECTED_DIR_PREFIXES:
        if low == prefix or low.startswith(f"{prefix}/"):
            return True
    if low.startswith("shared/remotion/public/") and low != "shared/remotion/public/.gitkeep":
        return True
    return False


def _safe_resolve_under(base_dir: str, rel_posix: str) -> str:
    """Resolve a forward-slash relative path strictly inside base_dir using commonpath."""
    if not rel_posix or rel_posix.startswith("/") or "\\" in rel_posix:
        raise RuntimeError(f"Unsafe archive path: {rel_posix!r}")
    parts = [part for part in rel_posix.split("/") if part]
    if not parts or any(part in (".", "..") or ":" in part for part in parts):
        raise RuntimeError(f"Unsafe archive path: {rel_posix!r}")
    base_abs = os.path.abspath(base_dir)
    target_abs = os.path.abspath(os.path.join(base_abs, *parts))
    if os.path.commonpath([base_abs, target_abs]) != base_abs or target_abs == base_abs:
        raise RuntimeError(f"Archive path escapes destination root: {rel_posix!r}")
    return target_abs


def _validate_archive_url(url: str | None, target_tag: str) -> str:
    """Validate and return the canonical HTTPS GitHub release archive URL for target_tag."""
    canonical = f"https://github.com/{DEFAULT_GITHUB_REPO}/archive/refs/tags/{target_tag}.zip"
    if not url:
        return canonical
    trimmed = url.strip()
    parsed = urlparse(trimmed)
    expected_path = f"/{DEFAULT_GITHUB_REPO}/archive/refs/tags/{target_tag}.zip"
    if (
        parsed.scheme != "https"
        or (parsed.hostname or "").lower() != "github.com"
        or parsed.path != expected_path
        or parsed.query
        or parsed.fragment
    ):
        raise RuntimeError(f"Untrusted release archive URL: {trimmed}")
    return canonical


def _is_ssl_cert_verification_error(exc: BaseException) -> bool:
    """Return True when exc (or URLError.reason) is a TLS certificate verification failure."""
    if isinstance(exc, ssl.SSLCertVerificationError):
        return True
    if isinstance(exc, urllib.error.URLError):
        return isinstance(exc.reason, ssl.SSLCertVerificationError)
    return False


def _find_workspace_venv_python(repo_root: str, explicit_python: str | None = None) -> str | None:
    """Return an existing backend virtualenv Python path for probing certifi."""
    if explicit_python and os.path.isfile(explicit_python):
        return explicit_python
    candidates = (
        os.path.join(repo_root, "backend", "venv", "bin", "python"),
        os.path.join(repo_root, "backend", "venv", "Scripts", "python.exe"),
        os.path.join(repo_root, "backend", "venv_win", "Scripts", "python.exe"),
        os.path.join(repo_root, "backend", ".venv", "bin", "python"),
        os.path.join(repo_root, "backend", ".venv", "Scripts", "python.exe"),
    )
    for candidate in candidates:
        if os.path.isfile(candidate):
            return candidate
    return None


def _resolve_archive_ca_bundle(venv_python: str | None = None) -> str | None:
    """Locate a verified CA bundle without third-party dependencies in run.py."""
    try:
        import certifi

        cafile = certifi.where()
        if isinstance(cafile, str) and os.path.isfile(cafile):
            return cafile
    except Exception:
        pass

    if venv_python and os.path.isfile(venv_python):
        try:
            proc = subprocess.run(
                [venv_python, "-c", "import certifi; print(certifi.where())"],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            cafile = (proc.stdout or "").strip()
            if proc.returncode == 0 and cafile and os.path.isfile(cafile):
                return cafile
        except Exception:
            pass

    if not IS_WIN and os.path.isfile("/etc/ssl/cert.pem"):
        return "/etc/ssl/cert.pem"
    return None


def _download_release_archive(
    url: str,
    dest_path: str,
    *,
    max_bytes: int = MAX_ARCHIVE_DOWNLOAD_BYTES,
    timeout: float = 60.0,
    venv_python: str | None = None,
    ca_bundle_resolver: Callable[[], str | None] | None = None,
) -> None:
    """Stream official release ZIP over HTTPS while enforcing host allowlist and size cap."""
    os.makedirs(os.path.dirname(os.path.abspath(dest_path)), exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "yonru-clip-updater"})

    def _open_with_context(ssl_context: ssl.SSLContext):
        opener = urllib.request.build_opener(
            _AllowedArchiveRedirectHandler,
            urllib.request.HTTPSHandler(context=ssl_context),
        )
        return opener.open(req, timeout=timeout)

    try:
        resp = _open_with_context(ssl.create_default_context())
    except (urllib.error.URLError, ssl.SSLCertVerificationError) as exc:
        if not _is_ssl_cert_verification_error(exc):
            raise
        ca_context: ssl.SSLContext | None = None
        try:
            cafile = (
                ca_bundle_resolver()
                if ca_bundle_resolver is not None
                else _resolve_archive_ca_bundle(venv_python=venv_python)
            )
            if isinstance(cafile, str) and os.path.isfile(cafile):
                ca_context = ssl.create_default_context(cafile=cafile)
        except Exception:
            ca_context = None
        if ca_context is None:
            raise
        resp = _open_with_context(ca_context)

    total = 0
    with resp:
        final_host = (urlparse(resp.geturl()).hostname or "").lower()
        if final_host not in ALLOWED_ARCHIVE_HOSTS:
            raise RuntimeError(f"Blocked download from untrusted host: {final_host}")
        with open(dest_path, "wb") as out:
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise RuntimeError("Release archive exceeds maximum allowed download size.")
                out.write(chunk)


def _retry_on_permission_error(fn, *, retries: int = 5, base_delay: float = 0.25) -> None:
    """Retry transient PermissionError (Windows AV/indexer file locks) with linear backoff."""
    for attempt in range(retries + 1):
        try:
            fn()
            return
        except PermissionError:
            if attempt >= retries:
                raise
            if base_delay > 0:
                time.sleep(base_delay * (attempt + 1))


def _replace_file_with_retry(src: str, dst: str, *, retries: int = 5, base_delay: float = 0.25) -> None:
    """Atomically move src to dst with retry on Windows transient locks and EXDEV fallback."""
    dst_dir = os.path.dirname(os.path.abspath(dst))
    os.makedirs(dst_dir, exist_ok=True)

    def _op() -> None:
        try:
            os.replace(src, dst)
        except OSError as exc:
            if exc.errno != errno.EXDEV:
                raise
            tmp_dst = f"{dst}.staging.{os.getpid()}"
            shutil.copy2(src, tmp_dst)
            os.replace(tmp_dst, dst)
            _remove_file_if_exists(src)

    _retry_on_permission_error(_op, retries=retries, base_delay=base_delay)


def _remove_file_with_retry(path: str, *, retries: int = 5, base_delay: float = 0.25) -> None:
    """Delete path with retry on Windows transient PermissionError locks."""
    if not os.path.exists(path):
        return
    _retry_on_permission_error(lambda: os.remove(path), retries=retries, base_delay=base_delay)


def _prune_empty_parents(start_dir: str, stop_root: str) -> None:
    """Remove empty directories upward strictly below stop_root."""
    root_abs = os.path.abspath(stop_root)
    curr = os.path.abspath(start_dir)
    while curr != root_abs and os.path.commonpath([root_abs, curr]) == root_abs:
        try:
            os.rmdir(curr)
        except OSError:
            break
        curr = os.path.dirname(curr)


def _extract_and_validate_archive(
    zip_path: str,
    staging_root: str,
    target_version: str,
) -> list[str]:
    """Validate ZIP security constraints, strip wrapper folder, verify version, and return relative paths."""
    staging_files_dir = os.path.join(staging_root, "files")
    os.makedirs(staging_files_dir, exist_ok=True)
    expected_version = target_version.lstrip("vV")

    with zipfile.ZipFile(zip_path, "r") as zf:
        infos = zf.infolist()
        if not infos:
            raise RuntimeError("Release archive is empty.")

        wrapper_roots: set[str] = set()
        member_specs: list[tuple[zipfile.ZipInfo, str]] = []
        declared_total = 0

        for info in infos:
            raw_name = info.filename
            if "\\" in raw_name or raw_name.startswith("/"):
                raise RuntimeError(f"Unsafe archive entry path: {raw_name!r}")
            file_mode = stat.S_IFMT(info.external_attr >> 16)
            if file_mode == stat.S_IFLNK:
                raise RuntimeError(f"Symlink entry rejected in archive: {raw_name!r}")
            raw_parts = [p for p in raw_name.split("/") if p]
            if not raw_parts:
                continue
            if any(p in (".", "..") or ":" in p for p in raw_parts):
                raise RuntimeError(f"Path traversal entry rejected in archive: {raw_name!r}")
            wrapper_roots.add(raw_parts[0])
            if len(wrapper_roots) > 1:
                raise RuntimeError("Release archive must contain a single top-level folder.")
            if info.is_dir() or len(raw_parts) == 1:
                continue
            declared_total += max(0, info.file_size)
            if declared_total > MAX_ARCHIVE_EXTRACTED_BYTES:
                raise RuntimeError("Release archive uncompressed size exceeds limit.")
            rel_posix = posixpath.normpath("/".join(raw_parts[1:]))
            member_specs.append((info, rel_posix))

        if len(wrapper_roots) != 1 or not member_specs:
            raise RuntimeError("Release archive does not match GitHub release tag layout.")

        extracted_total = 0
        extracted_files: list[str] = []
        for info, rel_posix in member_specs:
            if _is_protected_archive_path(rel_posix):
                continue
            dest_file = _safe_resolve_under(staging_files_dir, rel_posix)
            os.makedirs(os.path.dirname(dest_file), exist_ok=True)
            with zf.open(info, "r") as src, open(dest_file, "wb") as out:
                while True:
                    chunk = src.read(65536)
                    if not chunk:
                        break
                    extracted_total += len(chunk)
                    if extracted_total > MAX_ARCHIVE_EXTRACTED_BYTES:
                        raise RuntimeError("Release archive uncompressed size exceeds limit.")
                    out.write(chunk)
            if not IS_WIN:
                unix_mode = stat.S_IMODE(info.external_attr >> 16)
                if unix_mode & 0o111:
                    # Keep execute bits while stripping special/group-write/world-write bits and ensuring owner rw
                    safe_mode = (unix_mode & 0o755) | 0o600
                    os.chmod(dest_file, safe_mode)
            extracted_files.append(rel_posix)

    extracted_set = set(extracted_files)
    required_files = ("run.py", "backend/main.py", "frontend/package.json")
    missing = [req for req in required_files if req not in extracted_set]
    if missing:
        raise RuntimeError(f"Release archive missing required files: {', '.join(missing)}")

    pkg_path = _safe_resolve_under(staging_files_dir, "frontend/package.json")
    try:
        with open(pkg_path, "r", encoding="utf-8") as f:
            pkg_data = json.load(f)
    except Exception as exc:
        raise RuntimeError(f"Could not parse archive frontend/package.json: {exc}") from exc

    archive_version = str((pkg_data or {}).get("version") or "").lstrip("vV")
    if archive_version != expected_version:
        raise RuntimeError(
            f"Archive version mismatch: expected v{expected_version}, found v{archive_version or 'unknown'}."
        )

    return sorted(extracted_files)


def _compute_stale_archive_files(
    root: str,
    new_files: set[str],
    manifest_path: str,
) -> list[str]:
    """Identify obsolete tracked app files via archive_manifest.json or first-hop pure code dirs."""
    candidates: list[str] = []
    loaded_manifest = False

    if os.path.isfile(manifest_path):
        try:
            with open(manifest_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict) and isinstance(data.get("files"), list):
                candidates = [
                    str(entry).replace("\\", "/").lstrip("/")
                    for entry in data["files"]
                    if isinstance(entry, str)
                ]
                loaded_manifest = True
        except Exception:
            loaded_manifest = False

    if not loaded_manifest:
        for code_dir in _FIRST_HOP_CLEANUP_DIRS:
            abs_code_dir = _safe_resolve_under(root, code_dir)
            if not os.path.isdir(abs_code_dir):
                continue
            for dirpath, dirnames, filenames in os.walk(abs_code_dir):
                dirnames[:] = [
                    d
                    for d in dirnames
                    if d != "__pycache__"
                    and not _is_protected_archive_path(
                        os.path.relpath(os.path.join(dirpath, d), root).replace("\\", "/")
                    )
                ]
                for fname in filenames:
                    if fname.endswith((".pyc", ".pyo")):
                        continue
                    rel_posix = os.path.relpath(os.path.join(dirpath, fname), root).replace("\\", "/")
                    if not _is_protected_archive_path(rel_posix):
                        candidates.append(rel_posix)

    stale: list[str] = []
    for rel_posix in candidates:
        if not rel_posix or rel_posix in new_files or _is_protected_archive_path(rel_posix):
            continue
        target_path = _safe_resolve_under(root, rel_posix)
        if os.path.isfile(target_path):
            stale.append(rel_posix)
    return sorted(set(stale))


def _wait_port_free(port: int, timeout: float = 5.0) -> None:
    """Wait briefly until a local TCP port stops accepting connections."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.settimeout(0.2)
            if sock.connect_ex(("127.0.0.1", port)) != 0:
                return
        time.sleep(0.1)


def _reexec_self(argv: list[str]) -> None:
    """Replace the current launcher process (POSIX) or wait on the respawned child (Windows)."""
    if IS_WIN:
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        sigbreak = getattr(signal, "SIGBREAK", None)
        if sigbreak is not None:
            signal.signal(sigbreak, signal.SIG_IGN)
        res = subprocess.run(argv, cwd=os.path.dirname(os.path.abspath(__file__)))
        sys.exit(res.returncode)
    else:
        os.execv(argv[0], argv)


class _ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


class UpdateStatusHttpServer:
    """Temporary stdlib HTTP server exposing live self-update progress while FastAPI is offline."""

    def __init__(self, port: int, get_status, host: str = "0.0.0.0"):
        self.requested_port = port
        self.host = host
        self._get_status = get_status
        self._httpd: _ReusableThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None
        self.port = port

    def start(self) -> None:
        get_status = self._get_status

        class StatusHandler(BaseHTTPRequestHandler):
            def _send_cors_headers(self) -> None:
                origin = _resolve_cors_origin(self.headers.get("Origin"))
                self.send_header("Access-Control-Allow-Origin", origin)
                if origin != "*":
                    self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")
                self.send_header("Cache-Control", "no-store")

            def do_OPTIONS(self) -> None:
                self.send_response(204)
                self._send_cors_headers()
                self.end_headers()

            def do_GET(self) -> None:
                path = urlparse(self.path).path
                if path == "/api/self-update/status":
                    body = json.dumps(get_status()).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self._send_cors_headers()
                    self.end_headers()
                    self.wfile.write(body)
                    return

                body = json.dumps(
                    {"detail": "Yonru is updating and restarting...", "updating": True}
                ).encode("utf-8")
                self.send_response(503)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self._send_cors_headers()
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format: str, *args) -> None:
                return

        self._httpd = _ReusableThreadingHTTPServer((self.host, self.requested_port), StatusHandler)
        self.port = int(self._httpd.server_address[1])
        self._thread = threading.Thread(target=self._httpd.serve_forever, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        if self._httpd is not None:
            try:
                self._httpd.shutdown()
            except Exception:
                pass
            try:
                self._httpd.server_close()
            except Exception:
                pass
            self._httpd = None
        if self._thread is not None:
            self._thread.join(timeout=2.0)
            self._thread = None


class ServiceCoordinator:
    READY_FALLBACK_SECONDS: float = 5.0
    DEV_READY_FALLBACK_SECONDS: float = 45.0

    def _ready_fallback_seconds(self) -> float:
        if self.dev and self.READY_FALLBACK_SECONDS == 5.0:
            return self.DEV_READY_FALLBACK_SECONDS
        return self.READY_FALLBACK_SECONDS

    def __init__(
        self, 
        target: str, 
        sweeper: PortSweeper | None = None, 
        browser_opener: BrowserOpener | None = None,
        dev: bool = False,
        port: int = DEFAULT_PORT,
        frontend_port: int = DEFAULT_FRONTEND_PORT,
        no_sweep: bool = False,
        update_request_file: str | None = None,
        *,
        display: LauncherDisplay | None = None,
        log_sink: LauncherLogSink | None = None,
        verbose: bool = False,
        warnings: Sequence[LauncherWarning] | None = None,
        workspace_root: str | None = None,
        instance_store: LauncherInstanceStore | None = None,
    ):
        self.target = target
        self.browser_opener = browser_opener or OSBrowserOpener()
        self.dev = dev
        self.port = port
        self.frontend_port = frontend_port
        self.no_sweep = no_sweep
        self.update_request_file = update_request_file
        self.display = display
        self.log_sink = log_sink
        self.verbose = verbose
        self.warnings = list(warnings or ())
        self.workspace_root = os.path.abspath(
            workspace_root
            or (
                os.getcwd()
                if os.path.isfile(os.path.join(os.getcwd(), "run.py"))
                else os.path.dirname(os.path.abspath(__file__))
            )
        )
        self.sweeper = sweeper or OSPortSweeper(workspace_root=self.workspace_root)
        self.instance_store = instance_store
        self._procs = {}
        self._reader_threads: dict[str, threading.Thread] = {}
        self._recent_logs: dict[str, deque[str]] = {}
        self._shutdown_initiated = False
        self._pending_ready = set()
        self._dashboard_printed = False
        self._ready_display_active = False
        self._lock = threading.Lock()

    def _use_clean_display(self) -> bool:
        return self.display is not None and not self.dev and not self.verbose

    def _log_info(self, msg: str, *, source: str = "LAUNCHER") -> None:
        if self.log_sink is not None:
            self.log_sink.write_line(source, msg)
        if not self._use_clean_display():
            log_system(msg)

    def get_browser_url(self) -> str | None:
        """Determines the UI URL to open in the browser based on target and mode."""
        if self.target == "backend":
            return None
        if self.dev:
            return f"http://localhost:{self.frontend_port}"
        return f"http://localhost:{self.port}"

    def _on_services_ready(self):
        """Triggers the dashboard and automatically opens the browser tab exactly once."""
        with self._lock:
            if self._dashboard_printed:
                return
            self._dashboard_printed = True

        url = self.get_browser_url()
        if self._use_clean_display() and self.display is not None:
            self.display.mark_stage_done("startup")
            browser_opened = bool(url and self.browser_opener.open_url(url))
            self.display.show_ready(
                target=self.target,
                dev=self.dev,
                port=self.port,
                frontend_port=self.frontend_port,
                browser_opened=browser_opened,
                version=read_installed_version(),
            )
            with self._lock:
                self._ready_display_active = True
            return

        print_dashboard(
            self.target, 
            dev=self.dev, 
            port=self.port, 
            frontend_port=self.frontend_port,
            warnings=self.warnings,
            stream_logs=True,
        )

        if url:
            self.browser_opener.open_url(url)

        
    def clean_ports(self):
        """Scan and kill any zombie processes listening on core Yonru ports to ensure self-healing boots."""
        if self.no_sweep:
            self._log_info("Port sweeping skipped (--no-sweep active).")
            return

        ports = []
        if self.target in ["all", "backend"] or not self.dev:
            ports.append(self.port)
        if self.dev and self.target in ["all", "frontend"]:
            ports.append(self.frontend_port)

        self._log_info("Sweeping ports " + ", ".join(map(str, ports)) + " for any active zombie processes...")
        self.sweeper.clean_ports(ports)

    def _stream_reader(self, pipe, service: ServiceDef):
        """Reads lines from a subprocess pipe, records logs, and streams or forwards post-ready output."""
        recent = self._recent_logs.setdefault(service.name, deque(maxlen=60))
        try:
            for line in iter(pipe.readline, ''):
                if self._shutdown_initiated:
                    break
                if not line:
                    continue
                stripped = line.rstrip('\r\n')
                recent.append(stripped)
                if self.log_sink is not None:
                    self.log_sink.write_line(service.name, stripped)
                if not self._use_clean_display():
                    _safe_write(sys.stdout, f"\033[{service.color_code}m{service.prefix}\033[0m {stripped}\n")
                elif self._ready_display_active and self.display is not None:
                    self.display.append_service_log(service.prefix, service.color_code, stripped)
                
                # Check for ready pattern if dashboard has not been printed yet
                if not self._dashboard_printed:
                    is_ready = False
                    if service.ready_signal:
                        signals = [service.ready_signal] if isinstance(service.ready_signal, str) else service.ready_signal
                        is_ready = any(sig in line or sig.lower() in line.lower() for sig in signals)
                        
                    if is_ready:
                        should_notify = False
                        with self._lock:
                            if service.name in self._pending_ready:
                                self._pending_ready.remove(service.name)
                                if not self._pending_ready:
                                    should_notify = True
                        if should_notify:
                            self._on_services_ready()
        except Exception:
            pass
        finally:
            try:
                pipe.close()
            except Exception:
                pass

    def _sync_instance_record(self) -> None:
        if self.instance_store is None:
            return
        with self._lock:
            backend_proc = self._procs.get("Backend")
            frontend_proc = self._procs.get("Frontend")
        record = {
            "supervisorPid": os.getpid(),
            "backendPid": getattr(backend_proc, "pid", None) if backend_proc is not None else None,
            "frontendPid": getattr(frontend_proc, "pid", None) if frontend_proc is not None else None,
            "port": self.port,
            "frontendPort": self.frontend_port if self.dev else None,
            "target": self.target,
            "mode": "dev" if self.dev else "production",
            "workspaceRoot": self.workspace_root,
            "workspaceId": compute_workspace_id(self.workspace_root),
            "startedAt": _utc_now_iso(),
        }
        self.instance_store.write(record)

    def spawn(self, service: ServiceDef):
        """Spawns a subprocess and starts a reader thread for its output."""
        self._log_info(f"Launching {service.name}...")
        
        creation_flags = 0
        if IS_WIN:
            creation_flags = subprocess.CREATE_NEW_PROCESS_GROUP

        preexec = None
        if not IS_WIN:
            preexec = os.setsid

        env = os.environ.copy()
        if service.env:
            env.update(service.env)

        use_shell = IS_WIN
        if (
            IS_WIN
            and isinstance(service.cmd, (list, tuple))
            and service.cmd
            and isinstance(service.cmd[0], str)
            and service.cmd[0].lower().endswith(".exe")
            and os.path.isfile(service.cmd[0])
        ):
            use_shell = False

        proc = subprocess.Popen(
            service.cmd,
            cwd=service.cwd,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            shell=use_shell,
            creationflags=creation_flags,
            preexec_fn=preexec
        )
        
        with self._lock:
            self._procs[service.name] = proc
            self._pending_ready.add(service.name)

        self._sync_instance_record()
        
        t = threading.Thread(
            target=self._stream_reader, 
            args=(proc.stdout, service), 
            daemon=True
        )
        with self._lock:
            self._reader_threads[service.name] = t
        t.start()

    def shutdown(self):
        """Cleanly shuts down all running child processes, dealing with Windows-specific process tree complexities."""
        with self._lock:
            if self._shutdown_initiated:
                return
            self._shutdown_initiated = True
            self._ready_display_active = False
        
        self._log_info("Initiating graceful shutdown of all active services...")
        
        for name, proc in list(self._procs.items()):
            pid = proc.pid
            if proc.poll() is None: # Still running
                self._log_info(f"Sending termination signal to {name} (PID {pid})...")
                if IS_WIN:
                    try:
                        subprocess.run(
                            ["taskkill", "/F", "/T", "/PID", str(pid)], 
                            stdout=subprocess.DEVNULL, 
                            stderr=subprocess.DEVNULL
                        )
                        self._log_info(f"Successfully stopped {name} and its child process tree via taskkill.")
                    except Exception:
                        proc.terminate()
                else:
                    try:
                        os.killpg(os.getpgid(pid), signal.SIGTERM)
                        proc.wait(timeout=3)
                        self._log_info(f"Successfully stopped {name} and its child process group tree cleanly.")
                    except subprocess.TimeoutExpired:
                        self._log_info(f"Warning: {name} (PID {pid}) did not stop within 3 seconds. Force-killing process group...")
                        try:
                            os.killpg(os.getpgid(pid), signal.SIGKILL)
                            proc.wait()
                        except Exception:
                            pass
                        self._log_info(f"Force-killed process group for {name} successfully.")
                    except Exception:
                        try:
                            proc.terminate()
                            proc.wait(timeout=2)
                        except Exception:
                            proc.kill()
            else:
                self._log_info(f"{name} (PID {pid}) has already stopped.")
                
        if self.instance_store is not None:
            self.instance_store.clear(expected_supervisor_pid=os.getpid())

        self._log_info("\033[32mAll services successfully stopped. Clean exit.\033[0m")

    def _read_update_request(self) -> dict | None:
        if not self.update_request_file or not os.path.isfile(self.update_request_file):
            return None
        try:
            with open(self.update_request_file, "r", encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else None
        except Exception:
            return None

    def run_loop(self):
        """Monitor running processes and handle unexpected exit status or supervised self-update IPC."""
        self._log_info("All requested services launched! Waiting for initialization...")
        stop_fallback = threading.Event()

        def fallback_timer():
            if not stop_fallback.wait(self._ready_fallback_seconds()) and not stop_fallback.is_set():
                self._on_services_ready()

        timer_thread = threading.Thread(target=fallback_timer, daemon=True)
        timer_thread.start()

        try:
            while True:
                time.sleep(0.25)
                update_req = self._read_update_request()
                if update_req is not None:
                    self._log_info(f"Self-update signal received for {update_req.get('targetTag', 'release')}.")
                    return update_req
                with self._lock:
                    procs = list(self._procs.items())
                for name, proc in procs:
                    ret = proc.poll()
                    if ret is not None:
                        with self._lock:
                            reader = self._reader_threads.get(name)
                        if reader is not None and reader is not threading.current_thread():
                            reader.join(timeout=0.5)
                        self._log_info(f"\033[31mProcess {name} exited unexpectedly with code {ret}.\033[0m")
                        raise UnexpectedServiceExitError(
                            service_name=name,
                            returncode=ret,
                            recent_lines=list(self._recent_logs.get(name, ())),
                        )
        finally:
            stop_fallback.set()
            timer_thread.join(timeout=1.0)


# --- Deep Orchestration Engine ---

class BootstrapSentinel:
    """File-backed SHA-256 hash sentinel shared by idempotent launcher bootstrap steps."""

    def __init__(self, path: str):
        self.path = path

    def read(self) -> str:
        if not os.path.exists(self.path):
            return ""
        try:
            with open(self.path, "r", encoding="utf-8") as f:
                return f.read().strip()
        except Exception:
            return ""

    def matches(self, current_hash: str) -> bool:
        return bool(current_hash) and self.read() == current_hash

    def write(self, current_hash: str, *, create_parent: bool = False, label: str = "") -> bool:
        if not current_hash:
            return False
        try:
            parent = os.path.dirname(self.path)
            if create_parent and parent:
                os.makedirs(parent, exist_ok=True)
            with open(self.path, "w", encoding="utf-8") as f:
                f.write(current_hash)
            return True
        except Exception as e:
            if label:
                log_system(f"Warning: Failed to write {label}: {e}")
            return False


class BootstrappedLauncher:
    """
    A deep module that encapsulates Yonru's entire ecosystem lifecycle.
    Hides dependency checking, self-healing virtualenvs, offline font syncing,
    NPM packaging, zombie port sweeping, subprocess orchestration, and signal handling.
    """
    def __init__(
        self, 
        target: str = "all", 
        force_fonts: bool = False, 
        dev: bool = False, 
        force_build: bool = False,
        port: int = DEFAULT_PORT,
        frontend_port: int = DEFAULT_FRONTEND_PORT,
        no_sweep: bool = False,
        no_browser: bool = False,
        ipc_dir: str | None = None,
        browser_opener: BrowserOpener | None = None,
        *,
        verbose: bool = False,
        display: LauncherDisplay | None = None,
        log_dir: str | None = None,
        workspace_root: str | None = None,
        instance_file: str | None = None,
        port_explicit: bool | None = None,
        frontend_port_explicit: bool | None = None,
        sweeper: PortSweeper | None = None,
        tty_pause_fn: Callable[[float], None] | None = None,
    ):
        self.target = target.lower()
        self.force_fonts = force_fonts
        self.dev = dev
        self.force_build = force_build
        self.port = port
        self.frontend_port = frontend_port
        self.port_explicit = (port != DEFAULT_PORT) if port_explicit is None else port_explicit
        self.frontend_port_explicit = (
            (frontend_port != DEFAULT_FRONTEND_PORT)
            if frontend_port_explicit is None
            else frontend_port_explicit
        )
        self.no_sweep = no_sweep
        self.no_browser = no_browser
        self.verbose = verbose
        self._injected_sweeper = sweeper
        self._tty_pause_fn = tty_pause_fn or time.sleep
        self.workspace_root = os.path.abspath(
            workspace_root
            or (
                os.getcwd()
                if os.path.isfile(os.path.join(os.getcwd(), "run.py"))
                else os.path.dirname(os.path.abspath(__file__))
            )
        )
        self.workspace_id = compute_workspace_id(self.workspace_root)
        self.instance_store = LauncherInstanceStore(
            instance_file
            or os.path.join(self.workspace_root, "backend", "temp_assets", "launcher_instance.json")
        )
        self.ipc_dir = os.path.abspath(
            ipc_dir or os.path.join("backend", "temp_assets", "self_update")
        )
        if browser_opener is not None:
            self.browser_opener = browser_opener
        elif no_browser:
            self.browser_opener = NoopBrowserOpener()
        else:
            self.browser_opener = None
        self._injected_display = display
        self._display: LauncherDisplay | None = None
        self._log_sink: LauncherLogSink | None = None
        self._log_dir = log_dir
        self._warnings: list[LauncherWarning] = []
        self._warning_codes: set[str] = set()
        self._resolved_tool_dirs: list[str] = []
        self._resolved_node_bin: str | None = None
        self._exporter_browser_failed = False
        self._backend_did_work = False
        self._frontend_did_work = False
        self._in_self_update = False
        self.coordinator = None
        self.venv_python = None

    def build_reexec_argv(self) -> list[str]:
        """Build CLI argv preserving launcher flags while appending --no-browser."""
        argv = [
            sys.executable,
            os.path.abspath(__file__),
            self.target,
            "--port",
            str(self.port),
            "--frontend-port",
            str(self.frontend_port),
        ]
        if self.dev:
            argv.append("--dev")
        if self.no_sweep:
            argv.append("--no-sweep")
        if self.force_fonts:
            argv.append("--force-fonts")
        if self.verbose:
            argv.append("--verbose")
        argv.append("--no-browser")
        return argv

    def _use_clean_display(self) -> bool:
        return self._display is not None and not self.dev and not self.verbose

    def _emit_log(self, msg: str, *, source: str = "LAUNCHER", is_error: bool = False) -> None:
        if self._log_sink is not None:
            self._log_sink.write_line(source, msg)
        if not self._use_clean_display():
            if is_error:
                log_error(msg)
            else:
                log_system(msg)

    def _add_warning(self, warning: LauncherWarning) -> None:
        if warning.code in self._warning_codes:
            return
        self._warning_codes.add(warning.code)
        self._warnings.append(warning)
        if self._display is not None:
            self._display.add_warning(warning)
        elif self._log_sink is not None:
            self._log_sink.write_line("WARNING", f"{warning.title}: {warning.detail}")

    def _build_child_path(self) -> str | None:
        if not self._resolved_tool_dirs:
            return None
        sep = ";" if IS_WIN else ":"
        existing_parts = [p for p in os.environ.get("PATH", "").split(sep) if p]
        deduped_prefix: list[str] = []
        for d in self._resolved_tool_dirs:
            if d and d not in deduped_prefix:
                deduped_prefix.append(d)
        rest = [p for p in existing_parts if p not in deduped_prefix]
        return sep.join(deduped_prefix + rest)

    def _service_env_overrides(self, extra_env: dict[str, str]) -> dict[str, str]:
        result = dict(extra_env)
        child_path = self._build_child_path()
        if child_path is not None:
            result["PATH"] = child_path
        return result

    def _build_child_env(self, extra_env: dict[str, str] | None = None) -> dict[str, str] | None:
        if extra_env is None and not self._resolved_tool_dirs:
            return None
        env = os.environ.copy()
        child_path = self._build_child_path()
        if child_path is not None:
            env["PATH"] = child_path
        if extra_env:
            env.update(extra_env)
        return env

    def _run_command(
        self,
        cmd: Sequence[Any],
        *,
        cwd: str | None = None,
        shell: bool | None = None,
        check: bool = True,
        env: dict[str, str] | None = None,
        source: str = "SETUP",
        on_line: Callable[[str], None] | None = None,
    ) -> int:
        effective_env = self._build_child_env(env)
        if not self._use_clean_display():
            kwargs: dict[str, Any] = {}
            if cwd is not None:
                kwargs["cwd"] = cwd
            if shell is not None:
                kwargs["shell"] = shell
            if effective_env is not None:
                kwargs["env"] = effective_env
            if check:
                kwargs["check"] = True
            res = subprocess.run(cmd, **kwargs)
            return int(getattr(res, "returncode", 0))

        run_env = effective_env if effective_env is not None else os.environ.copy()
        run_env["PYTHONUNBUFFERED"] = "1"

        proc = subprocess.Popen(
            cmd,
            cwd=cwd,
            env=run_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            shell=bool(shell),
        )
        recent: deque[str] = deque(maxlen=60)
        if proc.stdout is not None:
            try:
                for raw_line in iter(proc.stdout.readline, ""):
                    if not raw_line:
                        continue
                    clean = raw_line.rstrip("\r\n")
                    recent.append(clean)
                    if self._log_sink is not None:
                        self._log_sink.write_line(source, clean)
                    if on_line is not None:
                        on_line(clean)
            finally:
                try:
                    proc.stdout.close()
                except Exception:
                    pass
        returncode = proc.wait()
        if check and returncode != 0:
            raise LauncherCommandError(
                returncode=returncode,
                cmd=cmd,
                recent_lines=list(recent),
            )
        return returncode

    @staticmethod
    def _python_install_lines(host_ver: tuple[int, int]) -> list[str]:
        detected = f"Python {host_ver[0]}.{host_ver[1]}"
        if host_ver >= MAX_PYTHON_EXCLUSIVE:
            if IS_WIN:
                return [
                    f"Detected {detected}. Yonru Clip needs Python 3.10 to 3.12 for AI and face-tracking packages.",
                    "Option 1 (recommended): Install uv so Yonru sets up Python 3.12 automatically:",
                    "  - winget install astral-sh.uv",
                    "Option 2: Install Python 3.12 directly:",
                    "  - winget install Python.Python.3.12",
                    '  - Or download from https://www.python.org/downloads/ and check "Add Python to PATH".',
                ]
            if sys.platform == "darwin":
                return [
                    f"Detected {detected}. Yonru Clip needs Python 3.10 to 3.12 for AI and face-tracking packages.",
                    "Option 1 (recommended): Install uv so Yonru sets up Python 3.12 automatically:",
                    "  - brew install uv",
                    "Option 2: Install Python 3.12 directly:",
                    "  - brew install python@3.12  (or download from https://www.python.org/downloads/)",
                ]
            return [
                f"Detected {detected}. Yonru Clip needs Python 3.10 to 3.12 for AI and face-tracking packages.",
                "Option 1 (recommended): Install uv so Yonru sets up Python 3.12 automatically:",
                "  - curl -LsSf https://astral.sh/uv/install.sh | sh",
                "Option 2: Install Python 3.12 via your system package manager.",
            ]

        if IS_WIN:
            return [
                f"Detected {detected}. Install Python 3.10 to 3.12:",
                '  - Download Python 3.12 from https://www.python.org/downloads/ and check "Add Python to PATH"',
                "  - Or run: winget install Python.Python.3.12",
            ]
        if sys.platform == "darwin":
            return [
                f"Detected {detected}. Install Python 3.10 to 3.12:",
                "  - Run: brew install python@3.12",
                "  - Or download from https://www.python.org/downloads/",
            ]
        return [
            f"Detected {detected}. Install Python 3.10 to 3.12 (for example: sudo apt install python3 python3-venv).",
        ]

    @staticmethod
    def _node_install_lines() -> list[str]:
        if IS_WIN:
            return [
                "To install Node.js on Windows:",
                "  - Download and run the installer from: https://nodejs.org/",
                "  - Or use winget: winget install OpenJS.NodeJS",
            ]
        if sys.platform == "darwin":
            return [
                "To install Node.js on macOS:",
                "  - Run: brew install node",
                "  - Or download the installer from: https://nodejs.org/",
            ]
        return [
            "To install Node.js on Linux (Debian/Ubuntu):",
            "  - Run: curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs",
        ]

    @staticmethod
    def _ffmpeg_install_hint() -> str:
        if sys.platform.startswith("win") or IS_WIN:
            return "winget install Gyan.FFmpeg  (or choco install ffmpeg / scoop install ffmpeg)"
        if sys.platform == "darwin":
            return "brew install ffmpeg"
        return "sudo apt install ffmpeg"

    def _extra_tool_dirs(self) -> list[str]:
        return [
            d for d in (*_standard_os_tool_dirs(), *_discover_version_manager_dirs())
            if os.path.isdir(d)
        ]

    def _record_tool_dir(self, binary_path: str) -> None:
        parent = os.path.dirname(os.path.abspath(binary_path))
        if parent and parent not in self._resolved_tool_dirs:
            self._resolved_tool_dirs.append(parent)

    def _resolve_runtime_tool(self, tool: str) -> str | None:
        env_key = _TOOL_ENV_KEYS[tool]
        dotenv_vals = _read_dotenv_values(
            os.path.join(self.workspace_root, "backend", ".env")
        )
        raw_override = (dotenv_vals.get(env_key) or os.environ.get(env_key) or "").strip()
        if raw_override:
            expanded = os.path.expanduser(raw_override)
            status, found = _inspect_override_path(tool, expanded)
            if status in ("valid_file", "valid_dir") and found:
                self._record_tool_dir(found)
                return found
            tool_label = "FFmpeg" if tool == "ffmpeg" else "Node.js"
            self._add_warning(
                LauncherWarning(
                    code=f"stale_{tool}_path",
                    title=f"Saved {tool_label} path in backend/.env was not found",
                    detail=f"Ignoring stale {env_key} ({raw_override}) and searching your system PATH instead.",
                    action=f"Clear or update the custom {tool_label} path in Settings > System.",
                )
            )

        found_path = shutil.which(tool)
        if found_path:
            return found_path

        found_extra = _find_executable_in_dirs(tool, self._extra_tool_dirs())
        if found_extra:
            self._record_tool_dir(found_extra)
            return found_extra
        return None

    def _abort_requirement_check(
        self,
        *,
        heading: str,
        stage_detail: str,
        action_lines: Sequence[str],
        log_summary: str,
        error_lines: Sequence[str] = (),
    ) -> None:
        if self._use_clean_display() and self._display is not None:
            self._display.mark_stage_failed("requirements", stage_detail)
            self._display.show_failure(
                FailureReport(
                    heading=heading,
                    stage_id="requirements",
                    error_lines=error_lines,
                    action_lines=action_lines,
                    log_path=self._log_sink.log_path if self._log_sink is not None else None,
                    show_verbose_hint=False,
                )
            )
        else:
            self._emit_log(log_summary, source="CHECK", is_error=True)
            for line in action_lines:
                self._emit_log(line, source="CHECK", is_error=True)
        sys.exit(1)

    @staticmethod
    def _is_existing_venv_valid(venv_dir: str, venv_python: str) -> bool:
        if not (os.path.exists(venv_dir) and os.path.exists(venv_python)):
            return False
        try:
            cfg_path = os.path.join(venv_dir, "pyvenv.cfg")
            if not os.path.exists(cfg_path):
                return False
            with open(cfg_path, "r", encoding="utf-8") as fh:
                cfg_content = fh.read()
            norm_venv_dir = os.path.normpath(venv_dir).lower()
            norm_cfg_content = os.path.normpath(cfg_content).lower()
            if norm_venv_dir not in norm_cfg_content and "uv =" not in cfg_content:
                return False
            res = subprocess.run(
                [venv_python, "--version"],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                timeout=2,
            )
            if res.returncode != 0:
                return False
            stdout_text = res.stdout if isinstance(getattr(res, "stdout", None), str) else ""
            parsed = _parse_major_minor(stdout_text)
            if parsed is not None:
                return MIN_PYTHON_VERSION <= parsed < MAX_PYTHON_EXCLUSIVE
            return True
        except Exception:
            return False

    def _has_compatible_venv_python(self) -> bool:
        backend_dir = os.path.join(self.workspace_root, "backend")
        venv_dir = os.path.join(backend_dir, "venv")
        venv_python = (
            os.path.join(venv_dir, "Scripts", "python.exe")
            if IS_WIN
            else os.path.join(venv_dir, "bin", "python")
        )
        return self._is_existing_venv_valid(venv_dir, venv_python)

    def _check_dependencies(self):
        self._emit_log("Verifying core dependencies...", source="CHECK")
        self._resolved_tool_dirs = []

        # 1. Check host Python compatibility (3.10 - 3.12, or >= 3.13 with uv/existing 3.10-3.12 venv)
        host_py = _get_host_python_version()
        if host_py < MIN_PYTHON_VERSION:
            self._abort_requirement_check(
                heading=f"Python 3.10 to 3.12 is required (found Python {host_py[0]}.{host_py[1]})",
                stage_detail="Unsupported Python version",
                action_lines=self._python_install_lines(host_py),
                log_summary=f"Python {host_py[0]}.{host_py[1]} is too old. Install Python 3.10 - 3.12.",
            )
        if host_py >= MAX_PYTHON_EXCLUSIVE and not self._find_uv() and not self._has_compatible_venv_python():
            self._abort_requirement_check(
                heading=f"Python {host_py[0]}.{host_py[1]} needs Python 3.12 or uv",
                stage_detail="Python 3.12 or uv needed",
                action_lines=self._python_install_lines(host_py),
                log_summary=f"Python {host_py[0]}.{host_py[1]} is not yet supported by video dependencies without uv or Python 3.12.",
            )

        # 2. Check Node.js (.env override -> PATH -> OS defaults -> version managers) & >= 18
        node_bin = self._resolve_runtime_tool("node")
        if not node_bin:
            self._abort_requirement_check(
                heading="Node.js is required to run Yonru Clip",
                stage_detail="Node.js not found",
                action_lines=self._node_install_lines(),
                log_summary="Node.js (18+) was not detected on this machine.",
            )
        self._resolved_node_bin = node_bin

        node_ver = _get_node_version(node_bin)
        if node_ver is not None and node_ver[0] < MIN_NODE_MAJOR:
            self._abort_requirement_check(
                heading=f"Node.js {MIN_NODE_MAJOR}+ is required (found Node.js v{node_ver[0]}.{node_ver[1]})",
                stage_detail=f"Node.js v{node_ver[0]}.{node_ver[1]} too old",
                action_lines=self._node_install_lines(),
                log_summary=f"Node.js v{node_ver[0]}.{node_ver[1]} is older than required Node.js {MIN_NODE_MAJOR}+.",
            )

        # 3. Check FFmpeg (non-blocking sticky warning on every launch)
        if not self._resolve_runtime_tool("ffmpeg"):
            hint = self._ffmpeg_install_hint()
            self._add_warning(
                LauncherWarning(
                    code="missing_ffmpeg",
                    title="FFmpeg not found",
                    detail="Video cutting & export need FFmpeg to work properly.",
                    action=hint,
                )
            )
            if not self._use_clean_display():
                self._emit_log(
                    "\033[33mFriendly Alert: FFmpeg was not detected in your system PATH.\033[0m",
                    source="CHECK",
                )
                self._emit_log(f"Install FFmpeg: {hint}", source="CHECK")

    @staticmethod
    def _find_tool(name, fallback_paths=None):
        found = shutil.which(name)
        if found:
            return found
        if fallback_paths:
            for p in fallback_paths:
                exp = os.path.expanduser(p)
                if os.path.isfile(exp) and os.access(exp, os.X_OK):
                    return exp
        return None

    def _find_uv(self):
        exe = "uv.exe" if IS_WIN else "uv"
        fallbacks = [
            os.path.join("~", ".local", "bin", exe),
            os.path.join("~", ".cargo", "bin", exe),
            os.path.join("~", "scoop", "shims", exe),
        ] + [
            os.path.join(d, exe) for d in self._extra_tool_dirs()
        ]
        return self._find_tool("uv", fallbacks)

    def _find_bun(self):
        exe = "bun.exe" if IS_WIN else "bun"
        fallbacks = [os.path.join("~", ".bun", "bin", exe)] + [
            os.path.join(d, exe) for d in self._extra_tool_dirs()
        ]
        return self._find_tool("bun", fallbacks)

    def _bootstrap_backend(self):
        self._backend_did_work = False
        backend_dir = os.path.abspath("backend")
        venv_dir = os.path.join(backend_dir, "venv")
        
        if IS_WIN:
            venv_python = os.path.join(venv_dir, "Scripts", "python.exe")
        else:
            venv_python = os.path.join(venv_dir, "bin", "python")

        env_file = os.path.join(backend_dir, ".env")
        env_example = os.path.join(backend_dir, ".env.example")
        if not os.path.exists(env_file):
            if os.path.exists(env_example):
                shutil.copy2(env_example, env_file)
                self._emit_log("Created backend/.env from .env.example.", source="BACKEND")
            else:
                self._emit_log("backend/.env is missing and .env.example was not found.", source="BACKEND", is_error=True)

        is_valid_venv = self._is_existing_venv_valid(venv_dir, venv_python)

        uv_bin = self._find_uv()
        if not is_valid_venv:
            self._backend_did_work = True
            self._emit_log("Python virtual environment is missing, moved, or incompatible. Re-provisioning backend/venv...", source="BACKEND")
            if self._use_clean_display() and self._display is not None:
                self._display.mark_stage_running("backend", "Creating Python environment...")
                self._display.update_stage("backend", sub_progress=0.05, detail="Creating Python environment...")
            if os.path.exists(venv_dir):
                try:
                    shutil.rmtree(venv_dir)
                except Exception:
                    pass
            host_py = _get_host_python_version()
            needs_312_via_uv = host_py >= MAX_PYTHON_EXCLUSIVE
            created_venv = False
            if uv_bin:
                uv_venv_cmd = (
                    [uv_bin, "venv", "--python", "3.12", "venv"]
                    if needs_312_via_uv
                    else [uv_bin, "venv", "venv"]
                )
                try:
                    if needs_312_via_uv:
                        self._emit_log(
                            f"Host Python {host_py[0]}.{host_py[1]} detected; creating Python 3.12 backend/venv via uv...",
                            source="BACKEND",
                        )
                    else:
                        self._emit_log("uv detected! Rapid-creating backend/venv via uv...", source="BACKEND")
                    self._run_command(uv_venv_cmd, cwd=backend_dir, shell=IS_WIN, check=True, source="BACKEND")
                    created_venv = True
                except Exception as uv_exc:
                    if needs_312_via_uv:
                        recent = uv_exc.recent_lines if isinstance(uv_exc, LauncherCommandError) else [str(uv_exc)]
                        hint_lines = self._python_install_lines(host_py)
                        if self._use_clean_display() and self._display is not None:
                            self._display.show_failure(
                                FailureReport(
                                    heading="Could not create a Python 3.12 environment via uv",
                                    stage_id="backend",
                                    error_lines=extract_meaningful_error_lines(recent, max_lines=15),
                                    action_lines=hint_lines,
                                    log_path=self._log_sink.log_path if self._log_sink is not None else None,
                                    show_verbose_hint=True,
                                )
                            )
                        else:
                            self._emit_log("Failed to provision Python 3.12 environment via uv.", source="BACKEND", is_error=True)
                            for line in hint_lines:
                                self._emit_log(line, source="BACKEND", is_error=True)
                        sys.exit(1)
            if not created_venv:
                if needs_312_via_uv:
                    self._abort_requirement_check(
                        heading=f"Python {host_py[0]}.{host_py[1]} needs Python 3.12 or uv",
                        stage_detail="Python 3.12 or uv needed",
                        action_lines=self._python_install_lines(host_py),
                        log_summary=f"Cannot create backend/venv on Python {host_py[0]}.{host_py[1]} without uv.",
                    )
                try:
                    self._run_command([sys.executable, "-m", "venv", "venv"], cwd=backend_dir, check=True, source="BACKEND")
                except subprocess.CalledProcessError as exc:
                    hint_lines = (
                        ["On Ubuntu/Debian, install python3-venv first: sudo apt install python3-venv"]
                        if not IS_WIN and sys.platform != "darwin"
                        else ["Make sure the standard 'venv' module is installed in your Python interpreter."]
                    )
                    if self._use_clean_display() and self._display is not None:
                        recent = exc.recent_lines if isinstance(exc, LauncherCommandError) else []
                        self._display.show_failure(
                            FailureReport(
                                heading="Could not create the Python environment",
                                stage_id="backend",
                                error_lines=extract_meaningful_error_lines(recent, max_lines=15),
                                action_lines=hint_lines,
                                log_path=self._log_sink.log_path if self._log_sink is not None else None,
                                show_verbose_hint=True,
                            )
                        )
                    else:
                        self._emit_log("Failed to create Python virtual environment.", source="BACKEND", is_error=True)
                        for line in hint_lines:
                            self._emit_log(line, source="BACKEND", is_error=True)
                    sys.exit(1)

        req_file = os.path.join(backend_dir, "requirements.txt")
        sentinel = BootstrapSentinel(os.path.join(venv_dir, ".requirements.hash"))

        current_hash = ""
        if os.path.exists(req_file):
            try:
                with open(req_file, "rb") as f:
                    current_hash = hashlib.sha256(f.read()).hexdigest()
            except Exception:
                pass

        need_install = (not is_valid_venv) or (not sentinel.matches(current_hash))

        if need_install:
            self._backend_did_work = True
            if self._use_clean_display() and self._display is not None:
                self._display.mark_stage_running("backend", "Installing AI & video packages...")
            def _on_py_line(line: str) -> None:
                if not self._use_clean_display() or self._display is None:
                    return
                sub, detail = parse_python_install_progress(line)
                if sub is not None or detail is not None:
                    scaled = (0.1 + 0.85 * sub) if sub is not None else None
                    self._display.update_stage("backend", sub_progress=scaled, detail=detail)

            if uv_bin:
                self._emit_log("uv detected! Rapid-verifying Python dependencies via uv pip...", source="BACKEND")
                if self._use_clean_display() and self._display is not None:
                    self._display.update_stage("backend", sub_progress=0.1, detail="Installing AI & video packages...")
                self._run_command(
                    [uv_bin, "pip", "install", "--python", venv_python, "-r", "requirements.txt"],
                    cwd=backend_dir,
                    shell=IS_WIN,
                    check=True,
                    source="BACKEND",
                    on_line=_on_py_line,
                )
            else:
                self._emit_log("Verifying Python backend dependencies (this may take a moment)...", source="BACKEND")
                if self._use_clean_display() and self._display is not None:
                    self._display.update_stage("backend", sub_progress=0.1, detail="Installing AI & video packages...")
                self._run_command(
                    [venv_python, "-m", "pip", "install", "-r", "requirements.txt"],
                    cwd=backend_dir,
                    shell=IS_WIN,
                    check=True,
                    source="BACKEND",
                    on_line=_on_py_line,
                )
            if os.path.exists(venv_dir):
                sentinel.write(current_hash)
        return venv_python

    @staticmethod
    def _prune_unused_italic_fonts(remotion_font_dir: str) -> int:
        """Remove unused *-italic.woff2 files strictly inside remotion_font_dir."""
        if os.path.islink(remotion_font_dir) or not os.path.isdir(remotion_font_dir):
            return 0

        real_base = os.path.realpath(remotion_font_dir)
        removed = 0
        for root, _, files in os.walk(remotion_font_dir, followlinks=False):
            real_root = os.path.realpath(root)
            try:
                if os.path.commonpath([real_base, real_root]) != real_base:
                    continue
            except ValueError:
                continue

            for fname in files:
                if not fname.endswith("-italic.woff2"):
                    continue
                candidate = os.path.join(root, fname)
                if os.path.islink(candidate):
                    continue
                real_candidate = os.path.realpath(candidate)
                try:
                    if (
                        os.path.commonpath([real_base, real_candidate]) != real_base
                        or real_candidate == real_base
                    ):
                        continue
                except ValueError:
                    continue
                if os.path.isfile(candidate):
                    try:
                        os.unlink(candidate)
                        removed += 1
                    except OSError:
                        pass
        return removed

    @staticmethod
    def _count_manifest_fonts(manifest_path: str = "shared/fonts_manifest.json") -> int | None:
        try:
            with open(manifest_path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            fonts = data.get("fonts", []) if isinstance(data, dict) else []
            count = sum(1 for f in fonts if isinstance(f, dict) and f.get("id") and f.get("name"))
            return count if count > 0 else None
        except Exception:
            return None

    def _is_backend_ready(self) -> bool:
        try:
            backend_dir = os.path.abspath("backend")
            venv_dir = os.path.join(backend_dir, "venv")
            venv_python = os.path.join(venv_dir, "Scripts", "python.exe") if IS_WIN else os.path.join(venv_dir, "bin", "python")
            if not (os.path.isdir(venv_dir) and os.path.isfile(venv_python)):
                return False
            cfg_path = os.path.join(venv_dir, "pyvenv.cfg")
            if not os.path.isfile(cfg_path):
                return False
            with open(cfg_path, "r", encoding="utf-8") as fh:
                cfg_content = fh.read()
            norm_venv_dir = os.path.normpath(venv_dir).lower()
            if norm_venv_dir not in os.path.normpath(cfg_content).lower() and "uv =" not in cfg_content:
                return False
            req_file = os.path.join(backend_dir, "requirements.txt")
            if not os.path.isfile(req_file):
                return False
            with open(req_file, "rb") as fh:
                current_hash = hashlib.sha256(fh.read()).hexdigest()
            return BootstrapSentinel(os.path.join(venv_dir, ".requirements.hash")).matches(current_hash)
        except Exception:
            return False

    def _is_fonts_ready(self) -> bool:
        if self.force_fonts:
            return False
        try:
            remotion_font_dir = "shared/remotion/src/assets/fonts"
            if not os.path.isdir(remotion_font_dir):
                return False
            woff2_count = sum(
                len([f for f in files if f.endswith(".woff2") and not f.endswith("-italic.woff2")])
                for _, _, files in os.walk(remotion_font_dir)
            )
            return (
                woff2_count >= 10
                and os.path.isfile("shared/remotion/src/ui-fonts.css")
                and os.path.isfile("shared/remotion/src/editor-fonts.css")
            )
        except Exception:
            return False

    def _is_node_project_ready(self, directory: str) -> bool:
        try:
            node_modules = os.path.join(directory, "node_modules")
            if not os.path.isdir(node_modules):
                return False
            current_hash = self._compute_node_deps_hash(directory)
            stored_hash = BootstrapSentinel(os.path.join(node_modules, ".deps.hash")).read()
            return not (bool(current_hash) and current_hash != stored_hash)
        except Exception:
            return False

    def _is_frontend_ready(self) -> bool:
        try:
            frontend_dir = os.path.abspath("frontend")
            if self.dev:
                return self._is_node_project_ready(frontend_dir)
            if self.force_build:
                return False
            index_file = os.path.join(frontend_dir, ".output", "public", "index.html")
            if not os.path.isfile(index_file):
                return False
            current_hash = self._compute_frontend_hash(frontend_dir)
            return BootstrapSentinel(os.path.join(frontend_dir, ".output", ".build.hash")).matches(current_hash)
        except Exception:
            return False

    def _is_exporter_ready(self) -> bool:
        try:
            remotion_dir = os.path.abspath("shared/remotion")
            if not self._is_node_project_ready(remotion_dir):
                return False
            sentinel = BootstrapSentinel(
                os.path.join(remotion_dir, "node_modules", ".remotion", ".browser.hash")
            )
            current_hash = self._compute_remotion_browser_hash(remotion_dir)
            return self._has_remotion_browser_binary(remotion_dir) and sentinel.matches(current_hash)
        except Exception:
            return False

    def _inspect_bootstrap_plan(self) -> tuple[str, list[StageSpec]]:
        backend_ready = self._is_backend_ready()
        stages: list[StageSpec] = [
            StageSpec("requirements", "Checking system requirements", weight=5),
            StageSpec("backend", "Setting up AI & video engine", weight=25, cached=backend_ready),
        ]
        bootstrap_states = [backend_ready]
        frontend_ready = True
        if self.target in ("all", "frontend"):
            fonts_ready = self._is_fonts_ready()
            frontend_ready = self._is_frontend_ready()
            stages.append(StageSpec("fonts", "Downloading studio fonts", weight=15, cached=fonts_ready))
            stages.append(StageSpec("frontend", "Preparing studio interface", weight=30, cached=frontend_ready))
            bootstrap_states.extend([fonts_ready, frontend_ready])
        if self.target in ("all", "backend"):
            exporter_ready = self._is_exporter_ready()
            stages.append(StageSpec("exporter", "Preparing video exporter", weight=20, cached=exporter_ready))
            bootstrap_states.append(exporter_ready)
        stages.append(StageSpec("startup", "Starting Yonru Clip", weight=5))

        needed = sum(1 for ready in bootstrap_states if not ready)
        if needed == 0:
            subtitle = "Starting up"
        elif needed == len(bootstrap_states) or (not backend_ready and not frontend_ready):
            subtitle = "First-time setup"
        else:
            subtitle = "Updating workspace"
        return subtitle, stages

    def _bootstrap_fonts(self):
        remotion_font_dir = "shared/remotion/src/assets/fonts"
        legacy_frontend_font_dir = "frontend/app/assets/fonts"
        ui_css_path = "shared/remotion/src/ui-fonts.css"
        editor_css_path = "shared/remotion/src/editor-fonts.css"

        if self.force_fonts:
            self._emit_log("Force-redownload flag detected. Deleting existing offline fonts...", source="FONTS")
            for path in [remotion_font_dir, legacy_frontend_font_dir]:
                if os.path.exists(path):
                    try:
                        shutil.rmtree(path)
                        self._emit_log(f"Cleaned {path} directory.", source="FONTS")
                    except Exception as e:
                        self._emit_log(f"Failed to clean {path} directory: {e}", source="FONTS", is_error=True)

        has_canonical_fonts = False
        if os.path.exists(remotion_font_dir) and not self.force_fonts:
            pruned_italics = self._prune_unused_italic_fonts(remotion_font_dir)
            if pruned_italics > 0:
                self._emit_log(f"Removed {pruned_italics} unused italic font file(s) from {remotion_font_dir}.", source="FONTS")
            woff2_count = sum(
                len([f for f in files if f.endswith(".woff2")])
                for _, _, files in os.walk(remotion_font_dir)
            )
            has_canonical_fonts = (
                woff2_count >= 10
                and os.path.isfile(ui_css_path)
                and os.path.isfile(editor_css_path)
            )

        if not has_canonical_fonts:
            self._emit_log("Canonical offline fonts or split CSS missing. Downloading automatically...", source="FONTS")
            total_fonts = self._count_manifest_fonts()
            seen_fonts = [0]

            def _on_font_line(line: str) -> None:
                if not self._use_clean_display() or self._display is None:
                    return
                sub, detail, updated_seen = parse_font_progress(
                    line, total_fonts=total_fonts, seen_count=seen_fonts[0]
                )
                seen_fonts[0] = updated_seen
                if sub is not None or detail is not None:
                    self._display.update_stage("fonts", sub_progress=sub, detail=detail)

            self._run_command(
                [self.venv_python, "download_fonts.py"],
                check=True,
                source="FONTS",
                on_line=_on_font_line,
            )

    _BUN_LOCK_FILENAMES = ("bun.lock", "bun.lockb")

    _NODE_DEP_MANIFEST_KEYS = (
        "dependencies",
        "devDependencies",
        "optionalDependencies",
        "peerDependencies",
        "peerDependenciesMeta",
        "bundledDependencies",
        "bundleDependencies",
        "overrides",
        "resolutions",
        "workspaces",
        "trustedDependencies",
        "patchedDependencies",
        "catalog",
        "catalogs",
    )

    @classmethod
    def _read_node_dep_manifest_bytes(cls, fpath: str) -> bytes:
        """Extract canonical dependency fields from package.json, falling back to raw bytes."""
        try:
            with open(fpath, "rb") as f:
                raw = f.read()
        except OSError:
            return b""
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return raw
        if not isinstance(parsed, dict):
            return raw
        deps_only = {k: parsed[k] for k in cls._NODE_DEP_MANIFEST_KEYS if k in parsed}
        return json.dumps(deps_only, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")

    @classmethod
    def _compute_node_deps_hash(cls, directory: str) -> str:
        """Compute deterministic SHA-256 hash of dependency specs and package-lock.json."""
        hasher = hashlib.sha256()
        hasher.update(b"node-deps-v2\0")
        found = False
        for fname in ("package.json", "package-lock.json"):
            fpath = os.path.join(directory, fname)
            if not os.path.isfile(fpath):
                continue
            found = True
            hasher.update(fname.encode("utf-8"))
            if fname == "package.json":
                hasher.update(cls._read_node_dep_manifest_bytes(fpath))
                continue
            try:
                with open(fpath, "rb") as f:
                    hasher.update(f.read())
            except OSError:
                pass
        return hasher.hexdigest() if found else ""

    @staticmethod
    def _clear_vite_caches(node_modules: str) -> None:
        """Delete Vite pre-bundle caches so Vite rebuilds deps and rotates browserHash."""
        for cache_dir in (
            os.path.join(node_modules, ".cache", "vite"),
            os.path.join(node_modules, ".vite"),
        ):
            if os.path.isdir(cache_dir):
                shutil.rmtree(cache_dir, ignore_errors=True)

    @classmethod
    @contextmanager
    def _aligned_bun_lock_migration(cls, directory: str):
        """Remove stale bun locks before bun install when package-lock.json exists, restoring on failure."""
        if not os.path.isfile(os.path.join(directory, "package-lock.json")):
            yield
            return

        # Bun ignores package-lock.json whenever bun.lock already sits on disk, so
        # clear stale bun locks beforehand to force fresh migration from package-lock.json.
        stashed: dict[str, bytes] = {}
        for lock_name in cls._BUN_LOCK_FILENAMES:
            lock_path = os.path.join(directory, lock_name)
            if not os.path.isfile(lock_path):
                continue
            try:
                with open(lock_path, "rb") as f:
                    stashed[lock_path] = f.read()
            except OSError:
                pass
            _remove_file_if_exists(lock_path)

        try:
            yield
        except Exception:
            for lock_path, content in stashed.items():
                try:
                    with open(lock_path, "wb") as f:
                        f.write(content)
                except OSError:
                    pass
            raise

    @classmethod
    def _reconcile_node_package_caches(
        cls,
        directory: str,
        node_modules: str,
        *,
        installed_with_bun: bool | None = None,
    ) -> None:
        """Keep one active internal lockfile and clear stale Vite caches after package updates.

        `npm run dev` sets `npm_config_user_agent=npm/...`, which makes Vite read
        `node_modules/.package-lock.json` before `bun.lock`. Removing the older
        lockfile and Vite cache forces Vite to recompute `browserHash` so browsers
        do not pair fresh `.vue` files with old immutable-cached JS chunks.
        """
        npm_hidden_lock = os.path.join(node_modules, ".package-lock.json")
        bun_locks = [
            path
            for path in (os.path.join(directory, name) for name in cls._BUN_LOCK_FILENAMES)
            if os.path.isfile(path)
        ]

        if installed_with_bun is True:
            _remove_file_if_exists(npm_hidden_lock)
            cls._clear_vite_caches(node_modules)
            return

        if installed_with_bun is False:
            for bun_lock in bun_locks:
                _remove_file_if_exists(bun_lock)
            cls._clear_vite_caches(node_modules)
            return

        has_npm_lock = os.path.isfile(npm_hidden_lock)
        if has_npm_lock and bun_locks:
            npm_mtime = os.path.getmtime(npm_hidden_lock)
            bun_mtime = max(os.path.getmtime(p) for p in bun_locks)
            if bun_mtime >= npm_mtime:
                _remove_file_if_exists(npm_hidden_lock)
            else:
                for bun_lock in bun_locks:
                    _remove_file_if_exists(bun_lock)
            cls._clear_vite_caches(node_modules)
            return

        vite_metadata = os.path.join(
            node_modules, ".cache", "vite", "client", "deps", "_metadata.json"
        )
        if os.path.isfile(vite_metadata):
            active_locks = ([npm_hidden_lock] if has_npm_lock else []) + bun_locks
            if active_locks and max(os.path.getmtime(p) for p in active_locks) > os.path.getmtime(vite_metadata):
                cls._clear_vite_caches(node_modules)

    def _bootstrap_node_project(self, directory, name):
        node_modules = os.path.join(directory, "node_modules")
        sentinel = BootstrapSentinel(os.path.join(node_modules, ".deps.hash"))
        current_hash = self._compute_node_deps_hash(directory)

        stored_hash = sentinel.read() if os.path.exists(node_modules) else ""

        need_install = (not os.path.exists(node_modules)) or (
            bool(current_hash) and current_hash != stored_hash
        )
        if not need_install:
            self._reconcile_node_package_caches(directory, node_modules)
            return

        bun_bin = self._find_bun()
        installed_with_bun = False
        source = "EXPORTER" if "remotion" in name.lower() else "FRONTEND"
        if bun_bin:
            self._emit_log(f"Bun detected! Rapid-installing packages for {name} via bun...", source=source)
            # Skip lifecycle scripts under Bun: Bun ignores "gypfile": false on
            # better-sqlite3 and runs a synthetic node-gyp rebuild even though
            # prebuilt binaries are bundled, and Nuxt/Husky scripts belong on Node.js.
            try:
                with self._aligned_bun_lock_migration(directory):
                    self._run_command(
                        [bun_bin, "install", "--ignore-scripts"],
                        cwd=directory,
                        shell=IS_WIN,
                        check=True,
                        source=source,
                    )
                installed_with_bun = True
            except (subprocess.CalledProcessError, OSError) as exc:
                self._emit_log(
                    f"Bun install failed for {name} ({exc}); falling back to npm install...",
                    source=source,
                )

        if not installed_with_bun:
            if not bun_bin:
                self._emit_log(
                    f"Installing packages for {name} via npm (tip: install Bun for 10x faster installs)...",
                    source=source,
                )
            self._run_command(["npm", "install"], cwd=directory, shell=IS_WIN, check=True, source=source)

        self._reconcile_node_package_caches(
            directory, node_modules, installed_with_bun=installed_with_bun
        )

        if os.path.isdir(node_modules):
            sentinel.write(current_hash, label=f"Node dependency hash sentinel for {name}")

    _REMOTION_BROWSER_BINARIES_WIN = ("chrome-headless-shell.exe",)
    _REMOTION_BROWSER_BINARIES_POSIX = ("chrome-headless-shell", "headless_shell")

    @classmethod
    def _has_remotion_browser_binary(cls, remotion_dir: str) -> bool:
        browser_root = os.path.join(remotion_dir, "node_modules", ".remotion", "chrome-headless-shell")
        if not os.path.isdir(browser_root):
            return False
        expected_names = cls._REMOTION_BROWSER_BINARIES_WIN if IS_WIN else cls._REMOTION_BROWSER_BINARIES_POSIX
        for root, _, files in os.walk(browser_root):
            for fname in files:
                if fname not in expected_names:
                    continue
                full_path = os.path.join(root, fname)
                try:
                    if os.path.isfile(full_path) and os.path.getsize(full_path) > 0:
                        return True
                except OSError:
                    pass
        return False

    @classmethod
    def _read_remotion_renderer_version(cls, remotion_dir: str) -> str:
        pkg_path = os.path.join(remotion_dir, "node_modules", "@remotion", "renderer", "package.json")
        if os.path.isfile(pkg_path):
            try:
                with open(pkg_path, "r", encoding="utf-8") as f:
                    parsed = json.load(f)
                version = parsed.get("version") if isinstance(parsed, dict) else None
                if isinstance(version, str) and version.strip():
                    return version.strip()
            except Exception:
                pass
        return cls._compute_node_deps_hash(remotion_dir)

    @classmethod
    def _compute_remotion_browser_hash(cls, remotion_dir: str) -> str:
        renderer_key = cls._read_remotion_renderer_version(remotion_dir)
        version_file = os.path.join(
            remotion_dir, "node_modules", ".remotion", "chrome-headless-shell", "VERSION"
        )
        installed_version = ""
        if os.path.isfile(version_file):
            try:
                with open(version_file, "r", encoding="utf-8") as f:
                    installed_version = f.read().strip()
            except Exception:
                pass

        hasher = hashlib.sha256()
        hasher.update(b"remotion-browser-v1\0")
        hasher.update(f"{sys.platform}:{platform.machine()}\0".encode("utf-8"))
        hasher.update(renderer_key.encode("utf-8"))
        hasher.update(b"\0")
        hasher.update(installed_version.encode("utf-8"))
        return hasher.hexdigest()

    def _setup_remotion_browser(self) -> bool:
        remotion_dir = os.path.abspath("shared/remotion")
        sentinel = BootstrapSentinel(
            os.path.join(remotion_dir, "node_modules", ".remotion", ".browser.hash")
        )
        current_hash = self._compute_remotion_browser_hash(remotion_dir)
        if self._has_remotion_browser_binary(remotion_dir) and sentinel.matches(current_hash):
            self._emit_log("Remotion browser cache is up to date.", source="EXPORTER")
            return True

        self._emit_log("Verifying Remotion browser configuration (Chrome Headless Shell)...", source="EXPORTER")
        bin_name = "remotion.cmd" if IS_WIN else "remotion"
        local_bin = os.path.join(remotion_dir, "node_modules", ".bin", bin_name)

        if os.path.isfile(local_bin):
            cmd = [local_bin, "browser", "ensure"]
        else:
            npx_bin = "npx.cmd" if IS_WIN else "npx"
            cmd = [npx_bin, "--package=@remotion/cli", "remotion", "browser", "ensure"]

        if self._use_clean_display() and self._display is not None:
            self._display.update_stage("exporter", sub_progress=0.45, detail="Preparing exporter engine...")

        def _on_remotion_line(line: str) -> None:
            if not self._use_clean_display() or self._display is None:
                return
            sub, detail = parse_remotion_progress(line)
            if sub is not None or detail is not None:
                scaled = (0.45 + 0.50 * sub) if sub is not None else None
                self._display.update_stage("exporter", sub_progress=scaled, detail=detail)

        try:
            self._run_command(
                cmd,
                cwd=remotion_dir,
                shell=IS_WIN,
                check=True,
                source="EXPORTER",
                on_line=_on_remotion_line,
            )
            post_hash = self._compute_remotion_browser_hash(remotion_dir)
            sentinel.write(post_hash, create_parent=True, label="Remotion browser hash sentinel")
            self._emit_log("Remotion browser check complete.", source="EXPORTER")
            self._exporter_browser_failed = False
            return True
        except Exception as e:
            self._exporter_browser_failed = True
            self._add_warning(
                LauncherWarning(
                    code="exporter_browser_missing",
                    title="Video exporter browser didn't finish downloading",
                    detail="No reinstall needed - restart Yonru Clip to retry this step automatically (it will also retry when you export).",
                    action="Check your internet connection and restart Yonru Clip when ready.",
                )
            )
            self._emit_log(
                f"\033[33m[WARNING] Remotion browser verification failed: {e}. Proceeding...\033[0m",
                source="EXPORTER",
            )
            return False

    def _compute_frontend_hash(self, frontend_dir: str) -> str:
        """
        Computes a deterministic hash of frontend source files, configurations,
        and dependencies to trigger smart production builds only when changes occur.
        """
        hasher = hashlib.sha256()

        # 1. Configuration & Dependency files
        for fname in ["package.json", "package-lock.json", "nuxt.config.ts"]:
            fpath = os.path.join(frontend_dir, fname)
            if os.path.isfile(fpath):
                hasher.update(fname.encode("utf-8"))
                try:
                    with open(fpath, "rb") as f:
                        hasher.update(f.read())
                except Exception:
                    pass

        # 2. Source directories: app/ and public/
        for subdir in ["app", "public"]:
            dir_path = os.path.join(frontend_dir, subdir)
            if os.path.isdir(dir_path):
                file_entries = []
                for root, _, files in os.walk(dir_path):
                    for file in files:
                        full_p = os.path.join(root, file)
                        rel_p = os.path.relpath(full_p, frontend_dir)
                        try:
                            st = os.stat(full_p)
                            file_entries.append((rel_p, st.st_size, st.st_mtime))
                        except Exception:
                            pass
                file_entries.sort()
                for rel_p, size, mtime in file_entries:
                    hasher.update(f"{rel_p}:{size}:{mtime}".encode("utf-8"))

        # 3. Canonical shared font stylesheets & manifest (imported via @yonru/remotion)
        repo_root = os.path.dirname(os.path.abspath(frontend_dir))
        for rel_shared in (
            "shared/fonts_manifest.json",
            "shared/remotion/src/ui-fonts.css",
            "shared/remotion/src/editor-fonts.css",
            "shared/remotion/src/fonts.css",
        ):
            shared_path = os.path.join(repo_root, rel_shared)
            if os.path.isfile(shared_path):
                hasher.update(rel_shared.encode("utf-8"))
                try:
                    with open(shared_path, "rb") as f:
                        hasher.update(f.read())
                except Exception:
                    pass

        return hasher.hexdigest()

    def _ensure_frontend_build(self):
        """
        Ensures the production SPA bundle exists in frontend/.output/public.
        Rebuilds if .output/public is missing, hash sentinel differs, or force_build is True.
        """
        self._frontend_did_work = False
        frontend_dir = os.path.abspath("frontend")
        output_dir = os.path.join(frontend_dir, ".output", "public")
        index_file = os.path.join(output_dir, "index.html")
        sentinel = BootstrapSentinel(os.path.join(frontend_dir, ".output", ".build.hash"))

        current_hash = self._compute_frontend_hash(frontend_dir)

        build_needed = (
            self.force_build
            or (not os.path.exists(index_file))
            or (not sentinel.matches(current_hash))
        )

        if build_needed:
            self._frontend_did_work = True
            self._emit_log("Frontend production bundle missing or changes detected. Building frontend...", source="FRONTEND")
            if self._use_clean_display() and self._display is not None:
                self._display.mark_stage_running("frontend", "Installing interface packages...")
                self._display.update_stage("frontend", sub_progress=0.05, detail="Installing interface packages...")
            self._bootstrap_node_project(frontend_dir, "Frontend")
            cmd = ["npm", "run", "generate"]
            self._emit_log("Executing 'npm run generate' under Node.js LTS...", source="FRONTEND")
            if self._use_clean_display() and self._display is not None:
                self._display.update_stage("frontend", sub_progress=0.45, detail="Building studio interface...")
            self._run_command(cmd, cwd=frontend_dir, shell=IS_WIN, check=True, source="FRONTEND")

            sentinel.write(current_hash, create_parent=True, label="frontend build hash sentinel")

            self._emit_log("\033[32mFrontend production bundle generated successfully.\033[0m", source="FRONTEND")
        else:
            self._emit_log("Frontend production bundle is up to date (<1s instant start).", source="FRONTEND")

    def _restore_prompt_backup(self, backup_path: str, prompt_path: str, *, remove_backup: bool = False) -> None:
        if not os.path.isfile(backup_path):
            return
        os.makedirs(os.path.dirname(prompt_path), exist_ok=True)
        shutil.copy2(backup_path, prompt_path)
        if remove_backup:
            _remove_file_if_exists(backup_path)

    def _refresh_dependencies_and_frontend_build(self, *, set_step) -> None:
        """Refresh Python/font/Node dependencies and rebuild production frontend SPA."""
        set_step("installing_dependencies", "Updating backend and frontend dependencies...")
        self.venv_python = self._bootstrap_backend()
        if self.target in ["all", "frontend"]:
            self._bootstrap_fonts()
        if self.target in ["all", "backend"]:
            self._bootstrap_node_project("shared/remotion", "Shared Remotion")
        if self.dev and self.target in ["all", "frontend"]:
            self._bootstrap_node_project("frontend", "Frontend")

        if not self.dev and self.target in ["all", "frontend"]:
            set_step("building_frontend", "Building production web interface...")
            self._ensure_frontend_build()

    def _execute_git_self_update(
        self,
        *,
        root: str,
        prev_cwd: str,
        request_path: str,
        target_tag: str,
        initial_commit: str,
        run_git,
        publish_status,
    ) -> None:
        prompt_path = os.path.join(root, "backend", "prompts", "prompt.json")
        prompt_backup_path = os.path.join(self.ipc_dir, "prompt.json.backup")
        active_step = "backing_up_prompts"

        def set_step(step_id: str, message: str) -> None:
            nonlocal active_step
            active_step = step_id
            publish_status(state="updating", step=step_id, message=message)

        try:
            # Step 1: Backup prompt.json and reset tracked copy (if any) so fast-forward merge never conflicts
            if os.path.isfile(prompt_path):
                shutil.copy2(prompt_path, prompt_backup_path)
                tracked = run_git(["ls-files", "--error-unmatch", "backend/prompts/prompt.json"], check=False)
                if tracked.returncode == 0:
                    run_git(["checkout", "--", "backend/prompts/prompt.json"])

            # Step 2: Fetch release tags
            set_step("fetching_tags", f"Fetching release tag {target_tag} from origin...")
            run_git(["fetch", "origin", "--tags"])

            # Step 3: Fast-forward current branch to exact release tag and restore user prompts
            set_step("merging_tag", f"Updating repository to {target_tag}...")
            run_git(["merge", "--ff-only", f"refs/tags/{target_tag}"])
            self._restore_prompt_backup(prompt_backup_path, prompt_path)

            if root != prev_cwd:
                os.chdir(root)

            # Step 4-5: Dependencies + production frontend build
            self._refresh_dependencies_and_frontend_build(set_step=set_step)

            # Step 6: Handoff back to fresh launcher process with --no-browser
            active_step = "restarting"
            _remove_file_if_exists(prompt_backup_path)
            _remove_file_if_exists(request_path)
            publish_status(
                state="restarting",
                step=active_step,
                message=f"Update to {target_tag} complete. Restarting Yonru...",
            )
        except Exception as exc:
            err_msg = _format_update_error(exc)
            self._emit_log(f"Self-update to {target_tag} failed during '{active_step}': {err_msg}", source="UPDATE", is_error=True)
            self._emit_log(f"Rolling back repository to {initial_commit[:8]}...", source="UPDATE")
            run_git(["merge", "--abort"], check=False)
            run_git(["reset", "--hard", initial_commit], check=False)
            self._restore_prompt_backup(prompt_backup_path, prompt_path, remove_backup=True)
            _remove_file_if_exists(request_path)
            publish_status(
                state="failed",
                step=active_step,
                message=f"Update to {target_tag} failed and was rolled back.",
                rolled_back=True,
                error=err_msg,
                failed_step=active_step,
            )

    def _execute_archive_self_update(
        self,
        *,
        root: str,
        prev_cwd: str,
        request_path: str,
        update_id: str,
        target_version: str,
        target_tag: str,
        archive_url: str | None,
        publish_status,
        archive_downloader=None,
    ) -> None:
        safe_id = re.sub(r"[^A-Za-z0-9_.-]+", "_", update_id) or "update"
        staging_dir = os.path.join(self.ipc_dir, f"staging_{safe_id}")
        backup_dir = os.path.join(self.ipc_dir, f"backup_{safe_id}")
        manifest_path = os.path.join(self.ipc_dir, "archive_manifest.json")
        manifest_backup_path = os.path.join(backup_dir, "archive_manifest.json")
        active_step = "downloading_archive"

        created_files: list[str] = []
        backed_up_files: list[str] = []
        had_prior_manifest = False
        applied_started = False
        preserve_backup = False

        def set_step(step_id: str, message: str) -> None:
            nonlocal active_step
            active_step = step_id
            publish_status(state="updating", step=step_id, message=message)

        try:
            if os.path.exists(os.path.join(root, ".git")):
                raise RuntimeError("Workspace contains a .git directory; refusing archive self-update.")

            norm_version, canonical_tag = _normalize_archive_semver(target_version or target_tag)
            validated_url = _validate_archive_url(archive_url, canonical_tag)
            zip_path = os.path.join(staging_dir, f"yonru-{canonical_tag}.zip")

            # Step 1: Download & verify release archive
            set_step("downloading_archive", f"Downloading release archive {canonical_tag}...")
            os.makedirs(staging_dir, exist_ok=True)
            if archive_downloader is not None:
                archive_downloader(validated_url, zip_path)
            else:
                _download_release_archive(
                    validated_url,
                    zip_path,
                    venv_python=_find_workspace_venv_python(root, self.venv_python),
                )
            new_files = _extract_and_validate_archive(zip_path, staging_dir, norm_version)

            # Step 2: Snapshot only overwritten/removed app files before mutating workspace
            set_step("backing_up_files", "Creating rollback snapshot...")
            stale_files = _compute_stale_archive_files(root, set(new_files), manifest_path)
            files_to_overwrite = [
                rel
                for rel in new_files
                if os.path.exists(_safe_resolve_under(root, rel))
            ]
            snapshot_targets = sorted(set(files_to_overwrite + stale_files))

            os.makedirs(backup_dir, exist_ok=True)
            if os.path.isfile(manifest_path):
                shutil.copy2(manifest_path, manifest_backup_path)
                had_prior_manifest = True

            backup_files_root = os.path.join(backup_dir, "files")
            for rel in snapshot_targets:
                src = _safe_resolve_under(root, rel)
                if not os.path.isfile(src):
                    continue
                bak_dst = _safe_resolve_under(backup_files_root, rel)
                os.makedirs(os.path.dirname(bak_dst), exist_ok=True)
                shutil.copy2(src, bak_dst)
                backed_up_files.append(rel)

            # Step 3: Apply archive files, prune stale files, and update managed manifest
            set_step("applying_archive", f"Applying release files for {canonical_tag}...")
            applied_started = True
            staging_files_root = os.path.join(staging_dir, "files")
            backed_up_set = set(backed_up_files)

            for rel in new_files:
                src = _safe_resolve_under(staging_files_root, rel)
                dst = _safe_resolve_under(root, rel)
                if rel not in backed_up_set and not os.path.exists(dst):
                    created_files.append(rel)
                _replace_file_with_retry(src, dst)

            for rel in stale_files:
                stale_target = _safe_resolve_under(root, rel)
                _remove_file_with_retry(stale_target)
                _prune_empty_parents(os.path.dirname(stale_target), root)

            _atomic_write_json(
                manifest_path,
                {
                    "version": norm_version,
                    "updatedAt": _utc_now_iso(),
                    "files": new_files,
                },
            )

            if root != prev_cwd:
                os.chdir(root)

            # Step 4-5: Dependencies + production frontend build
            self._refresh_dependencies_and_frontend_build(set_step=set_step)

            # Step 6: Handoff back to fresh launcher process with --no-browser
            active_step = "restarting"
            _remove_file_if_exists(request_path)
            publish_status(
                state="restarting",
                step=active_step,
                message=f"Update to {canonical_tag} complete. Restarting Yonru...",
            )
        except Exception as exc:
            err_msg = _format_update_error(exc)
            self._emit_log(f"Archive self-update to {target_tag} failed during '{active_step}': {err_msg}", source="UPDATE", is_error=True)
            rollback_ok = False
            preserve_backup = False
            if applied_started:
                self._emit_log("Rolling back modified archive files from snapshot...", source="UPDATE")
                backup_files_root = os.path.join(backup_dir, "files")
                try:
                    for rel in created_files:
                        created_target = _safe_resolve_under(root, rel)
                        _remove_file_with_retry(created_target)
                        _prune_empty_parents(os.path.dirname(created_target), root)
                    for rel in backed_up_files:
                        bak_src = _safe_resolve_under(backup_files_root, rel)
                        if os.path.isfile(bak_src):
                            _replace_file_with_retry(bak_src, _safe_resolve_under(root, rel))
                    if had_prior_manifest and os.path.isfile(manifest_backup_path):
                        _replace_file_with_retry(manifest_backup_path, manifest_path)
                    else:
                        _remove_file_with_retry(manifest_path)
                    rollback_ok = True
                except Exception as rb_exc:
                    rb_msg = _format_update_error(rb_exc)
                    self._emit_log(f"Rollback encountered an error; backup preserved at '{backup_dir}': {rb_msg}", source="UPDATE", is_error=True)
                    err_msg = f"{err_msg} | Rollback failed (backup preserved in self_update folder): {rb_msg}"
                    preserve_backup = True
                    rollback_ok = False

            _remove_file_if_exists(request_path)
            if rollback_ok:
                fail_message = f"Update to {target_tag} failed and was rolled back."
            elif applied_started:
                fail_message = f"Update to {target_tag} failed during rollback. Backup snapshot preserved."
            else:
                fail_message = f"Update to {target_tag} failed before applying files."
            publish_status(
                state="failed",
                step=active_step,
                message=fail_message,
                rolled_back=rollback_ok,
                error=err_msg,
                failed_step=active_step,
            )
        finally:
            shutil.rmtree(staging_dir, ignore_errors=True)
            if not preserve_backup:
                shutil.rmtree(backup_dir, ignore_errors=True)

    def _execute_self_update(
        self,
        update_req: dict,
        repo_root: str | None = None,
        start_status_server: bool = True,
        reexec_fn=None,
        archive_downloader=None,
    ) -> None:
        """Execute supervised Git or Release Archive self-update with status HTTP, rollback, and re-exec."""
        root = os.path.abspath(repo_root or os.path.dirname(os.path.abspath(__file__)))
        os.makedirs(self.ipc_dir, exist_ok=True)
        request_path = os.path.join(self.ipc_dir, "request.json")
        status_path = os.path.join(self.ipc_dir, "status.json")

        def run_git(args: list[str], *, check: bool = True) -> subprocess.CompletedProcess[str]:
            res = subprocess.run(
                ["git", *args],
                cwd=root,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            if check and res.returncode != 0:
                detail = (res.stderr or res.stdout or f"git {' '.join(args)} exited with {res.returncode}").strip()
                raise RuntimeError(detail)
            return res

        update_id = str(update_req.get("updateId") or "")
        install_mode = str(update_req.get("installMode") or "git").strip().lower()
        if install_mode not in ("git", "archive"):
            install_mode = "git"
        archive_url = update_req.get("archiveUrl")
        target_version = str(update_req.get("targetVersion") or "")
        target_tag = str(update_req.get("targetTag") or f"v{target_version}")
        current_version = str(update_req.get("currentVersion") or "")
        initial_commit = str(update_req.get("initialCommit") or "").strip()
        if install_mode == "git" and not initial_commit:
            initial_commit = run_git(["rev-parse", "HEAD"]).stdout.strip()

        status_lock = threading.Lock()
        current_status: dict = {}
        display_started = False

        def get_live_status() -> dict:
            with status_lock:
                return dict(current_status)

        def publish_status(
            *,
            state: str,
            step: str,
            message: str,
            rolled_back: bool = False,
            error: str | None = None,
            failed_step: str | None = None,
        ) -> None:
            nonlocal display_started
            payload = {
                "updateId": update_id,
                "state": state,
                "step": step,
                "message": message,
                "currentVersion": current_version,
                "targetVersion": target_version,
                "targetTag": target_tag,
                "mode": "dev" if self.dev else "production",
                "installMode": install_mode,
                "archiveUrl": archive_url,
                "initialCommit": initial_commit,
                "rolledBack": rolled_back,
                "error": error,
                "updatedAt": _utc_now_iso(),
                "steps": _build_update_steps(
                    target_tag,
                    self.dev,
                    active_step=step,
                    failed_step=failed_step,
                    install_mode=install_mode,
                ),
            }
            with status_lock:
                current_status.clear()
                current_status.update(payload)
            _atomic_write_json(status_path, payload)
            if self._use_clean_display() and self._display is not None:
                if not display_started:
                    display_started = True
                    self._display.start_self_update(
                        target_tag=target_tag,
                        steps=payload["steps"],
                        version=current_version,
                    )
                self._display.sync_self_update_steps(payload["steps"], message=message)
                if state == "failed":
                    err_lines = extract_meaningful_error_lines(error.splitlines() if error else (), max_lines=15)
                    self._display.show_failure(
                        FailureReport(
                            heading=message,
                            stage_id=failed_step or step,
                            error_lines=err_lines,
                            log_path=self._log_sink.log_path if self._log_sink is not None else None,
                            show_verbose_hint=True,
                        )
                    )

        status_server: UpdateStatusHttpServer | None = None
        if install_mode == "archive":
            publish_status(
                state="updating",
                step="downloading_archive",
                message=f"Downloading release archive {target_tag}...",
            )
        else:
            publish_status(
                state="updating",
                step="backing_up_prompts",
                message=f"Preserving local prompts before updating to {target_tag}...",
            )

        if start_status_server:
            _wait_port_free(self.port, timeout=5.0)
            for _ in range(3):
                try:
                    status_server = UpdateStatusHttpServer(self.port, get_status=get_live_status)
                    status_server.start()
                    break
                except OSError:
                    status_server = None
                    time.sleep(0.25)

        prev_cwd = os.getcwd()
        try:
            if install_mode == "archive":
                self._execute_archive_self_update(
                    root=root,
                    prev_cwd=prev_cwd,
                    request_path=request_path,
                    update_id=update_id,
                    target_version=target_version,
                    target_tag=target_tag,
                    archive_url=archive_url if isinstance(archive_url, str) else None,
                    publish_status=publish_status,
                    archive_downloader=archive_downloader,
                )
            else:
                self._execute_git_self_update(
                    root=root,
                    prev_cwd=prev_cwd,
                    request_path=request_path,
                    target_tag=target_tag,
                    initial_commit=initial_commit,
                    run_git=run_git,
                    publish_status=publish_status,
                )
        finally:
            if os.getcwd() != prev_cwd and os.path.isdir(prev_cwd):
                os.chdir(prev_cwd)
            if status_server is not None:
                status_server.stop()

        if self._display is not None:
            self._display.close()
        if self._log_sink is not None:
            self._log_sink.close()

        self.instance_store.clear(expected_supervisor_pid=os.getpid())
        exec_fn = reexec_fn or _reexec_self
        exec_fn(self.build_reexec_argv())

    def _recover_interrupted_update_ipc(self, request_path: str) -> None:
        """Clear stale request signals and unlock single-flight state if a prior update crashed."""
        _remove_file_if_exists(request_path)
        status_path = os.path.join(self.ipc_dir, "status.json")
        if not os.path.isfile(status_path):
            return
        try:
            with open(status_path, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            _remove_file_if_exists(status_path)
            return
        if isinstance(data, dict) and data.get("state") in ("pending_restart", "updating"):
            interrupted = {
                **data,
                "state": "failed",
                "rolledBack": False,
                "error": "Previous self-update was interrupted before finishing.",
                "message": "Previous self-update was interrupted before finishing.",
                "updatedAt": _utc_now_iso(),
            }
            _atomic_write_json(status_path, interrupted)

    def _handle_failure(self, exc: Exception, stage_id: str | None) -> None:
        action_lines: list[str] = []
        show_verbose_hint = True
        if isinstance(exc, PortConflictError):
            heading = exc.heading
            action_lines = list(exc.action_lines)
            recent: list[str] = []
            show_verbose_hint = False
        elif isinstance(exc, UnexpectedServiceExitError):
            heading = f"{exc.service_name} stopped unexpectedly (exit code {exc.returncode})"
            recent = exc.recent_lines
        elif isinstance(exc, LauncherCommandError):
            heading = "Setup stopped before finishing"
            recent = exc.recent_lines
        elif isinstance(exc, subprocess.CalledProcessError):
            heading = "Setup stopped before finishing"
            detail = (exc.stderr or exc.stdout or str(exc) or "").strip()
            recent = detail.splitlines() if detail else []
        else:
            heading = "Yonru Clip ran into an unexpected error"
            recent = str(exc).splitlines() if str(exc) else [exc.__class__.__name__]

        error_lines = extract_meaningful_error_lines(recent, max_lines=15)
        log_path = self._log_sink.log_path if self._log_sink is not None else None
        if self._log_sink is not None:
            self._log_sink.write_line("ERROR", f"{heading}: {exc}")

        if self._use_clean_display() and self._display is not None:
            self._display.show_failure(
                FailureReport(
                    heading=heading,
                    stage_id=stage_id,
                    error_lines=error_lines,
                    action_lines=action_lines,
                    log_path=log_path,
                    show_verbose_hint=show_verbose_hint,
                )
            )
        else:
            log_error(heading)
            for line in action_lines:
                log_error(line)
            for line in error_lines:
                log_error(line)
            if log_path:
                log_error(f"Full log: {log_path}")

    def _try_handoff_running_instance(self) -> bool:
        """Open an already-healthy same-workspace Yonru Studio instead of interrupting it."""
        if self.dev or self.target == "backend":
            return False

        stored = self.instance_store.read()
        candidates: list[int] = []
        if not self.port_explicit and isinstance(stored, dict):
            if (
                stored.get("workspaceId") == self.workspace_id
                and stored.get("mode") != "dev"
                and stored.get("target") != "backend"
                and isinstance(stored.get("port"), int)
            ):
                candidates.append(stored["port"])
        if self.port not in candidates:
            candidates.append(self.port)

        for cand_port in candidates:
            stored_same_port = (
                isinstance(stored, dict)
                and stored.get("workspaceId") == self.workspace_id
                and stored.get("port") == cand_port
            )
            if stored_same_port and (
                stored.get("mode") == "dev" or stored.get("target") == "backend"
            ):
                continue

            info = probe_yonru_api(cand_port, timeout=0.5)
            if not _is_yonru_api_info(info):
                continue
            if info.get("mode") == "dev" or info.get("target") == "backend":
                continue

            api_ws = info.get("workspace_id")
            same_ws = (api_ws == self.workspace_id) or (not api_ws and stored_same_port)
            if not same_ws:
                continue

            url = f"http://localhost:{cand_port}"
            _safe_write(sys.stdout, f"Yonru Clip Studio is already running at {url}\n")
            if not self.no_browser:
                opener = self.browser_opener or OSBrowserOpener()
                if isinstance(opener, OSBrowserOpener):
                    opener.open_url(url, quiet=True, wait=True)
                else:
                    opener.open_url(url)
            is_interactive_tty = bool(
                getattr(sys.stdin, "isatty", lambda: False)()
                and getattr(sys.stdout, "isatty", lambda: False)()
            )
            if is_interactive_tty:
                self._tty_pause_fn(2.0)
            return True

        return False

    def _build_sweeper(self) -> PortSweeper:
        if self._injected_sweeper is not None:
            return self._injected_sweeper
        known_pids: set[int] = set()
        stored = self.instance_store.read()
        if isinstance(stored, dict) and stored.get("workspaceId") == self.workspace_id:
            for key in ("backendPid", "frontendPid"):
                val = stored.get(key)
                if isinstance(val, int) and val > 0:
                    known_pids.add(val)
        return OSPortSweeper(workspace_root=self.workspace_root, known_pids=known_pids)

    def _inspect_port_ownership(
        self, sweeper: PortSweeper, port: int, *, probe_api: bool = True
    ) -> tuple[str, dict[str, Any] | None]:
        ownership = sweeper.port_ownership(port)
        if ownership == "free":
            return "free", None
        if not probe_api:
            return ownership, None
        if ownership == "foreign":
            return "foreign", probe_yonru_api(port, timeout=0.5)

        api_info = probe_yonru_api(port, timeout=0.5)
        if _is_yonru_api_info(api_info):
            api_ws = api_info.get("workspace_id")
            if api_ws and api_ws != self.workspace_id:
                return "foreign", api_info
            if not self.dev:
                stored = self.instance_store.read()
                stored_dev_or_backend = (
                    isinstance(stored, dict)
                    and stored.get("workspaceId") == self.workspace_id
                    and stored.get("port") == port
                    and (stored.get("mode") == "dev" or stored.get("target") == "backend")
                )
                if (
                    api_info.get("mode") == "dev"
                    or api_info.get("target") == "backend"
                    or stored_dev_or_backend
                ):
                    return "foreign", api_info

        if ownership == "owned":
            return "owned", api_info
        return "free", None

    def _resolve_launch_ports(self, sweeper: PortSweeper) -> None:
        if self.target in ("all", "backend") or not self.dev:
            state, api_info = self._inspect_port_ownership(sweeper, self.port)
            if state == "owned" and not self.no_sweep:
                sweeper.clean_ports([self.port])
                if isinstance(sweeper, OSPortSweeper):
                    _wait_port_free(self.port, timeout=2.0)
            elif state == "foreign":
                is_other_yonru = bool(
                    isinstance(api_info, dict)
                    and api_info.get("workspace_id")
                    and api_info.get("workspace_id") != self.workspace_id
                )
                is_same_ws_nonprod = bool(
                    _is_yonru_api_info(api_info)
                    and not is_other_yonru
                )
                if is_other_yonru:
                    occupant = "another Yonru Clip workspace"
                elif is_same_ws_nonprod:
                    occupant = "a running Yonru Clip dev/backend session"
                else:
                    occupant = "another application"

                if self.dev or self.port_explicit:
                    hint = (
                        [
                            f"Port {self.port} is currently used by {occupant}.",
                            "--dev mode keeps fixed ports and will not switch automatically.",
                            f"Stop that process or run: python run.py --dev --port <port>",
                        ]
                        if self.dev
                        else [
                            f"Requested port {self.port} is currently used by {occupant}.",
                            "Choose another port with --port <port> or close that application first.",
                        ]
                    )
                    raise PortConflictError(f"Port {self.port} is already in use", hint)

                fallback_port: int | None = None
                for candidate in range(PORT_FALLBACK_START, PORT_FALLBACK_END + 1):
                    cand_state, _ = self._inspect_port_ownership(sweeper, candidate)
                    if cand_state == "free":
                        fallback_port = candidate
                        break

                if fallback_port is None:
                    raise PortConflictError(
                        f"Ports {DEFAULT_PORT} through {PORT_FALLBACK_END} are all busy",
                        [
                            f"All default Yonru Studio ports ({DEFAULT_PORT}-{PORT_FALLBACK_END}) are occupied.",
                            "Close an unused application or choose a custom port: python run.py --port 8780",
                        ],
                    )

                original_port = self.port
                self.port = fallback_port
                self._add_warning(
                    LauncherWarning(
                        code="port_fallback",
                        title=f"Port {original_port} is busy, so Yonru started on port {fallback_port}",
                        detail=f"Port {original_port} is being used by {occupant}, so Yonru left it untouched.",
                        action=f"Studio URL for this session: http://localhost:{fallback_port}",
                    )
                )
                self._emit_log(
                    f"Port {original_port} is busy ({occupant}). Switching to free port {fallback_port}.",
                    source="LAUNCHER",
                )

        if self.dev and self.target in ("all", "frontend"):
            fe_state, _ = self._inspect_port_ownership(sweeper, self.frontend_port, probe_api=False)
            if fe_state == "owned" and not self.no_sweep:
                sweeper.clean_ports([self.frontend_port])
                if isinstance(sweeper, OSPortSweeper):
                    _wait_port_free(self.frontend_port, timeout=2.0)
            elif fe_state == "foreign":
                raise PortConflictError(
                    f"Frontend dev port {self.frontend_port} is already in use",
                    [
                        f"Port {self.frontend_port} is currently used by another application.",
                        "--dev mode keeps fixed ports and will not switch automatically.",
                        f"Stop that process or run: python run.py --dev --frontend-port <port>",
                    ],
                )

    def _build_dev_frontend_cmd(self) -> list[str]:
        """Return direct Node/Nuxt dev command when available, falling back to npm."""
        nuxt_rel = os.path.join("node_modules", "nuxt", "bin", "nuxt.mjs")
        nuxt_abs = os.path.join(self.workspace_root, "frontend", nuxt_rel)
        node_bin = self._resolved_node_bin or self._resolve_runtime_tool("node")
        if node_bin and os.path.isfile(nuxt_abs):
            return [node_bin, nuxt_rel, "dev", "--no-qr"]
        return ["npm", "run", "dev", "--", "--no-qr"]

    def run(self):
        global coordinator, active_display

        if self._try_handoff_running_instance():
            return

        request_path = os.path.join(self.ipc_dir, "request.json")
        self._recover_interrupted_update_ipc(request_path)

        self._log_sink = LauncherLogSink(log_dir=self._log_dir)
        try:
            self._log_sink.open()
        except OSError:
            self._log_sink = None

        if not self.dev and not self.verbose:
            self._display = self._injected_display or TerminalLauncherDisplay(log_sink=self._log_sink)
            active_display = self._display
        else:
            self._display = None
            active_display = None

        current_stage: str | None = None
        update_req = None
        self._in_self_update = False

        try:
            subtitle, stages = self._inspect_bootstrap_plan()
            stage_map = {stage.id: stage for stage in stages}
            if self._use_clean_display() and self._display is not None:
                self._display.start_setup(
                    subtitle=subtitle,
                    stages=stages,
                    version=read_installed_version(),
                )

            # 1. Dependency and Environment Checks
            current_stage = "requirements"
            if self._use_clean_display() and self._display is not None:
                self._display.mark_stage_running("requirements")
            self._check_dependencies()
            if self._use_clean_display() and self._display is not None:
                self._display.mark_stage_done("requirements")

            # 2. Bootstrapping
            current_stage = "backend"
            if self._use_clean_display() and self._display is not None and not stage_map["backend"].cached:
                self._display.mark_stage_running("backend")
            self.venv_python = self._bootstrap_backend()
            if self._use_clean_display() and self._display is not None:
                if not stage_map["backend"].cached or self._backend_did_work:
                    self._display.mark_stage_done("backend")

            if self.target in ["all", "frontend"]:
                current_stage = "fonts"
                if self._use_clean_display() and self._display is not None and not stage_map["fonts"].cached:
                    self._display.mark_stage_running("fonts")
                self._bootstrap_fonts()
                if self._use_clean_display() and self._display is not None and not stage_map["fonts"].cached:
                    self._display.mark_stage_done("fonts")

                current_stage = "frontend"
                if self._use_clean_display() and self._display is not None and not stage_map["frontend"].cached:
                    self._display.mark_stage_running("frontend")
                if self.dev:
                    self._bootstrap_node_project("frontend", "Frontend")
                else:
                    self._ensure_frontend_build()
                if self._use_clean_display() and self._display is not None:
                    if not stage_map["frontend"].cached or self._frontend_did_work:
                        self._display.mark_stage_done("frontend")

            if self.target in ["all", "backend"]:
                current_stage = "exporter"
                if self._use_clean_display() and self._display is not None and not stage_map["exporter"].cached:
                    self._display.mark_stage_running("exporter")
                self._bootstrap_node_project("shared/remotion", "Shared Remotion")
                browser_ok = self._setup_remotion_browser()
                if self._use_clean_display() and self._display is not None:
                    if browser_ok is False:
                        self._display.mark_stage_warning("exporter", "Retry on next launch")
                    elif not stage_map["exporter"].cached:
                        self._display.mark_stage_done("exporter")

            # 3. Port Ownership Verification & Service Command Configuration
            current_stage = "startup"
            if self._use_clean_display() and self._display is not None:
                self._display.mark_stage_running("startup")

            sweeper = self._build_sweeper()
            self._resolve_launch_ports(sweeper)

            backend_cmd = [
                self.venv_python, "-m", "uvicorn", "main:app", 
                "--env-file", ".env", 
                "--host", "0.0.0.0", 
                "--port", str(self.port)
            ]
            if self.dev:
                backend_cmd.extend([
                    "--reload",
                    "--reload-exclude", "temp_assets",
                    "--reload-exclude", "static"
                ])

            backend_env = self._service_env_overrides({
                "PYTHONUNBUFFERED": "1",
                "YONRU_SUPERVISOR_PID": str(os.getpid()),
                "YONRU_UPDATE_IPC_DIR": self.ipc_dir,
                "YONRU_SUPERVISOR_DEV": "1" if self.dev else "0",
                "YONRU_SUPERVISOR_TARGET": self.target,
            })

            # 4. Spawn Active Services
            self.coordinator = ServiceCoordinator(
                self.target, 
                sweeper=sweeper,
                browser_opener=self.browser_opener,
                dev=self.dev, 
                port=self.port, 
                frontend_port=self.frontend_port, 
                no_sweep=self.no_sweep,
                update_request_file=request_path,
                display=self._display,
                log_sink=self._log_sink,
                verbose=self.verbose,
                warnings=self._warnings,
                workspace_root=self.workspace_root,
                instance_store=self.instance_store,
            )
            coordinator = self.coordinator # Maintain global reference for signals and testing
            self.coordinator.clean_ports()
            
            mode_label = "development" if self.dev else "production"
            self._emit_log(f"Starting services in {mode_label} mode (target: '{self.target}')")
            
            try:
                if self.target in ["all", "backend"]:
                    backend_def = ServiceDef(
                        name="Backend",
                        cmd=backend_cmd,
                        cwd="backend",
                        prefix="[BACKEND]",
                        color_code="36",
                        ready_signal="Application startup complete",
                        env=backend_env
                    )
                    self.coordinator.spawn(backend_def)

                if not self.dev and self.target == "frontend":
                    backend_def = ServiceDef(
                        name="Backend",
                        cmd=backend_cmd,
                        cwd="backend",
                        prefix="[SERVER]",
                        color_code="32",
                        ready_signal="Application startup complete",
                        env=backend_env
                    )
                    self.coordinator.spawn(backend_def)
                    
                if self.dev and self.target in ["all", "frontend"]:
                    frontend_def = ServiceDef(
                        name="Frontend",
                        cmd=self._build_dev_frontend_cmd(),
                        cwd="frontend",
                        prefix="[FRONTEND]",
                        color_code="32",
                        ready_signal=["nitro server built", "vite client warmed up", "ready in"],
                        env=self._service_env_overrides({
                            "PORT": str(self.frontend_port),
                            "NUXT_PUBLIC_API_BASE": f"http://localhost:{self.port}"
                        })
                    )
                    self.coordinator.spawn(frontend_def)

                update_req = self.coordinator.run_loop()
                            
            except KeyboardInterrupt:
                if self._use_clean_display() and self._display is not None:
                    self._display.show_shutdown()
                else:
                    log_system("Shutting down...")
            finally:
                self.coordinator.shutdown()

            if isinstance(update_req, dict) and update_req:
                self._in_self_update = True
                self._execute_self_update(update_req)
        except (
            LauncherCommandError,
            subprocess.CalledProcessError,
            UnexpectedServiceExitError,
            RuntimeError,
            OSError,
        ) as exc:
            self._handle_failure(exc, current_stage)
            sys.exit(1)
        finally:
            if not self._in_self_update:
                if self._display is not None:
                    self._display.close()
                if self._log_sink is not None:
                    self._log_sink.close()
                if active_display is self._display:
                    active_display = None


# --- Global Coordinator & Display Instances for Signal Handlers ---
coordinator = None
active_display: LauncherDisplay | None = None


def _handled_signals() -> tuple[signal.Signals, ...]:
    sigs: list[signal.Signals] = [signal.SIGINT, signal.SIGTERM]
    sighup = getattr(signal, "SIGHUP", None)
    if sighup is not None:
        sigs.append(sighup)
    return tuple(sigs)


def _install_signal_handlers() -> None:
    for sig in _handled_signals():
        signal.signal(sig, handle_signal)


def handle_signal(sig, frame):
    for handled_sig in _handled_signals():
        signal.signal(handled_sig, signal.SIG_IGN)
    if active_display is not None:
        try:
            active_display.show_shutdown()
            active_display.restore_terminal()
        except Exception:
            pass
    else:
        log_system("Interruption signal received. Cleaning up services safely (do not force quit)...")
    if coordinator:
        coordinator.shutdown()
    sys.exit(0)


# --- Main Entry Point ---
def main():
    enable_colors()
    
    # Setup Signal Handlers
    _install_signal_handlers()
    
    import argparse
    parser = argparse.ArgumentParser(description="Yonru Services Launcher")
    parser.add_argument(
        "target", 
        nargs="?", 
        default="all", 
        choices=["all", "backend", "frontend", "release"],
        help="Target service to run (all, backend, frontend, release)"
    )
    parser.add_argument(
        "--dev",
        action="store_true",
        help=f"Run in development mode (spawns Vite dev server on port {DEFAULT_FRONTEND_PORT} with HMR and Uvicorn on port {DEFAULT_PORT} with reload)"
    )
    parser.add_argument(
        "--build",
        action="store_true",
        help="Force rebuild frontend production bundle"
    )
    parser.add_argument(
        "--port",
        type=int,
        default=None,
        help=f"Backend/production server port (default: {DEFAULT_PORT})"
    )
    parser.add_argument(
        "--frontend-port",
        type=int,
        default=None,
        help=f"Frontend dev server port in --dev mode (default: {DEFAULT_FRONTEND_PORT})"
    )
    parser.add_argument(
        "--no-sweep",
        action="store_true",
        help="Skip automatic zombie process port sweeping before service boot"
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="Skip opening the browser automatically once services are ready"
    )
    parser.add_argument(
        "--force-fonts", 
        action="store_true", 
        help="Force redownload of offline fonts"
    )
    parser.add_argument(
        "--verbose",
        action="store_true",
        help="Show full live setup and server logs in production mode"
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Perform a dry run of the release process (no files will be modified)"
    )
    args = parser.parse_args()
    
    if args.target == "release":
        cmd = ["node", "scripts/release.js"]
        if args.dry_run:
            cmd.append("--dry-run")
        try:
            res = subprocess.run(cmd)
            sys.exit(res.returncode)
        except Exception as e:
            log_error(f"Failed to execute release script: {e}")
            sys.exit(1)
            
    launcher = BootstrappedLauncher(
        target=args.target, 
        force_fonts=args.force_fonts,
        dev=args.dev,
        force_build=args.build,
        port=DEFAULT_PORT if args.port is None else args.port,
        frontend_port=DEFAULT_FRONTEND_PORT if args.frontend_port is None else args.frontend_port,
        no_sweep=args.no_sweep,
        no_browser=args.no_browser,
        verbose=args.verbose,
        port_explicit=(args.port is not None),
        frontend_port_explicit=(args.frontend_port is not None),
    )
    launcher.run()


if __name__ == "__main__":
    main()
