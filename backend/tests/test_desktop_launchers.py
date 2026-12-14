import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
POSIX_LAUNCHERS = ("yonru-clip_macos.command", "yonru-clip_linux.sh")
IS_WINDOWS = os.name == "nt"


def _copy_launcher(dest_dir: Path, launcher_name: str) -> Path:
    dest_dir.mkdir(parents=True, exist_ok=True)
    target = dest_dir / launcher_name
    shutil.copy2(REPO_ROOT / launcher_name, target)
    target.chmod(0o755)
    return target


def _clean_posix_env(**extra: str | None) -> dict[str, str]:
    env = os.environ.copy()
    env.pop("DISPLAY", None)
    env.pop("WAYLAND_DISPLAY", None)
    env.pop("YONRU_LAUNCHER_IN_TERMINAL", None)
    for key, value in extra.items():
        if value is None:
            env.pop(key, None)
        else:
            env[key] = value
    return env


def test_gitattributes_and_launcher_line_endings_and_permissions():
    """Verify .gitattributes rules, launcher line endings (CRLF vs LF), and POSIX execute bits."""
    gitattributes = (REPO_ROOT / ".gitattributes").read_text(encoding="utf-8")
    assert "*.bat text eol=crlf" in gitattributes
    assert "*.command text eol=lf" in gitattributes
    assert "*.sh text eol=lf" in gitattributes

    bat_bytes = (REPO_ROOT / "yonru-clip_windows.bat").read_bytes()
    assert b"\r\n" in bat_bytes
    assert b"\n" not in bat_bytes.replace(b"\r\n", b"")

    for name in POSIX_LAUNCHERS:
        launcher_path = REPO_ROOT / name
        raw = launcher_path.read_bytes()
        assert b"\r" not in raw, f"{name} must use LF line endings"
        assert raw.startswith(b"#!/usr/bin/env bash\n")
        if not IS_WINDOWS:
            assert (launcher_path.stat().st_mode & 0o111) == 0o111, f"{name} must be executable"


@pytest.mark.skipif(IS_WINDOWS, reason="POSIX bash syntax check runs on macOS/Linux")
@pytest.mark.parametrize("launcher_name", POSIX_LAUNCHERS)
def test_posix_launchers_pass_bash_syntax_check(launcher_name: str):
    """Verify POSIX Desktop Launchers pass bash -n syntax validation."""
    res = subprocess.run(
        ["bash", "-n", str(REPO_ROOT / launcher_name)],
        capture_output=True,
        text=True,
    )
    assert res.returncode == 0, res.stderr


@pytest.mark.skipif(IS_WINDOWS, reason="POSIX shell execution runs on macOS/Linux")
@pytest.mark.parametrize("launcher_name", POSIX_LAUNCHERS)
def test_posix_launchers_reject_cli_arguments(launcher_name: str):
    """Desktop Launchers only start production mode and reject CLI arguments like --dev."""
    res = subprocess.run(
        [str(REPO_ROOT / launcher_name), "--dev"],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
    )
    assert res.returncode == 1
    assert "production mode" in res.stderr.lower()
    assert "--dev" in res.stderr


@pytest.mark.skipif(IS_WINDOWS, reason="POSIX shell execution runs on macOS/Linux")
@pytest.mark.parametrize("launcher_name", POSIX_LAUNCHERS)
def test_posix_launchers_fail_clearly_when_run_py_missing(tmp_path: Path, launcher_name: str):
    """Desktop Launchers fail with a clear hint if copied outside the folder containing run.py."""
    copied = _copy_launcher(tmp_path / "isolated", launcher_name)
    res = subprocess.run(
        [str(copied)],
        env=_clean_posix_env(),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
    )
    assert res.returncode == 1
    assert "run.py" in res.stderr


@pytest.mark.skipif(IS_WINDOWS, reason="POSIX shell execution runs on macOS/Linux")
@pytest.mark.parametrize("launcher_name", POSIX_LAUNCHERS)
def test_posix_launchers_resolve_symlinks_run_production_only_and_propagate_exit_codes(
    tmp_path: Path,
    launcher_name: str,
):
    """Desktop Launchers follow symlinks with spaces, clear VIRTUAL_ENV, launch run.py without flags, and propagate exit codes."""
    workspace = tmp_path / "Yonru Workspace"
    real_launcher = _copy_launcher(workspace, launcher_name)
    (workspace / "backend" / "venv").mkdir(parents=True)
    stub_run_py = workspace / "run.py"
    stub_run_py.write_text(
        (
            "import json, os, sys\n"
            "print(json.dumps({\n"
            "    'cwd': os.getcwd(),\n"
            "    'argv': sys.argv[1:],\n"
            "    'prefix': os.path.abspath(sys.prefix),\n"
            "    'virtual_env': os.environ.get('VIRTUAL_ENV'),\n"
            "}))\n"
            "sys.exit(int(os.environ.get('STUB_EXIT_CODE', '0')))\n"
        ),
        encoding="utf-8",
    )

    shortcut_dir = tmp_path / "My Shortcuts"
    shortcut_dir.mkdir()
    symlink_path = shortcut_dir / launcher_name
    symlink_path.symlink_to(real_launcher)

    env = _clean_posix_env(
        VIRTUAL_ENV=str(workspace / "backend" / "venv"),
        STUB_EXIT_CODE="0",
    )
    ok_res = subprocess.run(
        [str(symlink_path)],
        env=env,
        cwd=str(shortcut_dir),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
    )
    assert ok_res.returncode == 0, ok_res.stderr
    payload = json.loads(ok_res.stdout.strip())
    assert payload["cwd"] == os.path.realpath(workspace)
    assert payload["argv"] == []
    assert payload["virtual_env"] is None
    assert not payload["prefix"].startswith(os.path.realpath(workspace / "backend" / "venv"))

    err_env = _clean_posix_env(STUB_EXIT_CODE="5")
    err_res = subprocess.run(
        [str(symlink_path)],
        env=err_env,
        cwd=str(shortcut_dir),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
    )
    assert err_res.returncode == 5
    assert "exit code 5" in err_res.stderr.lower()


@pytest.mark.skipif(IS_WINDOWS, reason="Linux GUI terminal relaunch runs on POSIX")
def test_linux_launcher_auto_relaunches_in_terminal_when_no_tty_and_display_set(tmp_path: Path):
    """When launched without a TTY in a graphical session, yonru-clip_linux.sh re-launches inside a terminal emulator."""
    workspace = tmp_path / "Yonru Linux"
    real_launcher = _copy_launcher(workspace, "yonru-clip_linux.sh")
    (workspace / "run.py").write_text("print('should run inside terminal')\n", encoding="utf-8")

    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    marker_file = tmp_path / "terminal_marker.json"
    fake_term = fake_bin / "x-terminal-emulator"
    fake_term.write_text(
        (
            "#!/usr/bin/env python3\n"
            "import json, os, sys\n"
            "with open(os.environ['MARKER_FILE'], 'w', encoding='utf-8') as f:\n"
            "    json.dump({'in_terminal': os.environ.get('YONRU_LAUNCHER_IN_TERMINAL'), 'argv': sys.argv[1:]}, f)\n"
        ),
        encoding="utf-8",
    )
    fake_term.chmod(0o755)

    env = _clean_posix_env(
        PATH=f"{fake_bin}{os.pathsep}{os.environ['PATH']}",
        DISPLAY=":0",
        MARKER_FILE=str(marker_file),
    )
    res = subprocess.run(
        [str(real_launcher)],
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
    )
    assert res.returncode == 0, res.stderr
    assert marker_file.is_file()
    marker = json.loads(marker_file.read_text(encoding="utf-8"))
    assert marker["in_terminal"] == "1"
    assert marker["argv"] == ["-e", os.path.realpath(real_launcher)]


def test_windows_launcher_static_contract():
    """Verify yonru-clip_windows.bat enforces UTF-8, production-only args, run.py check, system Python 3.10+, and pause-on-error."""
    content = (REPO_ROOT / "yonru-clip_windows.bat").read_text(encoding="utf-8")
    assert "chcp 65001" in content
    assert 'set "PYTHONUTF8=1"' in content
    assert 'set "PYTHONIOENCODING=utf-8"' in content
    assert 'if not "%~1"=="" goto :reject_args' in content
    assert "python run.py --dev" in content
    assert 'if not exist "run.py" goto :missing_runpy' in content
    assert 'set "VIRTUAL_ENV="' in content
    assert "sys.version_info >= (3, 10)" in content
    assert "sys.version_info < (3, 13)" in content
    assert "os.path.splitdrive" in content
    assert "py -3.12 -c" in content
    assert "py -3.11 -c" in content
    assert "py -3.10 -c" in content
    assert "py -3 -c" in content
    assert "python -c" in content
    assert "python3 -c" in content
    assert "PY_CHECK_313" in content
    assert "uv" in content
    assert "%PYTHON_CMD% run.py" in content
    assert "%*" not in content
    assert 'if not "%EXIT_CODE%"=="0"' in content
    assert "pause" in content


def test_windows_python_probe_handles_cross_drive_paths():
    """Windows PY_CHECK and PY_CHECK_313 handle cross-drive paths and 3.10-3.12 vs 3.13+ bounds."""
    import ntpath
    import types

    content = (REPO_ROOT / "yonru-clip_windows.bat").read_text(encoding="utf-8")

    def _extract_body(var_name: str) -> str:
        prefix = f'set "{var_name}='
        line = next(ln for ln in content.splitlines() if ln.startswith(prefix))
        snippet = line[len(prefix) : -1]
        assert snippet.startswith("import os, sys; ")
        return snippet[len("import os, sys; ") :]

    body = _extract_body("PY_CHECK")
    body_313 = _extract_body("PY_CHECK_313")

    def _eval_probe(script_body: str, repo_dir: str, sys_prefix: str, version_tuple=(3, 12, 6)) -> int:
        ns_os = types.SimpleNamespace(
            path=types.SimpleNamespace(
                abspath=lambda p: repo_dir if p == "." else p,
                normcase=ntpath.normcase,
                splitdrive=ntpath.splitdrive,
                join=ntpath.join,
                commonpath=ntpath.commonpath,
            )
        )
        ns_sys = types.SimpleNamespace(prefix=sys_prefix, version_info=version_tuple)
        try:
            exec(compile(script_body, "PY_CHECK", "exec"), {"os": ns_os, "sys": ns_sys})
        except SystemExit as exc:
            assert isinstance(exc.code, int)
            return exc.code
        raise AssertionError("PY_CHECK must exit via SystemExit")

    # Cross-drive system Python 3.12 (repo on D:\, Python on C:\) must succeed
    assert _eval_probe(body, r"D:\yonru.clip", r"C:\Program Files\Python312", (3, 12, 6)) == 0
    # Python 3.13 rejected by PY_CHECK, accepted by PY_CHECK_313 (used only when uv is present)
    assert _eval_probe(body, r"D:\yonru.clip", r"C:\Program Files\Python313", (3, 13, 0)) == 1
    assert _eval_probe(body_313, r"D:\yonru.clip", r"C:\Program Files\Python313", (3, 13, 0)) == 0
    # Managed backend\venv on same drive must be rejected
    assert _eval_probe(body, r"D:\yonru.clip", r"D:\yonru.clip\backend\venv", (3, 12, 6)) == 1
    assert _eval_probe(body, r"D:\yonru.clip", r"D:\yonru.clip\backend\venv_win", (3, 12, 6)) == 1


def _write_fake_python_shim(path: Path, version_tuple: tuple[int, int, int], label: str) -> None:
    """Create a shell executable simulating a specific Python version for launcher selection tests."""
    import sys as _sys

    path.write_text(
        f"""#!{_sys.executable}
import os, sys
if len(sys.argv) >= 2 and sys.argv[1] == "-c":
    code = sys.argv[2]
    sys.argv = ["-c"] + sys.argv[3:]
    sys.version_info = {version_tuple!r}
    sys.prefix = "/usr/local/fake_python/{label}"
    exec(compile(code, "<probe>", "exec"), {{"__name__": "__main__"}})
elif len(sys.argv) >= 2 and sys.argv[1] == "run.py":
    print("CHOSEN=" + {label!r})
    sys.exit(0)
""",
        encoding="utf-8",
    )
    path.chmod(0o755)


@pytest.mark.skipif(IS_WINDOWS, reason="POSIX shell execution runs on macOS/Linux")
@pytest.mark.parametrize("launcher_name", POSIX_LAUNCHERS)
def test_posix_launchers_prefer_312_and_gate_313_on_uv(tmp_path: Path, launcher_name: str):
    """POSIX launchers pick 3.12 over 3.13/3.11, reject 3.13 without uv, and allow 3.13 when uv is present."""
    workspace = tmp_path / "ws"
    launcher = _copy_launcher(workspace, launcher_name)
    (workspace / "run.py").write_text("print('stub')\n", encoding="utf-8")

    # 1. With python3 -> 3.13, python3.11 -> 3.11, python3.12 -> 3.12: picks 3.12
    bin_multi = tmp_path / "bin_multi"
    bin_multi.mkdir()
    _write_fake_python_shim(bin_multi / "python3", (3, 13, 1), "py313")
    _write_fake_python_shim(bin_multi / "python3.11", (3, 11, 9), "py311")
    _write_fake_python_shim(bin_multi / "python3.12", (3, 12, 6), "py312")

    res_multi = subprocess.run(
        [str(launcher)],
        env=_clean_posix_env(PATH=f"{bin_multi}:/usr/bin:/bin", HOME=str(tmp_path / "empty_home")),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
    )
    assert res_multi.returncode == 0, res_multi.stderr
    assert "CHOSEN=py312" in res_multi.stdout

    # 2. Directly verify isolated selection logic with hardcoded system python paths neutralized in a temp copy
    rewritten = workspace / f"isolated_{launcher_name}"
    raw_text = launcher.read_text(encoding="utf-8")
    for fixed_dir in (
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/usr/bin/python",
        "/Library/Frameworks/Python.framework/Versions",
    ):
        raw_text = raw_text.replace(fixed_dir, str(tmp_path / "nonexistent" / fixed_dir.lstrip("/")))
    rewritten.write_text(raw_text, encoding="utf-8")
    rewritten.chmod(0o755)

    bin_313_nouv = tmp_path / "bin_313_nouv"
    bin_313_nouv.mkdir()
    _write_fake_python_shim(bin_313_nouv / "python3", (3, 13, 2), "py313_only")

    res_blocked = subprocess.run(
        [str(rewritten)],
        env=_clean_posix_env(PATH=f"{bin_313_nouv}:/usr/bin:/bin", HOME=str(tmp_path / "empty_home")),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
    )
    assert res_blocked.returncode == 1
    assert "3.13+" in res_blocked.stderr and "uv" in res_blocked.stderr.lower()

    (bin_313_nouv / "uv").write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    (bin_313_nouv / "uv").chmod(0o755)
    res_rescued = subprocess.run(
        [str(rewritten)],
        env=_clean_posix_env(PATH=f"{bin_313_nouv}:/usr/bin:/bin", HOME=str(tmp_path / "empty_home")),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
    )
    assert res_rescued.returncode == 0, res_rescued.stderr
    assert "CHOSEN=py313_only" in res_rescued.stdout

    # 3. Unversioned `python` pointing to 3.12 succeeds without uv
    bin_unver_python = tmp_path / "bin_unver_python"
    bin_unver_python.mkdir()
    _write_fake_python_shim(bin_unver_python / "python", (3, 12, 6), "unver_py312")
    res_unver = subprocess.run(
        [str(rewritten)],
        env=_clean_posix_env(PATH=f"{bin_unver_python}:/usr/bin:/bin", HOME=str(tmp_path / "empty_home")),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
    )
    assert res_unver.returncode == 0, res_unver.stderr
    assert "CHOSEN=unver_py312" in res_unver.stdout
