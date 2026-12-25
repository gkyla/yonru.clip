import os
import sys
from unittest.mock import patch

import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.config_store import InMemoryConfigStore
from core.tool_runtime_resolver import ToolRuntimeResolver


def test_resolve_env_precedence_config_invalidation_and_isolation(tmp_path, monkeypatch):
    """Custom tool paths precede existing PATH and OS defaults without mutating global os.environ."""
    custom_ffmpeg = tmp_path / "ffmpeg_v1" / "ffmpeg"
    custom_node = tmp_path / "node_v1" / "node"
    custom_ffmpeg_v2 = tmp_path / "ffmpeg_v2" / "ffmpeg"

    sep = ";" if sys.platform.startswith("win") else ":"
    monkeypatch.setenv("PATH", f"/user/custom/bin{sep}/usr/bin")
    monkeypatch.delenv("FFMPEG_PATH", raising=False)
    monkeypatch.delenv("NODE_PATH", raising=False)

    cfg = InMemoryConfigStore({
        "FFMPEG_PATH": str(custom_ffmpeg),
        "NODE_PATH": str(custom_node),
    })
    resolver = ToolRuntimeResolver(config_store=cfg)

    env1 = resolver.resolve_env(extra_env={"FORCE_COLOR": "0", "NO_COLOR": "1"})
    assert env1["FFMPEG_PATH"] == str(custom_ffmpeg)
    assert env1["NODE_PATH"] == str(custom_node)
    assert env1["FORCE_COLOR"] == "0"
    assert env1["NO_COLOR"] == "1"

    parts1 = env1["PATH"].split(sep)
    assert parts1.index(str(custom_ffmpeg.parent)) < parts1.index("/user/custom/bin")
    assert parts1.index(str(custom_node.parent)) < parts1.index("/user/custom/bin")

    # Mutating returned dict does not leak into cached resolver output or global os.environ
    env1["PATH"] = "mutated"
    env1["FORCE_COLOR"] = "1"
    env1_again = resolver.resolve_env()
    assert env1_again["PATH"] != "mutated"
    assert "FORCE_COLOR" not in env1_again
    assert "FFMPEG_PATH" not in os.environ

    # Updating ConfigStore invalidates cached PATH/env immediately
    cfg.set("FFMPEG_PATH", str(custom_ffmpeg_v2))
    env2 = resolver.resolve_env()
    assert env2["FFMPEG_PATH"] == str(custom_ffmpeg_v2)
    assert str(custom_ffmpeg_v2.parent) in env2["PATH"]
    assert str(custom_ffmpeg.parent) not in env2["PATH"]

    # Clearing ConfigStore value pops tool override from subprocess env
    cfg.set("FFMPEG_PATH", "")
    env3 = resolver.resolve_env()
    assert "FFMPEG_PATH" not in env3

    # Configured dir already present later in os.environ["PATH"] is promoted to prefix without duplication
    late_dir = tmp_path / "late_ffmpeg"
    monkeypatch.setenv("PATH", f"/usr/bin{sep}{late_dir}")
    cfg.set("FFMPEG_PATH", str(late_dir / "ffmpeg"))
    promoted_parts = resolver.resolve_env()["PATH"].split(sep)
    assert promoted_parts[0] == str(late_dir)
    assert promoted_parts.count(str(late_dir)) == 1


def test_resolve_binary_positive_cache_never_caches_none_and_supports_refresh(tmp_path):
    """Positive binary discoveries are cached while missing binaries stay uncached until found."""
    cfg = InMemoryConfigStore({"FFMPEG_PATH": "", "NODE_PATH": ""})
    resolver = ToolRuntimeResolver(config_store=cfg)

    # Missing binary is NOT cached as None; subsequent probe finds it immediately
    with patch("shutil.which", side_effect=[None, "/usr/local/bin/ffmpeg"]) as mock_which:
        assert resolver.resolve_binary("ffmpeg") is None
        assert resolver.resolve_binary("ffmpeg") == "/usr/local/bin/ffmpeg"
        assert mock_which.call_count == 2

    # Valid configured file is cached across repeated calls, and refresh=True re-evaluates
    dir1 = tmp_path / "bin1"
    dir1.mkdir()
    bin1 = dir1 / "ffmpeg"
    bin1.write_text("#!/bin/sh\n")
    cfg.set("FFMPEG_PATH", str(dir1))

    assert resolver.resolve_binary("ffmpeg") == str(bin1)
    assert resolver.resolve_binary("ffmpeg") == str(bin1)

    # Removing cached file on disk invalidates positive cache entry gracefully
    bin1.unlink()
    with patch("shutil.which", return_value="/fallback/bin/ffmpeg") as mock_which:
        assert resolver.resolve_binary("ffmpeg") == "/fallback/bin/ffmpeg"
        assert mock_which.call_count == 1
        assert resolver.resolve_binary("ffmpeg", refresh=True) == "/fallback/bin/ffmpeg"
        assert mock_which.call_count == 2

    # refresh=True returning None evicts stale positive cache entry even if old binary stays on disk
    transient = tmp_path / "transient_ffmpeg"
    transient.write_text("#!/bin/sh\n")
    with patch("shutil.which", return_value=str(transient)):
        assert resolver.resolve_binary("ffmpeg", refresh=True) == str(transient)
    with patch("shutil.which", return_value=None):
        assert resolver.resolve_binary("ffmpeg", refresh=True) is None
    with patch("shutil.which", return_value="/after/bin/ffmpeg"):
        assert resolver.resolve_binary("ffmpeg") == "/after/bin/ffmpeg"


def test_validate_binary_path_and_remotion_command_resolution(tmp_path):
    """validate_binary_path validates empty/dir/file/mismatch paths live, and resolve_remotion_command prefers local bin."""
    saved_dir = tmp_path / "saved_override"
    saved_dir.mkdir()
    saved_node = saved_dir / "node"
    saved_node.write_text("#!/bin/sh\n")
    resolver = ToolRuntimeResolver(
        config_store=InMemoryConfigStore({"NODE_PATH": str(saved_node)})
    )

    invalid = resolver.validate_binary_path("python", "/bin")
    assert invalid["valid"] is False
    assert "Unsupported tool" in invalid["message"]

    # Empty path checks system defaults only and never leaks saved ConfigStore overrides
    with patch("shutil.which", side_effect=lambda tool, path=None: None if str(saved_dir) in (path or "") else "/opt/homebrew/bin/node"):
        res_ok = resolver.validate_binary_path("node", "  ")
        assert res_ok["valid"] is True
        assert res_ok["detected_path"] == "/opt/homebrew/bin/node"
        assert res_ok["is_system_default"] is True

    with patch("shutil.which", return_value=None):
        res_missing = resolver.validate_binary_path("node", "")
        assert res_missing["valid"] is False
        assert res_missing["is_system_default"] is True

    bin_dir = tmp_path / "tools"
    bin_dir.mkdir()
    node_bin = bin_dir / "node"
    node_bin.write_text("#!/bin/sh\n")
    other_bin = bin_dir / "python"
    other_bin.write_text("#!/bin/sh\n")

    assert resolver.validate_binary_path("node", str(bin_dir))["detected_path"] == str(node_bin)
    assert resolver.validate_binary_path("node", str(node_bin))["valid"] is True
    assert resolver.validate_binary_path("node", str(other_bin))["valid"] is False
    assert resolver.validate_binary_path("node", str(tmp_path / "missing"))["valid"] is False

    # Remotion local binary takes precedence over npx fallback
    local_bin_dir = tmp_path / "remotion_proj" / "node_modules" / ".bin"
    local_bin_dir.mkdir(parents=True)
    remotion_name = "remotion.cmd" if sys.platform == "win32" else "remotion"
    local_remotion = local_bin_dir / remotion_name
    local_remotion.write_text("#!/bin/sh\n")

    assert resolver.resolve_remotion_command(str(tmp_path / "remotion_proj")) == [
        os.path.abspath(str(local_remotion))
    ]

    # When local bin is absent and env_path is omitted, configured NODE_PATH dir is included in npx search PATH
    empty_remotion_dir = tmp_path / "empty_remotion_proj"
    empty_remotion_dir.mkdir()
    seen_paths = []

    def _fake_npx_which(tool_name: str, path: str | None = None):
        seen_paths.append(path)
        return str(saved_dir / tool_name) if path and str(saved_dir) in path else None

    with patch("shutil.which", side_effect=_fake_npx_which):
        npx_cmd = resolver.resolve_remotion_command(str(empty_remotion_dir))

    expected_npx = str(saved_dir / ("npx.cmd" if sys.platform == "win32" else "npx"))
    assert npx_cmd == [expected_npx, "--package=@remotion/cli", "remotion"]
    assert seen_paths and seen_paths[0] is not None and str(saved_dir) in seen_paths[0]


@pytest.mark.skipif(sys.platform == "win32", reason="POSIX PATH separator test uses darwin platform with tmp_path")
def test_tool_runtime_resolver_discovers_version_managers_with_correct_precedence(
    tmp_path, monkeypatch
):
    """Discovery appends Volta, highest nvm semver, fnm, and Windows Scoop/nvm after PATH and OS defaults."""
    fake_home = tmp_path / "home"
    fake_home.mkdir()
    monkeypatch.setenv("HOME", str(fake_home))
    monkeypatch.setenv("USERPROFILE", str(fake_home))
    monkeypatch.delenv("VOLTA_HOME", raising=False)
    monkeypatch.delenv("NVM_SYMLINK", raising=False)
    monkeypatch.delenv("FNM_DIR", raising=False)
    monkeypatch.delenv("LOCALAPPDATA", raising=False)
    monkeypatch.delenv("FFMPEG_PATH", raising=False)
    monkeypatch.delenv("NODE_PATH", raising=False)

    volta_bin = fake_home / ".volta" / "bin"
    volta_bin.mkdir(parents=True)
    node_volta = volta_bin / "node"
    node_volta.write_text("#!/bin/sh\n")
    node_volta.chmod(0o755)

    nvm_v18 = fake_home / ".nvm" / "versions" / "node" / "v18.19.0" / "bin"
    nvm_v20 = fake_home / ".nvm" / "versions" / "node" / "v20.11.0" / "bin"
    nvm_v9 = fake_home / ".nvm" / "versions" / "node" / "v9.9.0" / "bin"
    for d in (nvm_v18, nvm_v20, nvm_v9):
        d.mkdir(parents=True)
    fnm_bin = fake_home / ".fnm" / "current" / "bin"
    fnm_bin.mkdir(parents=True)

    override_dir = tmp_path / "explicit_node"
    override_dir.mkdir()
    override_bin = override_dir / "node"
    override_bin.write_text("#!/bin/sh\n")
    override_bin.chmod(0o755)

    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setenv("PATH", "/custom/user/bin:/usr/bin")

    import core.tool_runtime_resolver as trr

    os_default = tmp_path / "os_default"
    os_default.mkdir()
    monkeypatch.setattr(trr, "_POSIX_DEFAULT_PATHS", (str(os_default),))

    cfg = InMemoryConfigStore({"FFMPEG_PATH": "", "NODE_PATH": ""})
    resolver = ToolRuntimeResolver(config_store=cfg)

    env_posix = resolver.resolve_env(refresh=True)
    parts_posix = env_posix["PATH"].split(":")
    assert str(volta_bin) in parts_posix
    assert str(fnm_bin) in parts_posix
    assert str(nvm_v20) in parts_posix
    assert str(nvm_v18) not in parts_posix
    assert parts_posix.index("/custom/user/bin") < parts_posix.index(str(os_default))
    assert parts_posix.index(str(os_default)) < parts_posix.index(str(volta_bin))
    assert resolver.resolve_binary("node", refresh=True) == str(node_volta)

    # Explicit ConfigStore override still outranks PATH and version managers
    cfg.set("NODE_PATH", str(override_bin))
    assert resolver.resolve_binary("node", refresh=True) == str(override_bin)
    parts_override = resolver.resolve_env(refresh=True)["PATH"].split(":")
    assert parts_override[0] == str(override_dir)

    # Windows version manager discovery (Scoop + NVM_SYMLINK)
    scoop_shims = fake_home / "scoop" / "shims"
    scoop_shims.mkdir(parents=True)
    nvm_symlink = tmp_path / "nvm_symlink"
    nvm_symlink.mkdir()
    monkeypatch.setenv("NVM_SYMLINK", str(nvm_symlink))
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setenv("PATH", "C:\\Windows\\System32")

    cfg_win = InMemoryConfigStore({"FFMPEG_PATH": "", "NODE_PATH": ""})
    resolver_win = ToolRuntimeResolver(config_store=cfg_win)
    parts_win = resolver_win.resolve_env(refresh=True)["PATH"].split(";")
    assert str(nvm_symlink) in parts_win
    assert str(scoop_shims) in parts_win
    assert parts_win.index("C:\\Windows\\System32") < parts_win.index(str(scoop_shims))
