"""Pure-stdlib terminal UI and rolling log sink for the Yonru Clip Unified Launcher."""

from __future__ import annotations

from abc import ABC, abstractmethod
import atexit
from collections import deque
from dataclasses import dataclass, field
import json
import os
import re
import shutil
import sys
import threading
import time
from typing import Callable, Mapping, Sequence
import unicodedata

DEFAULT_LOG_DIR = os.path.join("backend", "temp_assets", "logs")
MIN_PINNED_LOG_ROWS = 4
YONRU_ASCII_LOGO = (
    "__   __                      _____ _ _       \n"
    "\\ \\ / /                     /  __ \\ (_)      \n"
    " \\ V /___  _ __  _ __ _   _ | /  \\/ |_ _ __  \n"
    "  \\ // _ \\| '_ \\| '__| | | || |   | | | '_ \\ \n"
    "  | | (_) | | | | |  | |_| || \\__/\\ | | |_) |\n"
    "  \\_/\\___/|_| |_|_|   \\__,_(_)____/_|_| .__/ \n"
    "                                      | |    \n"
    "                                      |_|    "
)
_ANSI_RE = re.compile(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))")
_SGR_RE = re.compile(r"^\x1b\[[0-9;]*m$")
_SPINNER_ONLY_RE = re.compile(r"^[\s⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏|/\\\-─━•.]+$")
_FONT_INDEXED_RE = re.compile(r"Processing\s+\[(\d+)/(\d+)\]\s+", re.IGNORECASE)
_FONT_PLAIN_RE = re.compile(r"Processing\s+([^(]+?)\s*\([^)]+\)", re.IGNORECASE)
_REMOTION_PCT_RE = re.compile(r"(\d+(?:\.\d+)?)\s*%")
_UV_DOWNLOADED_RE = re.compile(r"Downloaded\s+(\d+)/(\d+)", re.IGNORECASE)
_UV_INSTALLED_RE = re.compile(r"Installed\s+(\d+)\s+packages?", re.IGNORECASE)
_UV_RESOLVED_RE = re.compile(r"Resolved\s+(\d+)\s+packages?", re.IGNORECASE)
_PIP_COLLECTING_RE = re.compile(r"Collecting\s+([A-Za-z0-9_.-]+)", re.IGNORECASE)
_PIP_BUILDING_RE = re.compile(r"Building wheel for\s+([A-Za-z0-9_.-]+)", re.IGNORECASE)


def strip_ansi(text: str) -> str:
    """Remove ANSI escape sequences from text."""
    return _ANSI_RE.sub("", text)


def _char_display_width(ch: str) -> int:
    if unicodedata.combining(ch) or unicodedata.category(ch) in ("Mn", "Me", "Cf"):
        return 0
    if unicodedata.east_asian_width(ch) in ("W", "F"):
        return 2
    return 1


def _display_width(text: str) -> int:
    return sum(_char_display_width(ch) for ch in text)


def _take_display_width(text: str, budget: int) -> tuple[str, int, bool]:
    if budget <= 0:
        return "", 0, bool(text)
    used = 0
    for idx, ch in enumerate(text):
        width = _char_display_width(ch)
        if used + width > budget:
            return text[:idx], used, True
        used += width
    return text, used, False


def clip_visible(text: str, max_width: int, ellipsis: str = "") -> str:
    """Clip text by terminal display width while keeping ANSI escapes intact."""
    if max_width <= 0:
        return ""
    if ellipsis:
        if _display_width(strip_ansi(text)) <= max_width:
            return text
        ellipsis_w = _display_width(ellipsis)
        if max_width <= ellipsis_w:
            clipped_ellipsis, _, _ = _take_display_width(ellipsis, max_width)
            return clipped_ellipsis
        budget = max_width - ellipsis_w
    else:
        budget = max_width

    out: list[str] = []
    visible = 0
    pos = 0
    has_ansi = False
    truncated = False

    for match in _ANSI_RE.finditer(text):
        start, end = match.span()
        if start > pos:
            piece, used, cut = _take_display_width(text[pos:start], budget - visible)
            out.append(piece)
            visible += used
            if cut:
                truncated = True
                break
        seq = match.group(0)
        out.append(seq)
        has_ansi = seq != "\033[0m"
        pos = end

    if not truncated and pos < len(text):
        piece, _, cut = _take_display_width(text[pos:], budget - visible)
        out.append(piece)
        truncated = cut

    result = "".join(out)
    if ellipsis and truncated:
        result += ellipsis
    if truncated and has_ansi and not result.endswith("\033[0m"):
        result += "\033[0m"
    return result


def extract_meaningful_error_lines(raw_lines: Sequence[str], max_lines: int = 15) -> list[str]:
    """Strip ANSI codes, drop blank or spinner-only noise, and return the trailing lines."""
    if max_lines <= 0:
        return []
    cleaned: list[str] = []
    for raw in raw_lines:
        line = strip_ansi(raw).replace("\r", "").strip()
        if not line or _SPINNER_ONLY_RE.match(line):
            continue
        cleaned.append(line)
    return cleaned[-max_lines:]


def read_installed_version(repo_root: str | None = None) -> str:
    """Read the installed semantic version from frontend/package.json as vX.Y.Z."""
    base = repo_root or os.path.dirname(os.path.abspath(__file__))
    pkg_path = os.path.join(base, "frontend", "package.json")
    try:
        with open(pkg_path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        version = data.get("version") if isinstance(data, dict) else None
        if isinstance(version, str) and version.strip():
            ver = version.strip()
            return ver if ver.startswith("v") else f"v{ver}"
    except (OSError, ValueError, TypeError):
        pass
    return ""


def parse_font_progress(
    line: str,
    total_fonts: int | None = None,
    seen_count: int = 0,
) -> tuple[float | None, str | None, int]:
    """Extract font sync progress ratio and label from download_fonts.py output."""
    clean = strip_ansi(line).strip()
    indexed = _FONT_INDEXED_RE.search(clean)
    if indexed:
        current = int(indexed.group(1))
        total = max(1, int(indexed.group(2)))
        ratio = min(1.0, max(0.0, current / total))
        return ratio, f"{current}/{total} fonts", current

    if _FONT_PLAIN_RE.search(clean):
        updated = seen_count + 1
        if total_fonts and total_fonts > 0:
            ratio = min(1.0, max(0.0, updated / total_fonts))
            return ratio, f"{min(updated, total_fonts)}/{total_fonts} fonts", updated
        return None, f"{updated} fonts checked", updated

    return None, None, seen_count


def parse_remotion_progress(line: str) -> tuple[float | None, str | None]:
    """Extract download percentage from Remotion browser ensure output."""
    clean = strip_ansi(line).strip()
    match = _REMOTION_PCT_RE.search(clean)
    if not match:
        return None, None
    pct = min(100.0, max(0.0, float(match.group(1))))
    return pct / 100.0, f"Downloading exporter engine ({int(round(pct))}%)"


def parse_python_install_progress(line: str) -> tuple[float | None, str | None]:
    """Extract plain-language status and optional ratio from uv or pip output."""
    clean = strip_ansi(line).strip()
    if not clean:
        return None, None

    downloaded = _UV_DOWNLOADED_RE.search(clean)
    if downloaded:
        done = int(downloaded.group(1))
        total = max(1, int(downloaded.group(2)))
        return min(1.0, max(0.0, done / total)), f"Downloading packages ({done}/{total})"

    installed = _UV_INSTALLED_RE.search(clean)
    if installed:
        return None, f"Installed {installed.group(1)} packages"

    resolved = _UV_RESOLVED_RE.search(clean)
    if resolved:
        return None, f"Resolved {resolved.group(1)} packages"

    collecting = _PIP_COLLECTING_RE.search(clean)
    if collecting:
        return None, f"Fetching {collecting.group(1)}..."

    building = _PIP_BUILDING_RE.search(clean)
    if building:
        return None, f"Building {building.group(1)}..."

    return None, None


@dataclass
class StageSpec:
    """Single setup or update stage rendered on the Launcher Setup Screen."""

    id: str
    label: str
    weight: int = 10
    cached: bool = False
    status: str = "pending"
    detail: str = ""
    sub_progress: float = 0.0

    def __post_init__(self) -> None:
        if self.cached and self.status == "pending":
            self.status = "cached"


class ProgressTracker:
    """Dynamic weighted progress tracker that excludes cached stages from 0-100% math."""

    _DONE_STATUSES = frozenset({"done", "cached", "warning"})

    def __init__(
        self,
        stages: Sequence[StageSpec],
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._clock = clock
        self.start_time = clock()
        self.stage_order: list[str] = [s.id for s in stages]
        self.stages: dict[str, StageSpec] = {s.id: s for s in stages}

    def mark_running(self, stage_id: str, detail: str = "") -> None:
        stage = self.stages.get(stage_id)
        if stage is None:
            return
        stage.cached = False
        stage.status = "running"
        stage.sub_progress = 0.0
        if detail:
            stage.detail = detail

    def update_stage(
        self,
        stage_id: str,
        sub_progress: float | None = None,
        detail: str | None = None,
    ) -> None:
        stage = self.stages.get(stage_id)
        if stage is None:
            return
        if sub_progress is not None:
            stage.sub_progress = min(0.95, max(0.0, float(sub_progress)))
        if detail is not None:
            stage.detail = detail

    def mark_done(self, stage_id: str, detail: str = "") -> None:
        stage = self.stages.get(stage_id)
        if stage is None:
            return
        stage.status = "done"
        stage.sub_progress = 1.0
        stage.detail = detail

    def mark_cached(self, stage_id: str, detail: str = "") -> None:
        stage = self.stages.get(stage_id)
        if stage is None:
            return
        stage.cached = True
        stage.status = "cached"
        stage.sub_progress = 1.0
        stage.detail = detail

    def mark_warning(self, stage_id: str, detail: str = "") -> None:
        stage = self.stages.get(stage_id)
        if stage is None:
            return
        stage.status = "warning"
        stage.sub_progress = 1.0
        if detail:
            stage.detail = detail

    def mark_failed(self, stage_id: str, detail: str = "") -> None:
        stage = self.stages.get(stage_id)
        if stage is None:
            return
        stage.status = "failed"
        if detail:
            stage.detail = detail

    def percent(self) -> int:
        if not self.stages:
            return 100
        if all(s.status in self._DONE_STATUSES for s in self.stages.values()):
            return 100
        active = [s for s in self.stages.values() if not s.cached and s.status != "cached"]
        total_weight = sum(max(1, s.weight) for s in active)
        if total_weight <= 0:
            return 100
        earned = 0.0
        for stage in active:
            w = max(1, stage.weight)
            if stage.status in ("done", "warning"):
                earned += w
            elif stage.status == "running":
                earned += w * min(0.95, max(0.0, stage.sub_progress))
        return min(99, max(0, int(round((earned / total_weight) * 100))))

    def format_elapsed(self) -> str:
        elapsed = max(0, int(self._clock() - self.start_time))
        minutes, seconds = divmod(elapsed, 60)
        return f"{minutes:02d}:{seconds:02d}"


@dataclass(frozen=True)
class TerminalCapabilities:
    """Detected capabilities of the launcher output stream."""

    is_tty: bool
    use_color: bool
    color_mode: str
    use_utf8: bool
    columns: int
    rows: int = 24


def detect_terminal_capabilities(
    stream,
    env: Mapping[str, str] | None = None,
    columns_fn: Callable[[], int] | None = None,
    rows_fn: Callable[[], int] | None = None,
) -> TerminalCapabilities:
    """Inspect stream and environment variables for TTY, color depth, UTF-8, and dimensions."""
    active_env = env if env is not None else os.environ
    term = (active_env.get("TERM") or "").lower()
    colorterm = (active_env.get("COLORTERM") or "").lower()

    isatty_fn = getattr(stream, "isatty", None)
    raw_tty = False
    if callable(isatty_fn):
        try:
            raw_tty = bool(isatty_fn())
        except (OSError, ValueError):
            raw_tty = False

    is_tty = raw_tty and term != "dumb"
    no_color = bool(active_env.get("NO_COLOR"))
    use_color = is_tty and not no_color

    if not use_color:
        color_mode = "none"
    elif colorterm in ("truecolor", "24bit"):
        color_mode = "truecolor"
    elif "256color" in term:
        color_mode = "ansi256"
    else:
        color_mode = "ansi16"

    encoding = (getattr(stream, "encoding", None) or "").lower()
    use_utf8 = "utf" in encoding

    term_size = None
    if columns_fn is None or rows_fn is None:
        try:
            term_size = shutil.get_terminal_size((80, 24))
        except (OSError, ValueError):
            term_size = os.terminal_size((80, 24))

    if columns_fn is not None:
        try:
            cols = int(columns_fn())
        except (OSError, ValueError, TypeError):
            cols = 80
    else:
        cols = term_size.columns if term_size is not None else 80

    if rows_fn is not None:
        try:
            rows = int(rows_fn())
        except (OSError, ValueError, TypeError):
            rows = 24
    else:
        rows = term_size.lines if term_size is not None else 24

    return TerminalCapabilities(
        is_tty=is_tty,
        use_color=use_color,
        color_mode=color_mode,
        use_utf8=use_utf8,
        columns=max(40, cols),
        rows=max(10, rows),
    )


def build_brand_gold_code(color_mode: str) -> str:
    """Return the Brand Gold (#ffd700) ANSI code for the detected color depth."""
    if color_mode == "truecolor":
        return "\033[1;38;2;255;215;0m"
    if color_mode == "ansi256":
        return "\033[1;38;5;220m"
    if color_mode == "ansi16":
        return "\033[1;33m"
    return ""


class LauncherLogSink:
    """Thread-safe rolling file logger with one-run rotation."""

    def __init__(
        self,
        log_dir: str | None = None,
        filename: str = "launcher.log",
        prev_filename: str = "launcher.prev.log",
    ) -> None:
        for label, candidate in (("log filename", filename), ("previous log filename", prev_filename)):
            if (
                not candidate
                or candidate in (".", "..")
                or os.path.basename(candidate) != candidate
                or "/" in candidate
                or "\\" in candidate
            ):
                raise ValueError(f"Unsafe {label}: {candidate}")
        self.log_dir = os.path.abspath(log_dir or DEFAULT_LOG_DIR)
        base_real = os.path.realpath(self.log_dir)
        self.log_path = os.path.join(self.log_dir, filename)
        self.prev_log_path = os.path.join(self.log_dir, prev_filename)
        for target in (self.log_path, self.prev_log_path):
            target_real = os.path.realpath(target)
            if os.path.commonpath([base_real, target_real]) != base_real or target_real == base_real:
                raise ValueError(f"Unsafe log path outside log directory: {target}")
        self._lock = threading.Lock()
        self._fh = None

    def open(self) -> str:
        """Create the log folder, rotate the last log, and open a fresh log file."""
        with self._lock:
            os.makedirs(self.log_dir, exist_ok=True)
            if os.path.isfile(self.log_path):
                try:
                    os.replace(self.log_path, self.prev_log_path)
                except OSError:
                    pass
            self._fh = open(self.log_path, "w", encoding="utf-8", buffering=1)
            stamp = time.strftime("%Y-%m-%d %H:%M:%S")
            self._fh.write(f"=== Yonru Clip launcher session started {stamp} ===\n")
            return self.log_path

    def write_line(self, source: str, line: str) -> None:
        """Append one clean timestamped line without failing on closed streams."""
        clean = strip_ansi(line).rstrip("\r\n")
        if not clean:
            return
        stamp = time.strftime("%H:%M:%S")
        tag = source.strip().upper() or "LAUNCHER"
        with self._lock:
            if self._fh is None or self._fh.closed:
                return
            try:
                self._fh.write(f"[{stamp}] [{tag}] {clean}\n")
                self._fh.flush()
            except (OSError, ValueError):
                pass

    def close(self) -> None:
        """Flush and close the active log file safely."""
        with self._lock:
            fh = self._fh
            self._fh = None
            if fh is not None and not fh.closed:
                try:
                    fh.flush()
                    fh.close()
                except (OSError, ValueError):
                    pass


@dataclass(frozen=True)
class LauncherWarning:
    """Sticky non-blocking warning shown on both setup and ready screens."""

    code: str
    title: str
    detail: str
    action: str = ""


@dataclass(frozen=True)
class FailureReport:
    """Plain-language failure details shown when setup or a running service stops."""

    heading: str
    stage_id: str | None = None
    error_lines: Sequence[str] = field(default_factory=tuple)
    action_lines: Sequence[str] = field(default_factory=tuple)
    log_path: str | None = None
    show_verbose_hint: bool = True


@dataclass(frozen=True)
class _ReadyDashboardSpec:
    target: str
    dev: bool
    port: int
    frontend_port: int
    browser_opened: bool
    version: str


@dataclass(frozen=True)
class _ServiceLogEntry:
    prefix: str
    color_code: str
    message: str


@dataclass(frozen=True)
class _GlyphSet:
    bar_fill: str
    bar_empty: str
    done: str
    failed: str
    warning: str
    pending: str
    rule: str
    sep: str
    ellipsis: str
    spinner: tuple[str, ...]


_UTF8_GLYPHS = _GlyphSet(
    bar_fill="█",
    bar_empty="░",
    done="✓",
    failed="✕",
    warning="⚠",
    pending="○",
    rule="─",
    sep="•",
    ellipsis="…",
    spinner=("⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"),
)

_ASCII_GLYPHS = _GlyphSet(
    bar_fill="#",
    bar_empty="-",
    done="OK",
    failed="FAIL",
    warning="WARN",
    pending="..",
    rule="-",
    sep="|",
    ellipsis="...",
    spinner=("|", "/", "-", "\\"),
)


def _safe_stream_write(stream, text: str) -> None:
    if stream is None:
        return
    try:
        stream.write(text)
        stream.flush()
    except (OSError, ValueError):
        pass


def _style(text: str, code: str, use_color: bool) -> str:
    if not use_color or not code:
        return text
    return f"{code}{text}\033[0m"


def _sanitize_log_message(message: str, use_color: bool) -> str:
    cleaned = message.replace("\r", "").replace("\t", "    ")
    if not use_color:
        return strip_ansi(cleaned)
    has_sgr = False

    def _keep_sgr(match: re.Match[str]) -> str:
        nonlocal has_sgr
        seq = match.group(0)
        if _SGR_RE.match(seq):
            if seq != "\033[0m":
                has_sgr = True
            return seq
        return ""

    sanitized = _ANSI_RE.sub(_keep_sgr, cleaned)
    if has_sgr and not sanitized.endswith("\033[0m"):
        sanitized += "\033[0m"
    return sanitized


def _format_service_log_entry(entry: _ServiceLogEntry, caps: TerminalCapabilities) -> str:
    cleaned = _sanitize_log_message(entry.message, caps.use_color)
    prefix = _style(entry.prefix, f"\033[{entry.color_code}m" if entry.color_code else "", caps.use_color)
    if not cleaned:
        return prefix
    return f"{prefix} {cleaned}"


def _build_header_lines(
    *,
    version: str,
    subtitle: str,
    caps: TerminalCapabilities,
    glyphs: _GlyphSet,
    compact: bool = False,
) -> list[str]:
    gold = build_brand_gold_code(caps.color_mode)
    dim = "\033[90m"
    reset_width = max(20, caps.columns - 1)
    ver_label = f" {version}" if version else ""
    lines: list[str] = []

    if caps.is_tty and caps.columns >= 52 and not compact:
        for logo_line in YONRU_ASCII_LOGO.splitlines():
            lines.append(_style(logo_line, gold, caps.use_color))
        meta = f"Yonru Clip{ver_label} {glyphs.sep} {subtitle}"
        lines.append(_style(f" {meta}", "\033[1m" if caps.use_color else "", caps.use_color))
    else:
        compact_label = f"Yonru Clip{ver_label} {glyphs.sep} {subtitle}"
        lines.append(_style(f" {compact_label}", gold, caps.use_color))

    rule_len = min(61, max(16, reset_width - 1))
    lines.append(_style(f" {glyphs.rule * rule_len}", dim, caps.use_color))
    return lines


def _build_warning_lines(
    warnings: Sequence[LauncherWarning],
    caps: TerminalCapabilities,
    glyphs: _GlyphSet,
) -> list[str]:
    if not warnings:
        return []
    amber = "\033[33m"
    dim = "\033[90m"
    lines = [""]
    for warning in warnings:
        lines.append(_style(f" {glyphs.warning} {warning.title}", amber, caps.use_color))
        if warning.detail:
            lines.append(_style(f"   {warning.detail}", dim, caps.use_color))
        if warning.action:
            lines.append(_style(f"   Fix: {warning.action}", dim, caps.use_color))
    return lines


def _build_ready_header_lines(
    *,
    target: str,
    dev: bool,
    port: int,
    frontend_port: int,
    browser_opened: bool,
    version: str,
    warnings: Sequence[LauncherWarning],
    stream_logs: bool,
    live_pane: bool,
    compact_header: bool,
    caps: TerminalCapabilities,
) -> list[str]:
    glyphs = _UTF8_GLYPHS if caps.use_utf8 else _ASCII_GLYPHS
    subtitle = "Development" if dev else "Production"
    ver = version or read_installed_version()

    green = "\033[1;32m"
    cyan = "\033[1;36m"
    dim = "\033[90m"

    lines = _build_header_lines(
        version=ver,
        subtitle=subtitle,
        caps=caps,
        glyphs=glyphs,
        compact=compact_header,
    )
    lines.append(_style(f" {glyphs.done} Yonru Clip Studio is running", green, caps.use_color))
    lines.append("")

    if dev:
        if target in ("all", "frontend"):
            url = f"http://localhost:{frontend_port}"
            note = " (opened in your browser)" if browser_opened else " (open in your browser)"
            lines.append(f"  Web App:    {_style(url, cyan, caps.use_color)}{_style(note, dim, caps.use_color)}")
        if target in ("all", "backend"):
            url = f"http://localhost:{port}"
            lines.append(f"  API Server: {_style(url, cyan, caps.use_color)}")
    else:
        url = f"http://localhost:{port}"
        if target == "backend":
            lines.append(f"  API Server: {_style(url, cyan, caps.use_color)}")
        else:
            note = " (opened in your browser)" if browser_opened else " (open in your browser)"
            lines.append(f"  Studio URL: {_style(url, cyan, caps.use_color)}{_style(note, dim, caps.use_color)}")

    lines.extend(_build_warning_lines(warnings, caps, glyphs))

    rule_len = min(61, max(16, max(20, caps.columns - 1) - 1))
    lines.append("")
    lines.append(_style(f" {glyphs.rule * rule_len}", dim, caps.use_color))
    if live_pane:
        footer = " Live logs below. Press Ctrl+C to stop."
    elif stream_logs:
        footer = " Live logs will stream below. Press Ctrl+C to stop."
    else:
        footer = " Press Ctrl+C to stop."
    lines.append(_style(footer, dim, caps.use_color))
    return lines


def format_ready_dashboard(
    *,
    target: str,
    dev: bool = False,
    port: int = 8765,
    frontend_port: int = 3765,
    browser_opened: bool = False,
    version: str = "",
    warnings: Sequence[LauncherWarning] = (),
    stream_logs: bool = False,
    live_pane: bool = False,
    compact_header: bool = False,
    capabilities: TerminalCapabilities | None = None,
) -> str:
    """Format the Brand Gold Launcher Ready Dashboard for production or dev mode."""
    caps = capabilities or detect_terminal_capabilities(sys.stdout)
    lines = _build_ready_header_lines(
        target=target,
        dev=dev,
        port=port,
        frontend_port=frontend_port,
        browser_opened=browser_opened,
        version=version,
        warnings=warnings,
        stream_logs=stream_logs,
        live_pane=live_pane,
        compact_header=compact_header,
        caps=caps,
    )
    if caps.is_tty:
        max_w = max(20, caps.columns - 1)
        lines = [clip_visible(line, max_w) for line in lines]
    return "\n".join(lines) + "\n"


class LauncherDisplay(ABC):
    """Public seam for launcher setup progress, sticky warnings, ready view, and failures."""

    @abstractmethod
    def start_setup(self, subtitle: str, stages: Sequence[StageSpec], version: str = "") -> None:
        pass

    @abstractmethod
    def mark_stage_running(self, stage_id: str, detail: str = "") -> None:
        pass

    @abstractmethod
    def update_stage(
        self,
        stage_id: str,
        sub_progress: float | None = None,
        detail: str | None = None,
    ) -> None:
        pass

    @abstractmethod
    def mark_stage_done(self, stage_id: str, detail: str = "") -> None:
        pass

    @abstractmethod
    def mark_stage_cached(self, stage_id: str, detail: str = "") -> None:
        pass

    @abstractmethod
    def mark_stage_warning(self, stage_id: str, detail: str = "") -> None:
        pass

    @abstractmethod
    def mark_stage_failed(self, stage_id: str, detail: str = "") -> None:
        pass

    @abstractmethod
    def add_warning(self, warning: LauncherWarning) -> None:
        pass

    @abstractmethod
    def show_ready(
        self,
        *,
        target: str,
        dev: bool,
        port: int,
        frontend_port: int,
        browser_opened: bool,
        version: str = "",
    ) -> None:
        pass

    @abstractmethod
    def append_service_log(self, prefix: str, color_code: str, message: str) -> None:
        pass

    @abstractmethod
    def show_failure(self, report: FailureReport) -> None:
        pass

    @abstractmethod
    def start_self_update(
        self,
        *,
        target_tag: str,
        steps: Sequence[Mapping[str, str]],
        version: str = "",
    ) -> None:
        pass

    @abstractmethod
    def sync_self_update_steps(
        self,
        steps: Sequence[Mapping[str, str]],
        message: str = "",
    ) -> None:
        pass

    @abstractmethod
    def show_shutdown(self) -> None:
        pass

    @abstractmethod
    def restore_terminal(self) -> None:
        pass

    @abstractmethod
    def close(self) -> None:
        pass


class TerminalLauncherDisplay(LauncherDisplay):
    """Non-scrolling ANSI terminal UI with automatic ASCII, NO_COLOR, and non-TTY fallbacks."""

    def __init__(
        self,
        stream=None,
        capabilities: TerminalCapabilities | None = None,
        clock: Callable[[], float] = time.monotonic,
        enable_ticker: bool = True,
        log_sink: LauncherLogSink | None = None,
    ) -> None:
        self._stream = stream if stream is not None else sys.stdout
        self._fixed_caps = capabilities
        self._clock = clock
        self._enable_ticker = enable_ticker
        self._log_sink = log_sink
        self._lock = threading.RLock()
        self._tracker: ProgressTracker | None = None
        self._subtitle = ""
        self._version = ""
        self._footer = "Press Ctrl+C to cancel"
        self._warnings: list[LauncherWarning] = []
        self._warning_codes: set[str] = set()
        self._cursor_hidden = False
        self._cleared_once = False
        self._atexit_registered = False
        self._spinner_index = 0
        self._ticker_stop = threading.Event()
        self._ticker_thread: threading.Thread | None = None
        self._last_nontty_stage: dict[str, str] = {}
        self._last_self_update_statuses: dict[str, str] = {}
        self._ready_spec: _ReadyDashboardSpec | None = None
        self._ready_logs: deque[_ServiceLogEntry] = deque(maxlen=200)
        self._ready_dirty = False
        self._last_ready_size: tuple[int, int] | None = None
        self._last_ready_paint_at: float = 0.0

    def _caps(self) -> TerminalCapabilities:
        if self._fixed_caps is not None:
            return self._fixed_caps
        return detect_terminal_capabilities(self._stream)

    def _glyphs(self, caps: TerminalCapabilities) -> _GlyphSet:
        return _UTF8_GLYPHS if caps.use_utf8 else _ASCII_GLYPHS

    def _hide_cursor(self, caps: TerminalCapabilities) -> None:
        if not caps.is_tty or self._cursor_hidden:
            return
        self._cursor_hidden = True
        if not self._atexit_registered:
            atexit.register(self.restore_terminal)
            self._atexit_registered = True
        _safe_stream_write(self._stream, "\033[?25l")

    def restore_terminal(self) -> None:
        with self._lock:
            was_hidden = self._cursor_hidden
            self._cursor_hidden = False
            registered = self._atexit_registered
            self._atexit_registered = False
        if registered:
            try:
                atexit.unregister(self.restore_terminal)
            except Exception:
                pass
        if was_hidden:
            _safe_stream_write(self._stream, "\033[?25h")

    def _start_ticker(self) -> None:
        if not self._enable_ticker:
            return
        caps = self._caps()
        if not caps.is_tty:
            return
        if self._ticker_thread is not None and self._ticker_thread.is_alive():
            return
        self._ticker_stop.clear()
        thread = threading.Thread(target=self._ticker_loop, name="yonru-display-ticker", daemon=True)
        self._ticker_thread = thread
        thread.start()

    def _stop_ticker(self) -> None:
        self._ticker_stop.set()
        thread = self._ticker_thread
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout=0.4)
        self._ticker_thread = None

    def _ticker_loop(self) -> None:
        while True:
            with self._lock:
                wait_s = 0.08 if self._ready_spec is not None else 0.12
            if self._ticker_stop.wait(wait_s):
                return
            with self._lock:
                if self._ready_spec is not None:
                    caps = self._caps()
                    if caps.is_tty and (self._ready_dirty or (caps.columns, caps.rows) != self._last_ready_size):
                        self._render_ready_locked(caps)
                elif self._tracker is not None:
                    self._spinner_index += 1
                    self._render_progress_locked()
                else:
                    return

    def _paint_tty_frame(
        self,
        lines: Sequence[str],
        caps: TerminalCapabilities,
        *,
        fit_viewport: bool = False,
    ) -> None:
        max_w = max(20, caps.columns - 1)
        self._hide_cursor(caps)
        if not self._cleared_once:
            self._cleared_once = True
            prefix = "\033[2J\033[H"
        else:
            prefix = "\033[H"
        if fit_viewport:
            capped = list(lines[: caps.rows])
            body = "\n".join(f"\033[2K{clip_visible(line, max_w)}" for line in capped)
            if not capped:
                suffix = "\033[J"
            elif len(capped) < caps.rows:
                suffix = "\n\033[J"
            else:
                suffix = ""
            _safe_stream_write(self._stream, f"{prefix}{body}{suffix}")
            return
        body = "".join(f"\033[2K{clip_visible(line, max_w)}\n" for line in lines)
        _safe_stream_write(self._stream, f"{prefix}{body}\033[J")

    def _emit_nontty_line(self, line: str) -> None:
        _safe_stream_write(self._stream, f"{strip_ansi(line)}\n")

    def _build_progress_lines(self, caps: TerminalCapabilities) -> list[str]:
        assert self._tracker is not None
        glyphs = self._glyphs(caps)
        gold = build_brand_gold_code(caps.color_mode)
        dim = "\033[90m"
        green = "\033[32m"
        amber = "\033[33m"
        red = "\033[31m"
        cyan = "\033[36m"

        lines = _build_header_lines(
            version=self._version,
            subtitle=self._subtitle,
            caps=caps,
            glyphs=glyphs,
        )

        pct = self._tracker.percent()
        elapsed = self._tracker.format_elapsed()
        bar_width = min(28, max(10, caps.columns - 30))
        filled = int(round((pct / 100.0) * bar_width))
        bar = (glyphs.bar_fill * filled) + (glyphs.bar_empty * max(0, bar_width - filled))
        bar_colored = _style(bar, gold, caps.use_color)
        lines.append(f" [{bar_colored}] {pct:>3d}% {glyphs.sep} {elapsed} elapsed")
        lines.append("")

        spin = glyphs.spinner[self._spinner_index % len(glyphs.spinner)]
        for stage_id in self._tracker.stage_order:
            stage = self._tracker.stages[stage_id]
            if stage.status == "done":
                marker = _style(glyphs.done, green, caps.use_color)
                suffix = f" ({stage.detail})" if stage.detail else ""
                lines.append(f" {marker} {stage.label}{_style(suffix, dim, caps.use_color)}")
            elif stage.status == "cached":
                marker = _style(glyphs.done, dim, caps.use_color)
                text = f"{stage.label} ({stage.detail or 'already ready'})"
                lines.append(f" {marker} {_style(text, dim, caps.use_color)}")
            elif stage.status == "running":
                marker = _style(spin, cyan, caps.use_color)
                detail = f" {glyphs.sep} {stage.detail}" if stage.detail else ""
                lines.append(f" {marker} {stage.label}{_style(detail, dim, caps.use_color)}")
            elif stage.status == "warning":
                marker = _style(glyphs.warning, amber, caps.use_color)
                detail = f" ({stage.detail})" if stage.detail else ""
                lines.append(f" {marker} {_style(stage.label, amber, caps.use_color)}{_style(detail, dim, caps.use_color)}")
            elif stage.status == "failed":
                marker = _style(glyphs.failed, red, caps.use_color)
                detail = f" ({stage.detail})" if stage.detail else ""
                lines.append(f" {marker} {_style(stage.label, red, caps.use_color)}{_style(detail, dim, caps.use_color)}")
            else:
                marker = _style(glyphs.pending, dim, caps.use_color)
                lines.append(f" {marker} {_style(stage.label, dim, caps.use_color)}")

        lines.extend(_build_warning_lines(self._warnings, caps, glyphs))

        if self._footer:
            lines.append("")
            lines.append(_style(f" {self._footer}", dim, caps.use_color))
        return lines

    def _render_progress_locked(self) -> None:
        if self._tracker is None:
            return
        caps = self._caps()
        if caps.is_tty:
            self._paint_tty_frame(self._build_progress_lines(caps), caps)

    def _emit_nontty_stage_locked(self, stage_id: str) -> None:
        caps = self._caps()
        if caps.is_tty or self._tracker is None:
            return
        stage = self._tracker.stages.get(stage_id)
        if stage is None:
            return
        sig = f"{stage.status}:{stage.detail}"
        if self._last_nontty_stage.get(stage_id) == sig:
            return
        self._last_nontty_stage[stage_id] = sig
        pct = self._tracker.percent()
        if stage.status == "cached":
            self._emit_nontty_line(f"[{pct:>3d}%] {stage.label} (already ready)")
        elif stage.status == "running":
            detail = f" - {stage.detail}" if stage.detail else ""
            self._emit_nontty_line(f"[{pct:>3d}%] {stage.label}...{detail}")
        elif stage.status == "done":
            self._emit_nontty_line(f"[{pct:>3d}%] OK {stage.label}")
        elif stage.status == "warning":
            detail = f" - {stage.detail}" if stage.detail else ""
            self._emit_nontty_line(f"[{pct:>3d}%] WARN {stage.label}{detail}")
        elif stage.status == "failed":
            detail = f" - {stage.detail}" if stage.detail else ""
            self._emit_nontty_line(f"[{pct:>3d}%] FAIL {stage.label}{detail}")

    def _clear_ready_state_locked(self) -> None:
        self._ready_spec = None
        self._ready_logs.clear()
        self._ready_dirty = False
        self._last_ready_size = None

    def _build_ready_frame_lines_locked(self, caps: TerminalCapabilities) -> list[str]:
        assert self._ready_spec is not None
        spec = self._ready_spec
        glyphs = self._glyphs(caps)
        header_lines = _build_ready_header_lines(
            target=spec.target,
            dev=spec.dev,
            port=spec.port,
            frontend_port=spec.frontend_port,
            browser_opened=spec.browser_opened,
            version=spec.version,
            warnings=self._warnings,
            stream_logs=True,
            live_pane=True,
            compact_header=False,
            caps=caps,
        )
        if caps.is_tty and caps.columns >= 52 and (caps.rows - len(header_lines)) < MIN_PINNED_LOG_ROWS:
            header_lines = _build_ready_header_lines(
                target=spec.target,
                dev=spec.dev,
                port=spec.port,
                frontend_port=spec.frontend_port,
                browser_opened=spec.browser_opened,
                version=spec.version,
                warnings=self._warnings,
                stream_logs=True,
                live_pane=True,
                compact_header=True,
                caps=caps,
            )

        available_log_rows = max(0, caps.rows - len(header_lines))
        max_w = max(20, caps.columns - 1)
        log_lines: list[str] = []
        if available_log_rows > 0 and self._ready_logs:
            visible_entries = list(self._ready_logs)[-available_log_rows:]
            for entry in visible_entries:
                formatted = _format_service_log_entry(entry, caps)
                log_lines.append(clip_visible(formatted, max_w, ellipsis=glyphs.ellipsis))
        return (header_lines + log_lines)[: caps.rows]

    def _render_ready_locked(self, caps: TerminalCapabilities) -> None:
        if self._ready_spec is None or not caps.is_tty:
            return
        size = (caps.columns, caps.rows)
        if self._last_ready_size is not None and size != self._last_ready_size:
            self._cleared_once = False
        frame = self._build_ready_frame_lines_locked(caps)
        self._paint_tty_frame(frame, caps, fit_viewport=True)
        self._last_ready_size = size
        self._ready_dirty = False
        self._last_ready_paint_at = self._clock()

    def start_setup(self, subtitle: str, stages: Sequence[StageSpec], version: str = "") -> None:
        with self._lock:
            self._clear_ready_state_locked()
            self._subtitle = subtitle
            self._version = version or read_installed_version()
            self._footer = "Press Ctrl+C to cancel"
            self._tracker = ProgressTracker(stages, clock=self._clock)
            self._last_nontty_stage.clear()
            caps = self._caps()
            if caps.is_tty:
                self._render_progress_locked()
            else:
                ver_label = f" {self._version}" if self._version else ""
                self._emit_nontty_line(f"Yonru Clip{ver_label} | {subtitle}")
                for sid in self._tracker.stage_order:
                    if self._tracker.stages[sid].status == "cached":
                        self._emit_nontty_stage_locked(sid)
        self._start_ticker()

    def mark_stage_running(self, stage_id: str, detail: str = "") -> None:
        with self._lock:
            if self._tracker is None:
                return
            self._tracker.mark_running(stage_id, detail=detail)
            self._render_progress_locked()
            self._emit_nontty_stage_locked(stage_id)

    def update_stage(
        self,
        stage_id: str,
        sub_progress: float | None = None,
        detail: str | None = None,
    ) -> None:
        with self._lock:
            if self._tracker is None:
                return
            self._tracker.update_stage(stage_id, sub_progress=sub_progress, detail=detail)
            self._render_progress_locked()

    def mark_stage_done(self, stage_id: str, detail: str = "") -> None:
        with self._lock:
            if self._tracker is None:
                return
            self._tracker.mark_done(stage_id, detail=detail)
            self._render_progress_locked()
            self._emit_nontty_stage_locked(stage_id)

    def mark_stage_cached(self, stage_id: str, detail: str = "") -> None:
        with self._lock:
            if self._tracker is None:
                return
            self._tracker.mark_cached(stage_id, detail=detail)
            self._render_progress_locked()
            self._emit_nontty_stage_locked(stage_id)

    def mark_stage_warning(self, stage_id: str, detail: str = "") -> None:
        with self._lock:
            if self._tracker is None:
                return
            self._tracker.mark_warning(stage_id, detail=detail)
            self._render_progress_locked()
            self._emit_nontty_stage_locked(stage_id)

    def mark_stage_failed(self, stage_id: str, detail: str = "") -> None:
        with self._lock:
            if self._tracker is None:
                return
            self._tracker.mark_failed(stage_id, detail=detail)
            self._render_progress_locked()
            self._emit_nontty_stage_locked(stage_id)

    def add_warning(self, warning: LauncherWarning) -> None:
        with self._lock:
            if warning.code in self._warning_codes:
                return
            self._warning_codes.add(warning.code)
            self._warnings.append(warning)
            if self._log_sink is not None:
                self._log_sink.write_line("WARNING", f"{warning.title}: {warning.detail}")
            caps = self._caps()
            if caps.is_tty:
                if self._ready_spec is not None:
                    self._render_ready_locked(caps)
                else:
                    self._render_progress_locked()
            else:
                self._emit_nontty_line(f"WARN: {warning.title} - {warning.detail}")
                if warning.action:
                    self._emit_nontty_line(f"  Fix: {warning.action}")

    def show_ready(
        self,
        *,
        target: str,
        dev: bool,
        port: int,
        frontend_port: int,
        browser_opened: bool,
        version: str = "",
    ) -> None:
        self._stop_ticker()
        with self._lock:
            self._tracker = None
            self._clear_ready_state_locked()
            self._ready_spec = _ReadyDashboardSpec(
                target=target,
                dev=dev,
                port=port,
                frontend_port=frontend_port,
                browser_opened=browser_opened,
                version=version or self._version,
            )
            caps = self._caps()
            if caps.is_tty:
                self._render_ready_locked(caps)
            else:
                rendered = format_ready_dashboard(
                    target=target,
                    dev=dev,
                    port=port,
                    frontend_port=frontend_port,
                    browser_opened=browser_opened,
                    version=version or self._version,
                    warnings=self._warnings,
                    stream_logs=True,
                    live_pane=True,
                    capabilities=caps,
                )
                _safe_stream_write(self._stream, rendered)
        if caps.is_tty:
            self._start_ticker()
        else:
            self.restore_terminal()

    def append_service_log(self, prefix: str, color_code: str, message: str) -> None:
        with self._lock:
            if self._ready_spec is None:
                return
            if not strip_ansi(message).strip():
                return
            entry = _ServiceLogEntry(prefix=prefix, color_code=color_code, message=message)
            self._ready_logs.append(entry)
            caps = self._caps()
            if not caps.is_tty:
                self._emit_nontty_line(_format_service_log_entry(entry, caps))
                return
            ticker_alive = (
                self._enable_ticker
                and self._ticker_thread is not None
                and self._ticker_thread.is_alive()
            )
            if ticker_alive and (self._clock() - self._last_ready_paint_at) < 0.06:
                self._ready_dirty = True
            else:
                self._render_ready_locked(caps)

    def show_failure(self, report: FailureReport) -> None:
        self._stop_ticker()
        with self._lock:
            if self._ready_spec is not None:
                self._clear_ready_state_locked()
                self._cleared_once = False
            if report.stage_id and self._tracker is not None:
                self._tracker.mark_failed(report.stage_id)
            caps = self._caps()
            glyphs = self._glyphs(caps)
            red = "\033[1;31m"
            dim = "\033[90m"
            lines: list[str] = []
            if self._tracker is not None and caps.is_tty:
                self._footer = ""
                lines.extend(self._build_progress_lines(caps))
                lines.append("")
            lines.append(_style(f" {glyphs.failed} {report.heading}", red, caps.use_color))
            if report.action_lines:
                lines.append("")
                for action in report.action_lines:
                    lines.append(f"   {action}")
            if report.error_lines:
                lines.append("")
                lines.append(_style("   Recent output:", dim, caps.use_color))
                for err_line in report.error_lines:
                    lines.append(_style(f"   {err_line}", dim, caps.use_color))
            if report.log_path:
                lines.append("")
                lines.append(_style(f"   Full log: {report.log_path}", dim, caps.use_color))
            if report.show_verbose_hint:
                lines.append(_style('   Tip: Run "python run.py --verbose" for full live output.', dim, caps.use_color))
            lines.append("")

            if caps.is_tty:
                self._paint_tty_frame(lines, caps)
            else:
                for line in lines:
                    self._emit_nontty_line(line)
        self.restore_terminal()

    def _steps_to_specs(self, steps: Sequence[Mapping[str, str]]) -> list[StageSpec]:
        specs: list[StageSpec] = []
        for raw in steps:
            step_id = str(raw.get("id") or "")
            if not step_id:
                continue
            label = str(raw.get("label") or step_id)
            raw_status = str(raw.get("status") or "pending")
            mapped = "running" if raw_status == "active" else raw_status
            if mapped not in ("pending", "running", "done", "failed"):
                mapped = "pending"
            specs.append(StageSpec(id=step_id, label=label, weight=10, status=mapped))
        return specs

    def start_self_update(
        self,
        *,
        target_tag: str,
        steps: Sequence[Mapping[str, str]],
        version: str = "",
    ) -> None:
        self._stop_ticker()
        with self._lock:
            if self._ready_spec is not None:
                self._clear_ready_state_locked()
                self._cleared_once = False
            self._subtitle = f"Updating Yonru Clip to {target_tag}"
            raw_ver = version.strip() if version else ""
            if raw_ver and not raw_ver.startswith("v"):
                raw_ver = f"v{raw_ver}"
            self._version = raw_ver or self._version or read_installed_version()
            self._footer = "Updating in place - do not close this window"
            specs = self._steps_to_specs(steps)
            self._tracker = ProgressTracker(specs, clock=self._clock)
            self._last_self_update_statuses = {s.id: s.status for s in specs}
            caps = self._caps()
            if caps.is_tty:
                self._render_progress_locked()
            else:
                self._emit_nontty_line(self._subtitle)
        self._start_ticker()

    def sync_self_update_steps(
        self,
        steps: Sequence[Mapping[str, str]],
        message: str = "",
    ) -> None:
        with self._lock:
            if self._tracker is None:
                return
            for raw in steps:
                step_id = str(raw.get("id") or "")
                stage = self._tracker.stages.get(step_id)
                if stage is None:
                    continue
                raw_status = str(raw.get("status") or "pending")
                mapped = "running" if raw_status == "active" else raw_status
                stage.status = mapped
                if mapped == "running" and message:
                    stage.detail = message
                elif mapped == "done":
                    stage.sub_progress = 1.0
                    stage.detail = ""
                if self._last_self_update_statuses.get(step_id) != mapped:
                    self._last_self_update_statuses[step_id] = mapped
                    self._emit_nontty_stage_locked(step_id)
            self._render_progress_locked()

    def show_shutdown(self) -> None:
        self._stop_ticker()
        with self._lock:
            was_ready = self._ready_spec is not None
            caps = self._caps()
            if was_ready and self._ready_dirty and caps.is_tty:
                self._render_ready_locked(caps)
            self._clear_ready_state_locked()
        self.restore_terminal()
        if was_ready:
            if caps.is_tty:
                _safe_stream_write(self._stream, "\n")
            else:
                self._emit_nontty_line("Stopping Yonru Clip...")
            return
        if caps.is_tty:
            _safe_stream_write(self._stream, _style("\n Stopping Yonru Clip...\n", "\033[90m", caps.use_color))
        else:
            self._emit_nontty_line("Stopping Yonru Clip...")

    def close(self) -> None:
        self._stop_ticker()
        with self._lock:
            self._clear_ready_state_locked()
        self.restore_terminal()


class MockLauncherDisplay(LauncherDisplay):
    """In-memory LauncherDisplay double adapter for deterministic unit testing."""

    def __init__(self) -> None:
        self.events: list[tuple[str, object]] = []
        self.warnings: list[LauncherWarning] = []
        self.failures: list[FailureReport] = []
        self.ready_payload: dict[str, object] | None = None
        self.self_update_started: dict[str, object] | None = None
        self.self_update_syncs: list[dict[str, object]] = []
        self.service_logs: list[tuple[str, str, str]] = []
        self.shutdown_called = False
        self.terminal_restored = False
        self.closed = False

    def start_setup(self, subtitle: str, stages: Sequence[StageSpec], version: str = "") -> None:
        self.events.append(("start_setup", (subtitle, [s.id for s in stages], version)))

    def mark_stage_running(self, stage_id: str, detail: str = "") -> None:
        self.events.append(("running", (stage_id, detail)))

    def update_stage(
        self,
        stage_id: str,
        sub_progress: float | None = None,
        detail: str | None = None,
    ) -> None:
        self.events.append(("update", (stage_id, sub_progress, detail)))

    def mark_stage_done(self, stage_id: str, detail: str = "") -> None:
        self.events.append(("done", (stage_id, detail)))

    def mark_stage_cached(self, stage_id: str, detail: str = "") -> None:
        self.events.append(("cached", (stage_id, detail)))

    def mark_stage_warning(self, stage_id: str, detail: str = "") -> None:
        self.events.append(("warning", (stage_id, detail)))

    def mark_stage_failed(self, stage_id: str, detail: str = "") -> None:
        self.events.append(("failed", (stage_id, detail)))

    def add_warning(self, warning: LauncherWarning) -> None:
        self.warnings.append(warning)
        self.events.append(("add_warning", warning.code))

    def show_ready(
        self,
        *,
        target: str,
        dev: bool,
        port: int,
        frontend_port: int,
        browser_opened: bool,
        version: str = "",
    ) -> None:
        self.ready_payload = {
            "target": target,
            "dev": dev,
            "port": port,
            "frontend_port": frontend_port,
            "browser_opened": browser_opened,
            "version": version,
        }
        self.events.append(("ready", self.ready_payload))

    def append_service_log(self, prefix: str, color_code: str, message: str) -> None:
        entry = (prefix, color_code, message)
        self.service_logs.append(entry)
        self.events.append(("service_log", entry))

    def show_failure(self, report: FailureReport) -> None:
        self.failures.append(report)
        self.events.append(("failure", report.heading))

    def start_self_update(
        self,
        *,
        target_tag: str,
        steps: Sequence[Mapping[str, str]],
        version: str = "",
    ) -> None:
        self.self_update_started = {
            "target_tag": target_tag,
            "steps": list(steps),
            "version": version,
        }
        self.events.append(("start_self_update", self.self_update_started))

    def sync_self_update_steps(
        self,
        steps: Sequence[Mapping[str, str]],
        message: str = "",
    ) -> None:
        payload = {"steps": list(steps), "message": message}
        self.self_update_syncs.append(payload)
        self.events.append(("sync_self_update_steps", payload))

    def show_shutdown(self) -> None:
        self.shutdown_called = True
        self.events.append(("shutdown", None))

    def restore_terminal(self) -> None:
        self.terminal_restored = True
        self.events.append(("restore_terminal", None))

    def close(self) -> None:
        self.closed = True
        self.events.append(("close", None))
