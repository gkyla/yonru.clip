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

resolve_script_path() {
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
    dir="$(cd -P "$(dirname "$src")" >/dev/null 2>&1 && pwd)" || return 1
    printf '%s/%s\n' "$dir" "$(basename "$src")"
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

relaunch_in_terminal() {
    local script_path="$1"
    if command -v x-terminal-emulator >/dev/null 2>&1; then
        exec env YONRU_LAUNCHER_IN_TERMINAL=1 x-terminal-emulator -e "$script_path"
    elif command -v gnome-terminal >/dev/null 2>&1; then
        exec env YONRU_LAUNCHER_IN_TERMINAL=1 gnome-terminal -- "$script_path"
    elif command -v ptyxis >/dev/null 2>&1; then
        exec env YONRU_LAUNCHER_IN_TERMINAL=1 ptyxis -- "$script_path"
    elif command -v kgx >/dev/null 2>&1; then
        exec env YONRU_LAUNCHER_IN_TERMINAL=1 kgx -- "$script_path"
    elif command -v konsole >/dev/null 2>&1; then
        exec env YONRU_LAUNCHER_IN_TERMINAL=1 konsole -e "$script_path"
    elif command -v xfce4-terminal >/dev/null 2>&1; then
        exec env YONRU_LAUNCHER_IN_TERMINAL=1 xfce4-terminal -x "$script_path"
    elif command -v mate-terminal >/dev/null 2>&1; then
        exec env YONRU_LAUNCHER_IN_TERMINAL=1 mate-terminal -x "$script_path"
    elif command -v tilix >/dev/null 2>&1; then
        exec env YONRU_LAUNCHER_IN_TERMINAL=1 tilix -e "$script_path"
    elif command -v terminator >/dev/null 2>&1; then
        exec env YONRU_LAUNCHER_IN_TERMINAL=1 terminator -x "$script_path"
    elif command -v kitty >/dev/null 2>&1; then
        exec env YONRU_LAUNCHER_IN_TERMINAL=1 kitty "$script_path"
    elif command -v alacritty >/dev/null 2>&1; then
        exec env YONRU_LAUNCHER_IN_TERMINAL=1 alacritty -e "$script_path"
    elif command -v foot >/dev/null 2>&1; then
        exec env YONRU_LAUNCHER_IN_TERMINAL=1 foot "$script_path"
    elif command -v xterm >/dev/null 2>&1; then
        exec env YONRU_LAUNCHER_IN_TERMINAL=1 xterm -e "$script_path"
    fi
    printf '[Yonru Clip] No supported terminal emulator found; continuing without a terminal window.\n' >&2
}

if [ "$#" -gt 0 ]; then
    printf '[Yonru Clip] This desktop launcher only starts Yonru Clip in production mode.\n' >&2
    printf '[Yonru Clip] For development mode or custom flags, open a terminal in this folder and run:\n' >&2
    printf '  python3 run.py --dev\n' >&2
    pause_on_error
    exit 1
fi

SCRIPT_PATH="$(resolve_script_path "${BASH_SOURCE[0]}")" || {
    printf '[Yonru Clip] Could not locate the Yonru Clip folder.\n' >&2
    pause_on_error
    exit 1
}
SCRIPT_DIR="$(dirname "$SCRIPT_PATH")"

# When opened from a Linux file manager without a TTY, relaunch inside an available terminal emulator
if [ ! -t 0 ] && [ ! -t 1 ] && [ "${YONRU_LAUNCHER_IN_TERMINAL:-0}" != "1" ]; then
    if [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; then
        relaunch_in_terminal "$SCRIPT_PATH"
    fi
fi

if [ -t 1 ]; then
    printf '\033]0;Yonru Clip\007'
fi

cd "$SCRIPT_DIR" || {
    printf '[Yonru Clip] Could not open the Yonru Clip folder: %s\n' "$SCRIPT_DIR" >&2
    pause_on_error
    exit 1
}

if [ ! -f "run.py" ]; then
    printf '[Yonru Clip] Could not find run.py in: %s\n' "$SCRIPT_DIR" >&2
    printf '[Yonru Clip] Keep this launcher inside the Yonru Clip folder, or create a symlink to it instead of copying it.\n' >&2
    pause_on_error
    exit 1
fi

unset VIRTUAL_ENV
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
    "/usr/local/bin/python3.12"
    "/usr/bin/python3.12"
    "/usr/local/bin/python3.11"
    "/usr/bin/python3.11"
    "/usr/local/bin/python3.10"
    "/usr/bin/python3.10"
    "$(command -v python3 2>/dev/null || true)"
    "$(command -v python 2>/dev/null || true)"
    "/usr/local/bin/python3"
    "/usr/bin/python3"
)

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
        printf '[Yonru Clip] Install uv: curl -LsSf https://astral.sh/uv/install.sh | sh\n' >&2
    else
        printf '[Yonru Clip] Python 3.10 to 3.12 was not found on this machine.\n' >&2
        printf '[Yonru Clip] Install Python 3.10-3.12 (for example: sudo apt install python3 python3-venv) or visit https://www.python.org/downloads/\n' >&2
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
