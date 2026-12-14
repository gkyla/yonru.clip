import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))

import launcher_display


def test_log_sink_rotates_previous_log_and_strips_ansi(tmp_path):
    """Opening LauncherLogSink rotates the previous run log and writes clean timestamped lines."""
    log_dir = tmp_path / "logs"
    sink1 = launcher_display.LauncherLogSink(log_dir=str(log_dir))
    path1 = sink1.open()
    assert path1 == str(log_dir / "launcher.log")
    sink1.write_line("setup", "\033[32mInstalled\033[0m fastapi\r\n")
    sink1.close()

    sink2 = launcher_display.LauncherLogSink(log_dir=str(log_dir))
    path2 = sink2.open()
    assert path2 == str(log_dir / "launcher.log")
    sink2.write_line("backend", "Ready on port 8765")
    sink2.close()

    prev_content = (log_dir / "launcher.prev.log").read_text(encoding="utf-8")
    curr_content = (log_dir / "launcher.log").read_text(encoding="utf-8")

    assert "[SETUP] Installed fastapi" in prev_content
    assert "\033[" not in prev_content
    assert "[BACKEND] Ready on port 8765" in curr_content
    assert "Installed fastapi" not in curr_content
    # Writing after close must be safely ignored
    sink2.write_line("backend", "ignored line")

    # Traversal and dot filenames must be rejected
    for bad in ("..", ".", "../evil.log", "sub/a.log", ""):
        try:
            launcher_display.LauncherLogSink(log_dir=str(log_dir), filename=bad)
            raise AssertionError(f"Expected ValueError for unsafe filename: {bad!r}")
        except ValueError:
            pass


def test_clip_visible_error_extraction_version_and_parsers(tmp_path):
    """Verify ANSI-safe clipping, meaningful error filtering, version reading, and sub-progress parsers."""
    clipped = launcher_display.clip_visible("\033[33mHello World\033[0m", 5)
    assert launcher_display.strip_ansi(clipped) == "Hello"
    assert clipped.endswith("\033[0m")

    raw_errors = ["", "   ", "\033[36m⠋\033[0m", "   |   "] + [f"Error line {i}" for i in range(1, 21)]
    extracted = launcher_display.extract_meaningful_error_lines(raw_errors, max_lines=15)
    assert len(extracted) == 15
    assert extracted[0] == "Error line 6"
    assert extracted[-1] == "Error line 20"

    pkg_dir = tmp_path / "frontend"
    pkg_dir.mkdir()
    (pkg_dir / "package.json").write_text('{"name": "frontend", "version": "0.6.0"}', encoding="utf-8")
    assert launcher_display.read_installed_version(str(tmp_path)) == "v0.6.0"
    assert launcher_display.read_installed_version(str(tmp_path / "missing")) == ""

    sub, detail, seen = launcher_display.parse_font_progress("Processing [3/12] Outfit (outfit)...")
    assert sub == 0.25
    assert detail == "3/12 fonts"
    assert seen == 3

    sub2, detail2, seen2 = launcher_display.parse_font_progress("Processing Inter (inter)...", total_fonts=4, seen_count=1)
    assert sub2 == 0.5
    assert detail2 == "2/4 fonts"
    assert seen2 == 2

    rem_sub, rem_detail = launcher_display.parse_remotion_progress("Downloading Chrome Headless Shell 42.6%")
    assert abs((rem_sub or 0.0) - 0.426) < 0.001
    assert rem_detail == "Downloading exporter engine (43%)"

    py_sub, py_detail = launcher_display.parse_python_install_progress("Downloaded 4/18 packages")
    assert abs((py_sub or 0.0) - (4 / 18)) < 0.001
    assert py_detail == "Downloading packages (4/18)"

    py_sub_c, py_detail_c = launcher_display.parse_python_install_progress("Collecting fastapi>=0.115")
    assert py_sub_c is None
    assert py_detail_c == "Fetching fastapi..."
    assert launcher_display.parse_python_install_progress("Installed 24 packages") == (None, "Installed 24 packages")
    assert launcher_display.parse_python_install_progress("Resolved 40 packages") == (None, "Resolved 40 packages")
    assert launcher_display.parse_python_install_progress("Building wheel for numpy") == (None, "Building numpy...")


def test_progress_tracker_weights_only_active_stages_and_caps_running_subprogress():
    """Cached stages contribute zero weight, running stages cap before 100%, and completion reaches 100%."""
    now = [10.0]
    stages = [
        launcher_display.StageSpec("requirements", "Checking system requirements", weight=5),
        launcher_display.StageSpec("backend", "Setting up AI & video engine", weight=25, cached=True),
        launcher_display.StageSpec("frontend", "Preparing studio interface", weight=30, cached=False),
        launcher_display.StageSpec("startup", "Starting Yonru Clip", weight=5),
    ]
    tracker = launcher_display.ProgressTracker(stages, clock=lambda: now[0])

    # Active weights = 5 + 30 + 5 = 40 (backend is cached)
    assert tracker.percent() == 0
    assert tracker.format_elapsed() == "00:00"

    tracker.mark_running("requirements")
    now[0] = 12.0
    tracker.mark_done("requirements")
    assert tracker.percent() == 12  # int(round(5 / 40 * 100)) = 12 or 13 -> 12.5

    # Updating running sub_progress to 1.0 must clamp at 0.95 (never fake 100% while running)
    tracker.mark_running("frontend", detail="Installing packages...")
    tracker.update_stage("frontend", sub_progress=1.0)
    assert tracker.stages["frontend"].sub_progress == 0.95
    assert tracker.percent() < 100

    # Cached stage flipped to running now enters active weight denominator
    tracker.mark_running("backend", detail="Repairing...")
    tracker.mark_warning("frontend", detail="Minor issue")
    assert tracker.percent() < 100

    now[0] = 75.0
    tracker.mark_done("backend")
    tracker.mark_done("startup")
    assert tracker.percent() == 100
    assert tracker.format_elapsed() == "01:05"


def test_terminal_capability_detection_and_brand_gold_modes():
    """Detect TTY, TERM=dumb, NO_COLOR, UTF-8 vs ASCII encoding, and Brand Gold ANSI fallbacks."""
    class _FakeStream:
        def __init__(self, tty: bool, encoding: str):
            self._tty = tty
            self.encoding = encoding

        def isatty(self) -> bool:
            return self._tty

    tc = launcher_display.detect_terminal_capabilities(
        _FakeStream(True, "utf-8"),
        env={"TERM": "xterm-256color", "COLORTERM": "truecolor"},
        columns_fn=lambda: 100,
    )
    assert tc.is_tty is True
    assert tc.use_color is True
    assert tc.color_mode == "truecolor"
    assert tc.use_utf8 is True
    assert tc.columns == 100
    assert launcher_display.build_brand_gold_code(tc.color_mode) == "\033[1;38;2;255;215;0m"

    c256 = launcher_display.detect_terminal_capabilities(
        _FakeStream(True, "ascii"),
        env={"TERM": "xterm-256color"},
        columns_fn=lambda: 20,
    )
    assert c256.color_mode == "ansi256"
    assert c256.use_utf8 is False
    assert c256.columns == 40  # clamped minimum
    assert launcher_display.build_brand_gold_code(c256.color_mode) == "\033[1;38;5;220m"

    c16 = launcher_display.detect_terminal_capabilities(
        _FakeStream(True, "utf-8"),
        env={"TERM": "xterm"},
        columns_fn=lambda: 80,
    )
    assert c16.color_mode == "ansi16"
    assert launcher_display.build_brand_gold_code(c16.color_mode) == "\033[1;33m"

    no_color = launcher_display.detect_terminal_capabilities(
        _FakeStream(True, "utf-8"),
        env={"TERM": "xterm-256color", "NO_COLOR": "1"},
        columns_fn=lambda: 80,
    )
    assert no_color.use_color is False
    assert no_color.color_mode == "none"
    assert launcher_display.build_brand_gold_code(no_color.color_mode) == ""

    dumb = launcher_display.detect_terminal_capabilities(
        _FakeStream(True, "utf-8"),
        env={"TERM": "dumb"},
        columns_fn=lambda: 80,
    )
    assert dumb.is_tty is False
    assert dumb.use_color is False

    piped = launcher_display.detect_terminal_capabilities(
        _FakeStream(False, "utf-8"),
        env={"TERM": "xterm-256color"},
        columns_fn=lambda: 80,
    )
    assert piped.is_tty is False
    assert piped.use_color is False
    assert piped.rows == 24

    sized = launcher_display.detect_terminal_capabilities(
        _FakeStream(True, "utf-8"),
        env={"TERM": "xterm-256color"},
        columns_fn=lambda: 90,
        rows_fn=lambda: 32,
    )
    assert sized.columns == 90
    assert sized.rows == 32

    tiny_rows = launcher_display.detect_terminal_capabilities(
        _FakeStream(True, "utf-8"),
        env={"TERM": "xterm-256color"},
        columns_fn=lambda: 80,
        rows_fn=lambda: 4,
    )
    assert tiny_rows.rows == 10


def test_clip_visible_with_ellipsis_preserves_ansi_and_handles_edge_widths():
    """Ellipsis clipping leaves fitting text untouched, caps overflow with ellipsis + reset, and handles tiny widths."""
    short = "\033[36m[BACKEND]\033[0m ok"
    assert launcher_display.clip_visible(short, 20, ellipsis="…") == short

    long_utf8 = launcher_display.clip_visible("\033[33mHello World\033[0m", 6, ellipsis="…")
    assert launcher_display.strip_ansi(long_utf8) == "Hello…"
    assert long_utf8.endswith("\033[0m")

    long_ascii = launcher_display.clip_visible("\033[32mABCDEFGHIJ\033[0m", 7, ellipsis="...")
    assert launcher_display.strip_ansi(long_ascii) == "ABCD..."
    assert long_ascii.endswith("\033[0m")

    assert launcher_display.clip_visible("Hello World", 2, ellipsis="...") == ".."
    assert launcher_display.clip_visible("Hello World", 0, ellipsis="…") == ""

    cjk_clipped = launcher_display.clip_visible("\033[33m日本語abc\033[0m", 6, ellipsis="…")
    assert launcher_display.strip_ansi(cjk_clipped) == "日本…"
    assert cjk_clipped.endswith("\033[0m")

    emoji_clipped = launcher_display.clip_visible("🎬🔥Clip", 6, ellipsis="...")
    assert emoji_clipped == "🎬..."
    assert launcher_display.clip_visible("🎬🔥Clip", 8, ellipsis="…") == "🎬🔥Clip"


def _make_capture_stream(is_tty: bool = True, encoding: str = "utf-8"):
    class _CaptureStream:
        def __init__(self):
            self.chunks: list[str] = []
            self.encoding = encoding

        def isatty(self) -> bool:
            return is_tty

        def write(self, data: str) -> int:
            self.chunks.append(data)
            return len(data)

        def flush(self) -> None:
            pass

        def text(self) -> str:
            return "".join(self.chunks)

    return _CaptureStream()


def test_terminal_display_renders_setup_sticky_warnings_ready_and_failure():
    """Verify TTY setup screen, cached dimming, sticky warnings across setup+ready, cursor restore, and failure card."""
    stream = _make_capture_stream(is_tty=True, encoding="utf-8")
    caps = launcher_display.TerminalCapabilities(
        is_tty=True, use_color=True, color_mode="truecolor", use_utf8=True, columns=90
    )
    now = [0.0]
    display = launcher_display.TerminalLauncherDisplay(
        stream=stream, capabilities=caps, clock=lambda: now[0], enable_ticker=False
    )
    stages = [
        launcher_display.StageSpec("requirements", "Checking system requirements", weight=5),
        launcher_display.StageSpec("backend", "Setting up AI & video engine", weight=25, cached=True),
        launcher_display.StageSpec("exporter", "Preparing video exporter", weight=20),
    ]
    display.start_setup(subtitle="Updating workspace", stages=stages, version="v0.6.0")
    display.mark_stage_running("requirements")
    display.add_warning(
        launcher_display.LauncherWarning(
            code="missing_ffmpeg",
            title="FFmpeg not found",
            detail="Video cutting & export need FFmpeg.",
            action="brew install ffmpeg",
        )
    )
    # Duplicate warning code must deduplicate cleanly
    display.add_warning(
        launcher_display.LauncherWarning(
            code="missing_ffmpeg",
            title="FFmpeg not found",
            detail="Video cutting & export need FFmpeg.",
            action="brew install ffmpeg",
        )
    )
    display.mark_stage_done("requirements")
    display.mark_stage_running("exporter", detail="Downloading exporter engine (50%)")
    display.update_stage("exporter", sub_progress=0.5, detail="Downloading exporter engine (50%)")
    now[0] = 12.0
    display.mark_stage_warning("exporter", detail="Retry on next launch")

    setup_out = stream.text()
    assert "\033[?25l" in setup_out  # hides cursor
    assert "\033[1;38;2;255;215;0m" in setup_out  # Brand Gold logo
    assert "v0.6.0" in setup_out
    assert "Updating workspace" in setup_out
    assert "(already ready)" in setup_out
    assert "FFmpeg not found" in setup_out
    assert setup_out.count("FFmpeg not found") >= 1
    assert "Press Ctrl+C to cancel" in setup_out

    # Ready Dashboard keeps sticky warnings, shows live log hint, and keeps cursor hidden while repainting
    stream.chunks.clear()
    display.show_ready(
        target="all",
        dev=False,
        port=8765,
        frontend_port=3765,
        browser_opened=True,
        version="v0.6.0",
    )
    ready_out = stream.text()
    assert "http://localhost:8765" in ready_out
    assert "opened in your browser" in ready_out
    assert "Logs:" not in ready_out
    assert "/tmp/launcher.log" not in ready_out
    assert "FFmpeg not found" in ready_out
    assert "Live logs below. Press Ctrl+C to stop." in ready_out
    assert "\033[?25h" not in ready_out  # cursor stays hidden during active ready pane

    # Failure card renders trailing lines, log path, and --verbose hint
    stream.chunks.clear()
    display.show_failure(
        launcher_display.FailureReport(
            heading="Setup failed while preparing exporter",
            stage_id="exporter",
            error_lines=["network timeout"],
            action_lines=["Check your internet connection."],
            log_path="/tmp/launcher.log",
            show_verbose_hint=True,
        )
    )
    fail_out = stream.text()
    assert "Setup failed while preparing exporter" in fail_out
    assert "network timeout" in fail_out
    assert "Check your internet connection." in fail_out
    assert "/tmp/launcher.log" in fail_out
    assert "python run.py --verbose" in fail_out
    assert "\033[?25h" in fail_out
    display.close()


def test_terminal_display_narrow_ascii_and_nontty_modes():
    """Narrow terminals use compact header and clip widths; ASCII drops UTF-8; non-TTY emits plain lines."""
    # Narrow ASCII + NO_COLOR
    narrow_stream = _make_capture_stream(is_tty=True, encoding="ascii")
    narrow_caps = launcher_display.TerminalCapabilities(
        is_tty=True, use_color=False, color_mode="none", use_utf8=False, columns=46
    )
    narrow = launcher_display.TerminalLauncherDisplay(
        stream=narrow_stream, capabilities=narrow_caps, enable_ticker=False
    )
    narrow.start_setup(
        subtitle="First-time setup",
        stages=[launcher_display.StageSpec("backend", "Setting up AI & video engine with a very long label", weight=25)],
        version="v0.6.0",
    )
    narrow.mark_stage_done("backend")
    out = narrow_stream.text()
    assert "Yonru Clip v0.6.0" in out
    assert "__   __" not in out  # Doom logo hidden below 52 cols
    assert "█" not in out and "✓" not in out
    assert "OK" in out
    assert "\033[38;" not in out
    for raw_line in out.split("\n"):
        cleaned = launcher_display.strip_ansi(raw_line).replace("\r", "")
        assert len(cleaned) < 46
    narrow.close()

    # Non-TTY piped milestones
    piped_stream = _make_capture_stream(is_tty=False, encoding="utf-8")
    piped_caps = launcher_display.TerminalCapabilities(
        is_tty=False, use_color=False, color_mode="none", use_utf8=True, columns=80
    )
    piped = launcher_display.TerminalLauncherDisplay(
        stream=piped_stream, capabilities=piped_caps, enable_ticker=False
    )
    piped.start_setup(
        subtitle="Starting up",
        stages=[
            launcher_display.StageSpec("requirements", "Checking system requirements", weight=5),
            launcher_display.StageSpec("backend", "Setting up AI & video engine", weight=25, cached=True),
        ],
        version="v0.6.0",
    )
    piped.mark_stage_running("requirements")
    piped.mark_stage_done("requirements")
    piped.show_ready(
        target="all",
        dev=False,
        port=8765,
        frontend_port=3765,
        browser_opened=False,
        version="v0.6.0",
    )
    piped_out = piped_stream.text()
    assert "\033[" not in piped_out
    assert "__   __" not in piped_out
    assert "Yonru Clip v0.6.0" in piped_out
    assert "Checking system requirements" in piped_out
    assert "http://localhost:8765" in piped_out
    piped.close()


def test_terminal_display_self_update_and_closed_pty_safety():
    """Self-update renders ordered steps and closed PTY streams never raise during shutdown or restore."""
    stream = _make_capture_stream(is_tty=True, encoding="utf-8")
    caps = launcher_display.TerminalCapabilities(
        is_tty=True, use_color=True, color_mode="ansi256", use_utf8=True, columns=90
    )
    display = launcher_display.TerminalLauncherDisplay(
        stream=stream, capabilities=caps, enable_ticker=False
    )
    steps = [
        {"id": "stopping_services", "label": "Stopping services", "status": "done"},
        {"id": "fetching_tags", "label": "Fetching release tag v0.7.0", "status": "active"},
        {"id": "restarting", "label": "Restarting Yonru", "status": "pending"},
    ]
    display.start_self_update(target_tag="v0.7.0", steps=steps, version="v0.6.0")
    display.sync_self_update_steps(steps, message="Fetching release tag v0.7.0...")
    upd_out = stream.text()
    assert "Updating Yonru Clip to v0.7.0" in upd_out
    assert "Fetching release tag v0.7.0" in upd_out
    display.close()

    # Closed PTY write errors must be swallowed cleanly
    class _BrokenStream:
        encoding = "utf-8"

        def isatty(self) -> bool:
            return True

        def write(self, _data: str) -> int:
            raise OSError(5, "Input/output error")

        def flush(self) -> None:
            raise OSError(5, "Input/output error")

    broken = launcher_display.TerminalLauncherDisplay(
        stream=_BrokenStream(), capabilities=caps, enable_ticker=False
    )
    broken.start_setup(
        subtitle="Starting up",
        stages=[launcher_display.StageSpec("startup", "Starting Yonru Clip", weight=5)],
        version="v0.6.0",
    )
    broken.show_shutdown()
    broken.restore_terminal()
    broken.close()


def _extract_last_frame(raw_stream: str) -> str:
    """Return the final painted ANSI frame starting after the last home/clear sequence."""
    idx_clear = raw_stream.rfind("\033[2J\033[H")
    idx_home = raw_stream.rfind("\033[H")
    if idx_clear != -1 and idx_clear + len("\033[2J") == idx_home:
        return raw_stream[idx_clear + len("\033[2J\033[H") :]
    if idx_home != -1:
        return raw_stream[idx_home + len("\033[H") :]
    return raw_stream


def test_ready_dashboard_pins_header_rolls_logs_and_prevents_scroll():
    """On a 90x24 TTY, the full Doom logo stays pinned while only newest 6 log lines show without overflow newline."""
    stream = _make_capture_stream(is_tty=True, encoding="utf-8")
    caps = launcher_display.TerminalCapabilities(
        is_tty=True, use_color=True, color_mode="truecolor", use_utf8=True, columns=90, rows=24
    )
    display = launcher_display.TerminalLauncherDisplay(
        stream=stream, capabilities=caps, enable_ticker=False
    )
    display.show_ready(
        target="all",
        dev=False,
        port=8765,
        frontend_port=3765,
        browser_opened=True,
        version="v0.6.0",
    )
    initial_frame = _extract_last_frame(stream.text())
    assert "__   __" in initial_frame
    assert "Live logs below. Press Ctrl+C to stop." in initial_frame
    assert "[BACKEND]" not in initial_frame

    stream.chunks.clear()
    for i in range(1, 11):
        display.append_service_log("[BACKEND]", "36", f"INFO: request {i}")

    last_chunk = stream.chunks[-1]
    assert last_chunk.startswith("\033[H")
    assert not last_chunk.endswith("\n")  # full 24-row frame must not emit trailing newline
    frame_body = last_chunk[len("\033[H") :]
    if frame_body.endswith("\033[J"):
        frame_body = frame_body[: -len("\033[J")]
    rows = frame_body.split("\n")
    assert len(rows) == 24
    plain = launcher_display.strip_ansi(frame_body)
    assert "__   __" in plain
    assert "http://localhost:8765" in plain
    assert "Live logs below. Press Ctrl+C to stop." in plain
    assert "INFO: request 2" not in plain
    for n in range(3, 11):
        assert f"INFO: request {n}" in plain
    assert "\033[36m[BACKEND]\033[0m" in frame_body
    display.close()


def test_ready_dashboard_auto_compacts_header_for_short_heights_and_sticky_warnings():
    """Switch to 1-line Brand Gold header when fewer than 4 log rows fit, preserving full logo when >= 4 fit."""
    # Short terminal (90x19, no warnings: full header=16 -> 3 log rows < 4) => compact
    short_stream = _make_capture_stream(is_tty=True, encoding="utf-8")
    short_caps = launcher_display.TerminalCapabilities(
        is_tty=True, use_color=True, color_mode="truecolor", use_utf8=True, columns=90, rows=19
    )
    short_disp = launcher_display.TerminalLauncherDisplay(
        stream=short_stream, capabilities=short_caps, enable_ticker=False
    )
    short_disp.show_ready(
        target="all", dev=False, port=8765, frontend_port=3765, browser_opened=False, version="v0.6.0"
    )
    for i in range(1, 13):
        short_disp.append_service_log("[BACKEND]", "36", f"line {i}")
    short_frame = _extract_last_frame(short_stream.text())
    assert "__   __" not in short_frame
    assert "Yonru Clip v0.6.0" in launcher_display.strip_ansi(short_frame)
    assert "\033[1;38;2;255;215;0m" in short_frame
    assert "line 2" in short_frame and "line 12" in short_frame
    assert "line 1\n" not in launcher_display.strip_ansi(short_frame)
    short_disp.close()

    # Standard height (90x24) WITH sticky warning (full header=20 -> 4 log rows >= 4) => full logo
    warn_full_stream = _make_capture_stream(is_tty=True, encoding="utf-8")
    warn_full_caps = launcher_display.TerminalCapabilities(
        is_tty=True, use_color=True, color_mode="truecolor", use_utf8=True, columns=90, rows=24
    )
    warn_full_disp = launcher_display.TerminalLauncherDisplay(
        stream=warn_full_stream, capabilities=warn_full_caps, enable_ticker=False
    )
    warn_full_disp.add_warning(
        launcher_display.LauncherWarning(
            code="missing_ffmpeg",
            title="FFmpeg not found",
            detail="Install FFmpeg to export clips.",
            action="brew install ffmpeg",
        )
    )
    warn_full_disp.show_ready(
        target="all", dev=False, port=8765, frontend_port=3765, browser_opened=False, version="v0.6.0"
    )
    warn_full_plain = launcher_display.strip_ansi(_extract_last_frame(warn_full_stream.text()))
    assert "__   __" in warn_full_plain
    assert "FFmpeg not found" in warn_full_plain
    warn_full_disp.close()

    # Tight height (90x23) WITH sticky warning (full header=20 -> 3 log rows < 4) => compact
    warn_stream = _make_capture_stream(is_tty=True, encoding="utf-8")
    warn_caps = launcher_display.TerminalCapabilities(
        is_tty=True, use_color=True, color_mode="truecolor", use_utf8=True, columns=90, rows=23
    )
    warn_disp = launcher_display.TerminalLauncherDisplay(
        stream=warn_stream, capabilities=warn_caps, enable_ticker=False
    )
    warn_disp.add_warning(
        launcher_display.LauncherWarning(
            code="missing_ffmpeg",
            title="FFmpeg not found",
            detail="Install FFmpeg to export clips.",
            action="brew install ffmpeg",
        )
    )
    warn_disp.show_ready(
        target="all", dev=False, port=8765, frontend_port=3765, browser_opened=False, version="v0.6.0"
    )
    for i in range(1, 13):
        warn_disp.append_service_log("[SERVER]", "32", f"evt {i}")
    warn_frame = _extract_last_frame(warn_stream.text())
    warn_plain = launcher_display.strip_ansi(warn_frame)
    assert "__   __" not in warn_plain
    assert "FFmpeg not found" in warn_plain
    assert "evt 2" in warn_plain and "evt 12" in warn_plain
    assert "evt 1\n" not in warn_plain
    warn_disp.close()


def test_ready_dashboard_clips_long_lines_sanitizes_control_ansi_and_respects_no_color():
    """Long log lines clip to cols-1 with ellipsis, rogue cursor ANSI is stripped, and NO_COLOR removes all ANSI."""
    utf8_stream = _make_capture_stream(is_tty=True, encoding="utf-8")
    utf8_caps = launcher_display.TerminalCapabilities(
        is_tty=True, use_color=True, color_mode="truecolor", use_utf8=True, columns=46, rows=24
    )
    disp = launcher_display.TerminalLauncherDisplay(
        stream=utf8_stream, capabilities=utf8_caps, enable_ticker=False
    )
    disp.show_ready(
        target="all", dev=False, port=8765, frontend_port=3765, browser_opened=False, version="v0.6.0"
    )
    disp.append_service_log(
        "[BACKEND]",
        "36",
        "\033[2J\033[H\r\033[32mINFO:\033[0m " + ("x" * 80),
    )
    frame_chunk = utf8_stream.chunks[-1]
    assert "\033[2J" not in frame_chunk[len("\033[H") :]
    assert "\r" not in frame_chunk
    last_row = frame_chunk.removesuffix("\n\033[J").removesuffix("\033[J").split("\n")[-1].removeprefix("\033[2K")
    assert "\033[32mINFO:\033[0m" in last_row
    plain_last = launcher_display.strip_ansi(last_row)
    assert len(plain_last) == 45
    assert plain_last.endswith("…")
    disp.close()

    # ASCII + NO_COLOR
    ascii_stream = _make_capture_stream(is_tty=True, encoding="ascii")
    ascii_caps = launcher_display.TerminalCapabilities(
        is_tty=True, use_color=False, color_mode="none", use_utf8=False, columns=46, rows=24
    )
    ascii_disp = launcher_display.TerminalLauncherDisplay(
        stream=ascii_stream, capabilities=ascii_caps, enable_ticker=False
    )
    ascii_disp.show_ready(
        target="all", dev=False, port=8765, frontend_port=3765, browser_opened=False, version="v0.6.0"
    )
    ascii_disp.append_service_log("[BACKEND]", "36", "\033[32mINFO:\033[0m " + ("y" * 80))
    ascii_frame = ascii_stream.chunks[-1]
    ascii_last = ascii_frame.removesuffix("\n\033[J").removesuffix("\033[J").split("\n")[-1].removeprefix("\033[2K")
    assert "\033[" not in ascii_last
    assert len(ascii_last) == 45
    assert ascii_last.endswith("...")
    ascii_disp.close()


def test_ready_dashboard_adapts_on_resize_without_losing_history(monkeypatch):
    """Dynamic terminal resize switches compact/full header and re-clips buffered logs from history."""
    size = [(90, 24)]
    monkeypatch.setattr(launcher_display.shutil, "get_terminal_size", lambda fallback=(80, 24): os.terminal_size(size[0]))
    monkeypatch.setenv("TERM", "xterm-256color")
    monkeypatch.delenv("NO_COLOR", raising=False)

    stream = _make_capture_stream(is_tty=True, encoding="utf-8")
    disp = launcher_display.TerminalLauncherDisplay(stream=stream, capabilities=None, enable_ticker=False)
    disp.show_ready(
        target="all", dev=False, port=8765, frontend_port=3765, browser_opened=False, version="v0.6.0"
    )
    for i in range(1, 11):
        disp.append_service_log("[BACKEND]", "36", f"msg-{i:02d} " + ("z" * 45))

    # Shrink to narrow + short -> forces clear, compact header, tight clipping
    size[0] = (46, 18)
    stream.chunks.clear()
    disp.append_service_log("[BACKEND]", "36", "msg-11 short")
    shrunk = stream.chunks[-1]
    assert shrunk.startswith("\033[2J\033[H")
    assert "__   __" not in launcher_display.strip_ansi(shrunk)
    assert "msg-11 short" in launcher_display.strip_ansi(shrunk)

    # Expand back to tall + wide -> restores Doom logo and earlier buffered entries
    size[0] = (100, 30)
    stream.chunks.clear()
    disp.append_service_log("[BACKEND]", "36", "msg-12 wide")
    expanded = stream.chunks[-1]
    assert expanded.startswith("\033[2J\033[H")
    expanded_plain = launcher_display.strip_ansi(expanded)
    assert "__   __" in expanded_plain
    assert "msg-05 " in expanded_plain
    assert "msg-12 wide" in expanded_plain
    assert "…" not in expanded_plain
    disp.close()


def test_ready_dashboard_nontty_streams_plain_lines_after_summary():
    """In non-TTY mode, show_ready writes a plain summary and append_service_log streams plain lines immediately."""
    stream = _make_capture_stream(is_tty=False, encoding="utf-8")
    caps = launcher_display.TerminalCapabilities(
        is_tty=False, use_color=False, color_mode="none", use_utf8=True, columns=80, rows=24
    )
    disp = launcher_display.TerminalLauncherDisplay(stream=stream, capabilities=caps, enable_ticker=False)
    disp.show_ready(
        target="all", dev=False, port=8765, frontend_port=3765, browser_opened=False, version="v0.6.0"
    )
    disp.append_service_log("[BACKEND]", "36", "\033[32mINFO:\033[0m ok")
    disp.append_service_log("[BACKEND]", "36", "")
    disp.append_service_log("[BACKEND]", "36", "   ")
    disp.append_service_log("[BACKEND]", "36", "\033[0m  \r")
    out = stream.text()
    assert "\033[" not in out
    assert "__   __" not in out
    assert "Live logs below. Press Ctrl+C to stop." in out
    assert out.endswith("[BACKEND] INFO: ok\n")
    disp.close()

    # Blank/whitespace/ANSI-only lines must also be skipped in TTY mode without repainting bare prefixes
    tty_stream = _make_capture_stream(is_tty=True, encoding="utf-8")
    tty_caps = launcher_display.TerminalCapabilities(
        is_tty=True, use_color=True, color_mode="truecolor", use_utf8=True, columns=80, rows=24
    )
    tty_disp = launcher_display.TerminalLauncherDisplay(stream=tty_stream, capabilities=tty_caps, enable_ticker=False)
    tty_disp.show_ready(
        target="all", dev=False, port=8765, frontend_port=3765, browser_opened=False, version="v0.6.0"
    )
    tty_stream.chunks.clear()
    tty_disp.append_service_log("[BACKEND]", "36", "")
    tty_disp.append_service_log("[BACKEND]", "36", "   ")
    tty_disp.append_service_log("[BACKEND]", "36", "\033[0m  \r")
    assert tty_stream.chunks == []
    tty_disp.close()


def test_ready_dashboard_transitions_to_failure_self_update_and_clean_shutdown():
    """Verify failure clears screen & restores cursor, self-update exits ready mode, and shutdown keeps last frame."""
    caps = launcher_display.TerminalCapabilities(
        is_tty=True, use_color=True, color_mode="truecolor", use_utf8=True, columns=90, rows=24
    )

    # 1. Crash -> Failure Card
    fail_stream = _make_capture_stream(is_tty=True, encoding="utf-8")
    fail_disp = launcher_display.TerminalLauncherDisplay(stream=fail_stream, capabilities=caps, enable_ticker=False)
    fail_disp.show_ready(
        target="all", dev=False, port=8765, frontend_port=3765, browser_opened=True, version="v0.6.0"
    )
    fail_disp.append_service_log("[BACKEND]", "36", "serving")
    fail_stream.chunks.clear()
    fail_disp.show_failure(
        launcher_display.FailureReport(
            heading="Backend exited unexpectedly (code 1)",
            error_lines=["RuntimeError: boom"],
            log_path="/tmp/launcher.log",
            show_verbose_hint=True,
        )
    )
    fail_out = fail_stream.text()
    assert fail_out.startswith("\033[2J\033[H")
    assert "Backend exited unexpectedly (code 1)" in fail_out
    assert "RuntimeError: boom" in fail_out
    assert "python run.py --verbose" in fail_out
    assert "\033[?25h" in fail_out
    fail_stream.chunks.clear()
    fail_disp.append_service_log("[BACKEND]", "36", "ignored after failure")
    assert fail_stream.chunks == []
    fail_disp.close()

    # 2. Self-Update transition
    upd_stream = _make_capture_stream(is_tty=True, encoding="utf-8")
    upd_disp = launcher_display.TerminalLauncherDisplay(stream=upd_stream, capabilities=caps, enable_ticker=False)
    upd_disp.show_ready(
        target="all", dev=False, port=8765, frontend_port=3765, browser_opened=True, version="v0.6.0"
    )
    upd_stream.chunks.clear()
    upd_disp.start_self_update(
        target_tag="v0.7.0",
        steps=[{"id": "stopping_services", "label": "Stopping services", "status": "active"}],
        version="v0.6.0",
    )
    upd_out = upd_stream.text()
    assert upd_out.startswith("\033[2J\033[H")
    assert "Updating Yonru Clip to v0.7.0" in upd_out
    upd_stream.chunks.clear()
    upd_disp.append_service_log("[BACKEND]", "36", "ignored during update")
    assert upd_stream.chunks == []
    upd_disp.close()

    # 3. Clean Ctrl+C shutdown keeps last frame intact, restores cursor, emits newline
    stop_stream = _make_capture_stream(is_tty=True, encoding="utf-8")
    stop_disp = launcher_display.TerminalLauncherDisplay(stream=stop_stream, capabilities=caps, enable_ticker=False)
    stop_disp.show_ready(
        target="all", dev=False, port=8765, frontend_port=3765, browser_opened=True, version="v0.6.0"
    )
    stop_disp.append_service_log("[BACKEND]", "36", "last live line")
    stop_stream.chunks.clear()
    stop_disp.show_shutdown()
    stop_out = stop_stream.text()
    assert "\033[2J" not in stop_out
    assert "\033[?25h" in stop_out
    assert stop_out.endswith("\n")
    stop_disp.close()




