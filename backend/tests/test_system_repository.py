import os
import sys
import tempfile
import shutil
import pytest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

# Add backend directory to sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.config_store import InMemoryConfigStore
from core.system_repository import SystemRepository


@pytest.fixture
def temp_workspace():
    temp_dir = tempfile.mkdtemp()
    cookies_file = os.path.join(temp_dir, "cookies.txt")
    yield temp_dir, cookies_file
    shutil.rmtree(temp_dir, ignore_errors=True)


def test_system_repository_settings(temp_workspace):
    temp_dir, cookies_file = temp_workspace
    config_store = InMemoryConfigStore({
        "GEMINI_API_KEY": "test_key",
        "FFMPEG_PATH": "/usr/local/bin",
        "NODE_PATH": "/usr/bin/node"
    })
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    settings = repo.get_settings()
    assert settings["GEMINI_API_KEY"] == "test_key"
    assert settings["FFMPEG_PATH"] == "/usr/local/bin"
    assert settings["NODE_PATH"] == "/usr/bin/node"

    repo.update_settings(gemini_api_key="updated_key", ffmpeg_path="/opt/ffmpeg", node_path=None)
    updated = repo.get_settings()
    assert updated["GEMINI_API_KEY"] == "updated_key"
    assert updated["FFMPEG_PATH"] == "/opt/ffmpeg"
    assert updated["NODE_PATH"] == "/usr/bin/node"
    assert updated["GEMINI_MODEL"] == "gemini-4-hydrogen"

    repo.update_settings(gemini_model="gemini-3.8-flash")
    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-3.8-flash"


def test_system_repository_gemini_model_normalization_and_validation(temp_workspace):
    _, cookies_file = temp_workspace
    config_store = InMemoryConfigStore({"GEMINI_MODEL": "gemini-2.5-flash"})
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-4-hydrogen"
    assert repo.check_system_health()["gemini_api"]["model"] == "gemini-4-hydrogen"

    repo.update_settings(gemini_model="gemini-3.5-flash-lite")
    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-3.5-flash-lite"
    assert repo.check_system_health()["gemini_api"]["model"] == "gemini-3.5-flash-lite"

    repo.update_settings(gemini_model="gemini-3.6-flash")
    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-3.6-flash"
    assert repo.check_system_health()["gemini_api"]["model"] == "gemini-3.6-flash"

    repo.update_settings(gemini_model="gemini-4-hydrogen")
    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-4-hydrogen"
    assert repo.check_system_health()["gemini_api"]["model"] == "gemini-4-hydrogen"

    for paid_model in ("gemini-4-carbon", "gemini-4-neon"):
        repo.update_settings(gemini_model=paid_model)
        assert repo.get_settings()["GEMINI_MODEL"] == paid_model
        assert repo.check_system_health()["gemini_api"]["model"] == paid_model

    with pytest.raises(ValueError, match="Unsupported Hook Discovery Model"):
        repo.update_settings(gemini_model="gemini-unknown-99")


def test_system_repository_cookies_lifecycle(temp_workspace):
    temp_dir, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    # 1. Initial status: does not exist
    status = repo.get_cookies_status()
    assert status["exists"] is False
    assert status["size_bytes"] == 0
    assert status["last_modified"] is None
    assert status["path"] == cookies_file

    # 2. Save valid Netscape cookie file
    valid_cookie_text = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tsecret_val"
    repo.save_cookies(valid_cookie_text)

    # 3. Status after saving
    status_after = repo.get_cookies_status()
    assert status_after["exists"] is True
    assert status_after["size_bytes"] > 0
    assert status_after["last_modified"] is not None

    with open(cookies_file, "r", encoding="utf-8") as f:
        content = f.read()
        assert valid_cookie_text in content

    # 4. Delete cookies
    deleted = repo.delete_cookies()
    assert deleted is True
    assert os.path.exists(cookies_file) is False

    # 5. Delete again when already deleted
    assert repo.delete_cookies() is False


def test_system_repository_cookies_validation_errors(temp_workspace):
    temp_dir, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    # Empty content
    with pytest.raises(ValueError, match="Cookie content cannot be empty"):
        repo.save_cookies("   ")

    # Invalid header
    with pytest.raises(ValueError, match="Invalid cookie format"):
        repo.save_cookies("invalid cookie text without header")


def test_system_repository_health_check(temp_workspace):
    temp_dir, cookies_file = temp_workspace
    config_store = InMemoryConfigStore({
        "GEMINI_API_KEY": "AIzaSy...",
        "FFMPEG_PATH": "",
        "NODE_PATH": ""
    })
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    # Save cookies to test configured state
    repo.save_cookies("# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\t123")

    health = repo.check_system_health()
    assert health["gemini_api"]["status"] == "Configured"
    assert health["gemini_api"]["has_key"] is True
    assert health["cookies"]["status"] == "Configured"
    assert health["cookies"]["exists"] is True
    assert "ffmpeg" in health
    assert "node" in health
    assert "python_env" in health


def test_system_repository_placeholder_key_handling(temp_workspace):
    temp_dir, cookies_file = temp_workspace

    # 1. Plain template string
    config_store = InMemoryConfigStore({
        "GEMINI_API_KEY": "your_gemini_api_key_here",
        "FFMPEG_PATH": "",
        "NODE_PATH": ""
    })
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)
    assert repo.get_settings()["GEMINI_API_KEY"] == ""
    health = repo.check_system_health()
    assert health["gemini_api"]["status"] == "Not Configured"
    assert health["gemini_api"]["has_key"] is False

    # 2. JSON array with only placeholder
    config_store.set("GEMINI_API_KEY", '[{"title": "Primary", "value": "your_gemini_api_key_here"}]')
    assert repo.get_settings()["GEMINI_API_KEY"] == ""
    health = repo.check_system_health()
    assert health["gemini_api"]["status"] == "Not Configured"
    assert health["gemini_api"]["has_key"] is False

    # 3. JSON array with mixed valid and placeholder
    config_store.set("GEMINI_API_KEY", '[{"title": "Valid", "value": "AIzaSyReal"}, {"title": "Dummy", "value": "your_gemini_api_key_here"}]')
    assert repo.get_settings()["GEMINI_API_KEY"] == '[{"title": "Valid", "value": "AIzaSyReal"}]'
    health = repo.check_system_health()
    assert health["gemini_api"]["status"] == "Configured"
    assert health["gemini_api"]["has_key"] is True

    # 4. Empty string
    config_store.set("GEMINI_API_KEY", "")
    assert repo.get_settings()["GEMINI_API_KEY"] == ""
    health = repo.check_system_health()
    assert health["gemini_api"]["status"] == "Not Configured"
    assert health["gemini_api"]["has_key"] is False


def test_system_repository_validate_gemini_keys_empty(temp_workspace):
    temp_dir, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    res = repo.validate_gemini_keys("")
    assert res["status"] == "invalid"
    assert "No API keys provided" in res["error"]


@patch("google.genai.Client")
def test_system_repository_validate_gemini_keys_success(mock_genai_client, temp_workspace):
    temp_dir, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    mock_instance = MagicMock()
    mock_instance.models.get.return_value = SimpleNamespace(
        name="models/gemini-4-hydrogen",
        supported_actions=["generateContent", "countTokens"],
    )
    mock_genai_client.return_value = mock_instance

    res = repo.validate_gemini_keys("valid_key_123")
    assert res["status"] == "valid"
    assert res["model"] == "gemini-4-hydrogen"
    assert len(res["results"]) == 1
    assert res["results"][0]["key"] == "valid_key_123"
    assert res["results"][0]["status"] == "valid"
    mock_instance.models.get.assert_called_once_with(model="gemini-4-hydrogen")
    mock_instance.models.generate_content.assert_not_called()


@patch("google.genai.Client")
def test_system_repository_validate_gemini_keys_uses_configured_or_override_model(
    mock_genai_client, temp_workspace
):
    _, cookies_file = temp_workspace
    config_store = InMemoryConfigStore({"GEMINI_MODEL": "gemini-3.8-flash"})
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    mock_instance = MagicMock()
    mock_instance.models.get.return_value = SimpleNamespace(
        name="models/test",
        supported_actions=["generateContent"],
    )
    mock_genai_client.return_value = mock_instance

    res_configured = repo.validate_gemini_keys("valid_key_123")
    assert res_configured["status"] == "valid"
    assert res_configured["model"] == "gemini-3.8-flash"
    assert mock_instance.models.get.call_args.kwargs["model"] == "gemini-3.8-flash"

    res_override = repo.validate_gemini_keys("valid_key_123", model_name="gemini-3.6-flash")
    assert res_override["model"] == "gemini-3.6-flash"
    assert mock_instance.models.get.call_args.kwargs["model"] == "gemini-3.6-flash"

    for model_id in ("gemini-4-hydrogen", "gemini-4-carbon", "gemini-4-neon"):
        res_override = repo.validate_gemini_keys("valid_key_123", model_name=model_id)
        assert res_override["model"] == model_id
        assert mock_instance.models.get.call_args.kwargs["model"] == model_id
    mock_instance.models.generate_content.assert_not_called()

    with pytest.raises(ValueError, match="Unsupported Hook Discovery Model"):
        repo.validate_gemini_keys("valid_key_123", model_name="gpt-4o")


@patch("google.genai.Client")
def test_system_repository_validate_gemini_keys_quota_error(mock_genai_client, temp_workspace):
    temp_dir, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    mock_instance = MagicMock()
    mock_instance.models.get.side_effect = Exception("429 RESOURCE_EXHAUSTED Quota exceeded")
    mock_genai_client.return_value = mock_instance

    res = repo.validate_gemini_keys("quota_exceeded_key")
    assert res["status"] == "invalid"
    assert len(res["results"]) == 1
    assert res["results"][0]["status"] == "invalid"
    assert "Quota exceeded" in res["results"][0]["error"]
    assert "429 RESOURCE_EXHAUSTED" in res["results"][0]["raw_error"]


@patch("google.genai.Client")
def test_system_repository_validate_gemini_keys_503_unavailable(mock_genai_client, temp_workspace):
    _, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    mock_instance = MagicMock()
    mock_instance.models.get.side_effect = Exception(
        "503 UNAVAILABLE. This model is currently experiencing high demand."
    )
    mock_genai_client.return_value = mock_instance

    res = repo.validate_gemini_keys("healthy_key_123")
    assert res["status"] == "unavailable"
    assert len(res["results"]) == 1
    assert res["results"][0]["status"] == "unavailable"
    assert "high demand" in res["results"][0]["error"].lower()
    assert res["results"][0]["error_detail"]["origin"] == "provider"
    assert res["results"][0]["error_detail"]["code"] == "high_demand"


@patch("google.genai.Client")
def test_system_repository_validate_gemini_keys_non_ascii_and_whitespace(
    mock_genai_client, temp_workspace
):
    """Non-ASCII or whitespace keys fail locally as config/auth_error without calling genai.Client."""
    import json

    _, cookies_file = temp_workspace
    repo = SystemRepository(
        config_store=InMemoryConfigStore(), cookies_path=cookies_file
    )

    mock_instance = MagicMock()
    mock_instance.models.get.return_value = SimpleNamespace(
        name="models/gemini-4-hydrogen",
        supported_actions=["generateContent"],
    )
    mock_genai_client.return_value = mock_instance

    bad_key = "AQ.Ab8RN" + ("x" * 45) + "\u00e5\u222b"
    good_key = "AIzaSyValidFallbackKey12345"
    payload = json.dumps(
        [
            {"title": "Primary", "value": bad_key},
            {"title": "Fallback", "value": good_key},
        ]
    )

    res = repo.validate_gemini_keys(payload)
    assert res["status"] == "invalid"
    assert len(res["results"]) == 2

    first = res["results"][0]
    assert first["status"] == "invalid"
    assert first["error_detail"]["origin"] == "config"
    assert first["error_detail"]["code"] == "auth_error"
    assert first["error_detail"]["retryable"] is False
    assert "unsupported characters" in first["error"].lower()
    assert "U+00E5" in first["raw_error"]
    assert "AQ.Ab8RN" not in first["raw_error"]

    second = res["results"][1]
    assert second["status"] == "valid"

    mock_genai_client.assert_called_once_with(api_key=good_key)
    mock_instance.models.generate_content.assert_not_called()

    mock_genai_client.reset_mock()
    res_ws = repo.validate_gemini_keys("AIzaSy123\n456")
    assert res_ws["status"] == "invalid"
    assert res_ws["results"][0]["error_detail"]["code"] == "auth_error"
    mock_genai_client.assert_not_called()


@patch("google.genai.Client")
def test_system_repository_validate_gemini_keys_passes_when_supported_actions_omitted_or_empty(
    mock_genai_client, temp_workspace
):
    _, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    mock_instance = MagicMock()
    mock_genai_client.return_value = mock_instance

    mock_instance.models.get.return_value = SimpleNamespace(
        name="models/gemini-4-hydrogen",
        supported_actions=None,
    )
    res_none = repo.validate_gemini_keys("valid_key_none")
    assert res_none["status"] == "valid"

    mock_instance.models.get.return_value = SimpleNamespace(
        name="models/gemini-4-hydrogen",
        supported_actions=[],
    )
    res_empty = repo.validate_gemini_keys("valid_key_empty")
    assert res_empty["status"] == "valid"


@patch("google.genai.Client")
def test_system_repository_validate_gemini_keys_rejects_model_without_generate_content(
    mock_genai_client, temp_workspace
):
    _, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    mock_instance = MagicMock()
    mock_instance.models.get.return_value = SimpleNamespace(
        name="models/gemini-4-hydrogen",
        supported_actions=["embedContent"],
    )
    mock_genai_client.return_value = mock_instance

    res = repo.validate_gemini_keys("valid_key_no_gen")
    assert res["status"] == "invalid"
    assert res["results"][0]["status"] == "invalid"
    assert res["results"][0]["error_detail"]["origin"] == "provider"
    assert res["results"][0]["error_detail"]["code"] == "model_unavailable"
    assert "generateContent" in res["results"][0]["error"]
    assert "generateContent" in res["results"][0]["raw_error"]


@patch("google.genai.Client")
def test_system_repository_validate_gemini_keys_rejects_empty_model_metadata(
    mock_genai_client, temp_workspace
):
    _, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    mock_instance = MagicMock()
    mock_instance.models.get.return_value = None
    mock_genai_client.return_value = mock_instance

    res = repo.validate_gemini_keys("valid_key_none_metadata")
    assert res["status"] == "invalid"
    assert res["results"][0]["status"] == "invalid"
    assert res["results"][0]["error_detail"]["origin"] == "provider"
    assert res["results"][0]["error_detail"]["code"] == "model_unavailable"


@patch("google.genai.Client")
def test_system_repository_validate_gemini_keys_classifies_404_and_403_errors(
    mock_genai_client, temp_workspace
):
    _, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    mock_instance = MagicMock()
    mock_genai_client.return_value = mock_instance

    mock_instance.models.get.side_effect = Exception("404 NOT_FOUND Model not found")
    res_404 = repo.validate_gemini_keys("key_404")
    assert res_404["status"] == "invalid"
    assert res_404["results"][0]["error_detail"]["origin"] == "provider"
    assert res_404["results"][0]["error_detail"]["code"] == "model_unavailable"

    mock_instance.models.get.side_effect = Exception("403 PERMISSION_DENIED API key expired")
    res_403 = repo.validate_gemini_keys("key_403")
    assert res_403["status"] == "invalid"
    assert res_403["results"][0]["error_detail"]["origin"] == "config"
    assert res_403["results"][0]["error_detail"]["code"] == "auth_error"


@patch("google.genai.Client")
def test_system_repository_validate_gemini_keys_clears_permanent_auth_but_preserves_quota_cooldown(
    mock_genai_client, temp_workspace
):
    from core.genai_client import GeminiGenAIClient

    _, cookies_file = temp_workspace
    repo = SystemRepository(config_store=InMemoryConfigStore(), cookies_path=cookies_file)

    valid_metadata = SimpleNamespace(
        name="models/gemini-4-hydrogen",
        supported_actions=["generateContent"],
    )
    perm_runtime = MagicMock()
    perm_runtime.models.get.return_value = valid_metadata
    quota_runtime = MagicMock()
    quota_runtime.models.get.return_value = valid_metadata
    backup_runtime = MagicMock()
    backup_runtime.models.get.return_value = valid_metadata
    backup_runtime.models.generate_content.return_value = MagicMock(text='{"status": "backup_ok"}')

    def client_side_effect(api_key=None):
        if api_key == "repo_perm_key":
            return perm_runtime
        if api_key == "repo_quota_key":
            return quota_runtime
        if api_key == "repo_backup_key":
            return backup_runtime
        raise AssertionError(f"Unexpected key: {api_key}")

    mock_genai_client.side_effect = client_side_effect

    try:
        # 1. Permanent auth degradation is cleared by a passing models.get check
        perm_runtime.models.generate_content.side_effect = Exception("400 API_KEY_INVALID")
        perm_client = GeminiGenAIClient(api_key="repo_perm_key, repo_backup_key")
        assert perm_client.generate_json("p1", "gemini-4-hydrogen") == '{"status": "backup_ok"}'

        val_perm = repo.validate_gemini_keys("repo_perm_key")
        assert val_perm["status"] == "valid"

        perm_runtime.models.generate_content.side_effect = None
        perm_runtime.models.generate_content.return_value = MagicMock(text='{"status": "perm_restored"}')
        backup_runtime.models.generate_content.reset_mock()
        assert perm_client.generate_json("p2", "gemini-4-hydrogen") == '{"status": "perm_restored"}'
        backup_runtime.models.generate_content.assert_not_called()

        # 2. Temporary 429 quota cooldown is preserved after a passing models.get check
        quota_runtime.models.generate_content.side_effect = Exception(
            "429 RESOURCE_EXHAUSTED Quota exceeded"
        )
        quota_client = GeminiGenAIClient(api_key="repo_quota_key, repo_backup_key")
        assert quota_client.generate_json("q1", "gemini-4-hydrogen") == '{"status": "backup_ok"}'

        val_quota = repo.validate_gemini_keys("repo_quota_key")
        assert val_quota["status"] == "valid"

        quota_runtime.models.generate_content.reset_mock()
        quota_runtime.models.generate_content.side_effect = None
        quota_runtime.models.generate_content.return_value = MagicMock(text='{"status": "should_wait"}')
        assert quota_client.generate_json("q2", "gemini-4-hydrogen") == '{"status": "backup_ok"}'
        quota_runtime.models.generate_content.assert_not_called()
    finally:
        GeminiGenAIClient.clear_degradation("repo_perm_key")
        GeminiGenAIClient.clear_degradation("repo_quota_key")
        GeminiGenAIClient.clear_degradation("repo_backup_key")


def test_system_repository_validate_binary_path(temp_workspace):
    temp_dir, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    # 1. Invalid tool name
    invalid_tool = repo.validate_binary_path("unknown_tool", "/bin")
    assert invalid_tool["valid"] is False
    assert "Unsupported tool" in invalid_tool["message"]

    # 2. Empty path (system fallback check)
    with patch("shutil.which", return_value="/usr/bin/ffmpeg"):
        empty_res = repo.validate_binary_path("ffmpeg", "")
        assert empty_res["valid"] is True
        assert empty_res["detected_path"] == "/usr/bin/ffmpeg"
        assert empty_res["is_system_default"] is True

    with patch("shutil.which", return_value=None):
        empty_none = repo.validate_binary_path("ffmpeg", "")
        assert empty_none["valid"] is False
        assert empty_none["is_system_default"] is True

        empty_node_none = repo.validate_binary_path("node", "")
        assert empty_node_none["valid"] is False
        assert empty_node_none["is_system_default"] is True
        assert "no node executable found" in empty_node_none["message"].lower()

    # 3. Valid directory containing binary
    fake_bin_dir = os.path.join(temp_dir, "bin")
    os.makedirs(fake_bin_dir, exist_ok=True)
    fake_ffmpeg = os.path.join(fake_bin_dir, "ffmpeg")
    with open(fake_ffmpeg, "w") as f:
        f.write("#!/bin/sh\necho ffmpeg")

    dir_res = repo.validate_binary_path("ffmpeg", fake_bin_dir)
    assert dir_res["valid"] is True
    assert dir_res["detected_path"] == fake_ffmpeg
    assert dir_res["is_system_default"] is False

    # 4. Valid direct binary file
    file_res = repo.validate_binary_path("ffmpeg", fake_ffmpeg)
    assert file_res["valid"] is True
    assert file_res["detected_path"] == fake_ffmpeg

    # 5. File exists but name does not match tool
    wrong_file = os.path.join(fake_bin_dir, "other_tool")
    with open(wrong_file, "w") as f:
        f.write("echo other")
    wrong_res = repo.validate_binary_path("ffmpeg", wrong_file)
    assert wrong_res["valid"] is False
    assert "does not match expected 'ffmpeg' binary" in wrong_res["message"]

    # 6. Non-existent path
    non_existent = repo.validate_binary_path("ffmpeg", "/path/that/does/not/exist/at/all")
    assert non_existent["valid"] is False
    assert "does not exist" in non_existent["message"]

    # 7. Directory exists but does not contain the binary
    empty_dir = os.path.join(temp_dir, "empty_dir")
    os.makedirs(empty_dir, exist_ok=True)
    no_bin_res = repo.validate_binary_path("node", empty_dir)
    assert no_bin_res["valid"] is False
    assert "no 'node' or 'node.exe' executable was found" in no_bin_res["message"]


def test_system_repository_detect_hardware_profile_real(temp_workspace):
    """Test detect_hardware_profile on real host system."""
    temp_dir, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    profile = repo.detect_hardware_profile()
    assert "cpu" in profile
    assert "memory" in profile
    assert "gpu" in profile
    assert "recommended_model" in profile
    assert profile["recommended_model"] in ["tiny", "base", "small", "medium", "large-v3"]
    assert "recommendation_reason" in profile
    assert "top_intents" in profile
    assert "fastest" in profile["top_intents"]
    assert "balanced" in profile["top_intents"]
    assert "accurate" in profile["top_intents"]
    assert "model_estimates" in profile
    assert "model_capacities" in profile
    for m in ["tiny", "base", "small", "medium", "large-v3"]:
        assert m in profile["model_capacities"]
        assert profile["model_capacities"][m]["status"] in ["optimal", "supported", "heavy"]
        assert m in profile["model_estimates"]
        assert "estimated_seconds" in profile["model_estimates"][m]
        assert "display_text" in profile["model_estimates"][m]


def test_system_repository_detect_hardware_profile_apple_silicon():
    """Test recommendation heuristics for Apple Silicon 16GB."""
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store)

    def mock_subprocess_run(cmd, **kwargs):
        res = MagicMock()
        res.returncode = 0
        if "machdep.cpu.brand_string" in cmd:
            res.stdout = "Apple M2\n"
        elif "hw.memsize" in cmd:
            res.stdout = "17179869184\n"
        else:
            res.stdout = ""
        return res

    with patch("platform.system", return_value="Darwin"), \
         patch("platform.machine", return_value="arm64"), \
         patch("platform.processor", return_value="Apple M2"), \
         patch("os.cpu_count", return_value=8), \
         patch("subprocess.run", side_effect=mock_subprocess_run):

        profile = repo.detect_hardware_profile()
        assert profile["gpu"]["type"] == "apple_silicon"
        assert profile["memory"]["total_gb"] == 16.0
        assert profile["recommended_model"] == "small"
        assert profile["model_capacities"]["small"]["status"] == "optimal"


def test_system_repository_detect_hardware_profile_low_spec_cpu():
    """Test recommendation heuristics for low-spec machine (< 8GB RAM)."""
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store)

    with patch("platform.system", return_value="Linux"), \
         patch("platform.machine", return_value="x86_64"), \
         patch("os.cpu_count", return_value=2), \
         patch("shutil.which", return_value=None), \
         patch.object(os, "sysconf", side_effect=[4096, 1048576]): # 4GB RAM
        
        profile = repo.detect_hardware_profile()
        assert profile["gpu"]["type"] == "cpu"
        assert profile["recommended_model"] == "tiny"
        assert profile["model_capacities"]["medium"]["status"] == "heavy"
        assert profile["model_capacities"]["large-v3"]["status"] == "heavy"


def test_system_repository_detect_hardware_profile_nvidia_gpu():
    """Test recommendation heuristics for NVIDIA GPU with 6GB VRAM."""
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store)

    def mock_subprocess_run(cmd, **kwargs):
        res = MagicMock()
        res.returncode = 0
        if any("nvidia-smi" in str(c) for c in cmd):
            res.stdout = "NVIDIA GeForce RTX 3060, 6144\n"
        else:
            res.stdout = ""
        return res

    with patch("platform.system", return_value="Linux"), \
         patch("platform.machine", return_value="x86_64"), \
         patch("os.cpu_count", return_value=12), \
         patch.object(os, "sysconf", side_effect=[4096, 4194304]), \
         patch("shutil.which", return_value="/usr/bin/nvidia-smi"), \
         patch("subprocess.run", side_effect=mock_subprocess_run):

        profile = repo.detect_hardware_profile()
        assert profile["gpu"]["type"] == "cuda"
        assert profile["gpu"]["name"] == "NVIDIA GeForce RTX 3060"
        assert profile["gpu"]["vram_gb"] == 6.0
        assert profile["recommended_model"] == "medium"
        assert profile["model_capacities"]["medium"]["status"] == "optimal"


def test_system_repository_detect_hardware_profile_custom_profiler_injection():
    """Verify SystemRepository delegates cleanly to an injected HardwareProfiler instance."""
    from core.hardware_profiler import HardwareProfiler, FakeHardwareMetricsSource

    fake_source = FakeHardwareMetricsSource(
        cpu_brand="Injected CPU",
        cpu_arch="arm64",
        cpu_cores=10,
        system_os="Darwin",
        total_ram_gb=32.0,
        gpu_type="apple_silicon",
        gpu_name="Injected Apple M3 (Unified Memory)",
        gpu_vram_gb=32.0,
    )
    custom_profiler = HardwareProfiler(metrics_source=fake_source)
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, hardware_profiler=custom_profiler)

    profile = repo.detect_hardware_profile()
    assert profile["cpu"]["brand"] == "Injected CPU"
    assert profile["memory"]["total_gb"] == 32.0
    assert profile["recommended_model"] == "large-v3"


def test_system_repository_detect_hardware_profile_refreshes_cache_on_rescan():
    """Verify detect_hardware_profile re-probes live telemetry (refresh=True) so Re-scan updates shared cache."""
    from core.hardware_profiler import HardwareMetricsSource, HardwareProfiler, HostHardwareMetrics, CPUMetrics, GPUMetrics

    class MutableMetricsSource(HardwareMetricsSource):
        def __init__(self):
            self.calls = 0
            self.total_ram_gb = 16.0

        def probe_metrics(self) -> HostHardwareMetrics:
            self.calls += 1
            return HostHardwareMetrics(
                cpu=CPUMetrics(brand="Mutable CPU", arch="arm64", cores=8, system_os="Darwin"),
                total_ram_gb=self.total_ram_gb,
                gpu=GPUMetrics(type="apple_silicon", name="Apple Silicon", vram_gb=self.total_ram_gb),
            )

    source = MutableMetricsSource()
    profiler = HardwareProfiler(metrics_source=source)
    repo = SystemRepository(config_store=InMemoryConfigStore(), hardware_profiler=profiler)

    first = repo.detect_hardware_profile()
    assert first["memory"]["total_gb"] == 16.0
    assert source.calls == 1

    source.total_ram_gb = 32.0
    second = repo.detect_hardware_profile()
    assert second["memory"]["total_gb"] == 32.0
    assert source.calls == 2
    assert profiler.get_metrics().total_ram_gb == 32.0


def test_reveal_in_file_manager_existing_file_macos(temp_workspace):
    """Verify revealing an existing file on macOS runs 'open -R <file>'."""
    temp_dir, cookies_file = temp_workspace
    repo = SystemRepository(config_store=InMemoryConfigStore(), cookies_path=cookies_file)

    output_dir = os.path.join(temp_dir, "output")
    os.makedirs(output_dir, exist_ok=True)
    video_file = os.path.join(output_dir, "test_clip.mp4")
    with open(video_file, "w") as f:
        f.write("dummy")

    with patch("sys.platform", "darwin"), patch("subprocess.run") as mock_run:
        mock_run.return_value = MagicMock(returncode=0)
        result = repo.reveal_in_file_manager(video_file, base_dir=output_dir)

        assert result["status"] == "ok"
        assert result["revealed_target"] == os.path.abspath(video_file)
        mock_run.assert_called_once_with(["open", "-R", os.path.abspath(video_file)], check=True)


def test_reveal_in_file_manager_existing_file_windows(temp_workspace):
    """Verify revealing an existing file on Windows runs 'explorer /select,<file>'."""
    temp_dir, cookies_file = temp_workspace
    repo = SystemRepository(config_store=InMemoryConfigStore(), cookies_path=cookies_file)

    output_dir = os.path.join(temp_dir, "output")
    os.makedirs(output_dir, exist_ok=True)
    video_file = os.path.join(output_dir, "test_clip.mp4")
    with open(video_file, "w") as f:
        f.write("dummy")

    with patch("sys.platform", "win32"), patch("subprocess.run") as mock_run:
        mock_run.return_value = MagicMock(returncode=0)
        result = repo.reveal_in_file_manager("test_clip.mp4", base_dir=output_dir)

        assert result["status"] == "ok"
        expected_path = os.path.normpath(os.path.abspath(video_file))
        mock_run.assert_called_once_with(["explorer", f"/select,{expected_path}"], check=True)


def test_reveal_in_file_manager_missing_file_fallback(temp_workspace):
    """Verify missing file falls back to opening parent directory."""
    temp_dir, cookies_file = temp_workspace
    repo = SystemRepository(config_store=InMemoryConfigStore(), cookies_path=cookies_file)

    output_dir = os.path.join(temp_dir, "output")
    os.makedirs(output_dir, exist_ok=True)

    with patch("sys.platform", "darwin"), patch("subprocess.run") as mock_run:
        mock_run.return_value = MagicMock(returncode=0)
        result = repo.reveal_in_file_manager("missing.mp4", base_dir=output_dir)

        assert result["status"] == "ok"
        assert result["fallback_directory"] is True
        mock_run.assert_called_once_with(["open", os.path.abspath(output_dir)], check=True)


def test_reveal_in_file_manager_traversal_prevention(temp_workspace):
    """Verify directory traversal is prevented via os.path.commonpath and basename extraction."""
    temp_dir, cookies_file = temp_workspace
    repo = SystemRepository(config_store=InMemoryConfigStore(), cookies_path=cookies_file)

    output_dir = os.path.join(temp_dir, "output")
    os.makedirs(output_dir, exist_ok=True)

    with patch("sys.platform", "darwin"), patch("subprocess.run") as mock_run:
        mock_run.return_value = MagicMock(returncode=0)
        # Attempt traversal outside output_dir
        result = repo.reveal_in_file_manager("../../etc/passwd", base_dir=output_dir)
        # Basename is extracted ('passwd'), resolved strictly inside output_dir
        assert result["status"] == "ok"
        # Since 'passwd' doesn't exist in output_dir, it falls back to output_dir
        mock_run.assert_called_once_with(["open", os.path.abspath(output_dir)], check=True)


def test_reveal_in_file_manager_error_handling(temp_workspace):
    """Verify subprocess error returns status error without crashing."""
    temp_dir, cookies_file = temp_workspace
    repo = SystemRepository(config_store=InMemoryConfigStore(), cookies_path=cookies_file)

    output_dir = os.path.join(temp_dir, "output")
    os.makedirs(output_dir, exist_ok=True)

    with patch("sys.platform", "darwin"), patch("subprocess.run", side_effect=FileNotFoundError("open not found")):
        result = repo.reveal_in_file_manager("test.mp4", base_dir=output_dir)
        assert result["status"] == "error"
        assert "open not found" in result["message"]


def test_api_open_folder_endpoint(temp_workspace):
    """Verify POST /api/open-folder endpoint delegates to system_repository and returns 200."""
    from fastapi.testclient import TestClient
    import main

    temp_dir, _ = temp_workspace
    output_dir = os.path.join(temp_dir, "output")
    os.makedirs(output_dir, exist_ok=True)
    video_file = os.path.join(output_dir, "my_clip.mp4")
    with open(video_file, "w") as f:
        f.write("content")

    with patch.object(main.render_engine, "output_dir", output_dir), \
         patch("sys.platform", "darwin"), \
         patch("subprocess.run") as mock_run:
        mock_run.return_value = MagicMock(returncode=0)
        client = TestClient(main.app)
        res = client.post("/api/open-folder", json={"output_url": "/static/output/my_clip.mp4"})
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "ok"
        mock_run.assert_called_once_with(["open", "-R", os.path.abspath(video_file)], check=True)


def test_api_system_settings_and_validate_key_reject_invalid_model(temp_workspace):
    """Verify PUT /api/system-settings and POST /api/validate-gemini-key return 400 on unknown GEMINI_MODEL."""
    from fastapi.testclient import TestClient
    import main

    store = InMemoryConfigStore()
    test_repo = SystemRepository(config_store=store, cookies_path=temp_workspace[1])

    with patch.object(main, "system_repository", test_repo):
        client = TestClient(main.app)

        ok_res = client.put("/api/system-settings", json={"GEMINI_MODEL": "gemini-3.6-flash"})
        assert ok_res.status_code == 200
        assert client.get("/api/system-settings").json()["settings"]["GEMINI_MODEL"] == "gemini-3.6-flash"

        bad_put = client.put("/api/system-settings", json={"GEMINI_MODEL": "invalid-model"})
        assert bad_put.status_code == 400
        assert "Unsupported Hook Discovery Model" in bad_put.json()["detail"]

        bad_validate = client.post(
            "/api/validate-gemini-key",
            json={"api_key": "fake", "model_name": "invalid-model"},
        )
        assert bad_validate.status_code == 400
        assert "Unsupported Hook Discovery Model" in bad_validate.json()["detail"]


def test_system_repository_whisper_model_normalization_and_validation(temp_workspace):
    """Verify WHISPER_MODEL normalization, default behavior, validation, and health payload."""
    _, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    assert repo.get_settings()["WHISPER_MODEL"] == ""
    assert repo.get_whisper_model() == "base"
    assert repo.check_system_health()["whisper"] == {
        "status": "Default",
        "model": "base",
        "configured": False,
    }

    invalid_repo = SystemRepository(
        config_store=InMemoryConfigStore({"WHISPER_MODEL": "broken-model"}),
        cookies_path=cookies_file,
    )
    assert invalid_repo.get_settings()["WHISPER_MODEL"] == ""
    assert invalid_repo.get_whisper_model() == "base"
    assert invalid_repo.check_system_health()["whisper"]["configured"] is False

    repo.update_settings(whisper_model=" Medium ")
    assert repo.get_settings()["WHISPER_MODEL"] == "medium"
    assert repo.get_whisper_model() == "medium"
    assert repo.check_system_health()["whisper"] == {
        "status": "Configured",
        "model": "medium",
        "configured": True,
    }

    repo.update_settings(whisper_model="large-v3")
    assert repo.get_settings()["WHISPER_MODEL"] == "large-v3"
    assert repo.get_whisper_model() == "large-v3"

    repo.update_settings(whisper_model="")
    assert repo.get_settings()["WHISPER_MODEL"] == "base"
    assert repo.get_whisper_model() == "base"
    assert repo.check_system_health()["whisper"]["configured"] is True

    with pytest.raises(ValueError, match="Unsupported Whisper model"):
        repo.update_settings(whisper_model="whisper-unknown")


def test_api_system_settings_and_health_persist_whisper_model(temp_workspace):
    """Verify GET/PUT /api/system-settings and GET /api/system-health persist and validate WHISPER_MODEL."""
    from fastapi.testclient import TestClient
    import main

    store = InMemoryConfigStore()
    test_repo = SystemRepository(config_store=store, cookies_path=temp_workspace[1])

    with patch.object(main, "system_repository", test_repo):
        client = TestClient(main.app)

        ok_res = client.put("/api/system-settings", json={"WHISPER_MODEL": "medium"})
        assert ok_res.status_code == 200
        assert client.get("/api/system-settings").json()["settings"]["WHISPER_MODEL"] == "medium"
        assert client.get("/api/system-health").json()["whisper"] == {
            "status": "Configured",
            "model": "medium",
            "configured": True,
        }

        bad_put = client.put("/api/system-settings", json={"WHISPER_MODEL": "invalid-whisper"})
        assert bad_put.status_code == 400
        assert "Unsupported Whisper model" in bad_put.json()["detail"]


def test_api_extract_and_load_ready_clip_default_to_configured_whisper_model(temp_workspace):
    """Verify /api/extract-clip and /api/load-ready-clip default to configured WHISPER_MODEL when omitted."""
    from fastapi.testclient import TestClient
    import main

    store = InMemoryConfigStore({"WHISPER_MODEL": "small"})
    test_repo = SystemRepository(config_store=store, cookies_path=temp_workspace[1])

    with patch.object(main, "system_repository", test_repo), \
         patch.object(main.jobs, "get_job", return_value={"id": "job-1"}), \
         patch.object(main.workflow_coordinator, "provision_clip", return_value={"status": "queued"}) as mock_provision, \
         patch.object(
             main.workflow_coordinator,
             "load_ready_clip",
             return_value={
                 "job_id": "job-2",
                 "status": "ready",
                 "job": {"clip": {}, "hooks": [], "fps": 30.0},
                 "saved_hooks": [],
                 "session": {},
             },
         ) as mock_load_ready:
        client = TestClient(main.app)

        res_default_extract = client.post(
            "/api/extract-clip",
            json={"job_id": "job-1", "start_time": 0.0, "end_time": 15.0},
        )
        assert res_default_extract.status_code == 200
        assert mock_provision.call_args.kwargs["whisper_model"] == "small"

        res_explicit_extract = client.post(
            "/api/extract-clip",
            json={"job_id": "job-1", "start_time": 0.0, "end_time": 15.0, "whisper_model": "tiny"},
        )
        assert res_explicit_extract.status_code == 200
        assert mock_provision.call_args.kwargs["whisper_model"] == "tiny"

        res_default_load = client.post(
            "/api/load-ready-clip",
            json={"folder_name": "folder-a", "clip_id": "clip-1"},
        )
        assert res_default_load.status_code == 200
        assert mock_load_ready.call_args.kwargs["whisper_model"] == "small"

        res_explicit_load = client.post(
            "/api/load-ready-clip",
            json={"folder_name": "folder-a", "clip_id": "clip-1", "whisper_model": "medium"},
        )
        assert res_explicit_load.status_code == 200
        assert mock_load_ready.call_args.kwargs["whisper_model"] == "medium"




