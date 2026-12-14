import hashlib
import json
import os
import platform
import sys
from typing import Any, Dict, Optional

_REMOTION_BROWSER_BINARIES_WIN = ("chrome-headless-shell.exe",)
_REMOTION_BROWSER_BINARIES_POSIX = ("chrome-headless-shell", "headless_shell")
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


def find_remotion_browser_binary(remotion_dir: str) -> Optional[str]:
    """Return the path to the downloaded Remotion chrome-headless-shell binary, if present."""
    browser_root = os.path.join(remotion_dir, "node_modules", ".remotion", "chrome-headless-shell")
    if not os.path.isdir(browser_root):
        return None
    expected_names = (
        _REMOTION_BROWSER_BINARIES_WIN
        if sys.platform.startswith("win")
        else _REMOTION_BROWSER_BINARIES_POSIX
    )
    for root, _, files in os.walk(browser_root):
        for fname in files:
            if fname not in expected_names:
                continue
            full_path = os.path.join(root, fname)
            try:
                if os.path.isfile(full_path) and os.path.getsize(full_path) > 0:
                    return full_path
            except OSError:
                pass
    return None


def _read_node_dep_manifest_bytes(fpath: str) -> bytes:
    """Extract canonical dependency fields from package.json, falling back to raw bytes."""
    try:
        with open(fpath, "rb") as fh:
            raw = fh.read()
    except OSError:
        return b""
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return raw
    if not isinstance(parsed, dict):
        return raw
    deps_only = {key: parsed[key] for key in _NODE_DEP_MANIFEST_KEYS if key in parsed}
    return json.dumps(deps_only, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")


def _compute_node_deps_hash(directory: str) -> str:
    """Compute SHA-256 hash of Node dependency manifests with parity to run.py."""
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
            hasher.update(_read_node_dep_manifest_bytes(fpath))
            continue
        try:
            with open(fpath, "rb") as fh:
                hasher.update(fh.read())
        except OSError:
            pass
    return hasher.hexdigest() if found else ""


def _read_remotion_renderer_version(remotion_dir: str) -> str:
    pkg_path = os.path.join(remotion_dir, "node_modules", "@remotion", "renderer", "package.json")
    if os.path.isfile(pkg_path):
        try:
            with open(pkg_path, "r", encoding="utf-8") as fh:
                parsed = json.load(fh)
            version = parsed.get("version") if isinstance(parsed, dict) else None
            if isinstance(version, str) and version.strip():
                return version.strip()
        except Exception:
            pass
    return _compute_node_deps_hash(remotion_dir)


def compute_remotion_browser_hash(remotion_dir: str) -> str:
    """Compute platform + renderer-version hash matching Unified Launcher .browser.hash."""
    renderer_key = _read_remotion_renderer_version(remotion_dir)
    version_file = os.path.join(
        remotion_dir, "node_modules", ".remotion", "chrome-headless-shell", "VERSION"
    )
    installed_version = ""
    if os.path.isfile(version_file):
        try:
            with open(version_file, "r", encoding="utf-8") as fh:
                installed_version = fh.read().strip()
        except Exception:
            pass

    hasher = hashlib.sha256()
    hasher.update(b"remotion-browser-v1\0")
    hasher.update(f"{sys.platform}:{platform.machine()}\0".encode("utf-8"))
    hasher.update(renderer_key.encode("utf-8"))
    hasher.update(b"\0")
    hasher.update(installed_version.encode("utf-8"))
    return hasher.hexdigest()


def write_remotion_browser_hash(remotion_dir: str) -> str:
    """Write .browser.hash atomically after confirming the exporter browser binary is present."""
    digest = compute_remotion_browser_hash(remotion_dir)
    if not digest:
        return ""
    sentinel_path = os.path.join(remotion_dir, "node_modules", ".remotion", ".browser.hash")
    parent = os.path.dirname(sentinel_path)
    os.makedirs(parent, exist_ok=True)
    tmp_path = f"{sentinel_path}.tmp.{os.getpid()}"
    with open(tmp_path, "w", encoding="utf-8") as fh:
        fh.write(digest)
    os.replace(tmp_path, sentinel_path)
    return digest


def inspect_exporter_browser(remotion_dir: str) -> Dict[str, Any]:
    """Return status metadata for the local Remotion headless browser binary and sentinel."""
    binary_path = find_remotion_browser_binary(remotion_dir)
    if not binary_path:
        return {
            "status": "Missing",
            "installed": False,
            "path": "Not Found",
            "hash_matches": False,
        }

    sentinel_path = os.path.join(remotion_dir, "node_modules", ".remotion", ".browser.hash")
    if os.path.isfile(sentinel_path):
        try:
            with open(sentinel_path, "r", encoding="utf-8") as fh:
                stored = fh.read().strip()
        except OSError:
            stored = ""
        current_hash = compute_remotion_browser_hash(remotion_dir)
        hash_matches = bool(current_hash and stored == current_hash)
    else:
        hash_matches = True

    if not hash_matches:
        return {
            "status": "Missing",
            "installed": False,
            "path": "Not Found",
            "hash_matches": False,
        }

    return {
        "status": "OK",
        "installed": True,
        "path": binary_path,
        "hash_matches": True,
    }
