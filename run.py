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
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import urlparse

# --- Port Configuration Constants ---
DEFAULT_PORT = 8765
DEFAULT_FRONTEND_PORT = 3765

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

def print_dashboard(target, dev: bool = False, port: int = DEFAULT_PORT, frontend_port: int = DEFAULT_FRONTEND_PORT):
    """Prints a beautiful neon-lime green Doom-style Yonru.Clip ASCII logo and target-specific entrypoint links."""
    clear_console()
    
    logo = r"""
__   __                      _____ _ _       
\ \ / /                     /  __ \ (_)      
 \ V /___  _ __  _ __ _   _ | /  \/ |_ _ __  
  \ // _ \| '_ \| '__| | | || |   | | | '_ \ 
  | | (_) | | | | |  | |_| || \__/\ | | |_) |
  \_/\___/|_| |_|_|   \__,_(_)____/_|_| .__/ 
                                      | |    
                                      |_|    """
    print(f"\033[92m{logo}\033[0m")

    print("\033[1;30m ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\033[0m")
    print(" 🚀 \033[1;32mYonru Clip Studio is active and ready!\033[0m")
    if dev:
        print(" \033[93m[DEVELOPMENT MODE]\033[0m \033[90mHot Module Replacement (HMR) & Reload Active:\033[0m\n")
        if target in ["all", "frontend"]:
            print(f"  • \033[1mWeb App (Frontend):\033[0m  \033[1;36mhttp://localhost:{frontend_port}\033[0m  \033[1;33m👈 🌟 access Yonru UI\033[0m")
        if target in ["all", "backend"]:
            print(f"  • \033[1mAPI Server (Backend):\033[0m \033[1;36mhttp://localhost:{port}\033[0m")
    else:
        print(" \033[92m[PRODUCTION MODE]\033[0m \033[90mSingle-server optimized build active:\033[0m\n")
        print(f"  • \033[1mYonru Studio & API:\033[0m   \033[1;36mhttp://localhost:{port}\033[0m  \033[1;33m👈 🌟 access Yonru UI\033[0m")
        
    print("\033[1;30m ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\033[0m")
    print(" \033[90mBackground logs will stream below. Press Ctrl+C to terminate.\033[0m\n")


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
    """Seam for sweeping ports and terminating zombie processes."""
    @abstractmethod
    def clean_ports(self, ports: list[int]) -> None:
        pass


class OSPortSweeper(PortSweeper):
    """Production adapter probing loopback sockets before sweeping busy OS ports."""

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

    @staticmethod
    def _sweep_ports_windows(ports: list[int]) -> None:
        try:
            output = subprocess.check_output("netstat -ano", shell=True).decode(errors="ignore")
        except Exception:
            return

        port_patterns = [(port, re.compile(rf":{port}(?:\s|$)")) for port in ports]
        killed_pids: set[int] = set()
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
            if pid != os.getpid() and pid > 0 and pid not in killed_pids:
                killed_pids.add(pid)
                log_system(f"Terminating zombie process {pid} on port {matched_port}...")
                subprocess.run(["taskkill", "/F", "/PID", str(pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    @staticmethod
    def _sweep_port_posix(port: int) -> None:
        try:
            pids_str = subprocess.check_output(["lsof", "-t", "-i", f":{port}"]).decode().strip()
            if not pids_str:
                return
            for pid_str in pids_str.split():
                try:
                    pid = int(pid_str)
                    if pid != os.getpid():
                        log_system(f"Terminating zombie process {pid} on port {port}...")
                        os.kill(pid, signal.SIGKILL)
                except ValueError:
                    pass
        except subprocess.CalledProcessError:
            pass
        except Exception:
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
    def __init__(self):
        self.swept_ports = []

    def clean_ports(self, ports: list[int]) -> None:
        self.swept_ports.extend(ports)


class BrowserOpener(ABC):
    """Seam for opening URLs in the default browser."""
    @abstractmethod
    def open_url(self, url: str) -> bool:
        pass


class OSBrowserOpener(BrowserOpener):
    """Production adapter opening browser tabs via Python's webbrowser standard library."""
    def open_url(self, url: str) -> bool:
        import webbrowser
        try:
            log_system(f"Opening Yonru Studio in your browser: \033[1;36m{url}\033[0m")
            t = threading.Thread(target=webbrowser.open_new_tab, args=(url,), daemon=True)
            t.start()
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


def _download_release_archive(
    url: str,
    dest_path: str,
    *,
    max_bytes: int = MAX_ARCHIVE_DOWNLOAD_BYTES,
    timeout: float = 60.0,
) -> None:
    """Stream official release ZIP over HTTPS while enforcing host allowlist and size cap."""
    os.makedirs(os.path.dirname(os.path.abspath(dest_path)), exist_ok=True)
    opener = urllib.request.build_opener(_AllowedArchiveRedirectHandler)
    req = urllib.request.Request(url, headers={"User-Agent": "yonru-clip-updater"})
    total = 0
    with opener.open(req, timeout=timeout) as resp:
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
    def __init__(
        self, 
        target: str, 
        sweeper: PortSweeper | None = None, 
        browser_opener: BrowserOpener | None = None,
        dev: bool = False,
        port: int = DEFAULT_PORT,
        frontend_port: int = DEFAULT_FRONTEND_PORT,
        no_sweep: bool = False,
        update_request_file: str | None = None
    ):
        self.target = target
        self.sweeper = sweeper or OSPortSweeper()
        self.browser_opener = browser_opener or OSBrowserOpener()
        self.dev = dev
        self.port = port
        self.frontend_port = frontend_port
        self.no_sweep = no_sweep
        self.update_request_file = update_request_file
        self._procs = {}
        self._shutdown_initiated = False
        self._pending_ready = set()
        self._dashboard_printed = False
        self._lock = threading.Lock()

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

        print_dashboard(
            self.target, 
            dev=self.dev, 
            port=self.port, 
            frontend_port=self.frontend_port
        )

        url = self.get_browser_url()
        if url:
            self.browser_opener.open_url(url)

        
    def clean_ports(self):
        """Scan and kill any zombie processes listening on core Yonru ports to ensure self-healing boots."""
        if self.no_sweep:
            log_system("Port sweeping skipped (--no-sweep active).")
            return

        ports = []
        if self.target in ["all", "backend"] or not self.dev:
            ports.append(self.port)
        if self.dev and self.target in ["all", "frontend"]:
            ports.append(self.frontend_port)

        log_system("Sweeping ports " + ", ".join(map(str, ports)) + " for any active zombie processes...")
        self.sweeper.clean_ports(ports)

    def _stream_reader(self, pipe, service: ServiceDef):
        """Reads lines from a subprocess pipe and outputs them with a colored prefix. Triggers dashboard when ready."""
        try:
            for line in iter(pipe.readline, ''):
                if self._shutdown_initiated:
                    break
                if not line:
                    continue
                stripped = line.rstrip('\r\n')
                sys.stdout.write(f"\033[{service.color_code}m{service.prefix}\033[0m {stripped}\n")
                sys.stdout.flush()
                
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

    def spawn(self, service: ServiceDef):
        """Spawns a subprocess and starts a reader thread for its output."""
        log_system(f"Launching {service.name}...")
        
        creation_flags = 0
        if IS_WIN:
            creation_flags = subprocess.CREATE_NEW_PROCESS_GROUP

        preexec = None
        if not IS_WIN:
            preexec = os.setsid

        env = os.environ.copy()
        if service.env:
            env.update(service.env)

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
            shell=IS_WIN,
            creationflags=creation_flags,
            preexec_fn=preexec
        )
        
        with self._lock:
            self._procs[service.name] = proc
            self._pending_ready.add(service.name)
        
        t = threading.Thread(
            target=self._stream_reader, 
            args=(proc.stdout, service), 
            daemon=True
        )
        t.start()

    def shutdown(self):
        """Cleanly shuts down all running child processes, dealing with Windows-specific process tree complexities."""
        with self._lock:
            if self._shutdown_initiated:
                return
            self._shutdown_initiated = True
        
        log_system("Initiating graceful shutdown of all active services...")
        
        for name, proc in list(self._procs.items()):
            pid = proc.pid
            if proc.poll() is None: # Still running
                log_system(f"Sending termination signal to {name} (PID {pid})...")
                if IS_WIN:
                    try:
                        subprocess.run(
                            ["taskkill", "/F", "/T", "/PID", str(pid)], 
                            stdout=subprocess.DEVNULL, 
                            stderr=subprocess.DEVNULL
                        )
                        log_system(f"Successfully stopped {name} and its child process tree via taskkill.")
                    except Exception:
                        proc.terminate()
                else:
                    try:
                        os.killpg(os.getpgid(pid), signal.SIGTERM)
                        proc.wait(timeout=3)
                        log_system(f"Successfully stopped {name} and its child process group tree cleanly.")
                    except subprocess.TimeoutExpired:
                        log_system(f"Warning: {name} (PID {pid}) did not stop within 3 seconds. Force-killing process group...")
                        try:
                            os.killpg(os.getpgid(pid), signal.SIGKILL)
                            proc.wait()
                        except Exception:
                            pass
                        log_system(f"Force-killed process group for {name} successfully.")
                    except Exception:
                        try:
                            proc.terminate()
                            proc.wait(timeout=2)
                        except Exception:
                            proc.kill()
            else:
                log_system(f"{name} (PID {pid}) has already stopped.")
                
        log_system("\033[32mAll services successfully stopped. Clean exit.\033[0m")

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
        log_system("All requested services launched! Waiting for initialization...")
        
        def fallback_timer():
            time.sleep(5.0)
            self._on_services_ready()
                    
        threading.Thread(target=fallback_timer, daemon=True).start()

        while True:
            time.sleep(0.25)
            update_req = self._read_update_request()
            if update_req is not None:
                log_system(f"Self-update signal received for {update_req.get('targetTag', 'release')}.")
                return update_req
            with self._lock:
                procs = list(self._procs.items())
            for name, proc in procs:
                ret = proc.poll()
                if ret is not None:
                    log_system(f"\033[31mProcess {name} exited unexpectedly with code {ret}.\033[0m")
                    raise KeyboardInterrupt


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
        browser_opener: BrowserOpener | None = None
    ):
        self.target = target.lower()
        self.force_fonts = force_fonts
        self.dev = dev
        self.force_build = force_build
        self.port = port
        self.frontend_port = frontend_port
        self.no_sweep = no_sweep
        self.no_browser = no_browser
        self.ipc_dir = os.path.abspath(
            ipc_dir or os.path.join("backend", "temp_assets", "self_update")
        )
        if browser_opener is not None:
            self.browser_opener = browser_opener
        elif no_browser:
            self.browser_opener = NoopBrowserOpener()
        else:
            self.browser_opener = None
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
        argv.append("--no-browser")
        return argv

    def _check_dependencies(self):
        log_system("Verifying core dependencies...")

        # 1. Check Node.js
        if not shutil.which("node"):
            log_error("Node.js (18+) was not detected on this machine.")
            if IS_WIN:
                log_error("To install Node.js on Windows:")
                log_error("  - Download and run the installer from: https://nodejs.org/")
                log_error("  - Or use winget: 'winget install OpenJS.NodeJS'")
            elif sys.platform == "darwin":
                log_error("To install Node.js on macOS:")
                log_error("  - Run: 'brew install node'")
            else:
                log_error("To install Node.js on Linux (Debian/Ubuntu):")
                log_error("  - Run: 'curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs'")
            sys.exit(1)

        # 2. Check FFmpeg
        if not shutil.which("ffmpeg"):
            log_system("\033[31mFriendly Alert: FFmpeg was not detected in your system PATH.\033[0m")
            if sys.platform.startswith("win") or IS_WIN:
                log_system("To install FFmpeg on Windows:")
                log_system("  - Use Chocolatey: 'choco install ffmpeg'")
                log_system("  - Use Scoop: 'scoop install ffmpeg'")
                log_system("  - Or download manually and add it to system Environment Variables.")
            elif sys.platform == "darwin":
                log_system("To install FFmpeg on macOS:")
                log_system("  - Run: 'brew install ffmpeg'")
            else:
                log_system("To install FFmpeg on Linux:")
                log_system("  - Run: 'sudo apt install ffmpeg' (Debian/Ubuntu) or equivalent.")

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
        return self._find_tool("uv", ["~/.local/bin/uv", "~/.cargo/bin/uv"])

    def _find_bun(self):
        return self._find_tool("bun", ["~/.bun/bin/bun"])

    def _bootstrap_backend(self):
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
                log_system("Creating backend/.env from .env.example...")
                shutil.copy2(env_example, env_file)
                log_system("\033[33mACTION REQUIRED: Please open backend/.env and set your GEMINI_API_KEY.\033[0m")
            else:
                log_error("backend/.env is missing and .env.example was not found.")

        is_valid_venv = False
        if os.path.exists(venv_dir) and os.path.exists(venv_python):
            try:
                cfg_path = os.path.join(venv_dir, "pyvenv.cfg")
                if os.path.exists(cfg_path):
                    with open(cfg_path, "r", encoding="utf-8") as f:
                        cfg_content = f.read()
                    
                    norm_venv_dir = os.path.normpath(venv_dir).lower()
                    norm_cfg_content = os.path.normpath(cfg_content).lower()
                    
                    if norm_venv_dir in norm_cfg_content or "uv =" in cfg_content:
                        res = subprocess.run([venv_python, "--version"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=2)
                        if res.returncode == 0:
                            is_valid_venv = True
            except Exception:
                pass

        uv_bin = self._find_uv()
        if not is_valid_venv:
            log_system("Python virtual environment is missing, moved, or broken. Re-provisioning backend/venv...")
            if os.path.exists(venv_dir):
                try:
                    shutil.rmtree(venv_dir)
                except Exception:
                    pass
            created_venv = False
            if uv_bin:
                try:
                    log_system("uv detected! Rapid-creating backend/venv via uv...")
                    subprocess.run([uv_bin, "venv", "venv"], cwd=backend_dir, shell=IS_WIN, check=True)
                    created_venv = True
                except Exception:
                    pass
            if not created_venv:
                try:
                    subprocess.run([sys.executable, "-m", "venv", "venv"], cwd=backend_dir, check=True)
                except subprocess.CalledProcessError:
                    log_error("Failed to create Python virtual environment.")
                    if not IS_WIN and sys.platform != "darwin":
                        log_error("On Ubuntu/Debian, you may need to install python3-venv first:")
                        log_error("  - Run: 'sudo apt install python3-venv'")
                    else:
                        log_error("Please make sure you have the 'venv' standard module installed in your Python interpreter.")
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
            if uv_bin:
                log_system("uv detected! Rapid-verifying Python dependencies via uv pip...")
                subprocess.run(
                    [uv_bin, "pip", "install", "--python", venv_python, "-r", "requirements.txt"],
                    cwd=backend_dir,
                    shell=IS_WIN,
                    check=True
                )
            else:
                log_system("Verifying Python backend dependencies (this may take a moment)...")
                subprocess.run(
                    [venv_python, "-m", "pip", "install", "-r", "requirements.txt"],
                    cwd=backend_dir,
                    shell=IS_WIN,
                    check=True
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

    def _bootstrap_fonts(self):
        remotion_font_dir = "shared/remotion/src/assets/fonts"
        legacy_frontend_font_dir = "frontend/app/assets/fonts"
        ui_css_path = "shared/remotion/src/ui-fonts.css"
        editor_css_path = "shared/remotion/src/editor-fonts.css"

        if self.force_fonts:
            log_system("Force-redownload flag detected. Deleting existing offline fonts...")
            for path in [remotion_font_dir, legacy_frontend_font_dir]:
                if os.path.exists(path):
                    try:
                        shutil.rmtree(path)
                        log_system(f"Cleaned {path} directory.")
                    except Exception as e:
                        log_error(f"Failed to clean {path} directory: {e}")

        has_canonical_fonts = False
        if os.path.exists(remotion_font_dir) and not self.force_fonts:
            pruned_italics = self._prune_unused_italic_fonts(remotion_font_dir)
            if pruned_italics > 0:
                log_system(f"Removed {pruned_italics} unused italic font file(s) from {remotion_font_dir}.")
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
            log_system("Canonical offline fonts or split CSS missing. Downloading automatically...")
            subprocess.run([self.venv_python, "download_fonts.py"], check=True)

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
        if bun_bin:
            log_system(f"Bun detected! Rapid-installing packages for {name} via bun...")
            # Skip lifecycle scripts under Bun: Bun ignores "gypfile": false on
            # better-sqlite3 and runs a synthetic node-gyp rebuild even though
            # prebuilt binaries are bundled, and Nuxt/Husky scripts belong on Node.js.
            try:
                with self._aligned_bun_lock_migration(directory):
                    subprocess.run(
                        [bun_bin, "install", "--ignore-scripts"],
                        cwd=directory,
                        shell=IS_WIN,
                        check=True,
                    )
                installed_with_bun = True
            except (subprocess.CalledProcessError, OSError) as exc:
                log_system(
                    f"Bun install failed for {name} ({exc}); falling back to npm install..."
                )

        if not installed_with_bun:
            if not bun_bin:
                log_system(
                    f"Installing packages for {name} via npm (tip: install Bun for 10x faster installs)..."
                )
            subprocess.run(["npm", "install"], cwd=directory, shell=IS_WIN, check=True)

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

    def _setup_remotion_browser(self):
        remotion_dir = os.path.abspath("shared/remotion")
        sentinel = BootstrapSentinel(
            os.path.join(remotion_dir, "node_modules", ".remotion", ".browser.hash")
        )
        current_hash = self._compute_remotion_browser_hash(remotion_dir)
        if self._has_remotion_browser_binary(remotion_dir) and sentinel.matches(current_hash):
            log_system("Remotion browser cache is up to date.")
            return

        log_system("Verifying Remotion browser configuration (Chrome Headless Shell)...")
        bin_name = "remotion.cmd" if IS_WIN else "remotion"
        local_bin = os.path.join(remotion_dir, "node_modules", ".bin", bin_name)

        if os.path.isfile(local_bin):
            cmd = [local_bin, "browser", "ensure"]
        else:
            npx_bin = "npx.cmd" if IS_WIN else "npx"
            cmd = [npx_bin, "--package=@remotion/cli", "remotion", "browser", "ensure"]

        try:
            subprocess.run(
                cmd,
                cwd=remotion_dir,
                shell=IS_WIN,
                check=True,
            )
            post_hash = self._compute_remotion_browser_hash(remotion_dir)
            sentinel.write(post_hash, create_parent=True, label="Remotion browser hash sentinel")
            log_system("Remotion browser check complete.")
        except Exception as e:
            log_system(f"\033[33m[WARNING] Remotion browser verification failed: {e}. Proceeding...\033[0m")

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
            log_system("Frontend production bundle missing or changes detected. Building frontend...")
            self._bootstrap_node_project(frontend_dir, "Frontend")
            cmd = ["npm", "run", "generate"]
            log_system("Executing 'npm run generate' under Node.js LTS...")
            subprocess.run(cmd, cwd=frontend_dir, shell=IS_WIN, check=True)

            sentinel.write(current_hash, create_parent=True, label="frontend build hash sentinel")

            log_system("\033[32mFrontend production bundle generated successfully.\033[0m")
        else:
            log_system("Frontend production bundle is up to date (<1s instant start).")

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
            log_error(f"Self-update to {target_tag} failed during '{active_step}': {err_msg}")
            log_system(f"Rolling back repository to {initial_commit[:8]}...")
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
            downloader = archive_downloader or _download_release_archive
            downloader(validated_url, zip_path)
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
            log_error(f"Archive self-update to {target_tag} failed during '{active_step}': {err_msg}")
            rollback_ok = False
            preserve_backup = False
            if applied_started:
                log_system("Rolling back modified archive files from snapshot...")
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
                    log_error(f"Rollback encountered an error; backup preserved at '{backup_dir}': {rb_msg}")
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

    def run(self):
        global coordinator

        request_path = os.path.join(self.ipc_dir, "request.json")
        self._recover_interrupted_update_ipc(request_path)
        
        # 1. Dependency and Environment Checks
        self._check_dependencies()
        
        # 2. Bootstrapping
        self.venv_python = self._bootstrap_backend()
        
        if self.target in ["all", "frontend"]:
            self._bootstrap_fonts()
            if self.dev:
                self._bootstrap_node_project("frontend", "Frontend")
            else:
                self._ensure_frontend_build()
            
        if self.target in ["all", "backend"]:
            self._bootstrap_node_project("shared/remotion", "Shared Remotion")
            self._setup_remotion_browser()

        # 3. Execution Commands Configuration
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

        frontend_cmd = ["npm", "run", "dev"]

        backend_env = {
            "PYTHONUNBUFFERED": "1",
            "YONRU_SUPERVISOR_PID": str(os.getpid()),
            "YONRU_UPDATE_IPC_DIR": self.ipc_dir,
            "YONRU_SUPERVISOR_DEV": "1" if self.dev else "0",
        }

        # 4. Spawn Active Services
        self.coordinator = ServiceCoordinator(
            self.target, 
            browser_opener=self.browser_opener,
            dev=self.dev, 
            port=self.port, 
            frontend_port=self.frontend_port, 
            no_sweep=self.no_sweep,
            update_request_file=request_path
        )
        coordinator = self.coordinator # Maintain global reference for signals and testing
        self.coordinator.clean_ports()
        
        mode_label = "development" if self.dev else "production"
        log_system(f"Starting services in {mode_label} mode (target: '{self.target}')")
        
        update_req = None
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
                    cmd=frontend_cmd,
                    cwd="frontend",
                    prefix="[FRONTEND]",
                    color_code="32",
                    ready_signal=["ready in", "local:", "http://localhost"],
                    env={
                        "PORT": str(self.frontend_port),
                        "NUXT_PUBLIC_API_BASE": f"http://localhost:{self.port}"
                    }
                )
                self.coordinator.spawn(frontend_def)

            update_req = self.coordinator.run_loop()
                        
        except KeyboardInterrupt:
            log_system("Shutting down...")
        finally:
            self.coordinator.shutdown()

        if isinstance(update_req, dict) and update_req:
            self._execute_self_update(update_req)


# --- Global Coordinator Instance for Signal Handlers ---
coordinator = None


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
        default=DEFAULT_PORT,
        help=f"Backend/production server port (default: {DEFAULT_PORT})"
    )
    parser.add_argument(
        "--frontend-port",
        type=int,
        default=DEFAULT_FRONTEND_PORT,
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
        port=args.port,
        frontend_port=args.frontend_port,
        no_sweep=args.no_sweep,
        no_browser=args.no_browser
    )
    launcher.run()


if __name__ == "__main__":
    main()
