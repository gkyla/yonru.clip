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
    [ -n "$candidate" ] && [ -x "$candidate" ] || return 1
    "$candidate" -c 'import os, sys
root = os.path.abspath(sys.argv[1])
prefix = os.path.abspath(sys.prefix)
venvs = [os.path.join(root, "backend", n) for n in ("venv", "venv_win", ".venv")]
in_managed_venv = any(os.path.commonpath([v, prefix]) == v for v in venvs)
raise SystemExit(0 if (sys.version_info >= (3, 10) and not in_managed_venv) else 1)' "$SCRIPT_DIR" >/dev/null 2>&1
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

# Ensure standard macOS tool directories are on PATH when opened from Finder
add_to_path_if_missing "/opt/homebrew/bin"
add_to_path_if_missing "/usr/local/bin"
add_to_path_if_missing "/Library/Frameworks/Python.framework/Versions/Current/bin"
add_to_path_if_missing "$HOME/.local/bin"
add_to_path_if_missing "$HOME/.bun/bin"
export PATH

PYTHON_BIN=""
PATH_PY="$(command -v python3 2>/dev/null || true)"
if [ -n "$PATH_PY" ] && [ "$PATH_PY" != "/usr/bin/python3" ] && is_valid_python "$PATH_PY"; then
    PYTHON_BIN="$PATH_PY"
fi

if [ -z "$PYTHON_BIN" ]; then
    for candidate in \
        "/opt/homebrew/bin/python3" \
        "/usr/local/bin/python3" \
        "/Library/Frameworks/Python.framework/Versions/Current/bin/python3" \
        "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3" \
        "/Library/Frameworks/Python.framework/Versions/3.11/bin/python3" \
        "/Library/Frameworks/Python.framework/Versions/3.10/bin/python3"; do
        if is_valid_python "$candidate"; then
            PYTHON_BIN="$candidate"
            break
        fi
    done
fi

if [ -z "$PYTHON_BIN" ] && xcode-select -p >/dev/null 2>&1 && is_valid_python "/usr/bin/python3"; then
    PYTHON_BIN="/usr/bin/python3"
fi

if [ -z "$PYTHON_BIN" ]; then
    printf '[Yonru Clip] Python 3.10 or newer was not found on this Mac.\n' >&2
    printf '[Yonru Clip] Install Python from https://www.python.org/downloads/ or run: brew install python@3.12\n' >&2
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
