#!/usr/bin/env bash
set -u

pause_on_error() {
    if [ -t 0 ] && [ -t 1 ]; then
        printf '\nPress Enter to close...'
        IFS= read -r _
    fi
}

add_to_path_if_missing() {
    local dir="$1"
    if [ -d "$dir" ]; then
        case ":$PATH:" in
            *":$dir:"*) ;;
            *) PATH="$PATH:$dir" ;;
        esac
    fi
}

resolve_script_dir() {
    local src="$1"
    local dir=""
    local target=""
    while [ -L "$src" ]; do
        dir="$(cd -P "$(dirname "$src")" >/dev/null 2>&1 && pwd)" || return 1
        target="$(readlink "$src")" || return 1
        case "$target" in
            /*) src="$target" ;;
            *) src="$dir/$target" ;;
        esac
    done
    cd -P "$(dirname "$src")" >/dev/null 2>&1 && pwd
}

is_valid_python() {
    local candidate="$1"
    local allow_313_plus="${2:-0}"
    [ -n "$candidate" ] && [ -x "$candidate" ] || return 1
    "$candidate" -c 'import os, sys
root = os.path.abspath(sys.argv[1])
allow_new = sys.argv[2] == "1"
prefix = os.path.abspath(sys.prefix)
venvs = [os.path.join(root, "backend", n) for n in ("venv", "venv_win", ".venv")]
in_managed_venv = any(os.path.commonpath([v, prefix]) == v for v in venvs)
ver_ok = (sys.version_info >= (3, 10)) if allow_new else ((3, 10) <= sys.version_info < (3, 13))
raise SystemExit(0 if (ver_ok and not in_managed_venv) else 1)' "$SCRIPT_DIR" "$allow_313_plus" >/dev/null 2>&1
}

if [ -t 1 ]; then
    printf '\033]0;Yonru Clip\007'
fi

if [ "$#" -gt 0 ]; then
    printf '[Yonru Clip] This desktop launcher only starts Yonru Clip in production mode.\n' >&2
    printf '[Yonru Clip] For development mode or custom flags, open a terminal in this folder and run:\n' >&2
    printf '  python3 run.py --dev\n' >&2
    pause_on_error
    exit 1
fi

SCRIPT_DIR="$(resolve_script_dir "${BASH_SOURCE[0]}")" || {
    printf '[Yonru Clip] Could not locate the Yonru Clip folder.\n' >&2
    pause_on_error
    exit 1
}

cd "$SCRIPT_DIR" || {
    printf '[Yonru Clip] Could not open the Yonru Clip folder: %s\n' "$SCRIPT_DIR" >&2
    pause_on_error
    exit 1
}

if [ ! -f "run.py" ]; then
    printf '[Yonru Clip] Could not find run.py in: %s\n' "$SCRIPT_DIR" >&2
    printf '[Yonru Clip] Keep this launcher inside the Yonru Clip folder, or create an alias or symlink to it instead of copying it.\n' >&2
    pause_on_error
    exit 1
fi

unset VIRTUAL_ENV

# Ensure standard macOS and version-manager tool directories are on PATH when opened from Finder
add_to_path_if_missing "/opt/homebrew/bin"
add_to_path_if_missing "/usr/local/bin"
add_to_path_if_missing "/Library/Frameworks/Python.framework/Versions/Current/bin"
add_to_path_if_missing "$HOME/.local/bin"
add_to_path_if_missing "$HOME/.cargo/bin"
add_to_path_if_missing "$HOME/.bun/bin"
add_to_path_if_missing "$HOME/.volta/bin"
add_to_path_if_missing "$HOME/.fnm/current/bin"
add_to_path_if_missing "$HOME/.local/share/fnm/aliases/default/bin"
add_to_path_if_missing "$HOME/.fnm/aliases/default/bin"
add_to_path_if_missing "$HOME/.nvm/current/bin"
export PATH

PYTHON_BIN=""
CANDIDATES=(
    "$(command -v python3.12 2>/dev/null || true)"
    "$(command -v python3.11 2>/dev/null || true)"
    "$(command -v python3.10 2>/dev/null || true)"
    "/opt/homebrew/bin/python3.12"
    "/opt/homebrew/bin/python3.11"
    "/opt/homebrew/bin/python3.10"
    "/usr/local/bin/python3.12"
    "/usr/local/bin/python3.11"
    "/usr/local/bin/python3.10"
    "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3"
    "/Library/Frameworks/Python.framework/Versions/3.11/bin/python3"
    "/Library/Frameworks/Python.framework/Versions/3.10/bin/python3"
)

PATH_PY="$(command -v python3 2>/dev/null || true)"
if [ -n "$PATH_PY" ] && [ "$PATH_PY" != "/usr/bin/python3" ]; then
    CANDIDATES+=("$PATH_PY")
fi
CANDIDATES+=(
    "/opt/homebrew/bin/python3"
    "/usr/local/bin/python3"
    "/Library/Frameworks/Python.framework/Versions/Current/bin/python3"
)
if xcode-select -p >/dev/null 2>&1; then
    CANDIDATES+=("/usr/bin/python3")
fi
PATH_UNVER_PY="$(command -v python 2>/dev/null || true)"
if [ -n "$PATH_UNVER_PY" ] && [ "$PATH_UNVER_PY" != "/usr/bin/python" ]; then
    CANDIDATES+=("$PATH_UNVER_PY")
fi

for candidate in "${CANDIDATES[@]}"; do
    if is_valid_python "$candidate" 0; then
        PYTHON_BIN="$candidate"
        break
    fi
done

FOUND_313=""
if [ -z "$PYTHON_BIN" ]; then
    for candidate in "${CANDIDATES[@]}"; do
        if is_valid_python "$candidate" 1; then
            FOUND_313="$candidate"
            if command -v uv >/dev/null 2>&1; then
                PYTHON_BIN="$candidate"
            fi
            break
        fi
    done
fi

if [ -z "$PYTHON_BIN" ]; then
    if [ -n "$FOUND_313" ]; then
        printf '[Yonru Clip] Detected Python 3.13+, which needs uv (to auto-install Python 3.12) or Python 3.10-3.12.\n' >&2
        printf '[Yonru Clip] Run one of: brew install uv  OR  brew install python@3.12\n' >&2
    else
        printf '[Yonru Clip] Python 3.10 to 3.12 was not found on this Mac.\n' >&2
        printf '[Yonru Clip] Install Python 3.12 from https://www.python.org/downloads/ or run: brew install python@3.12\n' >&2
    fi
    pause_on_error
    exit 1
fi

"$PYTHON_BIN" run.py
EXIT_CODE=$?
if [ "$EXIT_CODE" -ne 0 ]; then
    printf '\n[Yonru Clip] Yonru Clip stopped with exit code %s.\n' "$EXIT_CODE" >&2
    pause_on_error
fi
exit "$EXIT_CODE"
