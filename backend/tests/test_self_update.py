import os
import sys
import httpx
import pytest

backend_path = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if backend_path not in sys.path:
    sys.path.insert(0, backend_path)

import main
from core.job_store import InMemoryJobStore
from core.self_update_service import (
    FakeArchivePort,
    FakeGitPort,
    FakeSupervisorPort,
    PlatformArchivePort,
    RenderActivityTracker,
    SelfUpdateService,
    detect_install_mode,
)


@pytest.mark.anyio
async def test_preflight_passes_when_supervised_clean_main_ancestor_and_idle(tmp_path, monkeypatch):
    """GET /api/self-update/preflight reports ready when supervised, clean on main, tag is ff ancestor, and idle."""
    git_port = FakeGitPort(
        branch="main",
        head_commit="1111111",
        dirty_files=[],
        tags={"v0.4.0": "2222222"},
        ancestors={("1111111", "refs/tags/v0.4.0"): True},
    )
    supervisor_port = FakeSupervisorPort(ipc_dir=str(tmp_path), supervised=True, dev_mode=False)
    job_store = InMemoryJobStore()
    render_tracker = RenderActivityTracker()

    service = SelfUpdateService(
        current_version="0.3.0",
        git_port=git_port,
        supervisor_port=supervisor_port,
        job_store=job_store,
        render_tracker=render_tracker,
    )
    monkeypatch.setattr(main, "self_update_service", service)

    transport = httpx.ASGITransport(app=main.app, client=("127.0.0.1", 51234))
    async with httpx.AsyncClient(transport=transport, base_url="http://localhost:8765") as client:
        res = await client.get("/api/self-update/preflight?target_version=0.4.0")

    assert res.status_code == 200
    body = res.json()
    assert body["supported"] is True
    assert body["canUpdate"] is True
    assert body["currentVersion"] == "0.3.0"
    assert body["targetVersion"] == "0.4.0"
    assert body["targetTag"] == "v0.4.0"
    assert body["branch"] == "main"
    assert body["initialCommit"] == "1111111"
    assert body["blockingReason"] is None
    assert body["dirtyFiles"] == []
    assert body["activeJobs"] == []
    assert body["activeRenders"] == 0
    assert body["manualCommand"] == "git fetch origin --tags && git merge --ff-only v0.4.0 && python run.py"
    assert all(check["passed"] is True for check in body["checks"])


@pytest.mark.anyio
async def test_preflight_blocks_while_render_endpoint_or_pipeline_job_is_active(tmp_path, monkeypatch):
    """Pre-flight must block while an MP4 render or pipeline job is running and unblock once finished."""
    git_port = FakeGitPort(
        branch="main",
        head_commit="1111111",
        dirty_files=[],
        tags={"v0.4.0": "2222222"},
        ancestors={("1111111", "refs/tags/v0.4.0"): True},
    )
    supervisor_port = FakeSupervisorPort(ipc_dir=str(tmp_path), supervised=True)
    job_store = InMemoryJobStore()
    render_tracker = RenderActivityTracker()
    service = SelfUpdateService(
        current_version="0.3.0",
        git_port=git_port,
        supervisor_port=supervisor_port,
        job_store=job_store,
        render_tracker=render_tracker,
    )
    monkeypatch.setattr(main, "self_update_service", service)
    monkeypatch.setattr(main, "render_activity_tracker", render_tracker)

    job_store.create_job("job-ready", {"status": "ready"})
    preflight_during_render = {}

    class StubRenderEngine:
        def render(self, job, req, output_name=None):
            nonlocal preflight_during_render
            preflight_during_render = service.preflight("0.4.0")
            return {"output_url": "/static/output/out.mp4"}

    monkeypatch.setattr(main, "jobs", job_store)
    monkeypatch.setattr(main, "render_engine", StubRenderEngine())

    transport = httpx.ASGITransport(app=main.app, client=("127.0.0.1", 51234))
    async with httpx.AsyncClient(transport=transport, base_url="http://localhost:8765") as client:
        render_res = await client.post(
            "/api/render",
            json={"job_id": "job-ready", "hook_index": 0},
        )
        assert render_res.status_code == 200
        assert preflight_during_render["canUpdate"] is False
        assert preflight_during_render["activeRenders"] == 1

        after_render = (await client.get("/api/self-update/preflight?target_version=0.4.0")).json()
        assert after_render["canUpdate"] is True
        assert after_render["activeRenders"] == 0

        # Active pipeline job also blocks pre-flight
        job_store.create_job("job-busy", {"status": "downloading_video"})
        during_job = (await client.get("/api/self-update/preflight?target_version=0.4.0")).json()
        assert during_job["canUpdate"] is False
        assert during_job["activeJobs"] == [{"jobId": "job-busy", "status": "downloading_video"}]


@pytest.mark.anyio
async def test_preflight_ignores_prompt_json_but_blocks_dirty_files_non_main_and_standalone(tmp_path, monkeypatch):
    """Pre-flight exempts legacy tracked prompt.json edits while blocking other dirty files, non-main, and standalone mode."""
    # 1. Legacy tracked backend/prompts/prompt.json edit alone must NOT block update
    git_prompt_only = FakeGitPort(
        branch="main",
        head_commit="1111111",
        dirty_files=["backend/prompts/prompt.json"],
        tags={"v0.4.0": "2222222"},
        ancestors={("1111111", "refs/tags/v0.4.0"): True},
    )
    service = SelfUpdateService(
        current_version="0.3.0",
        git_port=git_prompt_only,
        supervisor_port=FakeSupervisorPort(ipc_dir=str(tmp_path), supervised=True),
        job_store=InMemoryJobStore(),
        render_tracker=RenderActivityTracker(),
    )
    monkeypatch.setattr(main, "self_update_service", service)

    transport = httpx.ASGITransport(app=main.app, client=("127.0.0.1", 51234))
    async with httpx.AsyncClient(transport=transport, base_url="http://localhost:8765") as client:
        res_clean = await client.get("/api/self-update/preflight?target_version=v0.4.0")
        assert res_clean.status_code == 200
        assert res_clean.json()["canUpdate"] is True
        assert res_clean.json()["dirtyFiles"] == []

        # 2. Other tracked modifications block update and surface dirtyFiles list
        git_dirty = FakeGitPort(
            branch="feat/local-experiment",
            head_commit="1111111",
            dirty_files=["backend/prompts/prompt.json", "backend/main.py"],
            tags={"v0.4.0": "2222222"},
            ancestors={("1111111", "refs/tags/v0.4.0"): False},
        )
        monkeypatch.setattr(
            main,
            "self_update_service",
            SelfUpdateService(
                current_version="0.3.0",
                git_port=git_dirty,
                supervisor_port=FakeSupervisorPort(ipc_dir=str(tmp_path), supervised=False),
                job_store=InMemoryJobStore(),
                render_tracker=RenderActivityTracker(),
            ),
        )
        res_blocked = await client.get("/api/self-update/preflight?target_version=0.4.0")
        assert res_blocked.status_code == 200
        blocked = res_blocked.json()
        assert blocked["supported"] is False
        assert blocked["canUpdate"] is False
        assert blocked["dirtyFiles"] == ["backend/main.py"]
        clean_check = next(c for c in blocked["checks"] if c["id"] == "clean_tree")
        assert "backend/main.py" not in clean_check["detail"]
        assert "1 modified app file(s)" in clean_check["detail"]
        assert "backend/main.py" not in blocked["blockingReason"]
        failed_ids = {c["id"] for c in blocked["checks"] if not c["passed"]}
        assert failed_ids == {"supervisor", "branch", "clean_tree", "target_tag"}


@pytest.mark.anyio
async def test_trigger_self_update_signals_supervisor_and_enforces_single_flight(tmp_path, monkeypatch):
    """POST /api/self-update writes IPC request/status and rejects concurrent triggers with 409."""
    git_port = FakeGitPort(
        branch="main",
        head_commit="1111111",
        dirty_files=[],
        tags={"v0.4.0": "2222222"},
        ancestors={("1111111", "refs/tags/v0.4.0"): True},
    )
    supervisor_port = FakeSupervisorPort(ipc_dir=str(tmp_path), supervised=True, dev_mode=True)
    service = SelfUpdateService(
        current_version="0.3.0",
        git_port=git_port,
        supervisor_port=supervisor_port,
        job_store=InMemoryJobStore(),
        render_tracker=RenderActivityTracker(),
    )
    monkeypatch.setattr(main, "self_update_service", service)

    transport = httpx.ASGITransport(app=main.app, client=("127.0.0.1", 51234))
    async with httpx.AsyncClient(transport=transport, base_url="http://localhost:8765") as client:
        res = await client.post(
            "/api/self-update",
            json={"targetVersion": "0.4.0"},
            headers={"Origin": "http://localhost:3765"},
        )
        assert res.status_code == 202
        body = res.json()
        assert body["state"] == "pending_restart"
        assert body["targetVersion"] == "0.4.0"
        assert body["targetTag"] == "v0.4.0"
        assert body["initialCommit"] == "1111111"
        assert supervisor_port.request is not None
        assert supervisor_port.request["targetTag"] == "v0.4.0"
        assert supervisor_port.request["initialCommit"] == "1111111"

        # Second trigger while update request is pending must be rejected (single-flight)
        dup = await client.post(
            "/api/self-update",
            json={"targetVersion": "0.4.0"},
            headers={"Origin": "http://localhost:3765"},
        )
        assert dup.status_code == 409


@pytest.mark.anyio
async def test_trigger_self_update_rejects_remote_ip_and_untrusted_origin(tmp_path, monkeypatch):
    """POST /api/self-update rejects non-loopback clients and untrusted Origin/Referer headers with 403."""
    git_port = FakeGitPort(
        branch="main",
        head_commit="1111111",
        dirty_files=[],
        tags={"v0.4.0": "2222222"},
        ancestors={("1111111", "refs/tags/v0.4.0"): True},
    )
    supervisor_port = FakeSupervisorPort(ipc_dir=str(tmp_path), supervised=True)
    service = SelfUpdateService(
        current_version="0.3.0",
        git_port=git_port,
        supervisor_port=supervisor_port,
        job_store=InMemoryJobStore(),
        render_tracker=RenderActivityTracker(),
    )
    monkeypatch.setattr(main, "self_update_service", service)

    # 1. Remote LAN client rejected even with local Origin header
    remote_transport = httpx.ASGITransport(app=main.app, client=("192.168.1.44", 51234))
    async with httpx.AsyncClient(transport=remote_transport, base_url="http://192.168.1.10:8765") as remote_client:
        remote_res = await remote_client.post(
            "/api/self-update",
            json={"targetVersion": "0.4.0"},
            headers={"Origin": "http://localhost:3765"},
        )
        assert remote_res.status_code == 403
        assert supervisor_port.request is None

    # 2. Loopback client with external or null Origin rejected
    local_transport = httpx.ASGITransport(app=main.app, client=("::1", 51234))
    async with httpx.AsyncClient(transport=local_transport, base_url="http://localhost:8765") as local_client:
        bad_origin = await local_client.post(
            "/api/self-update",
            json={"targetVersion": "0.4.0"},
            headers={"Origin": "https://evil.example"},
        )
        assert bad_origin.status_code == 403

        null_origin = await local_client.post(
            "/api/self-update",
            json={"targetVersion": "0.4.0"},
            headers={"Origin": "null"},
        )
        assert null_origin.status_code == 403
        assert supervisor_port.request is None


@pytest.mark.anyio
async def test_status_promotes_completed_after_restart_and_acknowledge_clears(tmp_path, monkeypatch):
    """GET /api/self-update/status promotes restarting->completed on matching version and POST acknowledge resets to idle."""
    git_port = FakeGitPort(branch="main", head_commit="2222222")
    supervisor_port = FakeSupervisorPort(
        ipc_dir=str(tmp_path),
        supervised=True,
        initial_status={
            "updateId": "upd-1",
            "state": "restarting",
            "step": "restarting",
            "message": "Restarting Yonru...",
            "currentVersion": "0.3.0",
            "targetVersion": "0.4.0",
            "targetTag": "v0.4.0",
            "rolledBack": False,
            "error": None,
            "steps": [{"id": "restarting", "label": "Restarting Yonru", "status": "active"}],
        },
    )
    service = SelfUpdateService(
        current_version="0.4.0",
        git_port=git_port,
        supervisor_port=supervisor_port,
        job_store=InMemoryJobStore(),
        render_tracker=RenderActivityTracker(),
    )
    monkeypatch.setattr(main, "self_update_service", service)

    transport = httpx.ASGITransport(app=main.app, client=("127.0.0.1", 51234))
    async with httpx.AsyncClient(transport=transport, base_url="http://localhost:8765") as client:
        status_res = await client.get("/api/self-update/status")
        assert status_res.status_code == 200
        status_body = status_res.json()
        assert status_body["state"] == "completed"
        assert status_body["currentVersion"] == "0.4.0"
        assert status_body["targetVersion"] == "0.4.0"

        ack_res = await client.post("/api/self-update/acknowledge")
        assert ack_res.status_code == 200
        assert ack_res.json()["state"] == "idle"

        after_ack = (await client.get("/api/self-update/status")).json()
        assert after_ack["state"] == "idle"


def test_platform_git_port_inspects_real_repo_and_exempts_prompt_json(tmp_path):
    """PlatformGitPort inspects branch, dirty tracked files (exempting prompt.json), tags, and ff ancestors."""
    import subprocess
    from core.self_update_service import PlatformGitPort

    def git(*args):
        return subprocess.run(
            ["git", *args],
            cwd=str(tmp_path),
            check=True,
            capture_output=True,
            text=True,
        )

    git("init", "-b", "main")
    git("config", "user.email", "test@yonru.local")
    git("config", "user.name", "Test")

    prompts_dir = tmp_path / "backend" / "prompts"
    prompts_dir.mkdir(parents=True)
    prompt_file = prompts_dir / "prompt.json"
    prompt_file.write_text('[{"promptName": "Default"}]', encoding="utf-8")
    app_file = tmp_path / "app.py"
    app_file.write_text("v1\n", encoding="utf-8")

    git("add", ".")
    git("commit", "-m", "init")
    c1 = git("rev-parse", "HEAD").stdout.strip()

    app_file.write_text("v2\n", encoding="utf-8")
    git("add", "app.py")
    git("commit", "-m", "v0.4.0")
    git("tag", "-a", "v0.4.0", "-m", "Release 0.4.0")

    # Reset working tree back to c1 so v0.4.0 is strictly ahead
    git("reset", "--hard", c1)

    port = PlatformGitPort(str(tmp_path))
    assert port.get_current_branch() == "main"
    assert port.get_head_commit() == c1
    assert port.get_dirty_files() == []
    assert port.resolve_tag_commit("v0.4.0") is not None
    assert port.is_ancestor(c1, "refs/tags/v0.4.0") is True

    # Untracked files do not count as dirty; prompt.json modification is exempted; app.py modification blocks
    (tmp_path / "untracked.txt").write_text("hi", encoding="utf-8")
    prompt_file.write_text('[{"promptName": "Edited"}]', encoding="utf-8")
    assert port.get_dirty_files() == []

    app_file.write_text("dirty\n", encoding="utf-8")
    assert port.get_dirty_files() == ["app.py"]


@pytest.mark.anyio
async def test_preflight_git_mode_fails_fast_when_git_cli_missing(tmp_path, monkeypatch):
    """Git mode fails fast with one git_cli check instead of cascading branch/clean_tree/tag errors."""
    git_port = FakeGitPort(
        git_available=False,
        git_error="Git CLI is not installed or not on PATH. Install Git to update this Git workspace.",
    )
    supervisor_port = FakeSupervisorPort(ipc_dir=str(tmp_path), supervised=True, dev_mode=False)
    service = SelfUpdateService(
        current_version="0.3.0",
        git_port=git_port,
        supervisor_port=supervisor_port,
        job_store=InMemoryJobStore(),
        render_tracker=RenderActivityTracker(),
        install_mode="git",
    )
    monkeypatch.setattr(main, "self_update_service", service)

    transport = httpx.ASGITransport(app=main.app, client=("127.0.0.1", 51234))
    async with httpx.AsyncClient(transport=transport, base_url="http://localhost:8765") as client:
        res = await client.get("/api/self-update/preflight?target_version=0.4.0")

    assert res.status_code == 200
    body = res.json()
    assert body["installMode"] == "git"
    assert body["canUpdate"] is False
    assert body["archiveUrl"] is None
    assert body["manualSteps"] == []
    check_ids = [c["id"] for c in body["checks"]]
    assert check_ids == ["supervisor", "git_cli", "idle_workers"]
    git_check = next(c for c in body["checks"] if c["id"] == "git_cli")
    assert git_check["passed"] is False
    assert "Git CLI is not installed" in git_check["detail"]
    assert git_port.fetch_calls == 0


@pytest.mark.anyio
async def test_preflight_archive_mode_passes_when_no_git_dir_and_validates_reachability(tmp_path, monkeypatch):
    """Workspace without .git switches to archive mode without invoking Git commands."""
    workspace_dir = tmp_path / "archive_workspace"
    workspace_dir.mkdir()
    git_port = FakeGitPort(git_available=False)
    archive_port = FakeArchivePort(writable=True, reachable=True)
    supervisor_port = FakeSupervisorPort(ipc_dir=str(tmp_path / "ipc"), supervised=True, dev_mode=False)
    service = SelfUpdateService(
        current_version="0.4.0",
        git_port=git_port,
        archive_port=archive_port,
        supervisor_port=supervisor_port,
        job_store=InMemoryJobStore(),
        render_tracker=RenderActivityTracker(),
        repo_root=str(workspace_dir),
    )
    monkeypatch.setattr(main, "self_update_service", service)

    transport = httpx.ASGITransport(app=main.app, client=("127.0.0.1", 51234))
    async with httpx.AsyncClient(transport=transport, base_url="http://localhost:8765") as client:
        res = await client.get("/api/self-update/preflight?target_version=0.5.0")

    assert res.status_code == 200
    body = res.json()
    expected_url = "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip"
    assert body["installMode"] == "archive"
    assert body["supported"] is True
    assert body["canUpdate"] is True
    assert body["archiveUrl"] == expected_url
    assert body["manualCommand"] == ""
    assert len(body["manualSteps"]) >= 4
    assert all("—" not in step for step in body["manualSteps"])
    manual_text = " ".join(body["manualSteps"])
    for raw_path in ("backend/.env", "cookies.txt", "prompt.json", "temp_assets/", "static/output/", "models/", "venv", "node_modules"):
        assert raw_path not in manual_text
    assert "clips" in manual_text.lower()
    data_check = next(c for c in body["checks"] if c["id"] == "data_preserved")
    assert "clips" in data_check["detail"].lower()
    for raw_path in ("backend/.env", "cookies.txt", "prompt.json", "temp_assets/", "static/output/", "models/", "venv", "node_modules"):
        assert raw_path not in data_check["detail"]
    assert [c["id"] for c in body["checks"]] == [
        "supervisor",
        "target_version",
        "archive_source",
        "idle_workers",
        "data_preserved",
    ]
    assert all(c["passed"] is True for c in body["checks"])
    assert git_port.fetch_calls == 0
    assert archive_port.checked_urls == [expected_url]


@pytest.mark.anyio
async def test_preflight_archive_mode_blocks_downgrade_unreachable_unwritable_and_active_work(tmp_path, monkeypatch):
    """Archive mode rejects downgrades/same-version, unwritable workspace, unreachable archive, and busy workers."""
    workspace_dir = tmp_path / "archive_workspace"
    workspace_dir.mkdir()
    job_store = InMemoryJobStore()
    render_tracker = RenderActivityTracker()
    supervisor_port = FakeSupervisorPort(ipc_dir=str(tmp_path / "ipc"), supervised=True)

    transport = httpx.ASGITransport(app=main.app, client=("127.0.0.1", 51234))
    async with httpx.AsyncClient(transport=transport, base_url="http://localhost:8765") as client:
        # 1. Downgrade & same-version blocked
        archive_ok = FakeArchivePort(writable=True, reachable=True)
        monkeypatch.setattr(
            main,
            "self_update_service",
            SelfUpdateService(
                current_version="0.5.0",
                git_port=FakeGitPort(),
                archive_port=archive_ok,
                supervisor_port=supervisor_port,
                job_store=job_store,
                render_tracker=render_tracker,
                repo_root=str(workspace_dir),
            ),
        )
        same_res = (await client.get("/api/self-update/preflight?target_version=0.5.0")).json()
        assert same_res["canUpdate"] is False
        assert any(c["id"] == "target_version" and not c["passed"] for c in same_res["checks"])

        older_res = (await client.get("/api/self-update/preflight?target_version=0.4.0")).json()
        assert older_res["canUpdate"] is False
        assert any(c["id"] == "target_version" and not c["passed"] for c in older_res["checks"])

        # 2. Unreachable archive blocked
        monkeypatch.setattr(
            main,
            "self_update_service",
            SelfUpdateService(
                current_version="0.4.0",
                git_port=FakeGitPort(),
                archive_port=FakeArchivePort(
                    writable=True,
                    reachable=False,
                    reachability_error="GitHub returned HTTP 404 for v0.6.0.",
                ),
                supervisor_port=supervisor_port,
                job_store=job_store,
                render_tracker=render_tracker,
                repo_root=str(workspace_dir),
            ),
        )
        net_res = (await client.get("/api/self-update/preflight?target_version=0.6.0")).json()
        assert net_res["canUpdate"] is False
        archive_check = next(c for c in net_res["checks"] if c["id"] == "archive_source")
        assert archive_check["passed"] is False
        assert "HTTP 404" in archive_check["detail"]

        # 3. Unwritable workspace blocked
        monkeypatch.setattr(
            main,
            "self_update_service",
            SelfUpdateService(
                current_version="0.4.0",
                git_port=FakeGitPort(),
                archive_port=FakeArchivePort(
                    writable=False,
                    write_error="Workspace folder is read-only.",
                ),
                supervisor_port=supervisor_port,
                job_store=job_store,
                render_tracker=render_tracker,
                repo_root=str(workspace_dir),
            ),
        )
        ro_res = (await client.get("/api/self-update/preflight?target_version=0.5.0")).json()
        assert ro_res["canUpdate"] is False
        ro_check = next(c for c in ro_res["checks"] if c["id"] == "archive_source")
        assert ro_check["passed"] is False
        assert "read-only" in ro_check["detail"]

        # 4. Active render blocks archive update too
        render_tracker.increment()
        try:
            monkeypatch.setattr(
                main,
                "self_update_service",
                SelfUpdateService(
                    current_version="0.4.0",
                    git_port=FakeGitPort(),
                    archive_port=archive_ok,
                    supervisor_port=supervisor_port,
                    job_store=job_store,
                    render_tracker=render_tracker,
                    repo_root=str(workspace_dir),
                ),
            )
            busy_res = (await client.get("/api/self-update/preflight?target_version=0.5.0")).json()
            assert busy_res["canUpdate"] is False
            assert busy_res["activeRenders"] == 1
            assert any(c["id"] == "idle_workers" and not c["passed"] for c in busy_res["checks"])
        finally:
            render_tracker.decrement()


@pytest.mark.anyio
async def test_trigger_and_status_archive_mode_writes_ipc_payload_and_steps(tmp_path, monkeypatch):
    """POST /api/self-update and idle GET /api/self-update/status preserve installMode='archive', archiveUrl, and Archive steps."""
    workspace_dir = tmp_path / "archive_workspace"
    workspace_dir.mkdir()
    supervisor_port = FakeSupervisorPort(ipc_dir=str(tmp_path / "ipc"), supervised=True, dev_mode=False)
    service = SelfUpdateService(
        current_version="0.4.0",
        git_port=FakeGitPort(git_available=False),
        archive_port=FakeArchivePort(writable=True, reachable=True),
        supervisor_port=supervisor_port,
        job_store=InMemoryJobStore(),
        render_tracker=RenderActivityTracker(),
        repo_root=str(workspace_dir),
    )
    monkeypatch.setattr(main, "self_update_service", service)

    transport = httpx.ASGITransport(app=main.app, client=("127.0.0.1", 51234))
    async with httpx.AsyncClient(transport=transport, base_url="http://localhost:8765") as client:
        idle_res = await client.get("/api/self-update/status")
        assert idle_res.status_code == 200
        assert idle_res.json()["installMode"] == "archive"

        res = await client.post(
            "/api/self-update",
            json={"targetVersion": "0.5.0"},
            headers={"Origin": "http://localhost:3765"},
        )
        assert res.status_code == 202
        body = res.json()
        expected_url = "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip"
        assert body["installMode"] == "archive"
        assert body["archiveUrl"] == expected_url
        assert [step["id"] for step in body["steps"]] == [
            "stopping_services",
            "downloading_archive",
            "backing_up_files",
            "applying_archive",
            "installing_dependencies",
            "building_frontend",
            "restarting",
        ]
        assert supervisor_port.request is not None
        assert supervisor_port.request["installMode"] == "archive"
        assert supervisor_port.request["archiveUrl"] == expected_url


def test_platform_archive_port_detects_mode_and_checks_writability(tmp_path):
    """detect_install_mode switches strictly on .git presence and PlatformArchivePort validates writability and HTTPS hosts."""
    archive_dir = tmp_path / "archive_ws"
    archive_dir.mkdir()
    assert detect_install_mode(str(archive_dir)) == "archive"

    port = PlatformArchivePort(str(archive_dir))
    writable, write_err = port.check_workspace_writable()
    assert writable is True
    assert write_err is None

    reachable_bad, reach_err = port.check_archive_reachable("https://evil.example/v0.5.0.zip")
    assert reachable_bad is False
    assert reach_err is not None and "github.com" in reach_err

    (archive_dir / ".git").mkdir()
    assert detect_install_mode(str(archive_dir)) == "git"
    writable_git, git_err = port.check_workspace_writable()
    assert writable_git is False
    assert git_err is not None and ".git" in git_err


def test_platform_archive_port_retries_with_verified_ca_bundle_on_ssl_cert_error(tmp_path, monkeypatch):
    """check_archive_reachable tries default SSL first, then retries with verified CA bundle on cert error."""
    import ssl
    import urllib.error
    import urllib.request
    from core import self_update_service

    archive_dir = tmp_path / "archive_ssl_ok"
    archive_dir.mkdir()
    ca_file = tmp_path / "cacert.pem"
    ca_file.write_text("dummy-ca", encoding="utf-8")

    created_contexts = []
    open_calls = []

    class FakeContext:
        def __init__(self, cafile=None):
            self.cafile = cafile

    class FakeResponse:
        status = 200

        def getcode(self):
            return 200

        def geturl(self):
            return "https://codeload.github.com/gkyla/yonru.clip/zip/refs/tags/v0.5.0"

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeOpener:
        def __init__(self, handlers):
            self.handlers = handlers

        def open(self, req, timeout=None):
            assert self_update_service._AllowedArchiveRedirectHandler in self.handlers
            https_handler = next(
                (h for h in self.handlers if isinstance(h, urllib.request.HTTPSHandler)),
                None,
            )
            ctx = getattr(https_handler, "_context", None) if https_handler else None
            open_calls.append((req.get_method(), ctx.cafile if ctx else None))
            if ctx is None or ctx.cafile is None:
                raise urllib.error.URLError(
                    ssl.SSLCertVerificationError(1, "unable to get local issuer certificate")
                )
            return FakeResponse()

    def fake_create_default_context(*, cafile=None):
        ctx = FakeContext(cafile=cafile)
        created_contexts.append(cafile)
        return ctx

    monkeypatch.setattr(self_update_service.ssl, "create_default_context", fake_create_default_context)
    monkeypatch.setattr(
        self_update_service.urllib.request,
        "build_opener",
        lambda *handlers: FakeOpener(handlers),
    )

    port = PlatformArchivePort(
        str(archive_dir),
        ca_bundle_resolver=lambda: str(ca_file),
    )
    ok, err = port.check_archive_reachable(
        "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip"
    )
    assert ok is True
    assert err is None
    assert created_contexts == [None, str(ca_file)]
    assert open_calls == [("HEAD", None), ("HEAD", str(ca_file))]


def test_platform_archive_port_does_not_retry_non_ssl_error_and_handles_missing_ca_bundle(tmp_path, monkeypatch):
    """Non-SSL errors do not trigger CA fallback, and missing CA bundle returns SSL error without disabling TLS."""
    import ssl
    import urllib.error
    from core import self_update_service

    archive_dir = tmp_path / "archive_ssl_err"
    archive_dir.mkdir()

    # 1. Non-SSL URLError must not call ca_bundle_resolver or retry
    resolver_calls = 0

    def spy_resolver():
        nonlocal resolver_calls
        resolver_calls += 1
        return str(tmp_path / "cacert.pem")

    class ConnRefusedOpener:
        def __init__(self, handlers):
            self.calls = 0

        def open(self, req, timeout=None):
            raise urllib.error.URLError(ConnectionRefusedError("connection refused"))

    monkeypatch.setattr(
        self_update_service.urllib.request,
        "build_opener",
        lambda *handlers: ConnRefusedOpener(handlers),
    )
    port = PlatformArchivePort(str(archive_dir), ca_bundle_resolver=spy_resolver)
    ok, err = port.check_archive_reachable(
        "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip"
    )
    assert ok is False
    assert err is not None and "connection refused" in err.lower()
    assert resolver_calls == 0

    # 2. SSL error with no CA bundle returns error cleanly
    class SslFailOpener:
        def __init__(self, handlers):
            pass

        def open(self, req, timeout=None):
            raise urllib.error.URLError(
                ssl.SSLCertVerificationError(1, "unable to get local issuer certificate")
            )

    monkeypatch.setattr(
        self_update_service.urllib.request,
        "build_opener",
        lambda *handlers: SslFailOpener(handlers),
    )
    port_no_ca = PlatformArchivePort(str(archive_dir), ca_bundle_resolver=lambda: None)
    ok_ssl, err_ssl = port_no_ca.check_archive_reachable(
        "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip"
    )
    assert ok_ssl is False
    assert err_ssl is not None and "certificate" in err_ssl.lower()


def test_platform_archive_port_reuses_fallback_context_when_head_returns_405(tmp_path, monkeypatch):
    """If HEAD fails TLS once, succeeds with fallback CA, and returns 405, GET reuses the fallback CA context."""
    import ssl
    import urllib.error
    import urllib.request
    from core import self_update_service

    archive_dir = tmp_path / "archive_ssl_head_405"
    archive_dir.mkdir()
    ca_file = tmp_path / "cacert.pem"
    ca_file.write_text("dummy-ca", encoding="utf-8")

    open_calls = []

    class FakeContext:
        def __init__(self, cafile=None):
            self.cafile = cafile

    class FakeResponse:
        status = 206

        def getcode(self):
            return 206

        def geturl(self):
            return "https://codeload.github.com/gkyla/yonru.clip/zip/refs/tags/v0.5.0"

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeOpener:
        def __init__(self, handlers):
            self.handlers = handlers

        def open(self, req, timeout=None):
            assert self_update_service._AllowedArchiveRedirectHandler in self.handlers
            https_handler = next(
                (h for h in self.handlers if isinstance(h, urllib.request.HTTPSHandler)),
                None,
            )
            ctx = getattr(https_handler, "_context", None) if https_handler else None
            ca = ctx.cafile if ctx else None
            open_calls.append((req.get_method(), ca))
            if ca is None:
                raise urllib.error.URLError(
                    ssl.SSLCertVerificationError(1, "unable to get local issuer certificate")
                )
            if req.get_method() == "HEAD":
                from email.message import Message

                raise urllib.error.HTTPError(req.full_url, 405, "Method Not Allowed", Message(), None)
            return FakeResponse()

    monkeypatch.setattr(
        self_update_service.ssl,
        "create_default_context",
        lambda cafile=None: FakeContext(cafile=cafile),
    )
    monkeypatch.setattr(
        self_update_service.urllib.request,
        "build_opener",
        lambda *handlers: FakeOpener(handlers),
    )

    port = PlatformArchivePort(str(archive_dir), ca_bundle_resolver=lambda: str(ca_file))
    ok, err = port.check_archive_reachable(
        "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip"
    )
    assert ok is True
    assert err is None
    assert open_calls == [("HEAD", None), ("HEAD", str(ca_file)), ("GET", str(ca_file))]


def test_platform_archive_port_handles_direct_ssl_error_and_corrupt_ca_bundle(tmp_path, monkeypatch):
    """Direct SSLCertVerificationError triggers fallback; corrupt CA bundle returns (False, msg) safely."""
    import ssl
    import urllib.request
    from core import self_update_service

    archive_dir = tmp_path / "archive_ssl_corrupt"
    archive_dir.mkdir()
    ca_file = tmp_path / "bad_cacert.pem"
    ca_file.write_text("not-a-valid-pem", encoding="utf-8")

    class DirectSslOpener:
        def __init__(self, handlers):
            self.handlers = handlers

        def open(self, req, timeout=None):
            raise ssl.SSLCertVerificationError(1, "unable to get local issuer certificate")

    def fake_create_default_context(*, cafile=None):
        if cafile is not None:
            raise ssl.SSLError("invalid CA PEM")
        return object()

    monkeypatch.setattr(self_update_service.ssl, "create_default_context", fake_create_default_context)
    monkeypatch.setattr(
        self_update_service.urllib.request,
        "build_opener",
        lambda *handlers: DirectSslOpener(handlers),
    )

    port = PlatformArchivePort(str(archive_dir), ca_bundle_resolver=lambda: str(ca_file))
    ok, err = port.check_archive_reachable(
        "https://github.com/gkyla/yonru.clip/archive/refs/tags/v0.5.0.zip"
    )
    assert ok is False
    assert err is not None and "certificate" in err.lower()
