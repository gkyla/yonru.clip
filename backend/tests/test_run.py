import pytest
import sys
import os

# Dynamic path resolution to root directory where run.py is located
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))

import run


@pytest.fixture(autouse=True)
def _isolate_launcher_runtime(monkeypatch):
    """Block live localhost probes, real instance file reads, and real browser tab launches in test_run.py."""
    import webbrowser

    unexpected_opens = []
    real_instance_file = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "temp_assets", "launcher_instance.json")
    )
    orig_store_read = run.LauncherInstanceStore.read

    def _isolated_store_read(self):
        if self.path == real_instance_file:
            return None
        return orig_store_read(self)

    def _forbid_browser(url, *args, **kwargs):
        unexpected_opens.append(url)
        raise AssertionError(f"Unexpected real browser open in test_run.py: {url}")

    monkeypatch.setattr(run, "probe_yonru_api", lambda port, timeout=0.5: None)
    monkeypatch.setattr(run.LauncherInstanceStore, "read", _isolated_store_read)
    monkeypatch.setattr(webbrowser, "open", _forbid_browser)
    monkeypatch.setattr(webbrowser, "open_new", _forbid_browser)
    monkeypatch.setattr(webbrowser, "open_new_tab", _forbid_browser)
    yield
    assert unexpected_opens == [], f"Unexpected real browser opens: {unexpected_opens}"


def test_handle_signal_immunizes_and_shuts_down(mocker):
    """
    TDD Test: Verify that handle_signal immediately ignores subsequent
    SIGINT/SIGTERM signals to protect cleanup, calls coordinator.shutdown,
    and cleanly exits sys.exit(0).
    """
    # 1. Mock the signal registration module
    mock_signal = mocker.patch("run.signal.signal")
    
    # 2. Mock coordinator object and shutdown call
    mock_coordinator = mocker.MagicMock()
    mocker.patch("run.coordinator", mock_coordinator)
    
    # 3. Mock sys.exit to prevent terminating pytest itself
    mock_exit = mocker.patch("run.sys.exit")
    
    # 4. Mock print log helper
    mocker.patch("run.log_system")
    
    # 5. Invoke handle_signal (simulating a Ctrl+C input)
    run.handle_signal(run.signal.SIGINT, None)
    
    # Assertions:
    # A. Must call signal.signal(SIGINT, SIG_IGN) and signal.signal(SIGTERM, SIG_IGN)
    mock_signal.assert_any_call(run.signal.SIGINT, run.signal.SIG_IGN)
    mock_signal.assert_any_call(run.signal.SIGTERM, run.signal.SIG_IGN)
    
    # B. Must trigger the full shutdown routine via coordinator
    mock_coordinator.shutdown.assert_called_once()
    
    # C. Must exit cleanly with 0
    mock_exit.assert_called_once_with(0)


def test_handle_signal_and_registration_cover_sighup_on_posix(mocker, monkeypatch):
    """Verify main() registers SIGHUP on POSIX and handle_signal ignores SIGHUP while shutting down."""
    sighup = getattr(run.signal, "SIGHUP", None)
    if sighup is None:
        pytest.skip("SIGHUP is only available on POSIX platforms")

    monkeypatch.setattr(sys, "argv", ["run.py"])
    mocker.patch("run.enable_colors")
    mock_signal = mocker.patch("run.signal.signal")
    mocker.patch("run.BootstrappedLauncher")

    run.main()

    mock_signal.assert_any_call(run.signal.SIGINT, run.handle_signal)
    mock_signal.assert_any_call(run.signal.SIGTERM, run.handle_signal)
    mock_signal.assert_any_call(sighup, run.handle_signal)

    mock_signal.reset_mock()
    mock_coordinator = mocker.MagicMock()
    mocker.patch("run.coordinator", mock_coordinator)
    mock_exit = mocker.patch("run.sys.exit")
    mocker.patch("run.log_system")

    run.handle_signal(sighup, None)

    mock_signal.assert_any_call(run.signal.SIGINT, run.signal.SIG_IGN)
    mock_signal.assert_any_call(run.signal.SIGTERM, run.signal.SIG_IGN)
    mock_signal.assert_any_call(sighup, run.signal.SIG_IGN)
    mock_coordinator.shutdown.assert_called_once()
    mock_exit.assert_called_once_with(0)


def test_handle_signal_and_shutdown_succeed_when_pty_closed(mocker, monkeypatch):
    """Closing a terminal PTY raises OSError on stdout/stderr; SIGHUP and coordinator.shutdown must still terminate children."""
    import errno

    sighup = getattr(run.signal, "SIGHUP", None)
    if sighup is None:
        pytest.skip("SIGHUP is only available on POSIX platforms")

    class _ClosedPtyStream:
        def write(self, _text):
            raise OSError(errno.EIO, "Input/output error")

        def flush(self):
            raise OSError(errno.EIO, "Input/output error")

    monkeypatch.setattr(run.sys, "stdout", _ClosedPtyStream())
    monkeypatch.setattr(run.sys, "stderr", _ClosedPtyStream())
    mocker.patch("run.signal.signal")
    mock_exit = mocker.patch("run.sys.exit")

    coord = run.ServiceCoordinator("backend")
    mock_proc = mocker.MagicMock()
    mock_proc.pid = 4321
    mock_proc.poll.return_value = None
    coord._procs["Backend"] = mock_proc
    mocker.patch("run.coordinator", coord)

    mock_killpg = mocker.patch("run.os.killpg")
    mocker.patch("run.os.getpgid", return_value=4321)

    run.handle_signal(sighup, None)

    mock_killpg.assert_called_once_with(4321, run.signal.SIGTERM)
    mock_exit.assert_called_once_with(0)


def test_service_coordinator_spawn_and_shutdown(mocker):
    """
    Test ServiceCoordinator spawning and shutdown logic using mocked subprocesses.
    """
    mocker.patch("run.log_system")
    mock_popen = mocker.patch("run.subprocess.Popen")
    
    coordinator = run.ServiceCoordinator("backend")
    service = run.ServiceDef(
        name="Backend",
        cmd=["mock"],
        cwd=".",
        prefix="[MOCK]",
        color_code="36",
        ready_signal="ready"
    )
    
    mock_proc = mock_popen.return_value
    mock_proc.stdout.readline.return_value = ""
    mock_proc.poll.return_value = None  # Still running
    mock_proc.pid = 1234
    
    coordinator.spawn(service)
    assert "Backend" in coordinator._procs
    
    # Verify Popen called correctly
    mock_popen.assert_called_once()
    
    # Test shutdown triggers termination cleanly on Windows and Unix
    if run.IS_WIN:
        mock_sub_run = mocker.patch("run.subprocess.run")
    else:
        mocker.patch("run.os.killpg")
        mocker.patch("run.os.getpgid", return_value=1234)
    
    coordinator.shutdown()
    assert coordinator._shutdown_initiated is True


def test_service_coordinator_with_mock_sweeper(mocker):
    """
    TDD Test: Verify that ServiceCoordinator clean_ports delegates cleanly
    to the injected MockPortSweeper without side-effects in production mode.
    """
    mocker.patch("run.log_system")
    
    mock_sweeper = run.MockPortSweeper()
    coordinator = run.ServiceCoordinator("all", sweeper=mock_sweeper)
    
    coordinator.clean_ports()
    
    # In production mode (default dev=False), only backend port 8765 is swept
    assert mock_sweeper.swept_ports == [8765]


def test_service_coordinator_clean_ports_dev_mode(mocker):
    """Verify that in dev mode, both backend 8765 and frontend 3765 ports are swept."""
    mocker.patch("run.log_system")
    mock_sweeper = run.MockPortSweeper()
    coordinator = run.ServiceCoordinator("all", sweeper=mock_sweeper, dev=True)
    coordinator.clean_ports()
    assert mock_sweeper.swept_ports == [8765, 3765]


def test_service_coordinator_clean_ports_custom_and_no_sweep(mocker):
    """Verify custom ports and --no-sweep flag behavior."""
    mocker.patch("run.log_system")
    mock_sweeper = run.MockPortSweeper()
    coordinator = run.ServiceCoordinator("all", sweeper=mock_sweeper, dev=True, port=9000, frontend_port=4000)
    coordinator.clean_ports()
    assert mock_sweeper.swept_ports == [9000, 4000]

    mock_sweeper_no_sweep = run.MockPortSweeper()
    coordinator_no_sweep = run.ServiceCoordinator("all", sweeper=mock_sweeper_no_sweep, no_sweep=True)
    coordinator_no_sweep.clean_ports()
    assert mock_sweeper_no_sweep.swept_ports == []


def test_backend_cmd_reload_exclude_no_globs(mocker):
    """
    Regression Test: Ensure backend_cmd does not pass unquoted glob wildcards
    to --reload-exclude in development mode, preventing Click/MSVC CRT wildcard expansion crashes on Windows.
    """
    launcher = run.BootstrappedLauncher(target="backend", dev=True)
    launcher.venv_python = "python"
    
    # Mock all bootstrapping methods to inspect execution configuration
    mocker.patch.object(launcher, "_check_dependencies")
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_ensure_frontend_build")
    mocker.patch.object(launcher, "_setup_remotion_browser")
    mocker.patch.object(launcher, "_inspect_port_ownership", return_value=("free", None))
    
    spawned_services = []
    mock_coordinator = mocker.MagicMock()
    mock_coordinator.spawn.side_effect = lambda s: spawned_services.append(s)
    mock_coordinator.run_loop.side_effect = KeyboardInterrupt
    mocker.patch("run.ServiceCoordinator", return_value=mock_coordinator)
    
    launcher.run()
    
    assert len(spawned_services) == 1
    backend_service = spawned_services[0]
    cmd = backend_service.cmd
    
    # Find all reload-exclude arguments
    reload_excludes = [
        cmd[i + 1] for i in range(len(cmd) - 1) if cmd[i] == "--reload-exclude"
    ]
    assert len(reload_excludes) >= 2
    for pattern in reload_excludes:
        assert "*" not in pattern, f"Pattern {pattern} contains wildcard * which causes Click glob expansion on Windows"
        assert "?" not in pattern, f"Pattern {pattern} contains wildcard ? which causes Click glob expansion on Windows"


def test_backend_cmd_no_reload_in_production(mocker):
    """
    Verify that in production mode (default dev=False), backend_cmd does NOT include --reload
    or --reload-exclude for optimal performance and zero file-watching overhead.
    """
    launcher = run.BootstrappedLauncher(target="backend", dev=False)
    launcher.venv_python = "python"

    mocker.patch.object(launcher, "_check_dependencies")
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_ensure_frontend_build")
    mocker.patch.object(launcher, "_setup_remotion_browser")

    spawned_services = []
    mock_coordinator = mocker.MagicMock()
    mock_coordinator.spawn.side_effect = lambda s: spawned_services.append(s)
    mock_coordinator.run_loop.side_effect = KeyboardInterrupt
    mocker.patch("run.ServiceCoordinator", return_value=mock_coordinator)

    launcher.run()

    assert len(spawned_services) == 1
    cmd = spawned_services[0].cmd
    assert "--reload" not in cmd
    assert "--reload-exclude" not in cmd


def test_production_mode_spawns_single_backend_service(mocker):
    """
    Verify that in production mode (target='all', dev=False), only the Backend service
    is spawned because FastAPI serves the frontend SPA static build directly.
    """
    launcher = run.BootstrappedLauncher(target="all", dev=False)
    launcher.venv_python = "python"

    mocker.patch.object(launcher, "_check_dependencies")
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_ensure_frontend_build")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_setup_remotion_browser")

    spawned_services = []
    mock_coordinator = mocker.MagicMock()
    mock_coordinator.spawn.side_effect = lambda s: spawned_services.append(s)
    mock_coordinator.run_loop.side_effect = KeyboardInterrupt
    mocker.patch("run.ServiceCoordinator", return_value=mock_coordinator)

    launcher.run()

    assert len(spawned_services) == 1
    assert spawned_services[0].name == "Backend"


def test_dev_mode_spawns_both_services(mocker):
    """
    Verify that in development mode (target='all', dev=True), both Backend and Frontend
    services are spawned to enable Vite HMR.
    """
    launcher = run.BootstrappedLauncher(target="all", dev=True)
    launcher.venv_python = "python"

    mocker.patch.object(launcher, "_check_dependencies")
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_setup_remotion_browser")
    mocker.patch.object(launcher, "_inspect_port_ownership", return_value=("free", None))

    spawned_services = []
    mock_coordinator = mocker.MagicMock()
    mock_coordinator.spawn.side_effect = lambda s: spawned_services.append(s)
    mock_coordinator.run_loop.side_effect = KeyboardInterrupt
    mocker.patch("run.ServiceCoordinator", return_value=mock_coordinator)

    launcher.run()

    assert len(spawned_services) == 2
    service_names = [s.name for s in spawned_services]
    assert "Backend" in service_names
    assert "Frontend" in service_names
    frontend_service = next(s for s in spawned_services if s.name == "Frontend")
    assert frontend_service.env == {
        "PORT": "3765",
        "NUXT_PUBLIC_API_BASE": "http://localhost:8765"
    }



def test_bootstrap_node_project_opportunistic_bun(mocker, tmp_path):
    """Verify that _bootstrap_node_project passes --ignore-scripts when bun is available."""
    mocker.patch("run.log_system")
    mock_sub_run = mocker.patch("run.subprocess.run")

    target_dir = tmp_path / "frontend"
    target_dir.mkdir()

    launcher = run.BootstrappedLauncher(target="frontend")
    mocker.patch.object(launcher, "_find_bun", return_value="/usr/local/bin/bun")
    launcher._bootstrap_node_project(str(target_dir), "Frontend")

    mock_sub_run.assert_called_once_with(
        ["/usr/local/bin/bun", "install", "--ignore-scripts"],
        cwd=str(target_dir),
        shell=run.IS_WIN,
        check=True,
    )


def test_bootstrap_node_project_fallback_npm(mocker, tmp_path):
    """Verify that _bootstrap_node_project falls back to npm install when bun is not available."""
    mocker.patch("run.log_system")
    mock_sub_run = mocker.patch("run.subprocess.run")

    target_dir = tmp_path / "frontend"
    target_dir.mkdir()

    launcher = run.BootstrappedLauncher(target="frontend")
    mocker.patch.object(launcher, "_find_bun", return_value=None)
    launcher._bootstrap_node_project(str(target_dir), "Frontend")

    mock_sub_run.assert_called_once_with(
        ["npm", "install"], cwd=str(target_dir), shell=run.IS_WIN, check=True
    )


def test_bootstrap_node_project_reinstalls_when_deps_hash_changes_and_skips_when_matching(mocker, tmp_path):
    """Verify _bootstrap_node_project installs when package manifest hash changes and skips when matching."""
    mocker.patch("run.log_system")
    mock_sub_run = mocker.patch("run.subprocess.run")

    target_dir = tmp_path / "frontend"
    node_modules = target_dir / "node_modules"
    node_modules.mkdir(parents=True)
    pkg_json = target_dir / "package.json"
    pkg_json.write_text('{"dependencies": {"vue": "^3.5.0"}}', encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="frontend")
    mocker.patch.object(launcher, "_find_bun", return_value=None)

    # 1. Missing .deps.hash even though node_modules exists -> must install and write sentinel
    launcher._bootstrap_node_project(str(target_dir), "Frontend")
    assert mock_sub_run.call_count == 1
    sentinel = node_modules / ".deps.hash"
    assert sentinel.is_file()
    first_hash = sentinel.read_text(encoding="utf-8").strip()
    assert len(first_hash) == 64

    # 2. Matching .deps.hash -> must skip install
    launcher._bootstrap_node_project(str(target_dir), "Frontend")
    assert mock_sub_run.call_count == 1

    # 3. Updated package.json -> hash mismatch -> must reinstall and refresh sentinel
    pkg_json.write_text('{"dependencies": {"vue": "^3.5.1"}}', encoding="utf-8")
    launcher._bootstrap_node_project(str(target_dir), "Frontend")
    assert mock_sub_run.call_count == 2
    assert sentinel.read_text(encoding="utf-8").strip() != first_hash


def test_bootstrap_node_project_bun_clears_stale_npm_lock_and_vite_cache(mocker, tmp_path):
    """Verify bun install removes stale node_modules/.package-lock.json and Vite caches without deleting tracked package-lock.json."""
    mocker.patch("run.log_system")
    mocker.patch("run.subprocess.run")

    target_dir = tmp_path / "frontend"
    node_modules = target_dir / "node_modules"
    vite_cache = node_modules / ".cache" / "vite" / "client" / "deps"
    vite_dot = node_modules / ".vite"
    vite_cache.mkdir(parents=True)
    vite_dot.mkdir(parents=True)
    (vite_cache / "_metadata.json").write_text('{"browserHash":"dbb4ac25"}', encoding="utf-8")
    (target_dir / "package.json").write_text('{"dependencies": {"@nuxt/content": "^3.16.2"}}', encoding="utf-8")
    tracked_lock = target_dir / "package-lock.json"
    tracked_lock.write_text('{"lockfileVersion": 3}', encoding="utf-8")
    hidden_npm_lock = node_modules / ".package-lock.json"
    hidden_npm_lock.write_text('{"lockfileVersion": 3}', encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="frontend")
    mocker.patch.object(launcher, "_find_bun", return_value="/usr/local/bin/bun")
    launcher._bootstrap_node_project(str(target_dir), "Frontend")

    assert tracked_lock.is_file()
    assert not hidden_npm_lock.exists()
    assert not (node_modules / ".cache" / "vite").exists()
    assert not vite_dot.exists()


def test_bootstrap_node_project_reconciles_stale_caches_even_when_deps_hash_matches(mocker, tmp_path):
    """Verify stale npm hidden lock and Vite cache are cleared when bun.lock is newer, even if .deps.hash matches."""
    mocker.patch("run.log_system")
    mock_sub_run = mocker.patch("run.subprocess.run")

    target_dir = tmp_path / "frontend"
    node_modules = target_dir / "node_modules"
    vite_cache = node_modules / ".cache" / "vite" / "client" / "deps"
    vite_cache.mkdir(parents=True)
    metadata_file = vite_cache / "_metadata.json"
    metadata_file.write_text('{"browserHash":"dbb4ac25"}', encoding="utf-8")
    (target_dir / "package.json").write_text('{"version": "0.3.0"}', encoding="utf-8")
    (target_dir / "package-lock.json").write_text('{"lockfileVersion": 3}', encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="frontend")
    (node_modules / ".deps.hash").write_text(
        launcher._compute_node_deps_hash(str(target_dir)), encoding="utf-8"
    )

    hidden_npm_lock = node_modules / ".package-lock.json"
    hidden_npm_lock.write_text('{"lockfileVersion": 3}', encoding="utf-8")
    bun_lock = target_dir / "bun.lock"
    bun_lock.write_text('{"lockfileVersion": 2}', encoding="utf-8")

    # Simulate older .package-lock.json and older Vite metadata vs newer bun.lock
    os.utime(hidden_npm_lock, (1000, 1000))
    os.utime(metadata_file, (1500, 1500))
    os.utime(bun_lock, (2000, 2000))

    mocker.patch.object(launcher, "_find_bun", return_value="/usr/local/bin/bun")
    launcher._bootstrap_node_project(str(target_dir), "Frontend")

    assert mock_sub_run.call_count == 0
    assert not hidden_npm_lock.exists()
    assert not (node_modules / ".cache" / "vite").exists()


def test_bootstrap_node_project_npm_clears_stale_bun_lock_and_vite_cache(mocker, tmp_path):
    """Verify npm install fallback removes stale bun.lock and Vite cache while keeping tracked package-lock.json."""
    mocker.patch("run.log_system")
    mocker.patch("run.subprocess.run")

    target_dir = tmp_path / "frontend"
    node_modules = target_dir / "node_modules"
    vite_cache = node_modules / ".cache" / "vite" / "client" / "deps"
    vite_cache.mkdir(parents=True)
    (target_dir / "package.json").write_text('{"dependencies": {"vue": "^3.5.0"}}', encoding="utf-8")
    tracked_lock = target_dir / "package-lock.json"
    tracked_lock.write_text('{"lockfileVersion": 3}', encoding="utf-8")
    stale_bun_lock = target_dir / "bun.lock"
    stale_bun_lock.write_text('{"lockfileVersion": 2}', encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="frontend")
    mocker.patch.object(launcher, "_find_bun", return_value=None)
    launcher._bootstrap_node_project(str(target_dir), "Frontend")

    assert tracked_lock.is_file()
    assert not stale_bun_lock.exists()
    assert not (node_modules / ".cache" / "vite").exists()


def test_bootstrap_node_project_skips_reinstall_on_package_metadata_edits_while_frontend_build_hash_updates(mocker, tmp_path):
    """Verify version/script/formatting edits do not trigger package install, while frontend build hash still updates."""
    import json

    mocker.patch("run.log_system")
    mock_sub_run = mocker.patch("run.subprocess.run")

    target_dir = tmp_path / "frontend"
    node_modules = target_dir / "node_modules"
    node_modules.mkdir(parents=True)
    pkg_json = target_dir / "package.json"
    pkg_json.write_text(
        json.dumps(
            {
                "name": "frontend",
                "version": "0.3.0",
                "scripts": {"dev": "nuxt dev"},
                "dependencies": {"vue": "^3.5.0"},
            }
        ),
        encoding="utf-8",
    )
    (target_dir / "package-lock.json").write_text('{"lockfileVersion": 3}', encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="frontend")
    mocker.patch.object(launcher, "_find_bun", return_value="/usr/local/bin/bun")

    launcher._bootstrap_node_project(str(target_dir), "Frontend")
    assert mock_sub_run.call_count == 1
    initial_build_hash = launcher._compute_frontend_hash(str(target_dir))

    # Simulate release version bump, scripts tweak, and key-order/whitespace formatting change
    pkg_json.write_text(
        json.dumps(
            {
                "dependencies": {"vue": "^3.5.0"},
                "scripts": {"dev": "nuxt dev", "lint": "eslint ."},
                "version": "0.3.1",
                "name": "frontend",
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    launcher._bootstrap_node_project(str(target_dir), "Frontend")
    assert mock_sub_run.call_count == 1
    assert launcher._compute_frontend_hash(str(target_dir)) != initial_build_hash


def test_bootstrap_node_project_bun_clears_stale_bun_locks_before_install_when_package_lock_exists(mocker, tmp_path):
    """Verify stale bun.lock/bun.lockb are removed before bun install when package-lock.json exists so Bun re-migrates."""
    mocker.patch("run.log_system")

    target_dir = tmp_path / "frontend"
    target_dir.mkdir(parents=True)
    (target_dir / "package.json").write_text('{"dependencies": {"@nuxt/content": "^3.16.2"}}', encoding="utf-8")
    tracked_lock = target_dir / "package-lock.json"
    tracked_lock.write_text('{"lockfileVersion": 3}', encoding="utf-8")
    stale_bun_lock = target_dir / "bun.lock"
    stale_bun_lock.write_text('{"stale": true}', encoding="utf-8")
    stale_bun_lockb = target_dir / "bun.lockb"
    stale_bun_lockb.write_bytes(b"stale-binary-lock")

    observed_during_install = {}

    def fake_bun_install(cmd, **kwargs):
        observed_during_install["cmd"] = cmd
        observed_during_install["bun_lock_exists"] = stale_bun_lock.exists()
        observed_during_install["bun_lockb_exists"] = stale_bun_lockb.exists()
        observed_during_install["package_lock_exists"] = tracked_lock.exists()
        stale_bun_lock.write_text('{"migrated": true}', encoding="utf-8")

    mocker.patch("run.subprocess.run", side_effect=fake_bun_install)

    launcher = run.BootstrappedLauncher(target="frontend")
    mocker.patch.object(launcher, "_find_bun", return_value="/usr/local/bin/bun")
    launcher._bootstrap_node_project(str(target_dir), "Frontend")

    assert observed_during_install == {
        "cmd": ["/usr/local/bin/bun", "install", "--ignore-scripts"],
        "bun_lock_exists": False,
        "bun_lockb_exists": False,
        "package_lock_exists": True,
    }
    assert tracked_lock.is_file()
    assert stale_bun_lock.read_text(encoding="utf-8") == '{"migrated": true}'


def test_bootstrap_node_project_restores_bun_lock_on_install_failure(mocker, tmp_path):
    """Verify prior bun.lock is restored and .deps.hash stays unwritten if both bun and fallback npm fail."""
    import subprocess

    mocker.patch("run.log_system")

    target_dir = tmp_path / "frontend"
    node_modules = target_dir / "node_modules"
    node_modules.mkdir(parents=True)
    (target_dir / "package.json").write_text('{"dependencies": {"vue": "^3.5.0"}}', encoding="utf-8")
    (target_dir / "package-lock.json").write_text('{"lockfileVersion": 3}', encoding="utf-8")
    bun_lock = target_dir / "bun.lock"
    bun_lock.write_text('{"previous": true}', encoding="utf-8")

    calls = []

    def fail_both_installs(cmd, **kwargs):
        calls.append(cmd)
        if cmd[0] == "/usr/local/bin/bun":
            bun_lock.write_text('{"partial": true}', encoding="utf-8")
        raise subprocess.CalledProcessError(1, cmd, stderr="offline")

    mocker.patch("run.subprocess.run", side_effect=fail_both_installs)

    launcher = run.BootstrappedLauncher(target="frontend")
    mocker.patch.object(launcher, "_find_bun", return_value="/usr/local/bin/bun")

    with pytest.raises(subprocess.CalledProcessError):
        launcher._bootstrap_node_project(str(target_dir), "Frontend")

    assert calls == [
        ["/usr/local/bin/bun", "install", "--ignore-scripts"],
        ["npm", "install"],
    ]
    assert bun_lock.read_text(encoding="utf-8") == '{"previous": true}'
    assert not (node_modules / ".deps.hash").exists()


@pytest.mark.parametrize("error_kind", ["called_process_error", "os_error"])
def test_bootstrap_node_project_falls_back_to_npm_when_bun_fails(mocker, tmp_path, error_kind):
    """Verify _bootstrap_node_project falls back to npm install and clears stale Bun/Vite caches when bun fails."""
    import subprocess

    mocker.patch("run.log_system")

    target_dir = tmp_path / "frontend"
    node_modules = target_dir / "node_modules"
    vite_cache = node_modules / ".cache" / "vite" / "client" / "deps"
    vite_cache.mkdir(parents=True)
    (vite_cache / "_metadata.json").write_text('{"browserHash":"stale123"}', encoding="utf-8")
    (target_dir / "package.json").write_text('{"dependencies": {"better-sqlite3": "^13.0.3"}}', encoding="utf-8")
    tracked_lock = target_dir / "package-lock.json"
    tracked_lock.write_text('{"lockfileVersion": 3}', encoding="utf-8")
    bun_lock = target_dir / "bun.lock"
    bun_lock.write_text('{"stale": true}', encoding="utf-8")

    calls = []

    def fake_install(cmd, **kwargs):
        calls.append((cmd, kwargs))
        if cmd[0] == "/usr/local/bin/bun":
            if error_kind == "called_process_error":
                bun_lock.write_text('{"partial": true}', encoding="utf-8")
                raise subprocess.CalledProcessError(
                    1, cmd, stderr='error: install script from "better-sqlite3" exited with 1'
                )
            raise OSError("Exec format error")
        if cmd == ["npm", "install"]:
            (node_modules / ".package-lock.json").write_text('{"lockfileVersion": 3}', encoding="utf-8")

    mocker.patch("run.subprocess.run", side_effect=fake_install)

    launcher = run.BootstrappedLauncher(target="frontend")
    mocker.patch.object(launcher, "_find_bun", return_value="/usr/local/bin/bun")
    launcher._bootstrap_node_project(str(target_dir), "Frontend")

    expected_kwargs = {"cwd": str(target_dir), "shell": run.IS_WIN, "check": True}
    assert calls == [
        (["/usr/local/bin/bun", "install", "--ignore-scripts"], expected_kwargs),
        (["npm", "install"], expected_kwargs),
    ]
    assert tracked_lock.is_file()
    assert not bun_lock.exists()
    assert not (node_modules / ".cache" / "vite").exists()
    assert (node_modules / ".deps.hash").is_file()


def test_bootstrap_node_project_preserves_bun_lock_when_package_lock_absent(mocker, tmp_path):
    """Verify existing bun.lock is kept before bun install when no package-lock.json exists."""
    mocker.patch("run.log_system")

    target_dir = tmp_path / "pkg"
    target_dir.mkdir(parents=True)
    (target_dir / "package.json").write_text('{"dependencies": {"vue": "^3.5.0"}}', encoding="utf-8")
    bun_lock = target_dir / "bun.lock"
    bun_lock.write_text('{"keep": true}', encoding="utf-8")

    observed = {}

    def fake_bun_install(cmd, **kwargs):
        observed["bun_lock_exists"] = bun_lock.exists()

    mocker.patch("run.subprocess.run", side_effect=fake_bun_install)

    launcher = run.BootstrappedLauncher(target="frontend")
    mocker.patch.object(launcher, "_find_bun", return_value="/usr/local/bin/bun")
    launcher._bootstrap_node_project(str(target_dir), "Pkg")

    assert observed["bun_lock_exists"] is True


def test_compute_node_deps_hash_detects_lockfile_dev_deps_and_malformed_manifest(tmp_path):
    """Verify _compute_node_deps_hash reacts to devDependencies, overrides, package-lock.json, and malformed JSON."""
    import json

    target_dir = tmp_path / "frontend"
    target_dir.mkdir(parents=True)
    pkg_json = target_dir / "package.json"
    pkg_lock = target_dir / "package-lock.json"

    pkg_json.write_text(
        json.dumps({"version": "0.3.0", "dependencies": {"vue": "^3.5.0"}, "devDependencies": {"vitest": "^3.0.5"}}),
        encoding="utf-8",
    )
    pkg_lock.write_text('{"lockfileVersion": 3, "packages": {"a": "1.0.0"}}', encoding="utf-8")
    h_base = run.BootstrappedLauncher._compute_node_deps_hash(str(target_dir))

    # devDependencies update must change hash
    pkg_json.write_text(
        json.dumps({"version": "0.3.0", "dependencies": {"vue": "^3.5.0"}, "devDependencies": {"vitest": "^3.1.0"}}),
        encoding="utf-8",
    )
    h_dev = run.BootstrappedLauncher._compute_node_deps_hash(str(target_dir))
    assert h_dev != h_base

    # overrides addition must change hash
    pkg_json.write_text(
        json.dumps(
            {
                "version": "0.3.0",
                "dependencies": {"vue": "^3.5.0"},
                "devDependencies": {"vitest": "^3.1.0"},
                "overrides": {"cookie": "1.0.2"},
            }
        ),
        encoding="utf-8",
    )
    h_overrides = run.BootstrappedLauncher._compute_node_deps_hash(str(target_dir))
    assert h_overrides != h_dev

    # package-lock.json change alone must change hash
    pkg_lock.write_text('{"lockfileVersion": 3, "packages": {"a": "1.0.1"}}', encoding="utf-8")
    h_lock = run.BootstrappedLauncher._compute_node_deps_hash(str(target_dir))
    assert h_lock != h_overrides

    # Malformed JSON must fall back cleanly to raw bytes without raising
    pkg_json.write_text("{broken json", encoding="utf-8")
    h_broken = run.BootstrappedLauncher._compute_node_deps_hash(str(target_dir))
    assert len(h_broken) == 64


def test_bootstrap_backend_opportunistic_uv(mocker):
    """Verify that _bootstrap_backend uses uv pip install when uv is available."""
    mocker.patch("run.log_system")
    mocker.patch("run.os.path.exists", return_value=True)
    mocker.patch("run.shutil.rmtree")
    mocker.patch("builtins.open", mocker.mock_open(read_data="home = /fake/path\nbackend/venv"))
    mock_sub_run = mocker.patch("run.subprocess.run")
    mock_sub_run.return_value.returncode = 0

    launcher = run.BootstrappedLauncher(target="backend")
    mocker.patch.object(launcher, "_find_uv", return_value="/usr/local/bin/uv")
    venv_py = launcher._bootstrap_backend()

    # The last subprocess.run call should be uv pip install
    last_call = mock_sub_run.call_args_list[-1]
    expected_cmd = ["/usr/local/bin/uv", "pip", "install", "--python", venv_py, "-r", "requirements.txt"]
    assert last_call[0][0] == expected_cmd


def test_bootstrap_backend_fallback_pip(mocker):
    """Verify that _bootstrap_backend falls back to pip install when uv is not available."""
    mocker.patch("run.log_system")
    mocker.patch("run.os.path.exists", return_value=True)
    mocker.patch("run.shutil.rmtree")
    mocker.patch("builtins.open", mocker.mock_open(read_data="home = /fake/path\nbackend/venv"))
    mock_sub_run = mocker.patch("run.subprocess.run")
    mock_sub_run.return_value.returncode = 0

    launcher = run.BootstrappedLauncher(target="backend")
    mocker.patch.object(launcher, "_find_uv", return_value=None)
    venv_py = launcher._bootstrap_backend()

    # The last subprocess.run call should be python -m pip install
    last_call = mock_sub_run.call_args_list[-1]
    expected_cmd = [venv_py, "-m", "pip", "install", "-r", "requirements.txt"]
    assert last_call[0][0] == expected_cmd


def test_bootstrap_backend_skips_when_hash_matches(mocker):
    """Verify that _bootstrap_backend completely skips pip/uv verification when requirements hash matches."""
    mocker.patch("run.log_system")
    mocker.patch("run.os.path.exists", return_value=True)
    fake_hash = "abc123hash"
    venv_dir = os.path.abspath("backend/venv")
    
    file_map = {
        "pyvenv.cfg": f"home = /fake/path\n{venv_dir}",
        "requirements.txt": b"fastapi\n",
        ".requirements.hash": fake_hash,
    }

    def fake_open(filename, *args, **kwargs):
        for key, val in file_map.items():
            if key in str(filename):
                return mocker.mock_open(read_data=val)()
        return mocker.mock_open(read_data="")()

    mocker.patch("run.hashlib.sha256", return_value=mocker.MagicMock(hexdigest=lambda: fake_hash))
    mocker.patch("builtins.open", fake_open)
    mock_sub_run = mocker.patch("run.subprocess.run")
    mock_sub_run.return_value.returncode = 0

    launcher = run.BootstrappedLauncher(target="backend")
    launcher._bootstrap_backend()

    # Subprocess run should only be called for python --version check, never for pip or uv install
    for call in mock_sub_run.call_args_list:
        cmd = call[0][0]
        assert "pip" not in cmd, f"Expected pip not to be invoked, but got {cmd}"
        assert "install" not in cmd, f"Expected install not to be invoked, but got {cmd}"


def test_ensure_frontend_build_skips_when_hash_matches(mocker, tmp_path):
    """Verify that _ensure_frontend_build skips build execution when sentinel hash matches and index exists."""
    mocker.patch("run.log_system")
    mock_sub_run = mocker.patch("run.subprocess.run")

    frontend_dir = tmp_path / "frontend"
    output_dir = frontend_dir / ".output" / "public"
    output_dir.mkdir(parents=True)
    (output_dir / "index.html").write_text("ok")
    sentinel = frontend_dir / ".output" / ".build.hash"
    fake_hash = "hash_123"
    sentinel.write_text(fake_hash)

    launcher = run.BootstrappedLauncher(target="all", dev=False)
    mocker.patch.object(launcher, "_compute_frontend_hash", return_value=fake_hash)
    mocker.patch("os.path.abspath", return_value=str(frontend_dir))

    launcher._ensure_frontend_build()

    # Should not call subprocess.run for npm run generate
    for call in mock_sub_run.call_args_list:
        cmd = call[0][0]
        assert "generate" not in cmd


def test_ensure_frontend_build_triggers_when_hash_differs(mocker, tmp_path):
    """Verify that _ensure_frontend_build executes npm run generate when sentinel hash differs."""
    mocker.patch("run.log_system")
    mock_sub_run = mocker.patch("run.subprocess.run")
    mocker.patch.object(run.BootstrappedLauncher, "_bootstrap_node_project")

    frontend_dir = tmp_path / "frontend"
    output_dir = frontend_dir / ".output" / "public"
    output_dir.mkdir(parents=True)
    (output_dir / "index.html").write_text("ok")
    sentinel = frontend_dir / ".output" / ".build.hash"
    sentinel.write_text("old_hash")

    launcher = run.BootstrappedLauncher(target="all", dev=False)
    mocker.patch.object(launcher, "_compute_frontend_hash", return_value="new_hash")
    mocker.patch("os.path.abspath", return_value=str(frontend_dir))

    launcher._ensure_frontend_build()

    # Must invoke npm run generate
    assert mock_sub_run.call_count >= 1
    generate_called = any("generate" in call[0][0] for call in mock_sub_run.call_args_list)
    assert generate_called is True
    assert sentinel.read_text() == "new_hash"


def test_service_coordinator_get_browser_url():
    """
    TDD Test: Verify URL resolution across production, dev, and backend-only targets.
    """
    # 1. Production mode (default port 8765)
    coord_prod = run.ServiceCoordinator("all", dev=False)
    assert coord_prod.get_browser_url() == "http://localhost:8765"

    # 2. Dev mode (default frontend port 3765)
    coord_dev = run.ServiceCoordinator("all", dev=True)
    assert coord_dev.get_browser_url() == "http://localhost:3765"

    # 3. Custom ports
    coord_custom = run.ServiceCoordinator("all", dev=True, port=9000, frontend_port=4000)
    assert coord_custom.get_browser_url() == "http://localhost:4000"

    # 4. Backend-only target: must return None (headless API)
    coord_backend = run.ServiceCoordinator("backend", dev=False)
    assert coord_backend.get_browser_url() is None

    coord_backend_dev = run.ServiceCoordinator("backend", dev=True)
    assert coord_backend_dev.get_browser_url() is None


def test_service_coordinator_opens_browser_on_ready_once(mocker):
    """
    TDD Test: Verify that ServiceCoordinator delegates to browser_opener.open_url
    exactly once when services report ready.
    """
    mocker.patch("run.log_system")
    mocker.patch("run.print_dashboard")
    mock_opener = run.MockBrowserOpener()

    coordinator = run.ServiceCoordinator(
        "all", 
        browser_opener=mock_opener, 
        dev=False, 
        port=8765
    )
    
    coordinator._on_services_ready()

    assert mock_opener.opened_urls == ["http://localhost:8765"]
    assert coordinator._dashboard_printed is True

    # Calling it a second time should be a no-op (idempotent / only once)
    coordinator._on_services_ready()
    assert mock_opener.opened_urls == ["http://localhost:8765"]


def test_service_coordinator_backend_target_does_not_open_browser(mocker):
    """
    TDD Test: Verify that backend-only target does not trigger browser opening.
    """
    mocker.patch("run.log_system")
    mocker.patch("run.print_dashboard")
    mock_opener = run.MockBrowserOpener()

    coordinator = run.ServiceCoordinator(
        "backend", 
        browser_opener=mock_opener, 
        dev=False
    )
    coordinator._on_services_ready()

    assert mock_opener.opened_urls == []


def test_os_browser_opener_graceful_handling(mocker):
    """
    TDD Test: Verify OSBrowserOpener delegates to webbrowser.open_new_tab in a thread
    and handles exceptions gracefully without raising.
    """
    mocker.patch("run.log_system")
    mock_webbrowser = mocker.patch("webbrowser.open_new_tab")
    
    opener = run.OSBrowserOpener()
    success = opener.open_url("http://localhost:8765", wait=True)
    assert success is True
    mock_webbrowser.assert_called_once_with("http://localhost:8765")


def test_bootstrapped_launcher_passes_browser_opener_to_coordinator(mocker):
    """
    Verify that BootstrappedLauncher propagates browser_opener to ServiceCoordinator on run.
    """
    mock_opener = run.MockBrowserOpener()
    launcher = run.BootstrappedLauncher(target="all", dev=False, browser_opener=mock_opener)
    launcher.venv_python = "python"

    mocker.patch.object(launcher, "_check_dependencies")
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_ensure_frontend_build")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_setup_remotion_browser")

    mock_coord_cls = mocker.patch("run.ServiceCoordinator")
    mock_instance = mock_coord_cls.return_value
    mock_instance.run_loop.side_effect = KeyboardInterrupt

    launcher.run()

    mock_coord_cls.assert_called_once()
    assert mock_coord_cls.call_args.kwargs.get("browser_opener") is mock_opener


def test_bootstrapped_launcher_builds_reexec_argv_with_no_browser_and_skips_browser_open(mocker):
    """Self-update re-exec preserves CLI flags, adds --no-browser, and disables browser tab opening."""
    launcher = run.BootstrappedLauncher(
        target="all",
        dev=True,
        port=9100,
        frontend_port=4100,
        no_sweep=True,
        force_fonts=True,
        no_browser=True,
    )
    argv = launcher.build_reexec_argv()
    assert argv[0] == run.sys.executable
    assert argv[1].endswith("run.py")
    assert "all" in argv
    assert "--dev" in argv
    assert "--port" in argv and argv[argv.index("--port") + 1] == "9100"
    assert "--frontend-port" in argv and argv[argv.index("--frontend-port") + 1] == "4100"
    assert "--no-sweep" in argv
    assert "--force-fonts" in argv
    assert argv.count("--no-browser") == 1
    assert launcher.browser_opener is not None
    assert launcher.browser_opener.open_url("http://localhost:4100") is False


def test_reexec_self_windows_waits_for_child_and_propagates_exit_code(mocker):
    """On Windows, _reexec_self ignores parent console interrupts and waits on the restarted child."""
    mocker.patch("run.IS_WIN", True)
    mock_signal = mocker.patch("run.signal.signal")
    mocker.patch.object(run.signal, "SIGBREAK", 21, create=True)
    mock_popen = mocker.patch("run.subprocess.Popen")
    mock_run = mocker.patch("run.subprocess.run", return_value=mocker.MagicMock(returncode=7))
    mock_exit = mocker.patch("run.sys.exit")

    run._reexec_self(["python", "run.py", "--no-browser"])

    mock_signal.assert_any_call(run.signal.SIGINT, run.signal.SIG_IGN)
    mock_signal.assert_any_call(21, run.signal.SIG_IGN)
    mock_popen.assert_not_called()
    mock_run.assert_called_once_with(
        ["python", "run.py", "--no-browser"],
        cwd=os.path.dirname(os.path.abspath(run.__file__)),
    )
    mock_exit.assert_called_once_with(7)


def test_reexec_self_posix_replaces_current_process(mocker):
    """On POSIX, _reexec_self replaces the current process via os.execv."""
    mocker.patch("run.IS_WIN", False)
    mock_execv = mocker.patch("run.os.execv")

    run._reexec_self(["/usr/bin/python3", "run.py", "--no-browser"])

    mock_execv.assert_called_once_with("/usr/bin/python3", ["/usr/bin/python3", "run.py", "--no-browser"])


def _run_ipc_update_loop(mocker, req_file, payload, *, browser_opener):
    """Run ServiceCoordinator.run_loop with a dummy live process and a delayed IPC request file."""
    import json

    coordinator = run.ServiceCoordinator(
        "all",
        browser_opener=browser_opener,
        dev=True,
        update_request_file=str(req_file),
    )

    mock_proc = mocker.MagicMock()
    mock_proc.poll.return_value = None
    coordinator._procs["Backend"] = mock_proc

    def write_request_soon():
        req_file.write_text(json.dumps(payload), encoding="utf-8")

    timer = run.threading.Timer(0.05, write_request_soon)
    timer.start()
    try:
        return coordinator.run_loop()
    finally:
        timer.cancel()


def test_service_coordinator_detects_ipc_update_request_and_status_server_serves_cors(mocker, tmp_path):
    """ServiceCoordinator.run_loop returns IPC request when written; UpdateStatusHttpServer serves status with CORS."""
    import json
    import urllib.request

    mocker.patch("run.log_system")
    ipc_dir = tmp_path / "ipc"
    ipc_dir.mkdir()
    req_file = ipc_dir / "request.json"

    req = _run_ipc_update_loop(
        mocker,
        req_file,
        {"updateId": "u1", "targetTag": "v0.4.0", "targetVersion": "0.4.0", "initialCommit": "abc"},
        browser_opener=run.MockBrowserOpener(),
    )

    assert req is not None
    assert req["targetTag"] == "v0.4.0"

    # Temporary stdlib HTTP status server must respond with JSON and CORS headers
    status_snapshot = {
        "state": "updating",
        "step": "merging_tag",
        "targetVersion": "0.4.0",
        "targetTag": "v0.4.0",
        "rolledBack": False,
        "error": None,
    }
    server = run.UpdateStatusHttpServer(port=0, get_status=lambda: status_snapshot)
    server.start()
    try:
        req_http = urllib.request.Request(
            f"http://127.0.0.1:{server.port}/api/self-update/status",
            headers={"Origin": "http://localhost:3765"},
        )
        with urllib.request.urlopen(req_http, timeout=2.0) as resp:
            assert resp.status == 200
            assert resp.headers.get("Access-Control-Allow-Origin") == "http://localhost:3765"
            payload = json.loads(resp.read().decode("utf-8"))
            assert payload["step"] == "merging_tag"
    finally:
        server.stop()


@pytest.mark.parametrize("exit_mode", ["ipc_return", "unexpected_exit"])
def test_service_coordinator_run_loop_cancels_fallback_timer_on_exit(mocker, monkeypatch, tmp_path, exit_mode):
    """ServiceCoordinator.run_loop cancels its fallback readiness timer on both IPC return and error exit."""
    mocker.patch("run.log_system")
    mocker.patch("run.print_dashboard")
    monkeypatch.setattr(run.ServiceCoordinator, "READY_FALLBACK_SECONDS", 0.6)
    mock_opener = run.MockBrowserOpener()

    if exit_mode == "ipc_return":
        req = _run_ipc_update_loop(
            mocker,
            tmp_path / "request.json",
            {"updateId": "u2", "targetTag": "v0.6.1"},
            browser_opener=mock_opener,
        )
        assert req is not None
    else:
        coordinator = run.ServiceCoordinator("all", browser_opener=mock_opener, dev=True)
        mock_proc = mocker.MagicMock()
        mock_proc.poll.return_value = 2
        coordinator._procs["Backend"] = mock_proc
        with pytest.raises(run.UnexpectedServiceExitError):
            coordinator.run_loop()

    # Wait past READY_FALLBACK_SECONDS to confirm the fallback timer was cancelled on exit.
    run.time.sleep(0.7)
    assert mock_opener.opened_urls == []


def _create_git_remote_and_clone(tmp_path):
    """Create a bare origin repo and local clone at v0.3.0 with tracked prompt.json and remote v0.4.0."""
    import subprocess

    def git(cwd, *args):
        return subprocess.run(
            ["git", *args],
            cwd=str(cwd),
            check=True,
            capture_output=True,
            text=True,
        )

    remote = tmp_path / "origin.git"
    work = tmp_path / "seed"
    local = tmp_path / "local"

    git(tmp_path, "init", "--bare", str(remote))
    git(tmp_path, "clone", str(remote), str(work))
    git(work, "checkout", "-b", "main")
    git(work, "config", "user.email", "test@yonru.local")
    git(work, "config", "user.name", "Test")

    prompts_dir = work / "backend" / "prompts"
    prompts_dir.mkdir(parents=True)
    (prompts_dir / "prompt.json").write_text('[{"promptName": "Stock"}]', encoding="utf-8")
    (work / "version.txt").write_text("0.3.0\n", encoding="utf-8")
    git(work, "add", ".")
    git(work, "commit", "-m", "v0.3.0")
    git(work, "tag", "-a", "v0.3.0", "-m", "v0.3.0")
    git(work, "push", "-u", "origin", "main", "--tags")

    # Clone user workspace at v0.3.0 BEFORE v0.4.0 is pushed
    git(tmp_path, "clone", str(remote), str(local))
    git(local, "config", "user.email", "user@yonru.local")
    git(local, "config", "user.name", "User")

    # Push v0.4.0 to origin (untracking prompt.json and adding prompt.example.json)
    git(work, "rm", "backend/prompts/prompt.json")
    prompts_dir.mkdir(parents=True, exist_ok=True)
    (prompts_dir / "prompt.example.json").write_text('[{"promptName": "Stock"}]', encoding="utf-8")
    (work / "version.txt").write_text("0.4.0\n", encoding="utf-8")
    git(work, "add", ".")
    git(work, "commit", "-m", "v0.4.0")
    git(work, "tag", "-a", "v0.4.0", "-m", "v0.4.0")
    git(work, "push", "origin", "main", "--tags")

    c_v030 = git(local, "rev-parse", "HEAD").stdout.strip()
    c_v040 = git(work, "rev-parse", "HEAD").stdout.strip()
    return local, c_v030, c_v040


def test_execute_self_update_fast_forwards_tag_preserves_prompts_and_reexecs(mocker, tmp_path):
    """_execute_self_update merges refs/tags/v0.4.0 on main, preserves prompt.json edits, bootstraps, and reexecs."""
    import json
    import subprocess

    mocker.patch("run.log_system")
    mocker.patch("run.log_error")
    local_repo, c_v030, c_v040 = _create_git_remote_and_clone(tmp_path)

    # Creator edited tracked prompt.json while on v0.3.0
    user_prompt = local_repo / "backend" / "prompts" / "prompt.json"
    user_prompt.write_text('[{"promptName": "Creator Custom"}]', encoding="utf-8")

    ipc_dir = tmp_path / "ipc"
    ipc_dir.mkdir()
    req_file = ipc_dir / "request.json"
    req_payload = {
        "updateId": "upd-ff",
        "targetVersion": "0.4.0",
        "targetTag": "v0.4.0",
        "initialCommit": c_v030,
    }
    req_file.write_text(json.dumps(req_payload), encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="all", dev=False, ipc_dir=str(ipc_dir))
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_ensure_frontend_build")

    reexec_calls = []
    launcher._execute_self_update(
        req_payload,
        repo_root=str(local_repo),
        start_status_server=False,
        reexec_fn=reexec_calls.append,
    )

    head_after = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=str(local_repo), text=True).strip()
    branch_after = subprocess.check_output(
        ["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=str(local_repo), text=True
    ).strip()
    assert head_after == c_v040
    assert branch_after == "main"
    assert (local_repo / "version.txt").read_text(encoding="utf-8").strip() == "0.4.0"
    assert json.loads(user_prompt.read_text(encoding="utf-8"))[0]["promptName"] == "Creator Custom"
    assert not req_file.exists()

    status_data = json.loads((ipc_dir / "status.json").read_text(encoding="utf-8"))
    assert status_data["state"] == "restarting"
    assert status_data["targetTag"] == "v0.4.0"
    assert len(reexec_calls) == 1
    assert "--no-browser" in reexec_calls[0]


def test_execute_self_update_rolls_back_and_preserves_prompts_on_build_failure(mocker, tmp_path):
    """If npm run generate fails after merge, _execute_self_update resets hard to initial commit and keeps error status."""
    import json
    import subprocess

    mocker.patch("run.log_system")
    mocker.patch("run.log_error")
    local_repo, c_v030, _ = _create_git_remote_and_clone(tmp_path)

    user_prompt = local_repo / "backend" / "prompts" / "prompt.json"
    user_prompt.write_text('[{"promptName": "Creator Custom"}]', encoding="utf-8")

    ipc_dir = tmp_path / "ipc"
    ipc_dir.mkdir()
    req_file = ipc_dir / "request.json"
    req_payload = {
        "updateId": "upd-fail",
        "targetVersion": "0.4.0",
        "targetTag": "v0.4.0",
        "initialCommit": c_v030,
    }
    req_file.write_text(json.dumps(req_payload), encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="all", dev=False, ipc_dir=str(ipc_dir))
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(
        launcher,
        "_ensure_frontend_build",
        side_effect=subprocess.CalledProcessError(1, ["npm", "run", "generate"], stderr="Vite build syntax error"),
    )

    reexec_calls = []
    launcher._execute_self_update(
        req_payload,
        repo_root=str(local_repo),
        start_status_server=False,
        reexec_fn=reexec_calls.append,
    )

    head_after = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=str(local_repo), text=True).strip()
    assert head_after == c_v030
    assert (local_repo / "version.txt").read_text(encoding="utf-8").strip() == "0.3.0"
    assert json.loads(user_prompt.read_text(encoding="utf-8"))[0]["promptName"] == "Creator Custom"
    assert not req_file.exists()

    status_data = json.loads((ipc_dir / "status.json").read_text(encoding="utf-8"))
    assert status_data["state"] == "failed"
    assert status_data["rolledBack"] is True
    assert "Vite build syntax error" in status_data["error"]
    assert len(reexec_calls) == 1
    assert "--no-browser" in reexec_calls[0]


def test_launcher_run_passes_supervisor_env_cleans_stale_request_and_executes_update(mocker, tmp_path):
    """BootstrappedLauncher.run() cleans stale request.json, injects supervisor env, and invokes _execute_self_update."""
    import json
    import os

    ipc_dir = tmp_path / "ipc"
    ipc_dir.mkdir()
    stale_req = ipc_dir / "request.json"
    stale_req.write_text('{"updateId": "stale"}', encoding="utf-8")
    preserved_status = ipc_dir / "status.json"
    preserved_status.write_text('{"state": "restarting", "targetVersion": "0.4.0"}', encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="all", dev=False, port=8765, frontend_port=3765, ipc_dir=str(ipc_dir))
    mocker.patch.object(launcher, "_check_dependencies")
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_ensure_frontend_build")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_setup_remotion_browser")

    update_req = {"updateId": "upd-1", "targetVersion": "0.4.0", "targetTag": "v0.4.0"}
    spawned_services = []
    events = []

    mock_coordinator = mocker.MagicMock()
    mock_coordinator.spawn.side_effect = lambda s: spawned_services.append(s)
    mock_coordinator.run_loop.return_value = update_req
    mock_coordinator.shutdown.side_effect = lambda: events.append("shutdown")
    coord_cls = mocker.patch("run.ServiceCoordinator", return_value=mock_coordinator)

    mock_exec = mocker.patch.object(
        launcher,
        "_execute_self_update",
        side_effect=lambda req: events.append(("execute", req)),
    )

    launcher.run()

    assert not stale_req.exists()
    assert json.loads(preserved_status.read_text(encoding="utf-8"))["state"] == "restarting"
    assert coord_cls.call_args.kwargs["update_request_file"] == str(stale_req)
    assert len(spawned_services) == 1
    backend_env = spawned_services[0].env
    assert backend_env["PYTHONUNBUFFERED"] == "1"
    assert backend_env["YONRU_SUPERVISOR_PID"] == str(os.getpid())
    assert backend_env["YONRU_UPDATE_IPC_DIR"] == str(ipc_dir)
    assert backend_env["YONRU_SUPERVISOR_DEV"] == "0"
    mock_exec.assert_called_once_with(update_req)
    assert events == ["shutdown", ("execute", update_req)]


def test_launcher_run_unlocks_interrupted_updating_status_on_startup(mocker, tmp_path):
    """If a previous launcher crashed mid-update ('updating'), run() marks it failed so single-flight lock does not wedge."""
    import json

    ipc_dir = tmp_path / "ipc"
    ipc_dir.mkdir()
    status_file = ipc_dir / "status.json"
    status_file.write_text('{"state": "updating", "targetVersion": "0.4.0"}', encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="all", dev=False, ipc_dir=str(ipc_dir))
    mocker.patch.object(launcher, "_check_dependencies")
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_ensure_frontend_build")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_setup_remotion_browser")

    mock_coordinator = mocker.MagicMock()
    mock_coordinator.run_loop.side_effect = KeyboardInterrupt
    mocker.patch("run.ServiceCoordinator", return_value=mock_coordinator)

    launcher.run()

    recovered = json.loads(status_file.read_text(encoding="utf-8"))
    assert recovered["state"] == "failed"
    assert recovered["rolledBack"] is False
    assert "interrupted" in recovered["error"].lower()


def test_bootstrap_fonts_skips_when_canonical_fonts_and_split_css_exist(mocker, tmp_path, monkeypatch):
    """Verify _bootstrap_fonts skips downloading when canonical fonts and split CSS already exist."""
    monkeypatch.chdir(tmp_path)
    mocker.patch("run.log_system")
    mock_sub_run = mocker.patch("run.subprocess.run")
    mock_copytree = mocker.patch("run.shutil.copytree")

    remotion_src = tmp_path / "shared" / "remotion" / "src"
    font_subdir = remotion_src / "assets" / "fonts" / "outfit"
    font_subdir.mkdir(parents=True)
    for i in range(10):
        (font_subdir / f"outfit-{i}.woff2").write_bytes(b"woff2")
    (remotion_src / "ui-fonts.css").write_text("@font-face {}", encoding="utf-8")
    (remotion_src / "editor-fonts.css").write_text("@font-face {}", encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="all")
    launcher._bootstrap_fonts()

    mock_sub_run.assert_not_called()
    mock_copytree.assert_not_called()


def test_bootstrap_fonts_prunes_unused_italic_woff2_without_touching_external_symlinks(
    mocker, tmp_path, monkeypatch
):
    """Verify _bootstrap_fonts removes orphaned *-italic.woff2 files while keeping normal fonts and external symlink targets intact."""
    monkeypatch.chdir(tmp_path)
    mocker.patch("run.log_system")
    mock_sub_run = mocker.patch("run.subprocess.run")

    remotion_src = tmp_path / "shared" / "remotion" / "src"
    font_subdir = remotion_src / "assets" / "fonts" / "montserrat"
    font_subdir.mkdir(parents=True)
    outside_dir = tmp_path / "outside"
    outside_dir.mkdir()
    outside_keep = outside_dir / "keep.woff2"
    outside_keep.write_bytes(b"external-keep")

    normal_files = [font_subdir / f"montserrat-{100 * (i + 1)}-normal.woff2" for i in range(10)]
    for path in normal_files:
        path.write_bytes(b"normal-woff2")
    stale_italics = [
        font_subdir / "montserrat-400-italic.woff2",
        font_subdir / "montserrat-700-italic.woff2",
    ]
    for path in stale_italics:
        path.write_bytes(b"italic-woff2")
    linked_italic = font_subdir / "linked-400-italic.woff2"
    os.symlink(outside_keep, linked_italic)

    (remotion_src / "ui-fonts.css").write_text("@font-face {}", encoding="utf-8")
    (remotion_src / "editor-fonts.css").write_text("@font-face {}", encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="all")
    launcher._bootstrap_fonts()

    mock_sub_run.assert_not_called()
    assert all(path.is_file() for path in normal_files)
    assert all(not path.exists() for path in stale_italics)
    assert outside_keep.is_file()
    assert outside_keep.read_bytes() == b"external-keep"


def test_bootstrap_fonts_downloads_missing_without_copytree(mocker, tmp_path, monkeypatch):
    """Verify _bootstrap_fonts runs download_fonts.py directly without shutil.copytree when split CSS or fonts are missing."""
    monkeypatch.chdir(tmp_path)
    mocker.patch("run.log_system")
    mock_sub_run = mocker.patch("run.subprocess.run")
    mock_copytree = mocker.patch("run.shutil.copytree")

    remotion_src = tmp_path / "shared" / "remotion" / "src"
    font_subdir = remotion_src / "assets" / "fonts" / "outfit"
    font_subdir.mkdir(parents=True)
    for i in range(10):
        (font_subdir / f"outfit-{i}.woff2").write_bytes(b"woff2")
    # ui-fonts.css / editor-fonts.css missing -> must invoke download_fonts.py

    launcher = run.BootstrappedLauncher(target="all")
    launcher._bootstrap_fonts()

    mock_sub_run.assert_called_once_with([launcher.venv_python, "download_fonts.py"], check=True)
    mock_copytree.assert_not_called()


def test_bootstrap_fonts_force_fonts_cleans_canonical_and_legacy_dirs(mocker, tmp_path, monkeypatch):
    """Verify --force-fonts removes both canonical and leftover legacy font dirs and re-downloads."""
    monkeypatch.chdir(tmp_path)
    mocker.patch("run.log_system")
    mock_sub_run = mocker.patch("run.subprocess.run")

    canonical_dir = tmp_path / "shared" / "remotion" / "src" / "assets" / "fonts" / "outfit"
    canonical_dir.mkdir(parents=True)
    (canonical_dir / "outfit-400-normal.woff2").write_bytes(b"old")
    legacy_dir = tmp_path / "frontend" / "app" / "assets" / "fonts" / "outfit"
    legacy_dir.mkdir(parents=True)
    (legacy_dir / "outfit-400-normal.woff2").write_bytes(b"legacy")

    launcher = run.BootstrappedLauncher(target="all", force_fonts=True)
    launcher._bootstrap_fonts()

    assert not (tmp_path / "shared" / "remotion" / "src" / "assets" / "fonts").exists()
    assert not (tmp_path / "frontend" / "app" / "assets" / "fonts").exists()
    mock_sub_run.assert_called_once_with([launcher.venv_python, "download_fonts.py"], check=True)


def test_compute_frontend_hash_detects_shared_font_css_changes(tmp_path):
    """Verify _compute_frontend_hash invalidates cached frontend build when shared font CSS or manifest changes."""
    repo_root = tmp_path
    frontend_dir = repo_root / "frontend"
    (frontend_dir / "app").mkdir(parents=True)
    (frontend_dir / "package.json").write_text('{"name": "frontend"}', encoding="utf-8")
    shared_remotion_src = repo_root / "shared" / "remotion" / "src"
    shared_remotion_src.mkdir(parents=True)
    ui_css = shared_remotion_src / "ui-fonts.css"
    ui_css.write_text("@font-face { font-family: 'Outfit'; }", encoding="utf-8")
    manifest = repo_root / "shared" / "fonts_manifest.json"
    manifest.write_text('{"fonts": []}', encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="frontend")
    h1 = launcher._compute_frontend_hash(str(frontend_dir))

    ui_css.write_text("@font-face { font-family: 'Outfit'; font-weight: 700; }", encoding="utf-8")
    h2 = launcher._compute_frontend_hash(str(frontend_dir))
    assert h2 != h1

    manifest.write_text('{"fonts": [{"id": "outfit", "name": "Outfit"}]}', encoding="utf-8")
    h3 = launcher._compute_frontend_hash(str(frontend_dir))
    assert h3 != h2


def _build_release_zip(dest_path, top_dir, files, *, symlinks=None, modes=None):
    """Create a deterministic ZIP release archive fixture on disk."""
    import stat as stat_mod
    import zipfile

    with zipfile.ZipFile(dest_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel_path, content in files.items():
            arcname = f"{top_dir}/{rel_path}" if top_dir else rel_path
            data = content.encode("utf-8") if isinstance(content, str) else content
            if modes and rel_path in modes:
                info = zipfile.ZipInfo(arcname)
                info.create_system = 3
                info.external_attr = (stat_mod.S_IFREG | modes[rel_path]) << 16
                zf.writestr(info, data)
            else:
                zf.writestr(arcname, data)
        if symlinks:
            for rel_path, link_target in symlinks.items():
                arcname = f"{top_dir}/{rel_path}" if top_dir else rel_path
                info = zipfile.ZipInfo(arcname)
                info.create_system = 3
                info.external_attr = (stat_mod.S_IFLNK | 0o777) << 16
                zf.writestr(info, link_target.encode("utf-8"))
    return dest_path


def _populate_protected_workspace_files(workspace):
    """Create sample protected user files and runtime caches inside a Release Archive Workspace."""
    protected_files = {
        "backend/.env": "GEMINI_API_KEY=secret-key\n",
        "backend/cookies.txt": "# Netscape HTTP Cookie File\n",
        "backend/prompts/prompt.json": '[{"promptName": "My Custom Prompt"}]',
        "backend/temp_assets/clips/c1.mp4": b"clip-video-bytes",
        "backend/static/output/out.mp4": b"exported-video-bytes",
        "backend/models/face_landmarker.task": b"model-weights",
        "backend/venv/marker.txt": "keep-venv",
        "frontend/node_modules/pkg/index.js": "module.exports = 'keep';",
        "shared/remotion/node_modules/r/index.js": "module.exports = 'keep-r';",
        "shared/remotion/src/assets/fonts/outfit/f.woff2": b"font-bytes",
        "shared/remotion/public/thumb_1.jpg": b"thumb-bytes",
    }
    for rel, content in protected_files.items():
        target = workspace / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(content, bytes):
            target.write_bytes(content)
        else:
            target.write_text(content, encoding="utf-8")
    return protected_files


def test_execute_self_update_archive_sync_preserves_protected_paths_writes_manifest_and_reexecs(mocker, tmp_path):
    """Archive self-update syncs app files, shields protected user data, records archive_manifest.json, and re-execs."""
    import json

    mocker.patch("run.log_system")
    mocker.patch("run.log_error")

    workspace = tmp_path / "zip_workspace"
    (workspace / "backend").mkdir(parents=True)
    (workspace / "frontend").mkdir(parents=True)
    (workspace / "run.py").write_text("# v0.4.0\n", encoding="utf-8")
    (workspace / "backend" / "main.py").write_text("VERSION = '0.4.0'\n", encoding="utf-8")
    (workspace / "frontend" / "package.json").write_text('{"name": "frontend", "version": "0.4.0"}', encoding="utf-8")
    protected_contents = _populate_protected_workspace_files(workspace)

    # Archive ZIP includes both updated app files AND legacy protected files that must be ignored
    zip_path = tmp_path / "yonru-0.5.0.zip"
    _build_release_zip(
        zip_path,
        "yonru.clip-0.5.0",
        {
            "run.py": "# v0.5.0\n",
            "backend/main.py": "VERSION = '0.5.0'\n",
            "frontend/package.json": '{"name": "frontend", "version": "0.5.0"}',
            "frontend/app/new.vue": "<template><div>v0.5.0</div></template>\n",
            "shared/remotion/public/.gitkeep": "",
            "backend/prompts/prompt.json": '[{"promptName": "Stock Should Never Overwrite"}]',
            "backend/.env": "GEMINI_API_KEY=SHOULD_NOT_OVERWRITE\n",
        },
    )

    ipc_dir = workspace / "backend" / "temp_assets" / "self_update"
    ipc_dir.mkdir(parents=True)
    req_file = ipc_dir / "request.json"
    req_payload = {
        "updateId": "upd-arch-1",
        "installMode": "archive",
        "archiveUrl": "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip",
        "currentVersion": "0.4.0",
        "targetVersion": "0.5.0",
        "targetTag": "v0.5.0",
    }
    req_file.write_text(json.dumps(req_payload), encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="all", dev=False, ipc_dir=str(ipc_dir))
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_ensure_frontend_build")

    def fake_downloader(url, dest_path):
        import shutil as sh
        sh.copy2(zip_path, dest_path)

    reexec_calls = []
    launcher._execute_self_update(
        req_payload,
        repo_root=str(workspace),
        start_status_server=False,
        reexec_fn=reexec_calls.append,
        archive_downloader=fake_downloader,
    )

    assert (workspace / "run.py").read_text(encoding="utf-8") == "# v0.5.0\n"
    assert (workspace / "backend" / "main.py").read_text(encoding="utf-8") == "VERSION = '0.5.0'\n"
    assert (workspace / "frontend" / "app" / "new.vue").exists()
    assert (workspace / "shared" / "remotion" / "public" / ".gitkeep").exists()

    for rel, expected in protected_contents.items():
        path = workspace / rel
        assert path.exists()
        if isinstance(expected, bytes):
            assert path.read_bytes() == expected
        else:
            assert path.read_text(encoding="utf-8") == expected

    manifest_path = ipc_dir / "archive_manifest.json"
    assert manifest_path.is_file()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert manifest["version"] == "0.5.0"
    assert "backend/main.py" in manifest["files"]
    assert "frontend/app/new.vue" in manifest["files"]
    assert "backend/.env" not in manifest["files"]
    assert "backend/prompts/prompt.json" not in manifest["files"]

    assert not req_file.exists()
    assert not any(p.name.startswith("staging_") or p.name.startswith("backup_") or p.name.endswith(".zip") for p in ipc_dir.iterdir())

    status_data = json.loads((ipc_dir / "status.json").read_text(encoding="utf-8"))
    assert status_data["state"] == "restarting"
    assert status_data["installMode"] == "archive"
    assert [s["id"] for s in status_data["steps"]] == [
        "stopping_services",
        "downloading_archive",
        "backing_up_files",
        "applying_archive",
        "installing_dependencies",
        "building_frontend",
        "restarting",
    ]
    assert len(reexec_calls) == 1
    assert "--no-browser" in reexec_calls[0]


def test_execute_self_update_archive_cleans_first_hop_code_dirs_and_subsequent_manifest_files(mocker, tmp_path):
    """First archive upgrade prunes obsolete pure-code-dir files; second upgrade uses manifest to prune root files while keeping user notes."""
    import json
    import shutil as sh

    mocker.patch("run.log_system")
    mocker.patch("run.log_error")

    workspace = tmp_path / "zip_workspace"
    for d in [
        "frontend/app",
        "frontend/content/changelog",
        "backend/core",
        "shared/remotion/src/assets/fonts/outfit",
    ]:
        (workspace / d).mkdir(parents=True, exist_ok=True)

    (workspace / "run.py").write_text("# v0.4.0\n", encoding="utf-8")
    (workspace / "backend/main.py").write_text("v4\n", encoding="utf-8")
    (workspace / "frontend/package.json").write_text('{"name": "frontend", "version": "0.4.0"}', encoding="utf-8")
    (workspace / "frontend/app/old_comp.vue").write_text("<template>old</template>", encoding="utf-8")
    (workspace / "frontend/content/changelog/old.md").write_text("# old", encoding="utf-8")
    (workspace / "backend/core/removed.py").write_text("OLD = 1\n", encoding="utf-8")
    (workspace / "shared/remotion/src/old.ts").write_text("export const x = 1;\n", encoding="utf-8")
    (workspace / "shared/remotion/src/assets/fonts/outfit/f.woff2").write_bytes(b"font-data")
    (workspace / "my_notes.txt").write_text("keep my personal notes!\n", encoding="utf-8")

    zip_v050 = tmp_path / "v0.5.0.zip"
    _build_release_zip(
        zip_v050,
        "yonru.clip-0.5.0",
        {
            "run.py": "# v0.5.0\n",
            "backend/main.py": "v5\n",
            "frontend/package.json": '{"name": "frontend", "version": "0.5.0"}',
            "old_root_script.py": "print('shipped in 0.5.0')\n",
        },
    )
    zip_v060 = tmp_path / "v0.6.0.zip"
    _build_release_zip(
        zip_v060,
        "yonru.clip-0.6.0",
        {
            "run.py": "# v0.6.0\n",
            "backend/main.py": "v6\n",
            "frontend/package.json": '{"name": "frontend", "version": "0.6.0"}',
        },
    )

    ipc_dir = workspace / "backend" / "temp_assets" / "self_update"
    launcher = run.BootstrappedLauncher(target="all", dev=False, ipc_dir=str(ipc_dir))
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_ensure_frontend_build")

    # Hop 1: v0.4.0 -> v0.5.0 (no prior archive_manifest.json)
    launcher._execute_self_update(
        {
            "updateId": "hop-1",
            "installMode": "archive",
            "archiveUrl": "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip",
            "currentVersion": "0.4.0",
            "targetVersion": "0.5.0",
            "targetTag": "v0.5.0",
        },
        repo_root=str(workspace),
        start_status_server=False,
        reexec_fn=lambda _: None,
        archive_downloader=lambda _u, dst: sh.copy2(zip_v050, dst),
    )

    assert not (workspace / "frontend/app/old_comp.vue").exists()
    assert not (workspace / "frontend/content/changelog/old.md").exists()
    assert not (workspace / "backend/core/removed.py").exists()
    assert not (workspace / "shared/remotion/src/old.ts").exists()
    assert (workspace / "shared/remotion/src/assets/fonts/outfit/f.woff2").read_bytes() == b"font-data"
    assert (workspace / "my_notes.txt").read_text(encoding="utf-8") == "keep my personal notes!\n"
    assert (workspace / "old_root_script.py").is_file()

    # Hop 2: v0.5.0 -> v0.6.0 (uses archive_manifest.json to prune old_root_script.py)
    launcher._execute_self_update(
        {
            "updateId": "hop-2",
            "installMode": "archive",
            "archiveUrl": "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.6.0.zip",
            "currentVersion": "0.5.0",
            "targetVersion": "0.6.0",
            "targetTag": "v0.6.0",
        },
        repo_root=str(workspace),
        start_status_server=False,
        reexec_fn=lambda _: None,
        archive_downloader=lambda _u, dst: sh.copy2(zip_v060, dst),
    )

    assert not (workspace / "old_root_script.py").exists()
    assert (workspace / "my_notes.txt").read_text(encoding="utf-8") == "keep my personal notes!\n"
    manifest = json.loads((ipc_dir / "archive_manifest.json").read_text(encoding="utf-8"))
    assert manifest["version"] == "0.6.0"
    assert "old_root_script.py" not in manifest["files"]


def test_execute_self_update_archive_rejects_zip_slip_symlinks_version_mismatch_and_git_dir(mocker, tmp_path):
    """Archive self-update rejects path traversal, POSIX symlinks, version mismatch, and .git workspaces without mutating files."""
    import json
    import shutil as sh

    mocker.patch("run.log_system")
    mocker.patch("run.log_error")

    def make_workspace(name: str, with_git: bool = False):
        ws = tmp_path / name
        (ws / "backend").mkdir(parents=True)
        (ws / "frontend").mkdir(parents=True)
        (ws / "run.py").write_text("# v0.4.0\n", encoding="utf-8")
        (ws / "backend/main.py").write_text("v4\n", encoding="utf-8")
        (ws / "frontend/package.json").write_text('{"name": "frontend", "version": "0.4.0"}', encoding="utf-8")
        if with_git:
            (ws / ".git").mkdir()
        return ws

    base_files = {
        "run.py": "# v0.5.0\n",
        "backend/main.py": "v5\n",
        "frontend/package.json": '{"name": "frontend", "version": "0.5.0"}',
    }

    cases = [
        (
            "zip_slip",
            False,
            _build_release_zip(
                tmp_path / "slip.zip",
                "yonru.clip-0.5.0",
                {**base_files, "../../escape.txt": "pwned"},
            ),
            "traversal",
        ),
        (
            "symlink",
            False,
            _build_release_zip(
                tmp_path / "sym.zip",
                "yonru.clip-0.5.0",
                base_files,
                symlinks={"backend/link.py": "/etc/passwd"},
            ),
            "symlink",
        ),
        (
            "version_mismatch",
            False,
            _build_release_zip(
                tmp_path / "wrong_ver.zip",
                "yonru.clip-0.5.0",
                {
                    **base_files,
                    "frontend/package.json": '{"name": "frontend", "version": "0.4.9"}',
                },
            ),
            "version mismatch",
        ),
        (
            "has_git",
            True,
            _build_release_zip(tmp_path / "ok.zip", "yonru.clip-0.5.0", base_files),
            ".git",
        ),
    ]

    for idx, (label, with_git, zip_file, expected_err) in enumerate(cases):
        ws = make_workspace(f"ws_{label}", with_git=with_git)
        ipc_dir = ws / "backend" / "temp_assets" / "self_update"
        ipc_dir.mkdir(parents=True)
        launcher = run.BootstrappedLauncher(target="all", dev=False, ipc_dir=str(ipc_dir))
        reexec_calls = []

        launcher._execute_self_update(
            {
                "updateId": f"bad-{idx}",
                "installMode": "archive",
                "archiveUrl": "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip",
                "currentVersion": "0.4.0",
                "targetVersion": "0.5.0",
                "targetTag": "v0.5.0",
            },
            repo_root=str(ws),
            start_status_server=False,
            reexec_fn=reexec_calls.append,
            archive_downloader=lambda _u, dst, src=zip_file: sh.copy2(src, dst),
        )

        assert (ws / "run.py").read_text(encoding="utf-8") == "# v0.4.0\n"
        assert (ws / "backend/main.py").read_text(encoding="utf-8") == "v4\n"
        assert not (tmp_path / "escape.txt").exists()
        status_data = json.loads((ipc_dir / "status.json").read_text(encoding="utf-8"))
        assert status_data["state"] == "failed"
        assert status_data["rolledBack"] is False
        assert expected_err in status_data["error"].lower()
        assert len(reexec_calls) == 1


def test_execute_self_update_archive_rolls_back_created_updated_removed_files_and_manifest_on_build_failure(mocker, tmp_path):
    """If frontend build fails after archive sync, rollback restores updated/removed files, removes new files, restores manifest, and keeps user data."""
    import json
    import shutil as sh
    import subprocess

    mocker.patch("run.log_system")
    mocker.patch("run.log_error")

    workspace = tmp_path / "zip_workspace"
    (workspace / "backend").mkdir(parents=True)
    (workspace / "frontend" / "app").mkdir(parents=True)
    (workspace / "run.py").write_text("# v0.4.0\n", encoding="utf-8")
    (workspace / "backend" / "main.py").write_text("v4\n", encoding="utf-8")
    (workspace / "frontend" / "package.json").write_text('{"name": "frontend", "version": "0.4.0"}', encoding="utf-8")
    (workspace / "frontend" / "app" / "old.vue").write_text("<template>old</template>", encoding="utf-8")
    protected_contents = _populate_protected_workspace_files(workspace)

    ipc_dir = workspace / "backend" / "temp_assets" / "self_update"
    ipc_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = ipc_dir / "archive_manifest.json"
    prior_manifest = {
        "version": "0.4.0",
        "files": ["backend/main.py", "frontend/app/old.vue", "frontend/package.json", "run.py"],
    }
    manifest_path.write_text(json.dumps(prior_manifest), encoding="utf-8")

    zip_v050 = tmp_path / "v0.5.0.zip"
    _build_release_zip(
        zip_v050,
        "yonru.clip-0.5.0",
        {
            "run.py": "# v0.5.0\n",
            "backend/main.py": "v5\n",
            "frontend/package.json": '{"name": "frontend", "version": "0.5.0"}',
            "frontend/app/new.vue": "<template>new</template>",
        },
    )

    launcher = run.BootstrappedLauncher(target="all", dev=False, ipc_dir=str(ipc_dir))
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(
        launcher,
        "_ensure_frontend_build",
        side_effect=subprocess.CalledProcessError(1, ["npm", "run", "generate"], stderr="Nuxt build error"),
    )

    reexec_calls = []
    launcher._execute_self_update(
        {
            "updateId": "upd-arch-fail",
            "installMode": "archive",
            "archiveUrl": "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip",
            "currentVersion": "0.4.0",
            "targetVersion": "0.5.0",
            "targetTag": "v0.5.0",
        },
        repo_root=str(workspace),
        start_status_server=False,
        reexec_fn=reexec_calls.append,
        archive_downloader=lambda _u, dst: sh.copy2(zip_v050, dst),
    )

    assert (workspace / "run.py").read_text(encoding="utf-8") == "# v0.4.0\n"
    assert (workspace / "backend" / "main.py").read_text(encoding="utf-8") == "v4\n"
    assert (workspace / "frontend" / "app" / "old.vue").read_text(encoding="utf-8") == "<template>old</template>"
    assert not (workspace / "frontend" / "app" / "new.vue").exists()
    assert json.loads(manifest_path.read_text(encoding="utf-8")) == prior_manifest

    for rel, expected in protected_contents.items():
        path = workspace / rel
        if isinstance(expected, bytes):
            assert path.read_bytes() == expected
        else:
            assert path.read_text(encoding="utf-8") == expected

    status_data = json.loads((ipc_dir / "status.json").read_text(encoding="utf-8"))
    assert status_data["state"] == "failed"
    assert status_data["rolledBack"] is True
    assert status_data["installMode"] == "archive"
    assert "Nuxt build error" in status_data["error"]
    assert len(reexec_calls) == 1
    assert "--no-browser" in reexec_calls[0]


def test_execute_self_update_archive_retries_transient_permission_errors_during_apply(mocker, tmp_path):
    """Archive self-update retries Windows-style transient PermissionError locks when replacing workspace files."""
    import json
    import shutil as sh

    mocker.patch("run.log_system")
    mocker.patch("run.log_error")
    mocker.patch("run.time.sleep")

    workspace = tmp_path / "archive_retry_ws"
    (workspace / "backend").mkdir(parents=True)
    (workspace / "frontend").mkdir(parents=True)
    (workspace / "run.py").write_text("# v0.4.0\n", encoding="utf-8")
    (workspace / "backend" / "main.py").write_text("v4\n", encoding="utf-8")
    (workspace / "frontend" / "package.json").write_text('{"name": "frontend", "version": "0.4.0"}', encoding="utf-8")

    zip_v050 = tmp_path / "v0.5.0.zip"
    _build_release_zip(
        zip_v050,
        "yonru.clip-0.5.0",
        {
            "run.py": "# v0.5.0\n",
            "backend/main.py": "v5\n",
            "frontend/package.json": '{"name": "frontend", "version": "0.5.0"}',
        },
    )

    ipc_dir = workspace / "backend" / "temp_assets" / "self_update"
    ipc_dir.mkdir(parents=True, exist_ok=True)
    launcher = run.BootstrappedLauncher(target="all", dev=False, ipc_dir=str(ipc_dir))
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_ensure_frontend_build")

    real_replace = run.os.replace
    main_attempts = 0

    def flaky_replace(s, d):
        nonlocal main_attempts
        if os.path.abspath(d) == str(workspace / "backend" / "main.py"):
            main_attempts += 1
            if main_attempts < 3:
                raise PermissionError("WinError 5 transient lock")
        return real_replace(s, d)

    mocker.patch("run.os.replace", side_effect=flaky_replace)
    launcher._execute_self_update(
        {
            "updateId": "upd-arch-retry",
            "installMode": "archive",
            "archiveUrl": "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip",
            "currentVersion": "0.4.0",
            "targetVersion": "0.5.0",
            "targetTag": "v0.5.0",
        },
        repo_root=str(workspace),
        start_status_server=False,
        reexec_fn=lambda _: None,
        archive_downloader=lambda _u, dst: sh.copy2(zip_v050, dst),
    )

    assert main_attempts == 3
    assert (workspace / "backend" / "main.py").read_text(encoding="utf-8") == "v5\n"
    status_data = json.loads((ipc_dir / "status.json").read_text(encoding="utf-8"))
    assert status_data["state"] == "restarting"


def test_execute_self_update_archive_preserves_backup_and_publishes_status_if_rollback_fails(mocker, tmp_path):
    """If rollback restoration fails, status.json still records failure with rolledBack=False and keeps backup snapshot on disk."""
    import json
    import shutil as sh
    import subprocess

    mocker.patch("run.log_system")
    mocker.patch("run.log_error")
    mocker.patch("run.time.sleep")

    workspace = tmp_path / "archive_rb_fail"
    (workspace / "backend").mkdir(parents=True)
    (workspace / "frontend").mkdir(parents=True)
    (workspace / "run.py").write_text("# v0.4.0\n", encoding="utf-8")
    (workspace / "backend" / "main.py").write_text("v4\n", encoding="utf-8")
    (workspace / "frontend" / "package.json").write_text('{"name": "frontend", "version": "0.4.0"}', encoding="utf-8")

    zip_v050 = tmp_path / "v0.5.0.zip"
    _build_release_zip(
        zip_v050,
        "yonru.clip-0.5.0",
        {
            "run.py": "# v0.5.0\n",
            "backend/main.py": "v5\n",
            "frontend/package.json": '{"name": "frontend", "version": "0.5.0"}',
        },
    )

    ipc_dir = workspace / "backend" / "temp_assets" / "self_update"
    ipc_dir.mkdir(parents=True, exist_ok=True)
    launcher = run.BootstrappedLauncher(target="all", dev=False, ipc_dir=str(ipc_dir))
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(
        launcher,
        "_ensure_frontend_build",
        side_effect=subprocess.CalledProcessError(1, ["npm", "run", "generate"], stderr="Build broke"),
    )

    real_replace = run.os.replace

    def fail_during_restore(s, d):
        if "backup_upd-rb-err" in os.path.abspath(s):
            raise PermissionError("Locked during restore")
        return real_replace(s, d)

    mocker.patch("run.os.replace", side_effect=fail_during_restore)
    launcher._execute_self_update(
        {
            "updateId": "upd-rb-err",
            "installMode": "archive",
            "archiveUrl": "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip",
            "currentVersion": "0.4.0",
            "targetVersion": "0.5.0",
            "targetTag": "v0.5.0",
        },
        repo_root=str(workspace),
        start_status_server=False,
        reexec_fn=lambda _: None,
        archive_downloader=lambda _u, dst: sh.copy2(zip_v050, dst),
    )

    status_data = json.loads((ipc_dir / "status.json").read_text(encoding="utf-8"))
    assert status_data["state"] == "failed"
    assert status_data["rolledBack"] is False
    assert "Locked during restore" in status_data["error"]
    assert (ipc_dir / "backup_upd-rb-err" / "files" / "backend" / "main.py").is_file()


@pytest.mark.skipif(run.IS_WIN, reason="POSIX permission bits are not used on Windows")
def test_execute_self_update_archive_preserves_posix_executable_bits(mocker, tmp_path):
    """Archive self-update preserves safe POSIX +x bits on scripts and strips special/group-write/world-write bits."""
    import shutil as sh
    import stat as stat_mod

    mocker.patch("run.log_system")
    mocker.patch("run.log_error")

    workspace = tmp_path / "zip_exec_ws"
    (workspace / "backend").mkdir(parents=True)
    (workspace / "frontend").mkdir(parents=True)
    (workspace / "run.py").write_text("# v0.4.0\n", encoding="utf-8")
    (workspace / "backend" / "main.py").write_text("v4\n", encoding="utf-8")
    (workspace / "frontend" / "package.json").write_text('{"name": "frontend", "version": "0.4.0"}', encoding="utf-8")

    zip_v050 = tmp_path / "v0.5.0.zip"
    _build_release_zip(
        zip_v050,
        "yonru.clip-0.5.0",
        {
            "run.py": "# v0.5.0\n",
            "backend/main.py": "v5\n",
            "frontend/package.json": '{"name": "frontend", "version": "0.5.0"}',
            "yonru-clip_macos.command": "#!/usr/bin/env bash\n",
            "yonru-clip_linux.sh": "#!/usr/bin/env bash\n",
            "scripts/unsafe_perm.sh": "#!/usr/bin/env bash\n",
        },
        modes={
            "yonru-clip_macos.command": 0o755,
            "yonru-clip_linux.sh": 0o755,
            "scripts/unsafe_perm.sh": 0o4777,
            "backend/main.py": 0o644,
        },
    )

    ipc_dir = workspace / "backend" / "temp_assets" / "self_update"
    ipc_dir.mkdir(parents=True, exist_ok=True)
    launcher = run.BootstrappedLauncher(target="all", dev=False, ipc_dir=str(ipc_dir))
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_ensure_frontend_build")

    launcher._execute_self_update(
        {
            "updateId": "upd-exec-bits",
            "installMode": "archive",
            "archiveUrl": "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip",
            "currentVersion": "0.4.0",
            "targetVersion": "0.5.0",
            "targetTag": "v0.5.0",
        },
        repo_root=str(workspace),
        start_status_server=False,
        reexec_fn=lambda _: None,
        archive_downloader=lambda _u, dst: sh.copy2(zip_v050, dst),
    )

    assert stat_mod.S_IMODE((workspace / "yonru-clip_macos.command").stat().st_mode) == 0o755
    assert stat_mod.S_IMODE((workspace / "yonru-clip_linux.sh").stat().st_mode) == 0o755
    assert stat_mod.S_IMODE((workspace / "scripts" / "unsafe_perm.sh").stat().st_mode) == 0o755
    assert ((workspace / "backend" / "main.py").stat().st_mode & 0o111) == 0


def test_download_release_archive_retries_with_verified_ca_bundle_on_ssl_cert_error(tmp_path, monkeypatch):
    """_download_release_archive tries default SSL first, then retries with verified CA bundle on cert error."""
    import io
    import ssl
    import urllib.error
    import urllib.request

    ca_file = tmp_path / "cacert.pem"
    ca_file.write_text("dummy-ca", encoding="utf-8")
    dest = tmp_path / "downloads" / "yonru-v0.5.0.zip"
    open_calls = []

    class FakeContext:
        def __init__(self, cafile=None):
            self.cafile = cafile

    class FakeResponse(io.BytesIO):
        def geturl(self):
            return "https://codeload.github.com/gkyla/yonru.clip/zip/refs/tags/v0.5.0"

        def __enter__(self):
            return self

        def __exit__(self, *args) -> None:
            return None

    class FakeOpener:
        def __init__(self, handlers):
            self.handlers = handlers

        def open(self, req, timeout=None):
            assert run._AllowedArchiveRedirectHandler in self.handlers
            https_handler = next(
                (h for h in self.handlers if isinstance(h, urllib.request.HTTPSHandler)),
                None,
            )
            ctx = getattr(https_handler, "_context", None) if https_handler else None
            ca = ctx.cafile if ctx else None
            open_calls.append(ca)
            if ca is None:
                raise urllib.error.URLError(
                    ssl.SSLCertVerificationError(1, "unable to get local issuer certificate")
                )
            return FakeResponse(b"PK\x05\x06" + b"\x00" * 18)

    monkeypatch.setattr(run.ssl, "create_default_context", lambda cafile=None: FakeContext(cafile=cafile))
    monkeypatch.setattr(run.urllib.request, "build_opener", lambda *handlers: FakeOpener(handlers))

    run._download_release_archive(
        "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip",
        str(dest),
        ca_bundle_resolver=lambda: str(ca_file),
    )

    assert dest.read_bytes() == b"PK\x05\x06" + b"\x00" * 18
    assert open_calls == [None, str(ca_file)]


def test_download_release_archive_does_not_retry_non_ssl_error(tmp_path, monkeypatch):
    """_download_release_archive does not trigger CA bundle fallback on non-SSL errors."""
    import urllib.error

    dest = tmp_path / "yonru-v0.5.0.zip"
    resolver_calls = 0

    def spy_resolver():
        nonlocal resolver_calls
        resolver_calls += 1
        return str(tmp_path / "cacert.pem")

    class ConnFailOpener:
        def __init__(self, handlers):
            pass

        def open(self, req, timeout=None):
            raise urllib.error.URLError(ConnectionResetError("reset"))

    monkeypatch.setattr(run.urllib.request, "build_opener", lambda *handlers: ConnFailOpener(handlers))

    with pytest.raises(urllib.error.URLError):
        run._download_release_archive(
            "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip",
            str(dest),
            ca_bundle_resolver=spy_resolver,
        )

    assert resolver_calls == 0


def test_resolve_archive_ca_bundle_probes_venv_python_when_system_certifi_missing(tmp_path, monkeypatch):
    """_resolve_archive_ca_bundle falls back to venv_python certifi.where() when system certifi is absent."""
    import builtins
    import subprocess

    fake_ca = tmp_path / "venv_cacert.pem"
    fake_ca.write_text("dummy-ca", encoding="utf-8")
    fake_py = tmp_path / "python"
    fake_py.write_text("", encoding="utf-8")

    real_import = builtins.__import__

    def block_certifi(name, *args, **kwargs):
        if name == "certifi":
            raise ImportError("no system certifi")
        return real_import(name, *args, **kwargs)

    seen_cmd = []

    def fake_run(cmd, **kwargs):
        seen_cmd.append(cmd)
        return subprocess.CompletedProcess(cmd, 0, stdout=f"{fake_ca}\n", stderr="")

    monkeypatch.setattr(builtins, "__import__", block_certifi)
    monkeypatch.setattr(run.subprocess, "run", fake_run)

    resolved = run._resolve_archive_ca_bundle(venv_python=str(fake_py))
    assert resolved == str(fake_ca)
    assert seen_cmd == [[str(fake_py), "-c", "import certifi; print(certifi.where())"]]


def test_download_release_archive_reraises_when_no_ca_bundle_available(tmp_path, monkeypatch):
    """_download_release_archive re-raises the original TLS error when no CA bundle is found."""
    import ssl
    import urllib.error

    dest = tmp_path / "yonru-v0.5.0.zip"

    class SslFailOpener:
        def __init__(self, handlers):
            pass

        def open(self, req, timeout=None):
            raise urllib.error.URLError(
                ssl.SSLCertVerificationError(1, "unable to get local issuer certificate")
            )

    monkeypatch.setattr(run.urllib.request, "build_opener", lambda *handlers: SslFailOpener(handlers))

    with pytest.raises(urllib.error.URLError):
        run._download_release_archive(
            "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip",
            str(dest),
            ca_bundle_resolver=lambda: None,
        )


def test_download_release_archive_reraises_original_tls_error_on_corrupt_ca_bundle(tmp_path, monkeypatch):
    """_download_release_archive re-raises the original TLS error when the CA bundle fails to load."""
    import ssl
    import urllib.error

    dest = tmp_path / "yonru-v0.5.0.zip"
    ca_file = tmp_path / "corrupt.pem"
    ca_file.write_text("not a valid pem", encoding="utf-8")

    class SslFailOpener:
        def __init__(self, handlers):
            pass

        def open(self, req, timeout=None):
            raise urllib.error.URLError(
                ssl.SSLCertVerificationError(1, "unable to get local issuer certificate")
            )

    def fake_context(cafile=None):
        if cafile is not None:
            raise ssl.SSLError("PEM lib")
        return object()

    monkeypatch.setattr(run.ssl, "create_default_context", fake_context)
    monkeypatch.setattr(run.urllib.request, "build_opener", lambda *handlers: SslFailOpener(handlers))

    with pytest.raises(urllib.error.URLError):
        run._download_release_archive(
            "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip",
            str(dest),
            ca_bundle_resolver=lambda: str(ca_file),
        )


def test_resolve_archive_ca_bundle_falls_back_to_posix_system_bundle(tmp_path, monkeypatch):
    """_resolve_archive_ca_bundle falls back to /etc/ssl/cert.pem on POSIX when certifi is unavailable."""
    import builtins

    real_import = builtins.__import__
    real_isfile = run.os.path.isfile

    def block_certifi(name, *args, **kwargs):
        if name == "certifi":
            raise ImportError("no system certifi")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(run, "IS_WIN", False)
    monkeypatch.setattr(builtins, "__import__", block_certifi)
    monkeypatch.setattr(
        run.os.path,
        "isfile",
        lambda path: True if path == "/etc/ssl/cert.pem" else real_isfile(path),
    )

    assert run._resolve_archive_ca_bundle(venv_python=None) == "/etc/ssl/cert.pem"


def _pick_free_ephemeral_port() -> int:
    import socket

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


@pytest.mark.skipif(sys.platform == "win32", reason="POSIX port sweeper test runs on macOS/Linux")
def test_os_port_sweeper_skips_shell_when_all_ports_free_posix(mocker, monkeypatch):
    monkeypatch.setattr(run, "IS_WIN", False)
    mocker.patch("run.log_system")
    mock_check_output = mocker.patch("run.subprocess.check_output")
    mock_kill = mocker.patch("run.os.kill")

    free_port = _pick_free_ephemeral_port()

    run.OSPortSweeper().clean_ports([free_port])

    mock_check_output.assert_not_called()
    mock_kill.assert_not_called()


@pytest.mark.skipif(sys.platform == "win32", reason="POSIX port sweeper test runs on macOS/Linux")
def test_os_port_sweeper_sweeps_only_busy_ports_posix(mocker, monkeypatch, tmp_path):
    import signal
    import socket

    monkeypatch.setattr(run, "IS_WIN", False)
    mocker.patch("run.log_system")
    workspace = tmp_path / "yonru_ws"
    other_workspace = tmp_path / "other_yonru"
    workspace.mkdir()
    other_workspace.mkdir()

    mock_check_output = mocker.patch("run.subprocess.check_output", return_value=b"11111\n22222\n33333\n44444\n55555\n")
    mock_kill = mocker.patch("run.os.kill")

    cmdlines = {
        11111: f"{workspace}/backend/venv/bin/python -m uvicorn main:app --port 8765",
        22222: f"{other_workspace}/backend/venv/bin/python -m uvicorn main:app --port 8765",
        33333: "/usr/bin/postgres -D /var/lib/postgresql/data",
        44444: None,  # cmdline lookup unavailable, rescued via known_pids fallback
        55555: "/Applications/Spotify.app/Contents/MacOS/Spotify",  # recycled PID in known_pids
    }
    mocker.patch.object(
        run.OSPortSweeper,
        "_get_process_cmdline",
        side_effect=lambda pid: cmdlines.get(pid),
    )

    free_port = _pick_free_ephemeral_port()
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)
        busy_port = int(listener.getsockname()[1])

        sweeper = run.OSPortSweeper(
            workspace_root=str(workspace),
            known_pids={44444, 55555},
        )
        sweeper.clean_ports([free_port, busy_port])

    mock_check_output.assert_called_once_with(
        ["lsof", "-t", "-nP", f"-iTCP:{busy_port}", "-sTCP:LISTEN"]
    )
    killed = [call.args for call in mock_kill.call_args_list]
    sigkill = getattr(signal, "SIGKILL", 9)
    assert (11111, sigkill) in killed
    assert (44444, sigkill) in killed
    assert all(pid not in (22222, 33333, 55555) for pid, _ in killed)


def test_os_port_sweeper_windows_skips_netstat_when_free_and_batches_when_busy(mocker, monkeypatch, tmp_path):
    import errno

    monkeypatch.setattr(run, "IS_WIN", True)
    mocker.patch("run.log_system")
    workspace = tmp_path / "yonru_win"
    workspace.mkdir()

    netstat_output = "\n".join(
        [
            "  TCP    127.0.0.1:87650        0.0.0.0:0              LISTENING       5555",
            "  TCP    127.0.0.1:8765         0.0.0.0:0              LISTENING       1111",
            "  TCP    [::1]:3765             [::]:0                 LISTENING       2222",
            "  TCP    127.0.0.1:8765         0.0.0.0:0              LISTENING       3333",
        ]
    ).encode("utf-8")
    mock_check_output = mocker.patch("run.subprocess.check_output", return_value=netstat_output)
    mock_sub_run = mocker.patch("run.subprocess.run")

    win_cmdlines = {
        1111: f'"{workspace}\\backend\\venv\\Scripts\\python.exe" -m uvicorn main:app --port 8765',
        2222: f'node "{workspace}\\frontend\\node_modules\\nuxt\\bin\\nuxt.mjs" dev',
        3333: '"C:\\Program Files\\SomeOtherApp\\server.exe" --port 8765',
    }
    mocker.patch.object(
        run.OSPortSweeper,
        "_get_process_cmdline",
        side_effect=lambda pid: win_cmdlines.get(pid),
    )

    class _FreeWinSocket:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def setsockopt(self, *_args):
            pass

        def bind(self, _addr):
            pass

    class _BusyWinSocket(_FreeWinSocket):
        def bind(self, addr):
            if addr[1] in (8765, 3765):
                raise OSError(errno.EADDRINUSE, "in use")

    sweeper = run.OSPortSweeper(workspace_root=str(workspace))

    mocker.patch("run.socket.socket", return_value=_FreeWinSocket())
    sweeper.clean_ports([8765, 3765])
    mock_check_output.assert_not_called()
    mock_sub_run.assert_not_called()

    mocker.patch("run.socket.socket", side_effect=lambda *_args: _BusyWinSocket())
    sweeper.clean_ports([8765, 3765])
    mock_check_output.assert_called_once_with("netstat -ano", shell=True)
    taskkill_cmds = [call.args[0] for call in mock_sub_run.call_args_list]
    assert ["taskkill", "/F", "/PID", "1111"] in taskkill_cmds
    assert ["taskkill", "/F", "/PID", "2222"] in taskkill_cmds
    assert ["taskkill", "/F", "/PID", "3333"] not in taskkill_cmds
    assert ["taskkill", "/F", "/PID", "5555"] not in taskkill_cmds

    # Default sweeper without workspace_root or known_pids refuses blind killing
    mock_sub_run.reset_mock()
    run.OSPortSweeper().clean_ports([8765, 3765])
    mock_sub_run.assert_not_called()


def test_os_port_sweeper_probe_cross_platform_edge_cases(mocker, monkeypatch):
    import errno
    import socket

    sweeper = run.OSPortSweeper()
    monkeypatch.setattr(run.socket, "has_ipv6", True, raising=False)

    def make_socket_factory(connect_results=None, bind_errors=None):
        resolved_connect = connect_results if connect_results is not None else {}
        resolved_bind = bind_errors if bind_errors is not None else {}

        class _FakeSocket:
            def __init__(self, family, _kind):
                self.family = family

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def settimeout(self, _timeout):
                pass

            def setsockopt(self, *_args):
                pass

            def connect_ex(self, _addr):
                return resolved_connect[self.family]

            def bind(self, _addr):
                err = resolved_bind.get(self.family)
                if err is not None:
                    raise err

        return _FakeSocket

    mocker.patch("run.log_system")
    mock_check_output = mocker.patch("run.subprocess.check_output", return_value=b"")

    # POSIX: IPv4 free (ECONNREFUSED) + IPv6 listener (0) -> busy (triggers lsof sweep)
    monkeypatch.setattr(run, "IS_WIN", False)
    mocker.patch(
        "run.socket.socket",
        side_effect=make_socket_factory(connect_results={socket.AF_INET: errno.ECONNREFUSED, socket.AF_INET6: 0}),
    )
    sweeper.clean_ports([3765])
    assert mock_check_output.call_count == 1

    # POSIX: IPv4 free + IPv6 EAFNOSUPPORT -> free (skips lsof sweep)
    mock_check_output.reset_mock()
    mocker.patch(
        "run.socket.socket",
        side_effect=make_socket_factory(
            connect_results={socket.AF_INET: errno.ECONNREFUSED, socket.AF_INET6: errno.EAFNOSUPPORT}
        ),
    )
    sweeper.clean_ports([3765])
    mock_check_output.assert_not_called()

    # POSIX: EPERM (blocked / inconclusive) -> fail-safe busy (triggers lsof sweep)
    mock_check_output.reset_mock()
    mocker.patch(
        "run.socket.socket",
        side_effect=make_socket_factory(connect_results={socket.AF_INET: errno.EPERM, socket.AF_INET6: errno.EPERM}),
    )
    sweeper.clean_ports([3765])
    assert mock_check_output.call_count == 1

    # Windows: IPv4 bind succeeds + IPv6 bind raises EADDRINUSE -> busy (triggers netstat sweep)
    mock_check_output.reset_mock()
    monkeypatch.setattr(run, "IS_WIN", True)
    mocker.patch(
        "run.socket.socket",
        side_effect=make_socket_factory(bind_errors={socket.AF_INET6: OSError(errno.EADDRINUSE, "in use")}),
    )
    sweeper.clean_ports([3765])
    assert mock_check_output.call_count == 1

    # Windows: both IPv4 and IPv6 bind cleanly -> free (skips netstat sweep)
    mock_check_output.reset_mock()
    mocker.patch("run.socket.socket", side_effect=make_socket_factory())
    sweeper.clean_ports([3765])
    mock_check_output.assert_not_called()


def _prepare_fake_remotion_workspace(tmp_path, *, renderer_version: str = "4.0.529"):
    remotion_dir = tmp_path / "shared" / "remotion"
    renderer_pkg = remotion_dir / "node_modules" / "@remotion" / "renderer" / "package.json"
    renderer_pkg.parent.mkdir(parents=True, exist_ok=True)
    renderer_pkg.write_text(f'{{"name": "@remotion/renderer", "version": "{renderer_version}"}}', encoding="utf-8")

    bin_name = "remotion.cmd" if run.IS_WIN else "remotion"
    local_bin = remotion_dir / "node_modules" / ".bin" / bin_name
    local_bin.parent.mkdir(parents=True, exist_ok=True)
    local_bin.write_text("#!/bin/sh\n", encoding="utf-8")

    browser_root = remotion_dir / "node_modules" / ".remotion" / "chrome-headless-shell"
    return remotion_dir, renderer_pkg, local_bin, browser_root


def test_setup_remotion_browser_cold_run_invokes_ensure_and_writes_sentinel(mocker, monkeypatch, tmp_path):
    remotion_dir, _renderer_pkg, local_bin, browser_root = _prepare_fake_remotion_workspace(tmp_path)
    monkeypatch.chdir(tmp_path)
    mocker.patch("run.log_system")

    binary_name = "chrome-headless-shell.exe" if run.IS_WIN else "chrome-headless-shell"
    version_file = browser_root / "VERSION"
    binary_file = browser_root / "platform" / binary_name

    def fake_ensure(*_args, **_kwargs):
        binary_file.parent.mkdir(parents=True, exist_ok=True)
        version_file.write_text("149.0.7790.0\n", encoding="utf-8")
        binary_file.write_bytes(b"binary")

    mock_sub_run = mocker.patch("run.subprocess.run", side_effect=fake_ensure)

    launcher = run.BootstrappedLauncher(target="all")
    launcher._setup_remotion_browser()

    sentinel_path = remotion_dir / "node_modules" / ".remotion" / ".browser.hash"
    assert mock_sub_run.call_count == 1
    assert mock_sub_run.call_args.args[0] == [str(local_bin), "browser", "ensure"]
    assert sentinel_path.is_file()
    expected_hash = launcher._compute_remotion_browser_hash(str(remotion_dir))
    assert sentinel_path.read_text(encoding="utf-8").strip() == expected_hash

    # Second (warm) call skips subprocess entirely
    launcher._setup_remotion_browser()
    assert mock_sub_run.call_count == 1


def test_setup_remotion_browser_invalidates_on_renderer_version_bump(mocker, monkeypatch, tmp_path):
    remotion_dir, renderer_pkg, _local_bin, browser_root = _prepare_fake_remotion_workspace(
        tmp_path, renderer_version="4.0.529"
    )
    monkeypatch.chdir(tmp_path)
    mocker.patch("run.log_system")

    binary_name = "chrome-headless-shell.exe" if run.IS_WIN else "chrome-headless-shell"
    version_file = browser_root / "VERSION"
    binary_file = browser_root / "platform" / binary_name
    binary_file.parent.mkdir(parents=True, exist_ok=True)
    version_file.write_text("149.0.7790.0\n", encoding="utf-8")
    binary_file.write_bytes(b"binary")

    mock_sub_run = mocker.patch("run.subprocess.run")
    launcher = run.BootstrappedLauncher(target="all")

    sentinel_path = remotion_dir / "node_modules" / ".remotion" / ".browser.hash"
    old_hash = launcher._compute_remotion_browser_hash(str(remotion_dir))
    sentinel_path.write_text(old_hash, encoding="utf-8")

    # Warm hit first to prove cache was valid
    launcher._setup_remotion_browser()
    assert mock_sub_run.call_count == 0

    # Bump @remotion/renderer version -> must re-ensure and update hash
    renderer_pkg.write_text('{"name": "@remotion/renderer", "version": "4.0.530"}', encoding="utf-8")
    launcher._setup_remotion_browser()
    assert mock_sub_run.call_count == 1
    new_hash = launcher._compute_remotion_browser_hash(str(remotion_dir))
    assert new_hash != old_hash
    assert sentinel_path.read_text(encoding="utf-8").strip() == new_hash


def test_setup_remotion_browser_invalidates_when_binary_missing(mocker, monkeypatch, tmp_path):
    remotion_dir, _renderer_pkg, _local_bin, browser_root = _prepare_fake_remotion_workspace(tmp_path)
    monkeypatch.chdir(tmp_path)
    mocker.patch("run.log_system")

    browser_root.mkdir(parents=True, exist_ok=True)
    (browser_root / "VERSION").write_text("149.0.7790.0\n", encoding="utf-8")

    launcher = run.BootstrappedLauncher(target="all")
    sentinel_path = remotion_dir / "node_modules" / ".remotion" / ".browser.hash"
    sentinel_path.write_text(launcher._compute_remotion_browser_hash(str(remotion_dir)), encoding="utf-8")

    mock_sub_run = mocker.patch("run.subprocess.run")
    launcher._setup_remotion_browser()
    assert mock_sub_run.call_count == 1


def test_setup_remotion_browser_does_not_write_sentinel_on_failure(mocker, monkeypatch, tmp_path):
    import subprocess as sub_mod

    remotion_dir, _renderer_pkg, _local_bin, _browser_root = _prepare_fake_remotion_workspace(tmp_path)
    monkeypatch.chdir(tmp_path)
    mocker.patch("run.log_system")
    mocker.patch("run.subprocess.run", side_effect=sub_mod.CalledProcessError(1, "remotion"))

    launcher = run.BootstrappedLauncher(target="all")
    launcher._setup_remotion_browser()

    sentinel_path = remotion_dir / "node_modules" / ".remotion" / ".browser.hash"
    assert not sentinel_path.exists()


def test_build_reexec_argv_preserves_verbose_and_main_parses_verbose(mocker, monkeypatch):
    """CLI parses --verbose into BootstrappedLauncher and build_reexec_argv preserves it."""
    launcher = run.BootstrappedLauncher(target="all", dev=False, verbose=True)
    assert "--verbose" in launcher.build_reexec_argv()

    launcher_quiet = run.BootstrappedLauncher(target="all", dev=False, verbose=False)
    assert "--verbose" not in launcher_quiet.build_reexec_argv()

    monkeypatch.setattr(sys, "argv", ["run.py", "--verbose"])
    mocker.patch("run.enable_colors")
    mocker.patch("run.signal.signal")
    mock_launcher_cls = mocker.patch("run.BootstrappedLauncher")
    run.main()
    assert mock_launcher_cls.call_args.kwargs.get("verbose") is True


class _CaptureBuf:
    encoding = "utf-8"

    def __init__(self):
        self.parts = []

    def isatty(self):
        return False

    def write(self, s):
        self.parts.append(s)
        return len(s)

    def flush(self):
        pass

    def text(self):
        return "".join(self.parts)


def test_silent_env_creation_and_sticky_warnings_on_warm_and_cold_runs(mocker, monkeypatch, tmp_path):
    """Creating .env never logs ACTION REQUIRED / GEMINI_API_KEY; missing FFmpeg and failed Remotion browser register sticky warnings."""
    from launcher_display import TerminalCapabilities, TerminalLauncherDisplay

    # 1. Silent .env creation
    backend_dir = tmp_path / "backend"
    backend_dir.mkdir()
    (backend_dir / ".env.example").write_text("GEMINI_API_KEY=\n", encoding="utf-8")
    monkeypatch.chdir(tmp_path)

    logged = []
    mocker.patch("run.log_system", side_effect=logged.append)
    mocker.patch("run.log_error", side_effect=logged.append)
    mocker.patch("run.subprocess.run", return_value=mocker.MagicMock(returncode=0))

    launcher = run.BootstrappedLauncher(target="all", dev=False, log_dir=str(tmp_path / "logs"))
    mocker.patch.object(launcher, "_find_uv", return_value=None)
    launcher._bootstrap_backend()

    assert (backend_dir / ".env").is_file()
    combined = "\n".join(logged)
    assert "ACTION REQUIRED" not in combined
    assert "GEMINI_API_KEY" not in combined

    # 2. Sticky warnings via clean display (missing FFmpeg + missing Remotion browser)
    buf = _CaptureBuf()
    caps = TerminalCapabilities(is_tty=False, use_color=False, color_mode="none", use_utf8=True, columns=90)
    disp = TerminalLauncherDisplay(stream=buf, capabilities=caps, enable_ticker=False)
    launcher_warn = run.BootstrappedLauncher(
        target="all", dev=False, display=disp, log_dir=str(tmp_path / "logs")
    )
    launcher_warn._display = disp
    launcher_warn._log_sink = run.LauncherLogSink(log_dir=str(tmp_path / "logs"))
    launcher_warn._log_sink.open()

    mocker.patch.object(launcher_warn, "_extra_tool_dirs", return_value=[])
    mocker.patch("run.shutil.which", side_effect=lambda name: "/usr/bin/node" if name == "node" else None)
    launcher_warn._check_dependencies()
    assert any(w.code == "missing_ffmpeg" for w in launcher_warn._warnings)
    assert "FFmpeg not found" in buf.text()

    _prepare_fake_remotion_workspace(tmp_path)
    mocker.patch.object(launcher_warn, "_run_command", side_effect=run.LauncherCommandError(1, ["remotion"], ["download failed"]))
    ok = launcher_warn._setup_remotion_browser()
    assert ok is False
    assert any(w.code == "exporter_browser_missing" for w in launcher_warn._warnings)
    assert "No reinstall needed" in buf.text()

    disp.show_ready(
        target="all", dev=False, port=8765, frontend_port=3765, browser_opened=False
    )
    assert "FFmpeg not found" in buf.text()
    assert "Video exporter browser didn't finish downloading" in buf.text()
    launcher_warn._log_sink.close()
    disp.close()


def test_missing_node_shows_failure_card_and_exits_nonzero(mocker, tmp_path):
    """Missing Node.js marks requirements failed, shows OS install card, and exits 1."""
    from launcher_display import StageSpec, TerminalCapabilities, TerminalLauncherDisplay

    buf = _CaptureBuf()
    caps = TerminalCapabilities(is_tty=False, use_color=False, color_mode="none", use_utf8=True, columns=90)
    disp = TerminalLauncherDisplay(stream=buf, capabilities=caps, enable_ticker=False)
    disp.start_setup("Starting up", [StageSpec("requirements", "Checking system requirements", weight=5)], version="v0.6.0")

    launcher = run.BootstrappedLauncher(target="all", dev=False, display=disp, log_dir=str(tmp_path / "logs"))
    launcher._display = disp
    mocker.patch.object(launcher, "_extra_tool_dirs", return_value=[])
    mocker.patch("run.shutil.which", return_value=None)

    with pytest.raises(SystemExit) as exc_info:
        launcher._check_dependencies()
    assert exc_info.value.code == 1
    out = buf.text()
    assert "Node.js is required to run Yonru Clip" in out
    assert "python run.py --verbose" not in out
    disp.close()


def test_run_command_captured_mode_streams_to_log_and_raises_recent_lines(tmp_path):
    """In clean production display mode, _run_command streams lines to log sink, invokes on_line, and captures errors."""
    from launcher_display import TerminalCapabilities, TerminalLauncherDisplay

    log_dir = tmp_path / "logs"
    sink = run.LauncherLogSink(log_dir=str(log_dir))
    sink.open()
    caps = TerminalCapabilities(is_tty=False, use_color=False, color_mode="none", use_utf8=True, columns=80)
    disp = TerminalLauncherDisplay(stream=_CaptureBuf(), capabilities=caps, enable_ticker=False)
    launcher = run.BootstrappedLauncher(target="all", dev=False, display=disp, log_dir=str(log_dir))
    launcher._display = disp
    launcher._log_sink = sink

    seen_lines = []
    rc = launcher._run_command(
        [sys.executable, "-c", "print('hello'); print('world')"],
        source="SETUP",
        on_line=seen_lines.append,
    )
    assert rc == 0
    assert seen_lines == ["hello", "world"]

    with pytest.raises(run.LauncherCommandError) as exc_info:
        launcher._run_command(
            [sys.executable, "-c", "import sys; print('boom-detail'); sys.exit(3)"],
            source="SETUP",
        )
    assert exc_info.value.returncode == 3
    assert "boom-detail" in exc_info.value.recent_lines
    sink.close()
    log_text = (log_dir / "launcher.log").read_text(encoding="utf-8")
    assert "[SETUP] hello" in log_text
    assert "[SETUP] boom-detail" in log_text


def test_service_coordinator_quiet_mode_logs_without_stdout_and_raises_on_crash(mocker, tmp_path):
    """With a clean display attached, ServiceCoordinator logs backend lines to disk, suppresses stdout, and reports crashes."""
    import io
    from launcher_display import TerminalCapabilities, TerminalLauncherDisplay

    log_dir = tmp_path / "logs"
    sink = run.LauncherLogSink(log_dir=str(log_dir))
    sink.open()
    buf = _CaptureBuf()
    caps = TerminalCapabilities(is_tty=False, use_color=False, color_mode="none", use_utf8=True, columns=90)
    disp = TerminalLauncherDisplay(stream=buf, capabilities=caps, enable_ticker=False)
    mock_stdout = mocker.patch("run.sys.stdout", new_callable=io.StringIO)
    mock_opener = run.MockBrowserOpener()

    coord = run.ServiceCoordinator(
        "all",
        browser_opener=mock_opener,
        dev=False,
        port=8765,
        display=disp,
        log_sink=sink,
        verbose=False,
    )
    service = run.ServiceDef("Backend", ["mock"], ".", "[BACKEND]", "36", "Application startup complete")
    fake_pipe = io.StringIO("INFO: boot\nINFO: Application startup complete\n")
    coord._pending_ready.add("Backend")
    coord._stream_reader(fake_pipe, service)

    assert mock_stdout.getvalue() == ""
    assert mock_opener.opened_urls == ["http://localhost:8765"]
    assert "http://localhost:8765" in buf.text()
    assert "opened in your browser" in buf.text()

    # Simulate unexpected exit -> raises UnexpectedServiceExitError carrying recent lines
    mock_proc = mocker.MagicMock()
    mock_proc.poll.return_value = 2
    coord._procs["Backend"] = mock_proc
    with pytest.raises(run.UnexpectedServiceExitError) as exc_info:
        coord.run_loop()
    assert exc_info.value.service_name == "Backend"
    assert exc_info.value.returncode == 2
    assert any("Application startup complete" in ln for ln in exc_info.value.recent_lines)
    sink.close()
    assert "[BACKEND] INFO: boot" in (log_dir / "launcher.log").read_text(encoding="utf-8")
    disp.close()


def test_launcher_run_inspects_plan_shows_failure_card_and_handles_signal(mocker, tmp_path):
    """BootstrappedLauncher.run() uses clean display, catches setup failure with log path + --verbose hint, and handle_signal restores display."""
    from launcher_display import TerminalCapabilities, TerminalLauncherDisplay

    buf = _CaptureBuf()
    caps = TerminalCapabilities(is_tty=False, use_color=False, color_mode="none", use_utf8=True, columns=90)
    disp = TerminalLauncherDisplay(stream=buf, capabilities=caps, enable_ticker=False)
    log_dir = tmp_path / "logs"

    launcher = run.BootstrappedLauncher(
        target="all", dev=False, ipc_dir=str(tmp_path / "ipc"), display=disp, log_dir=str(log_dir)
    )
    mocker.patch.object(launcher, "_check_dependencies")
    mocker.patch.object(
        launcher,
        "_bootstrap_backend",
        side_effect=run.LauncherCommandError(1, ["pip"], ["ERROR: Could not find package"]),
    )

    with pytest.raises(SystemExit) as exc_info:
        launcher.run()
    assert exc_info.value.code == 1
    out = buf.text()
    assert "ERROR: Could not find package" in out
    assert "launcher.log" in out
    assert "python run.py --verbose" in out
    assert (log_dir / "launcher.log").is_file()

    # handle_signal calls active_display.show_shutdown and restore_terminal
    mock_disp = mocker.MagicMock()
    mock_coord = mocker.MagicMock()
    mocker.patch("run.active_display", mock_disp)
    mocker.patch("run.coordinator", mock_coord)
    mocker.patch("run.signal.signal")
    mocker.patch("run.sys.exit")
    run.handle_signal(run.signal.SIGINT, None)
    mock_disp.show_shutdown.assert_called_once()
    mock_disp.restore_terminal.assert_called_once()
    mock_coord.shutdown.assert_called_once()


def test_self_update_drives_clean_display_and_closes_before_reexec(mocker, tmp_path):
    """During supervised self-update with an active display, steps render through LauncherDisplay and close before re-exec."""
    from launcher_display import MockLauncherDisplay

    workspace = tmp_path / "ws"
    (workspace / "backend").mkdir(parents=True)
    (workspace / "frontend").mkdir(parents=True)
    ipc_dir = workspace / "backend" / "temp_assets" / "self_update"
    ipc_dir.mkdir(parents=True)

    events = []

    class _TrackingDisplay(MockLauncherDisplay):
        def close(self) -> None:
            super().close()
            events.append("display_close")

    mock_disp = _TrackingDisplay()
    launcher = run.BootstrappedLauncher(target="all", dev=False, ipc_dir=str(ipc_dir), display=mock_disp)
    launcher._display = mock_disp
    launcher._log_sink = run.LauncherLogSink(log_dir=str(tmp_path / "logs"))
    launcher._log_sink.open()

    mocker.patch.object(launcher, "_execute_git_self_update")

    launcher._execute_self_update(
        {
            "updateId": "upd-disp",
            "installMode": "git",
            "currentVersion": "0.6.0",
            "targetVersion": "0.7.0",
            "targetTag": "v0.7.0",
            "initialCommit": "abc1234",
        },
        repo_root=str(workspace),
        start_status_server=False,
        reexec_fn=lambda _argv: events.append("reexec"),
    )

    assert mock_disp.self_update_started is not None
    assert mock_disp.self_update_started["target_tag"] == "v0.7.0"
    assert len(mock_disp.self_update_syncs) >= 1
    assert mock_disp.closed is True
    assert events == ["display_close", "reexec"]


def test_cached_frontend_stage_transitions_to_running_and_done_when_rebuild_triggers(mocker, monkeypatch, tmp_path):
    """If frontend starts cached but font sync invalidates its build hash, display transitions frontend running -> done."""
    from launcher_display import MockLauncherDisplay, StageSpec

    monkeypatch.chdir(tmp_path)
    frontend_dir = tmp_path / "frontend"
    output_dir = frontend_dir / ".output" / "public"
    output_dir.mkdir(parents=True)
    (output_dir / "index.html").write_text("ok", encoding="utf-8")
    (frontend_dir / ".output" / ".build.hash").write_text("old_hash", encoding="utf-8")

    disp = MockLauncherDisplay()
    launcher = run.BootstrappedLauncher(
        target="frontend",
        dev=False,
        display=disp,
        log_dir=str(tmp_path / "logs"),
        ipc_dir=str(tmp_path / "ipc"),
    )

    mocker.patch.object(
        launcher,
        "_inspect_bootstrap_plan",
        return_value=(
            "Updating workspace",
            [
                StageSpec("requirements", "Checking system requirements", weight=5),
                StageSpec("backend", "Setting up AI & video engine", weight=25, cached=True),
                StageSpec("fonts", "Downloading studio fonts", weight=15, cached=False),
                StageSpec("frontend", "Preparing studio interface", weight=30, cached=True),
                StageSpec("startup", "Starting Yonru Clip", weight=5),
            ],
        ),
    )
    mocker.patch.object(launcher, "_check_dependencies")
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_compute_frontend_hash", return_value="new_hash")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_run_command", return_value=0)

    mock_coord = mocker.MagicMock()
    mock_coord.run_loop.side_effect = KeyboardInterrupt
    mocker.patch("run.ServiceCoordinator", return_value=mock_coord)

    launcher.run()

    assert ("running", ("frontend", "Installing interface packages...")) in disp.events
    assert ("done", ("frontend", "")) in disp.events


def test_service_coordinator_forwards_only_post_ready_logs_to_clean_display(mocker, tmp_path):
    """In clean production mode, pre-ready and ready-signal lines stay disk-only while post-ready lines forward to display."""
    import io
    from launcher_display import MockLauncherDisplay

    for target, prefix, color in [("all", "[BACKEND]", "36"), ("frontend", "[SERVER]", "32")]:
        log_dir = tmp_path / f"logs-{target}"
        sink = run.LauncherLogSink(log_dir=str(log_dir))
        sink.open()
        disp = MockLauncherDisplay()
        mock_stdout = mocker.patch("run.sys.stdout", new_callable=io.StringIO)
        coord = run.ServiceCoordinator(
            target,
            browser_opener=run.MockBrowserOpener(),
            dev=False,
            port=8765,
            display=disp,
            log_sink=sink,
            verbose=False,
        )
        service = run.ServiceDef("Backend", ["mock"], ".", prefix, color, "Application startup complete")
        fake_pipe = io.StringIO(
            "INFO: pre-ready boot\n"
            "INFO: Application startup complete\n"
            "INFO: GET /api/health 200 OK\n"
            "WARNING: slow request\n"
        )
        coord._pending_ready.add("Backend")
        coord._stream_reader(fake_pipe, service)

        assert mock_stdout.getvalue() == ""
        assert disp.service_logs == [
            (prefix, color, "INFO: GET /api/health 200 OK"),
            (prefix, color, "WARNING: slow request"),
        ]
        sink.close()
        log_text = (log_dir / "launcher.log").read_text(encoding="utf-8")
        assert "[BACKEND] INFO: pre-ready boot" in log_text
        assert "[BACKEND] INFO: Application startup complete" in log_text
        assert "[BACKEND] INFO: GET /api/health 200 OK" in log_text


def test_service_coordinator_verbose_and_dev_skip_clean_display_log_forwarding(mocker):
    """In --verbose and --dev modes, logs stream directly to stdout and never route through append_service_log."""
    import io
    from launcher_display import MockLauncherDisplay

    for dev_flag, verbose_flag in [(False, True), (True, False)]:
        disp = MockLauncherDisplay()
        mock_stdout = mocker.patch("run.sys.stdout", new_callable=io.StringIO)
        coord = run.ServiceCoordinator(
            "all",
            browser_opener=run.MockBrowserOpener(),
            dev=dev_flag,
            port=8765,
            display=disp,
            verbose=verbose_flag,
        )
        service = run.ServiceDef("Backend", ["mock"], ".", "[BACKEND]", "36", "Application startup complete")
        fake_pipe = io.StringIO(
            "INFO: Application startup complete\n"
            "INFO: post-ready line\n"
        )
        coord._pending_ready.add("Backend")
        coord._stream_reader(fake_pipe, service)

        assert disp.service_logs == []
        assert "[BACKEND]\033[0m INFO: post-ready line" in mock_stdout.getvalue()


def test_launcher_instance_store_lifecycle_and_coordinator_cleanup(mocker, tmp_path):
    """LauncherInstanceStore writes/reads atomically, guards clear by supervisor PID, and syncs across spawn/shutdown/reexec."""
    mocker.patch("run.log_system")
    workspace = tmp_path / "ws"
    (workspace / "backend" / "temp_assets" / "self_update").mkdir(parents=True)
    (workspace / "frontend").mkdir(parents=True)

    ws_id = run.compute_workspace_id(str(workspace))
    assert len(ws_id) == 16
    assert ws_id == run.compute_workspace_id(str(workspace) + os.sep)

    instance_path = workspace / "backend" / "temp_assets" / "launcher_instance.json"
    store = run.LauncherInstanceStore(str(instance_path))
    assert store.read() is None

    store.write({"supervisorPid": 1111, "port": 8765, "workspaceId": ws_id})
    read_record = store.read()
    assert read_record is not None
    assert read_record["port"] == 8765

    # Mismatched supervisor PID does not clobber another live launcher's record
    store.clear(expected_supervisor_pid=2222)
    assert store.read() is not None

    # Matching supervisor PID clears record
    store.clear(expected_supervisor_pid=1111)
    assert store.read() is None

    # ServiceCoordinator writes on spawn and clears on shutdown
    mock_proc = mocker.MagicMock()
    mock_proc.pid = 43210
    mock_proc.poll.return_value = None
    mock_proc.stdout = iter([])
    mocker.patch("run.subprocess.Popen", return_value=mock_proc)
    if run.IS_WIN:
        mocker.patch("run.subprocess.run")
    else:
        mocker.patch("run.os.killpg")
        mocker.patch("run.os.getpgid", return_value=43210)

    coord = run.ServiceCoordinator(
        "all",
        dev=False,
        port=8766,
        workspace_root=str(workspace),
        instance_store=store,
    )
    coord.spawn(run.ServiceDef("Backend", ["echo"], str(workspace), "[BACKEND]", "36", "ready"))
    live_record = store.read()
    assert live_record is not None
    assert live_record["supervisorPid"] == os.getpid()
    assert live_record["backendPid"] == 43210
    assert live_record["port"] == 8766
    assert live_record["workspaceId"] == ws_id
    assert live_record["mode"] == "production"

    coord.shutdown()
    assert store.read() is None

    # Self-update clears instance record right before re-exec
    ipc_dir = workspace / "backend" / "temp_assets" / "self_update"
    launcher = run.BootstrappedLauncher(
        target="all",
        dev=False,
        ipc_dir=str(ipc_dir),
        workspace_root=str(workspace),
        instance_file=str(instance_path),
    )
    store.write({"supervisorPid": os.getpid(), "port": 8766, "workspaceId": ws_id})
    mocker.patch.object(launcher, "_execute_git_self_update")
    seen_during_reexec = []
    launcher._execute_self_update(
        {
            "updateId": "u-inst",
            "installMode": "git",
            "currentVersion": "0.6.0",
            "targetVersion": "0.7.0",
            "targetTag": "v0.7.0",
            "initialCommit": "abc",
        },
        repo_root=str(workspace),
        start_status_server=False,
        reexec_fn=lambda _argv: seen_during_reexec.append(store.read() is not None),
    )
    assert seen_during_reexec == [False]


def test_healthy_duplicate_launch_hands_off_to_running_studio_without_setup_or_sweep(mocker, tmp_path):
    """Healthy same-workspace Yonru running in production skips setup, opens running URL, pauses on TTY, and exits 0."""
    workspace = tmp_path / "ws"
    (workspace / "backend" / "temp_assets").mkdir(parents=True)
    instance_path = workspace / "backend" / "temp_assets" / "launcher_instance.json"
    ws_id = run.compute_workspace_id(str(workspace))
    store = run.LauncherInstanceStore(str(instance_path))
    store.write({"supervisorPid": 99999, "backendPid": 88888, "port": 8766, "workspaceId": ws_id, "mode": "production"})

    mock_opener = run.MockBrowserOpener()
    mock_sweeper = run.MockPortSweeper(owned_ports={8766})
    pauses = []

    launcher = run.BootstrappedLauncher(
        target="all",
        dev=False,
        browser_opener=mock_opener,
        sweeper=mock_sweeper,
        workspace_root=str(workspace),
        instance_file=str(instance_path),
        log_dir=str(tmp_path / "logs"),
        ipc_dir=str(tmp_path / "ipc"),
        tty_pause_fn=pauses.append,
    )
    spy_deps = mocker.patch.object(launcher, "_check_dependencies")
    spy_boot = mocker.patch.object(launcher, "_bootstrap_backend")
    spy_coord = mocker.patch("run.ServiceCoordinator")

    mocker.patch(
        "run.probe_yonru_api",
        side_effect=lambda port, timeout=0.5: (
            {"status": "ok", "service": "Yonru API v2", "version": "0.6.0", "workspace_id": ws_id}
            if port == 8766
            else None
        ),
    )

    # Non-TTY should not pause and prints strictly 1 confirmation line
    import io

    handoff_out = io.StringIO()
    mocker.patch("run.sys.stdin", mocker.MagicMock(isatty=lambda: False))
    mocker.patch.object(handoff_out, "isatty", return_value=False)
    mocker.patch("run.sys.stdout", handoff_out)
    launcher.run()

    assert handoff_out.getvalue().splitlines() == [
        "Yonru Clip Studio is already running at http://localhost:8766"
    ]
    assert mock_opener.opened_urls == ["http://localhost:8766"]
    assert pauses == []
    assert mock_sweeper.swept_ports == []
    spy_deps.assert_not_called()
    spy_boot.assert_not_called()
    spy_coord.assert_not_called()
    assert store.read() is not None  # Live session record preserved

    # Production OSBrowserOpener handoff quiet=True, wait=True suppresses extra logs and finishes open before exit
    quiet_log = mocker.patch("run.log_system")
    opened_tabs = []
    mocker.patch("webbrowser.open_new_tab", side_effect=opened_tabs.append)
    os_launcher = run.BootstrappedLauncher(
        target="all",
        dev=False,
        sweeper=mock_sweeper,
        workspace_root=str(workspace),
        instance_file=str(instance_path),
        log_dir=str(tmp_path / "logs_os"),
        ipc_dir=str(tmp_path / "ipc_os"),
        tty_pause_fn=pauses.append,
    )
    mocker.patch("run.sys.stdout", mocker.MagicMock(isatty=lambda: False))
    os_launcher.run()
    quiet_log.assert_not_called()
    assert opened_tabs == ["http://localhost:8766"]

    # Interactive TTY triggers brief confirmation pause
    mocker.patch("run.sys.stdin", mocker.MagicMock(isatty=lambda: True))
    mocker.patch("run.sys.stdout", mocker.MagicMock(isatty=lambda: True))
    launcher.run()
    assert pauses == [2.0]

    # Production launch must NOT hand off to (nor kill) same-workspace --dev or target=backend on 8765
    for non_prod in (
        {"mode": "dev", "target": "all"},
        {"mode": "production", "target": "backend"},
    ):
        ws_dev = tmp_path / f"ws_{non_prod['mode']}_{non_prod['target']}"
        (ws_dev / "backend" / "temp_assets").mkdir(parents=True)
        ws_dev_id = run.compute_workspace_id(str(ws_dev))
        inst_dev = ws_dev / "backend" / "temp_assets" / "launcher_instance.json"
        run.LauncherInstanceStore(str(inst_dev)).write(
            {
                "supervisorPid": 77777,
                "backendPid": 66666,
                "port": 8765,
                "workspaceId": ws_dev_id,
                **non_prod,
            }
        )
        mocker.patch(
            "run.probe_yonru_api",
            side_effect=lambda port, timeout=0.5, _np=non_prod, _id=ws_dev_id: (
                {
                    "status": "ok",
                    "service": "Yonru API v2",
                    "version": "0.6.0",
                    "workspace_id": _id,
                    **_np,
                }
                if port == 8765
                else None
            ),
        )
        dev_sweeper = run.MockPortSweeper(owned_ports={8765})
        dev_opener = run.MockBrowserOpener()
        l_prod = run.BootstrappedLauncher(
            target="all",
            dev=False,
            port=8765,
            port_explicit=False,
            sweeper=dev_sweeper,
            browser_opener=dev_opener,
            workspace_root=str(ws_dev),
            instance_file=str(inst_dev),
            log_dir=str(tmp_path / f"logs_{non_prod['target']}"),
            ipc_dir=str(tmp_path / f"ipc_{non_prod['target']}"),
        )
        l_prod._inspect_bootstrap_plan = mocker.MagicMock(
            return_value=(
                "Starting up",
                [
                    run.StageSpec("requirements", "Req", 5),
                    run.StageSpec("backend", "Backend", 25, cached=True),
                    run.StageSpec("fonts", "Fonts", 15, cached=True),
                    run.StageSpec("frontend", "Frontend", 30, cached=True),
                    run.StageSpec("exporter", "Exporter", 20, cached=True),
                    run.StageSpec("startup", "Start", 5),
                ],
            )
        )
        mocker.patch.object(l_prod, "_check_dependencies")
        mocker.patch.object(l_prod, "_bootstrap_backend", return_value="python")
        mocker.patch.object(l_prod, "_bootstrap_fonts")
        mocker.patch.object(l_prod, "_ensure_frontend_build")
        mocker.patch.object(l_prod, "_bootstrap_node_project")
        mocker.patch.object(l_prod, "_setup_remotion_browser", return_value=True)
        mc = mocker.MagicMock()
        mc.run_loop.side_effect = KeyboardInterrupt
        mocker.patch("run.ServiceCoordinator", return_value=mc)

        l_prod.run()
        assert l_prod.port == 8766
        assert 8765 not in dev_sweeper.swept_ports
        assert dev_opener.opened_urls == []


def test_busy_port_fallback_and_conflict_handling_across_modes(mocker, tmp_path):
    """Production defaults auto-fallback 8766-8775 without killing foreign apps; explicit --port and --dev fail cleanly."""
    from launcher_display import TerminalCapabilities, TerminalLauncherDisplay

    workspace = tmp_path / "ws"
    (workspace / "backend" / "temp_assets").mkdir(parents=True)
    mocker.patch("run.probe_yonru_api", return_value=None)

    def _stub_boot(launcher):
        launcher._inspect_bootstrap_plan = mocker.MagicMock(
            return_value=(
                "Starting up",
                [
                    run.StageSpec("requirements", "Req", 5),
                    run.StageSpec("backend", "Backend", 25, cached=True),
                    run.StageSpec("fonts", "Fonts", 15, cached=True),
                    run.StageSpec("frontend", "Frontend", 30, cached=True),
                    run.StageSpec("exporter", "Exporter", 20, cached=True),
                    run.StageSpec("startup", "Start", 5),
                ],
            )
        )
        mocker.patch.object(launcher, "_check_dependencies")
        mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
        mocker.patch.object(launcher, "_bootstrap_fonts")
        mocker.patch.object(launcher, "_ensure_frontend_build")
        mocker.patch.object(launcher, "_bootstrap_node_project")
        mocker.patch.object(launcher, "_setup_remotion_browser", return_value=True)

    # 1. Production default on busy 8765 -> picks 8766, preserves unrelated PID, adds sticky warning
    sweeper_foreign = run.MockPortSweeper(busy_ports={8765})
    launcher_fb = run.BootstrappedLauncher(
        target="all",
        dev=False,
        port=8765,
        port_explicit=False,
        sweeper=sweeper_foreign,
        browser_opener=run.MockBrowserOpener(),
        workspace_root=str(workspace),
        log_dir=str(tmp_path / "logs1"),
        ipc_dir=str(tmp_path / "ipc1"),
    )
    _stub_boot(launcher_fb)
    spawned_fb = []
    mock_coord_fb = mocker.MagicMock()
    mock_coord_fb.spawn.side_effect = spawned_fb.append
    mock_coord_fb.run_loop.side_effect = KeyboardInterrupt
    coord_cls_fb = mocker.patch("run.ServiceCoordinator", return_value=mock_coord_fb)

    launcher_fb.run()
    assert launcher_fb.port == 8766
    assert 8765 not in sweeper_foreign.swept_ports
    assert any(w.code == "port_fallback" and "8766" in w.title for w in launcher_fb._warnings)
    assert coord_cls_fb.call_args.kwargs["port"] == 8766
    assert spawned_fb[0].cmd[-1] == "8766"
    assert "--port" in launcher_fb.build_reexec_argv()
    reexec = launcher_fb.build_reexec_argv()
    assert reexec[reexec.index("--port") + 1] == "8766"

    # 2. Busy 8765 owned by a DIFFERENT Yonru workspace -> still picks 8766 in production default
    other_ws_id = run.compute_workspace_id(str(tmp_path / "other_ws"))
    sweeper_other_yonru = run.MockPortSweeper(busy_ports={8765})
    mocker.patch(
        "run.probe_yonru_api",
        side_effect=lambda port, timeout=0.5: (
            {"status": "ok", "service": "Yonru API v2", "version": "0.6.0", "workspace_id": other_ws_id}
            if port == 8765
            else None
        ),
    )
    launcher_other = run.BootstrappedLauncher(
        target="all",
        dev=False,
        port=8765,
        port_explicit=False,
        sweeper=sweeper_other_yonru,
        browser_opener=run.MockBrowserOpener(),
        workspace_root=str(workspace),
        log_dir=str(tmp_path / "logs2"),
        ipc_dir=str(tmp_path / "ipc2"),
    )
    _stub_boot(launcher_other)
    mock_coord_other = mocker.MagicMock()
    mock_coord_other.run_loop.side_effect = KeyboardInterrupt
    mocker.patch("run.ServiceCoordinator", return_value=mock_coord_other)
    launcher_other.run()
    assert launcher_other.port == 8766
    assert 8765 not in sweeper_other_yonru.swept_ports

    # 3. Explicit --port busy by foreign app -> never switches ports, shows conflict error, exits 1
    mocker.patch("run.probe_yonru_api", return_value=None)
    buf = _CaptureBuf()
    disp = TerminalLauncherDisplay(
        stream=buf,
        capabilities=TerminalCapabilities(is_tty=False, use_color=False, color_mode="none", use_utf8=True, columns=90),
        enable_ticker=False,
    )
    launcher_explicit = run.BootstrappedLauncher(
        target="all",
        dev=False,
        port=9000,
        port_explicit=True,
        sweeper=run.MockPortSweeper(busy_ports={9000}),
        display=disp,
        workspace_root=str(workspace),
        log_dir=str(tmp_path / "logs3"),
        ipc_dir=str(tmp_path / "ipc3"),
    )
    _stub_boot(launcher_explicit)
    with pytest.raises(SystemExit) as exc_exp:
        launcher_explicit.run()
    assert exc_exp.value.code == 1
    assert "Port 9000 is already in use" in buf.text()
    assert "python run.py --verbose" not in buf.text()
    disp.close()

    # 4. --dev mode with busy backend 8765 or frontend 3765 -> fails fast, no silent switch
    launcher_dev_conflict = run.BootstrappedLauncher(
        target="all",
        dev=True,
        port=8765,
        frontend_port=3765,
        sweeper=run.MockPortSweeper(busy_ports={3765}),
        workspace_root=str(workspace),
        log_dir=str(tmp_path / "logs4"),
        ipc_dir=str(tmp_path / "ipc4"),
    )
    _stub_boot(launcher_dev_conflict)
    err_lines = []
    mocker.patch("run.log_error", side_effect=err_lines.append)
    with pytest.raises(SystemExit) as exc_dev:
        launcher_dev_conflict.run()
    assert exc_dev.value.code == 1
    assert any("3765" in ln for ln in err_lines)

    # 5. Unresponsive same-workspace zombie -> sweeps verified port and stays on 8765
    sweeper_zombie = run.MockPortSweeper(owned_ports={8765})
    launcher_zombie = run.BootstrappedLauncher(
        target="all",
        dev=False,
        port=8765,
        port_explicit=False,
        sweeper=sweeper_zombie,
        browser_opener=run.MockBrowserOpener(),
        workspace_root=str(workspace),
        log_dir=str(tmp_path / "logs5"),
        ipc_dir=str(tmp_path / "ipc5"),
    )
    _stub_boot(launcher_zombie)
    mock_coord_zombie = mocker.MagicMock()
    mock_coord_zombie.run_loop.side_effect = KeyboardInterrupt
    mocker.patch("run.ServiceCoordinator", return_value=mock_coord_zombie)
    launcher_zombie.run()
    assert launcher_zombie.port == 8765
    assert 8765 in sweeper_zombie.swept_ports

    # 7. --dev --target frontend skips backend port 8765 sweep/conflict check
    sweeper_fe_only = run.MockPortSweeper(busy_ports={8765})
    launcher_fe_only = run.BootstrappedLauncher(
        target="frontend",
        dev=True,
        port=8765,
        frontend_port=3765,
        sweeper=sweeper_fe_only,
        browser_opener=run.MockBrowserOpener(),
        workspace_root=str(workspace),
        log_dir=str(tmp_path / "logs7"),
        ipc_dir=str(tmp_path / "ipc7"),
    )
    _stub_boot(launcher_fe_only)
    mock_coord_fe = mocker.MagicMock()
    mock_coord_fe.run_loop.side_effect = KeyboardInterrupt
    mocker.patch("run.ServiceCoordinator", return_value=mock_coord_fe)
    launcher_fe_only.run()
    assert 8765 not in sweeper_fe_only.swept_ports
    assert launcher_fe_only.port == 8765

    # 6. Full range 8765-8775 busy -> fails cleanly with exit 1
    full_range = set(range(8765, 8776))
    launcher_full = run.BootstrappedLauncher(
        target="all",
        dev=False,
        port=8765,
        port_explicit=False,
        sweeper=run.MockPortSweeper(busy_ports=full_range),
        workspace_root=str(workspace),
        log_dir=str(tmp_path / "logs6"),
        ipc_dir=str(tmp_path / "ipc6"),
    )
    _stub_boot(launcher_full)
    with pytest.raises(SystemExit) as exc_full:
        launcher_full.run()
    assert exc_full.value.code == 1


def test_dotenv_tool_overrides_stale_warning_version_managers_and_child_path(mocker, monkeypatch, tmp_path):
    """run.py honors backend/.env overrides first, warns cleanly on stale overrides, discovers version managers, and propagates PATH."""
    workspace = tmp_path / "ws"
    (workspace / "backend").mkdir(parents=True)
    fake_home = tmp_path / "home"
    volta_bin = fake_home / ".volta" / "bin"
    volta_bin.mkdir(parents=True)
    override_dir = tmp_path / "custom_tools"
    override_dir.mkdir()

    node_name = "node.exe" if run.IS_WIN else "node"
    ffmpeg_name = "ffmpeg.exe" if run.IS_WIN else "ffmpeg"

    override_node = override_dir / node_name
    override_node.write_text("#!/bin/sh\necho v20.11.0\n", encoding="utf-8")
    override_node.chmod(0o755)
    override_ffmpeg = override_dir / ffmpeg_name
    override_ffmpeg.write_text("#!/bin/sh\n", encoding="utf-8")
    override_ffmpeg.chmod(0o755)

    volta_node = volta_bin / node_name
    volta_node.write_text("#!/bin/sh\necho v20.12.0\n", encoding="utf-8")
    volta_node.chmod(0o755)

    monkeypatch.setenv("HOME", str(fake_home))
    monkeypatch.setenv("USERPROFILE", str(fake_home))
    monkeypatch.delenv("NODE_PATH", raising=False)
    monkeypatch.delenv("FFMPEG_PATH", raising=False)
    mocker.patch("run._get_node_version", return_value=(20, 11))
    mocker.patch("run._get_host_python_version", return_value=(3, 12))

    # 1. Valid backend/.env overrides beat PATH and propagate into child env
    (workspace / "backend" / ".env").write_text(
        f'NODE_PATH="{override_node}"\nFFMPEG_PATH="{override_dir}"\n',
        encoding="utf-8",
    )
    launcher = run.BootstrappedLauncher(target="all", dev=False, workspace_root=str(workspace))
    mocker.patch("run.shutil.which", return_value=None)
    launcher._check_dependencies()
    assert str(override_dir) in launcher._resolved_tool_dirs
    child_env = launcher._build_child_env({"CUSTOM_KEY": "1"})
    assert child_env is not None
    assert child_env["PATH"].split(os.pathsep)[0] == str(override_dir)
    assert child_env["CUSTOM_KEY"] == "1"
    assert not any(w.code.startswith("stale_") for w in launcher._warnings)

    # 2. Stale backend/.env NODE_PATH & FFMPEG_PATH emit sticky warnings and fall back to Volta/version managers
    missing_node = tmp_path / "deleted" / "node"
    missing_ffmpeg = tmp_path / "deleted" / "ffmpeg"
    (workspace / "backend" / ".env").write_text(
        f'NODE_PATH="{missing_node}"\nFFMPEG_PATH="{missing_ffmpeg}"\n',
        encoding="utf-8",
    )
    launcher_stale = run.BootstrappedLauncher(target="all", dev=False, workspace_root=str(workspace))
    mocker.patch("run._standard_os_tool_dirs", return_value=[])
    launcher_stale._check_dependencies()
    codes = {w.code for w in launcher_stale._warnings}
    assert "stale_node_path" in codes
    assert "stale_ffmpeg_path" in codes
    assert str(volta_bin) in launcher_stale._resolved_tool_dirs

    # 3. Windows _find_uv discovers ~/.cargo/bin/uv.exe even when uv is absent from PATH
    cargo_bin = fake_home / ".cargo" / "bin"
    cargo_bin.mkdir(parents=True)
    cargo_uv = cargo_bin / "uv.exe"
    cargo_uv.write_text("#!/bin/sh\n", encoding="utf-8")
    cargo_uv.chmod(0o755)
    monkeypatch.setattr(run, "IS_WIN", True)
    mocker.patch("run.shutil.which", return_value=None)
    win_launcher = run.BootstrappedLauncher(target="all", dev=False, workspace_root=str(workspace))
    assert win_launcher._find_uv() == str(cargo_uv)


def test_python_and_node_version_gates_and_uv_313_rescue(mocker, tmp_path):
    """_check_dependencies rejects Python <3.10, Python >=3.13 without uv, and Node <18; allows >=3.13 with uv."""
    from launcher_display import StageSpec, TerminalCapabilities, TerminalLauncherDisplay

    workspace = tmp_path / "ws"
    (workspace / "backend").mkdir(parents=True)

    def make_launcher(suffix: str):
        buf = _CaptureBuf()
        caps = TerminalCapabilities(is_tty=False, use_color=False, color_mode="none", use_utf8=True, columns=90)
        disp = TerminalLauncherDisplay(stream=buf, capabilities=caps, enable_ticker=False)
        disp.start_setup("Starting up", [StageSpec("requirements", "Req", 5)], version="v0.6.0")
        launcher = run.BootstrappedLauncher(
            target="all",
            dev=False,
            display=disp,
            workspace_root=str(workspace),
            log_dir=str(tmp_path / f"logs-{suffix}"),
        )
        launcher._display = disp
        return launcher, disp, buf

    # 1. Python 3.9 -> fails with clear instructions
    l39, d39, b39 = make_launcher("py39")
    mocker.patch("run._get_host_python_version", return_value=(3, 9))
    with pytest.raises(SystemExit) as e39:
        l39._check_dependencies()
    assert e39.value.code == 1
    assert "3.10" in b39.text() and "3.12" in b39.text()
    d39.close()

    # 2. Python 3.13 WITHOUT uv -> fails mentioning Python 3.12 and uv
    l313_nouv, d313_nouv, b313_nouv = make_launcher("py313_nouv")
    mocker.patch("run._get_host_python_version", return_value=(3, 13))
    mocker.patch.object(l313_nouv, "_find_uv", return_value=None)
    with pytest.raises(SystemExit) as e313:
        l313_nouv._check_dependencies()
    assert e313.value.code == 1
    out_313 = b313_nouv.text()
    assert "3.12" in out_313
    assert "uv" in out_313.lower()
    d313_nouv.close()

    # 3. Python 3.13 WITH uv -> passes _check_dependencies (with healthy Node >= 18)
    l313_uv, d313_uv, _ = make_launcher("py313_uv")
    mocker.patch("run._get_host_python_version", return_value=(3, 13))
    mocker.patch.object(l313_uv, "_find_uv", return_value="/usr/local/bin/uv")
    mocker.patch.object(l313_uv, "_resolve_runtime_tool", return_value="/usr/local/bin/node")
    mocker.patch("run._get_node_version", return_value=(20, 11))
    l313_uv._check_dependencies()
    d313_uv.close()

    # 4. Node v16 (< 18) -> fails clearly with OS install steps
    l_old_node, d_old_node, b_old_node = make_launcher("node16")
    mocker.patch("run._get_host_python_version", return_value=(3, 12))
    mocker.patch.object(l_old_node, "_resolve_runtime_tool", return_value="/usr/local/bin/node")
    mocker.patch("run._get_node_version", return_value=(16, 20))
    with pytest.raises(SystemExit) as e_node:
        l_old_node._check_dependencies()
    assert e_node.value.code == 1
    assert "18" in b_old_node.text()
    assert "16.20" in b_old_node.text()
    d_old_node.close()


def test_bootstrap_backend_rejects_313_venv_and_uses_uv_python_312(mocker, monkeypatch, tmp_path):
    """_bootstrap_backend invalidates existing 3.13 venv, creates Python 3.12 venv via uv, and never falls back to 3.13 -m venv."""
    monkeypatch.chdir(tmp_path)
    backend_dir = tmp_path / "backend"
    venv_dir = backend_dir / "venv"
    venv_sub = "Scripts" if run.IS_WIN else "bin"
    venv_py_name = "python.exe" if run.IS_WIN else "python"
    venv_python = venv_dir / venv_sub / venv_py_name
    venv_python.parent.mkdir(parents=True)
    venv_python.write_text("", encoding="utf-8")
    (venv_dir / "pyvenv.cfg").write_text(f"home = /fake\n{venv_dir}\n", encoding="utf-8")
    (backend_dir / ".env.example").write_text("GEMINI_API_KEY=\n", encoding="utf-8")
    (backend_dir / "requirements.txt").write_text("fastapi\n", encoding="utf-8")

    # Simulate existing Python 3.13 venv on a Python 3.13 host
    mocker.patch("run._get_host_python_version", return_value=(3, 13))
    mocker.patch("run.subprocess.run", return_value=mocker.MagicMock(returncode=0, stdout="Python 3.13.1\n", stderr=""))

    launcher = run.BootstrappedLauncher(target="all", dev=False, workspace_root=str(tmp_path))
    mocker.patch.object(launcher, "_find_uv", return_value="/usr/local/bin/uv")
    cmds = []
    mocker.patch.object(launcher, "_run_command", side_effect=lambda cmd, **_kw: cmds.append(list(cmd)) or 0)

    launcher._bootstrap_backend()
    assert ["/usr/local/bin/uv", "venv", "--python", "3.12", "venv"] in cmds

    # When uv venv --python 3.12 fails on a >= 3.13 host, do NOT fall back to sys.executable -m venv
    cmds_fail = []
    launcher_fail = run.BootstrappedLauncher(target="all", dev=False, workspace_root=str(tmp_path))
    mocker.patch.object(launcher_fail, "_find_uv", return_value="/usr/local/bin/uv")

    def fail_uv_venv(cmd, **kw):
        cmds_fail.append(list(cmd))
        raise run.LauncherCommandError(1, cmd, ["Failed to download Python 3.12"])

    mocker.patch.object(launcher_fail, "_run_command", side_effect=fail_uv_venv)
    mocker.patch("run.log_error")
    with pytest.raises(SystemExit) as exc_fail:
        launcher_fail._bootstrap_backend()
    assert exc_fail.value.code == 1
    assert not any("-m" in c and "venv" in c for c in cmds_fail)


def test_dev_frontend_ready_signal_waits_for_nitro_not_banner(mocker, tmp_path):
    """Dev Frontend ready_signal ignores Nuxt's startup banner and waits for Nitro/Vite readiness."""
    workspace = tmp_path / "ws"
    (workspace / "backend" / "temp_assets").mkdir(parents=True)
    launcher = run.BootstrappedLauncher(
        target="all",
        dev=True,
        port=8765,
        frontend_port=3765,
        sweeper=run.MockPortSweeper(),
        browser_opener=run.MockBrowserOpener(),
        workspace_root=str(workspace),
        log_dir=str(tmp_path / "logs"),
        ipc_dir=str(tmp_path / "ipc"),
    )
    mocker.patch.object(
        launcher,
        "_inspect_bootstrap_plan",
        return_value=("Starting up", [run.StageSpec("requirements", "Req", 5)]),
    )
    mocker.patch.object(launcher, "_check_dependencies")
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_setup_remotion_browser", return_value=True)
    mocker.patch.object(launcher, "_inspect_port_ownership", return_value=("free", None))

    real_coordinator_cls = run.ServiceCoordinator
    spawned = []
    mock_coord = mocker.MagicMock()
    mock_coord.spawn.side_effect = spawned.append
    mock_coord.run_loop.side_effect = KeyboardInterrupt
    mocker.patch("run.ServiceCoordinator", return_value=mock_coord)

    launcher.run()

    frontend_def = next(svc for svc in spawned if svc.name == "Frontend")
    assert "--no-qr" in frontend_def.cmd
    signals = (
        [frontend_def.ready_signal]
        if isinstance(frontend_def.ready_signal, str)
        else list(frontend_def.ready_signal)
    )
    banner_line = "  ➜ Local:    http://localhost:3765/"
    nitro_line = "[nitro] √ Nuxt Nitro server built in 1250ms"
    vite_warm_line = "i Vite client warmed up in 2ms"

    assert not any(sig in banner_line or sig.lower() in banner_line.lower() for sig in signals)
    assert any(sig in nitro_line or sig.lower() in nitro_line.lower() for sig in signals)
    assert any(sig in vite_warm_line or sig.lower() in vite_warm_line.lower() for sig in signals)

    mocker.patch("run.log_system")
    mocker.patch("run.print_dashboard")
    mocker.patch("run._safe_write")
    mock_opener = run.MockBrowserOpener()
    coord = real_coordinator_cls("all", browser_opener=mock_opener, dev=True, port=8765, frontend_port=3765)
    coord._pending_ready.add("Frontend")

    class _StepPipe:
        def __init__(self):
            self._lines = [
                f"{banner_line}\n",
                "[nuxt:tailwindcss] i Using default Tailwind CSS file\n",
                f"{nitro_line}\n",
                "",
            ]
            self._idx = 0

        def readline(self):
            if self._idx == 2:
                assert mock_opener.opened_urls == []
            line = self._lines[self._idx]
            self._idx += 1
            return line

        def close(self):
            pass

    coord._stream_reader(_StepPipe(), frontend_def)
    assert mock_opener.opened_urls == ["http://localhost:3765"]


def test_service_coordinator_dev_fallback_timeout(monkeypatch):
    """ServiceCoordinator uses DEV_READY_FALLBACK_SECONDS in dev mode unless READY_FALLBACK_SECONDS is overridden."""
    coord_dev = run.ServiceCoordinator("all", dev=True)
    coord_prod = run.ServiceCoordinator("all", dev=False)

    assert coord_dev._ready_fallback_seconds() == run.ServiceCoordinator.DEV_READY_FALLBACK_SECONDS
    assert run.ServiceCoordinator.DEV_READY_FALLBACK_SECONDS == 45.0
    assert coord_prod._ready_fallback_seconds() == run.ServiceCoordinator.READY_FALLBACK_SECONDS
    assert coord_prod._ready_fallback_seconds() == 5.0

    monkeypatch.setattr(run.ServiceCoordinator, "READY_FALLBACK_SECONDS", 0.6)
    assert coord_dev._ready_fallback_seconds() == 0.6


def test_inspect_port_ownership_skips_api_probe_when_free_and_on_frontend_port(mocker, tmp_path):
    """Free ports and dev frontend ports skip probe_yonru_api to avoid Windows loopback timeouts."""
    workspace = tmp_path / "ws"
    (workspace / "backend" / "temp_assets").mkdir(parents=True)
    launcher = run.BootstrappedLauncher(
        target="all",
        dev=True,
        port=8765,
        frontend_port=3765,
        workspace_root=str(workspace),
        log_dir=str(tmp_path / "logs"),
        ipc_dir=str(tmp_path / "ipc"),
    )
    mock_probe = mocker.patch("run.probe_yonru_api", return_value=None)

    assert launcher._inspect_port_ownership(run.MockPortSweeper(), 8765) == ("free", None)
    mock_probe.assert_not_called()

    sweeper_busy_fe = run.MockPortSweeper(busy_ports={3765})
    with pytest.raises(run.PortConflictError) as exc_info:
        launcher._resolve_launch_ports(sweeper_busy_fe)
    assert "3765" in str(exc_info.value)
    mock_probe.assert_not_called()


def _spawn_dev_frontend_service(mocker, workspace_root, *, create_nuxt_bin: bool, node_bin: str | None):
    """Run BootstrappedLauncher in dev frontend mode and return the spawned Frontend ServiceDef."""
    (workspace_root / "backend" / "temp_assets").mkdir(parents=True, exist_ok=True)
    if create_nuxt_bin:
        nuxt_bin = workspace_root / "frontend" / "node_modules" / "nuxt" / "bin" / "nuxt.mjs"
        nuxt_bin.parent.mkdir(parents=True, exist_ok=True)
        nuxt_bin.write_text("", encoding="utf-8")

    launcher = run.BootstrappedLauncher(
        target="frontend",
        dev=True,
        workspace_root=str(workspace_root),
        log_dir=str(workspace_root / "logs"),
        ipc_dir=str(workspace_root / "ipc"),
        sweeper=run.MockPortSweeper(),
        browser_opener=run.MockBrowserOpener(),
    )
    mocker.patch.object(
        launcher,
        "_inspect_bootstrap_plan",
        return_value=("Starting up", [run.StageSpec("requirements", "Req", 5)]),
    )
    mocker.patch.object(launcher, "_check_dependencies")
    mocker.patch.object(launcher, "_bootstrap_backend", return_value="python")
    mocker.patch.object(launcher, "_bootstrap_fonts")
    mocker.patch.object(launcher, "_bootstrap_node_project")
    mocker.patch.object(launcher, "_setup_remotion_browser", return_value=True)
    mocker.patch.object(launcher, "_inspect_port_ownership", return_value=("free", None))
    mocker.patch.object(launcher, "_resolve_runtime_tool", return_value=node_bin)

    spawned = []
    mock_coord = mocker.MagicMock()
    mock_coord.spawn.side_effect = spawned.append
    mock_coord.run_loop.side_effect = KeyboardInterrupt
    mocker.patch("run.ServiceCoordinator", return_value=mock_coord)

    launcher.run()
    return next(svc for svc in spawned if svc.name == "Frontend")


def test_dev_frontend_spawns_direct_nuxt_bin_when_present(mocker, tmp_path):
    """Spawn direct node + nuxt.mjs dev command when both binaries are present."""
    node_bin = r"C:\Program Files\nodejs\node.exe"
    frontend_def = _spawn_dev_frontend_service(
        mocker, tmp_path, create_nuxt_bin=True, node_bin=node_bin
    )
    expected_nuxt = os.path.join("node_modules", "nuxt", "bin", "nuxt.mjs")
    assert frontend_def.cmd == [node_bin, expected_nuxt, "dev", "--no-qr"]


def test_dev_frontend_falls_back_to_npm_when_nuxt_bin_or_node_missing(mocker, tmp_path):
    """Fall back to npm run dev when nuxt.mjs or node cannot be resolved."""
    no_nuxt_def = _spawn_dev_frontend_service(
        mocker,
        tmp_path / "no_nuxt",
        create_nuxt_bin=False,
        node_bin=r"C:\Program Files\nodejs\node.exe",
    )
    assert no_nuxt_def.cmd == ["npm", "run", "dev", "--", "--no-qr"]

    no_node_def = _spawn_dev_frontend_service(
        mocker, tmp_path / "no_node", create_nuxt_bin=True, node_bin=None
    )
    assert no_node_def.cmd == ["npm", "run", "dev", "--", "--no-qr"]


def test_service_coordinator_spawn_uses_shell_false_for_direct_exe_on_windows(mocker, tmp_path):
    """Avoid cmd.exe wrapper on Windows when spawning an existing .exe directly."""
    mocker.patch("run.IS_WIN", True)
    mocker.patch("run.log_system")
    mock_popen = mocker.patch("run.subprocess.Popen")
    mock_proc = mock_popen.return_value
    mock_proc.stdout.readline.return_value = ""
    mock_proc.poll.return_value = None
    mock_proc.pid = 4321
    mocker.patch("run.threading.Thread")

    fake_node = tmp_path / "node.exe"
    fake_node.write_text("", encoding="utf-8")

    coordinator = run.ServiceCoordinator("frontend", dev=True)
    direct_service = run.ServiceDef(
        name="Frontend",
        cmd=[str(fake_node), os.path.join("node_modules", "nuxt", "bin", "nuxt.mjs"), "dev", "--no-qr"],
        cwd=str(tmp_path),
        prefix="[FE]",
        color_code="32",
        ready_signal="ready",
    )
    coordinator.spawn(direct_service)
    assert mock_popen.call_args.kwargs["shell"] is False

    mock_popen.reset_mock()
    npm_service = run.ServiceDef(
        name="FrontendFallback",
        cmd=["npm", "run", "dev", "--", "--no-qr"],
        cwd=str(tmp_path),
        prefix="[FE]",
        color_code="32",
        ready_signal="ready",
    )
    coordinator.spawn(npm_service)
    assert mock_popen.call_args.kwargs["shell"] is True








