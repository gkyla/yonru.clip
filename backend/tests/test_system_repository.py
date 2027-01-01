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
    assert updated["GEMINI_MODEL"] == "gemini-helium"

    repo.update_settings(gemini_model="gemini-3.8-flash")
    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-3.8-flash"


def test_system_repository_gemini_model_normalization_and_validation(temp_workspace):
    _, cookies_file = temp_workspace
    config_store = InMemoryConfigStore({"GEMINI_MODEL": "gemini-2.5-flash"})
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-helium"
    assert repo.check_system_health()["gemini_api"]["model"] == "gemini-helium"

    repo.update_settings(gemini_model="gemini-3.5-flash-lite")
    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-3.5-flash-lite"
    assert repo.check_system_health()["gemini_api"]["model"] == "gemini-3.5-flash-lite"

    repo.update_settings(gemini_model="gemini-3.6-flash")
    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-3.6-flash"
    assert repo.check_system_health()["gemini_api"]["model"] == "gemini-3.6-flash"

    repo.update_settings(gemini_model="gemini-helium")
    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-helium"
    assert repo.check_system_health()["gemini_api"]["model"] == "gemini-helium"

    repo.update_settings(gemini_model="gemini-4-hydrogen")
    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-4-hydrogen"
    assert repo.check_system_health()["gemini_api"]["model"] == "gemini-4-hydrogen"

    for paid_model in ("gemini-4-carbon", "gemini-4-neon"):
        repo.update_settings(gemini_model=paid_model)
        assert repo.get_settings()["GEMINI_MODEL"] == paid_model
        assert repo.check_system_health()["gemini_api"]["model"] == paid_model

    with pytest.raises(ValueError, match="Unsupported Hook Discovery Model"):
        repo.update_settings(gemini_model="gemini-unknown-99")


def test_system_repository_thinking_level_persistence_reset_and_atomic_validation(temp_workspace):
    """Thinking level defaults to auto, normalizes unsupported values, resets on model switch, and validates atomically."""
    _, cookies_file = temp_workspace
    config_store = InMemoryConfigStore({
        "GEMINI_MODEL": "gemini-4-hydrogen",
        "GEMINI_THINKING_LEVEL": "minimal",
    })
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    assert repo.get_settings()["GEMINI_THINKING_LEVEL"] == "auto"
    assert repo.check_system_health()["gemini_api"]["thinking_level"] == "auto"

    repo.update_settings(gemini_thinking_level="high")
    assert repo.get_settings()["GEMINI_THINKING_LEVEL"] == "high"
    assert repo.check_system_health()["gemini_api"]["thinking_level"] == "high"

    with pytest.raises(ValueError, match="Unsupported Thinking Level"):
        repo.update_settings(gemini_thinking_level="ultra")
    assert repo.get_settings()["GEMINI_THINKING_LEVEL"] == "high"

    with pytest.raises(ValueError, match="not supported"):
        repo.update_settings(gemini_thinking_level="minimal")
    assert repo.get_settings()["GEMINI_THINKING_LEVEL"] == "high"

    # Switching to a model that supports minimal allows setting minimal
    repo.update_settings(gemini_model="gemini-3.6-flash", gemini_thinking_level="minimal")
    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-3.6-flash"
    assert repo.get_settings()["GEMINI_THINKING_LEVEL"] == "minimal"

    # Switching to a model that still supports low keeps low (even if quoted in storage)
    config_store.set("GEMINI_THINKING_LEVEL", '"low"')
    repo.update_settings(gemini_model="gemini-4-hydrogen")
    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-4-hydrogen"
    assert repo.get_settings()["GEMINI_THINKING_LEVEL"] == "low"
    assert config_store.get("GEMINI_THINKING_LEVEL") == '"low"'

    # Switching from minimal (3.6 Flash) to 4 Hydrogen resets stored level to auto
    repo.update_settings(gemini_model="gemini-3.6-flash", gemini_thinking_level="minimal")
    repo.update_settings(gemini_model="gemini-4-hydrogen")
    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-4-hydrogen"
    assert repo.get_settings()["GEMINI_THINKING_LEVEL"] == "auto"
    assert config_store.get("GEMINI_THINKING_LEVEL") == "auto"

    # Simultaneous incompatible update fails atomically without saving GEMINI_MODEL
    repo.update_settings(gemini_model="gemini-3.6-flash", gemini_thinking_level="low")
    with pytest.raises(ValueError, match="not supported"):
        repo.update_settings(gemini_model="gemini-4-hydrogen", gemini_thinking_level="minimal")
    assert repo.get_settings()["GEMINI_MODEL"] == "gemini-3.6-flash"
    assert repo.get_settings()["GEMINI_THINKING_LEVEL"] == "low"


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
        name="models/gemini-helium",
        supported_actions=["generateContent", "countTokens"],
    )
    mock_genai_client.return_value = mock_instance

    res = repo.validate_gemini_keys("valid_key_123")
    assert res["status"] == "valid"
    assert res["model"] == "gemini-helium"
    assert len(res["results"]) == 1
    assert res["results"][0]["key"] == "valid_key_123"
    assert res["results"][0]["status"] == "valid"
    mock_instance.models.get.assert_called_once_with(model="gemini-helium")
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
    backup_runtime.models.generate_content_stream.return_value = [MagicMock(text='{"status": "backup_ok"}')]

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
        perm_runtime.models.generate_content_stream.side_effect = Exception("400 API_KEY_INVALID")
        perm_client = GeminiGenAIClient(api_key="repo_perm_key, repo_backup_key")
        assert perm_client.generate_json("p1", "gemini-4-hydrogen") == '{"status": "backup_ok"}'

        val_perm = repo.validate_gemini_keys("repo_perm_key")
        assert val_perm["status"] == "valid"

        perm_runtime.models.generate_content_stream.side_effect = None
        perm_runtime.models.generate_content_stream.return_value = [MagicMock(text='{"status": "perm_restored"}')]
        backup_runtime.models.generate_content_stream.reset_mock()
        assert perm_client.generate_json("p2", "gemini-4-hydrogen") == '{"status": "perm_restored"}'
        backup_runtime.models.generate_content_stream.assert_not_called()

        # 2. Temporary 429 quota cooldown is preserved after a passing models.get check
        quota_runtime.models.generate_content_stream.side_effect = Exception(
            "429 RESOURCE_EXHAUSTED Quota exceeded"
        )
        quota_client = GeminiGenAIClient(api_key="repo_quota_key, repo_backup_key")
        assert quota_client.generate_json("q1", "gemini-4-hydrogen") == '{"status": "backup_ok"}'

        val_quota = repo.validate_gemini_keys("repo_quota_key")
        assert val_quota["status"] == "valid"

        quota_runtime.models.generate_content_stream.reset_mock()
        quota_runtime.models.generate_content_stream.side_effect = None
        quota_runtime.models.generate_content_stream.return_value = [MagicMock(text='{"status": "should_wait"}')]
        assert quota_client.generate_json("q2", "gemini-4-hydrogen") == '{"status": "backup_ok"}'
        quota_runtime.models.generate_content_stream.assert_not_called()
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
    assert "recommended_option" in profile
    assert profile["recommended_option"] in ["tinyasr", "medium", "large-v3"]
    assert "recommended_model" in profile
    assert profile["recommended_model"] in ["medium", "large-v3"]
    assert "recommendation_reason" in profile
    assert "top_intents" in profile
    assert "fastest" in profile["top_intents"]
    assert "balanced" in profile["top_intents"]
    assert "accurate" in profile["top_intents"]
    assert "model_estimates" in profile
    assert "model_capacities" in profile
    for m in ["medium", "large-v3"]:
        assert m in profile["model_capacities"]
        assert profile["model_capacities"][m]["status"] in ["optimal", "supported", "heavy"]
        assert m in profile["model_estimates"]
        assert "estimated_seconds" in profile["model_estimates"][m]
        assert "display_text" in profile["model_estimates"][m]


def test_system_repository_detect_hardware_profile_apple_silicon():
    """Apple Silicon recommends TinyASR by default (no CUDA 12)."""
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
        assert profile["recommended_option"] == "tinyasr"
        assert profile["recommended_engine"] == "tinyasr"


def test_system_repository_detect_hardware_profile_low_spec_cpu():
    """Test recommendation heuristics for low-spec machine (< 8GB RAM)."""
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store)

    with patch("platform.system", return_value="Linux"), \
         patch("platform.machine", return_value="x86_64"), \
         patch("os.cpu_count", return_value=2), \
         patch("shutil.which", return_value=None), \
         patch.object(os, "sysconf_names", {"SC_PAGE_SIZE": 0, "SC_PHYS_PAGES": 1}, create=True), \
         patch.object(os, "sysconf", side_effect=[4096, 1048576], create=True): # 4GB RAM

        profile = repo.detect_hardware_profile()
        assert profile["gpu"]["type"] == "cpu"
        assert profile["recommended_option"] == "tinyasr"
        assert profile["recommended_engine"] == "tinyasr"
        assert profile["model_capacities"]["medium"]["status"] == "heavy"
        assert profile["model_capacities"]["large-v3"]["status"] == "heavy"


def test_system_repository_detect_hardware_profile_nvidia_gpu():
    """Test recommendation heuristics for NVIDIA GPU with 6GB VRAM and CUDA 12 ready."""
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store)

    def mock_subprocess_run(cmd, **kwargs):
        res = MagicMock()
        res.returncode = 0
        if any("nvidia-smi" in str(c) for c in cmd):
            res.stdout = "NVIDIA GeForce RTX 3060, 6144, 8.6\n"
        else:
            res.stdout = ""
        return res

    with patch("platform.system", return_value="Linux"), \
         patch("platform.machine", return_value="x86_64"), \
         patch("os.cpu_count", return_value=12), \
         patch.object(os, "sysconf_names", {"SC_PAGE_SIZE": 0, "SC_PHYS_PAGES": 1}, create=True), \
         patch.object(os, "sysconf", side_effect=[4096, 4194304], create=True), \
         patch("shutil.which", return_value="/usr/bin/nvidia-smi"), \
         patch("subprocess.run", side_effect=mock_subprocess_run), \
         patch("core.hardware_profiler._probe_cuda12_runtime", return_value=(True, None)):

        profile = repo.detect_hardware_profile()
        assert profile["gpu"]["type"] == "cuda"
        assert profile["gpu"]["name"] == "NVIDIA GeForce RTX 3060"
        assert profile["gpu"]["vram_gb"] == 6.0
        assert profile["gpu"]["cuda_available"] is True
        assert profile["recommended_option"] == "large-v3"
        assert profile["recommended_model"] == "large-v3"
        assert profile["model_capacities"]["large-v3"]["status"] == "optimal"
        assert profile["model_capacities"]["medium"]["status"] == "supported"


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
    assert profile["recommended_option"] == "tinyasr"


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
    """Verify revealing an existing file on Windows splits /select, and accepts explorer exit code 1."""
    temp_dir, cookies_file = temp_workspace
    repo = SystemRepository(config_store=InMemoryConfigStore(), cookies_path=cookies_file)

    output_dir = os.path.join(temp_dir, "output")
    os.makedirs(output_dir, exist_ok=True)
    video_file = os.path.join(output_dir, "test_clip.mp4")
    with open(video_file, "w") as f:
        f.write("dummy")

    with patch("sys.platform", "win32"), patch("subprocess.run") as mock_run:
        mock_run.return_value = MagicMock(returncode=1)
        result = repo.reveal_in_file_manager("test_clip.mp4", base_dir=output_dir)

        assert result["status"] == "ok"
        assert result["revealed_target"] == os.path.abspath(video_file)
        expected_path = os.path.normpath(os.path.abspath(video_file))
        mock_run.assert_called_once_with(["explorer", "/select,", expected_path], check=False)


def test_reveal_in_file_manager_windows_directory_fallback_exit_code_1(temp_workspace):
    """Verify missing file fallback on Windows treats explorer exit code 1 as success."""
    temp_dir, cookies_file = temp_workspace
    repo = SystemRepository(config_store=InMemoryConfigStore(), cookies_path=cookies_file)

    output_dir = os.path.join(temp_dir, "output")
    os.makedirs(output_dir, exist_ok=True)

    with patch("sys.platform", "win32"), patch("subprocess.run") as mock_run:
        mock_run.return_value = MagicMock(returncode=1)
        result = repo.reveal_in_file_manager("missing.mp4", base_dir=output_dir)

        assert result["status"] == "ok"
        assert result["fallback_directory"] is True
        expected_dir = os.path.normpath(os.path.abspath(output_dir))
        mock_run.assert_called_once_with(["explorer", expected_dir], check=False)


def test_reveal_in_file_manager_windows_unexpected_exit_code_errors(temp_workspace):
    """Verify unexpected Windows explorer exit codes still return an error."""
    temp_dir, cookies_file = temp_workspace
    repo = SystemRepository(config_store=InMemoryConfigStore(), cookies_path=cookies_file)

    output_dir = os.path.join(temp_dir, "output")
    os.makedirs(output_dir, exist_ok=True)
    video_file = os.path.join(output_dir, "test_clip.mp4")
    with open(video_file, "w") as f:
        f.write("dummy")

    with patch("sys.platform", "win32"), patch("subprocess.run") as mock_run:
        mock_run.return_value = MagicMock(returncode=2)
        result = repo.reveal_in_file_manager("test_clip.mp4", base_dir=output_dir)

        assert result["status"] == "error"
        assert "Could not open file manager" in result["message"]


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

        ok_level = client.put("/api/system-settings", json={"GEMINI_THINKING_LEVEL": "minimal"})
        assert ok_level.status_code == 200
        assert client.get("/api/system-settings").json()["settings"]["GEMINI_THINKING_LEVEL"] == "minimal"

        bad_level = client.put("/api/system-settings", json={"GEMINI_THINKING_LEVEL": "ultra"})
        assert bad_level.status_code == 400
        assert "Unsupported Thinking Level" in bad_level.json()["detail"]

        # Switching to 4 Hydrogen resets unsupported 'minimal' to 'auto'
        switch_res = client.put("/api/system-settings", json={"GEMINI_MODEL": "gemini-4-hydrogen"})
        assert switch_res.status_code == 200
        assert client.get("/api/system-settings").json()["settings"]["GEMINI_THINKING_LEVEL"] == "auto"

        unsupported_level = client.put("/api/system-settings", json={"GEMINI_THINKING_LEVEL": "minimal"})
        assert unsupported_level.status_code == 400
        assert "not supported" in unsupported_level.json()["detail"]


def test_system_repository_whisper_model_normalization_and_validation(temp_workspace):
    """Verify WHISPER_MODEL normalization, default behavior, validation, legacy rejection, and health payload."""
    _, cookies_file = temp_workspace
    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    assert repo.get_settings()["WHISPER_MODEL"] == ""
    assert repo.get_whisper_model() == "medium"
    assert repo.get_transcription_engine() == "tinyasr"
    assert repo.check_system_health()["whisper"] == {
        "status": "Default",
        "model": "medium",
        "configured": False,
    }

    invalid_repo = SystemRepository(
        config_store=InMemoryConfigStore({"WHISPER_MODEL": "broken-model"}),
        cookies_path=cookies_file,
    )
    assert invalid_repo.get_settings()["WHISPER_MODEL"] == ""
    assert invalid_repo.get_whisper_model() == "medium"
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
    assert repo.get_settings()["WHISPER_MODEL"] == "medium"
    assert repo.get_whisper_model() == "medium"
    assert repo.check_system_health()["whisper"]["configured"] is True

    for retired in ("tiny", "base", "small", "whisper-unknown"):
        with pytest.raises(ValueError, match="Unsupported Whisper model"):
            repo.update_settings(whisper_model=retired)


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

        for bad in ("invalid-whisper", "tiny", "base", "small"):
            bad_put = client.put("/api/system-settings", json={"WHISPER_MODEL": bad})
            assert bad_put.status_code == 400
            assert "Unsupported Whisper model" in bad_put.json()["detail"]


def test_api_extract_and_load_ready_clip_default_to_configured_whisper_model(temp_workspace):
    """Verify /api/extract-clip and /api/load-ready-clip default to configured WHISPER_MODEL when omitted."""
    from fastapi.testclient import TestClient
    import main

    store = InMemoryConfigStore({"WHISPER_MODEL": "large-v3"})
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
        assert mock_provision.call_args.kwargs["whisper_model"] == "large-v3"

        res_explicit_extract = client.post(
            "/api/extract-clip",
            json={"job_id": "job-1", "start_time": 0.0, "end_time": 15.0, "whisper_model": "medium"},
        )
        assert res_explicit_extract.status_code == 200
        assert mock_provision.call_args.kwargs["whisper_model"] == "medium"

        res_default_load = client.post(
            "/api/load-ready-clip",
            json={"folder_name": "folder-a", "clip_id": "clip-1"},
        )
        assert res_default_load.status_code == 200
        assert mock_load_ready.call_args.kwargs["whisper_model"] == "large-v3"

        res_explicit_load = client.post(
            "/api/load-ready-clip",
            json={"folder_name": "folder-a", "clip_id": "clip-1", "whisper_model": "medium"},
        )
        assert res_explicit_load.status_code == 200
        assert mock_load_ready.call_args.kwargs["whisper_model"] == "medium"


def test_system_repository_exporter_browser_health(temp_workspace):
    """check_system_health inspects Remotion exporter browser binary and .browser.hash parity."""
    from core.exporter_browser import compute_remotion_browser_hash

    temp_dir, cookies_file = temp_workspace
    remotion_dir = os.path.join(temp_dir, "shared", "remotion")
    os.makedirs(remotion_dir, exist_ok=True)
    with open(os.path.join(remotion_dir, "package.json"), "w", encoding="utf-8") as f:
        f.write('{"name": "remotion-test", "dependencies": {"@remotion/renderer": "4.0.0"}}')

    repo = SystemRepository(
        config_store=InMemoryConfigStore(),
        cookies_path=cookies_file,
        remotion_dir=remotion_dir,
    )

    # 1. Missing binary -> Missing
    health_missing = repo.check_system_health()
    assert health_missing["exporter_browser"] == {
        "status": "Missing",
        "installed": False,
        "path": "Not Found",
        "hash_matches": False,
        "downloading": False,
    }

    # 2. Binary present without sentinel -> OK
    bin_name = "chrome-headless-shell.exe" if sys.platform == "win32" else "chrome-headless-shell"
    browser_dir = os.path.join(remotion_dir, "node_modules", ".remotion", "chrome-headless-shell", "mac-arm64")
    os.makedirs(browser_dir, exist_ok=True)
    browser_bin = os.path.join(browser_dir, bin_name)
    with open(browser_bin, "wb") as f:
        f.write(b"headless-binary")

    renderer_pkg_dir = os.path.join(remotion_dir, "node_modules", "@remotion", "renderer")
    os.makedirs(renderer_pkg_dir, exist_ok=True)
    with open(os.path.join(renderer_pkg_dir, "package.json"), "w", encoding="utf-8") as f:
        f.write('{"version": "4.0.0"}')

    health_no_sentinel = repo.check_system_health()
    assert health_no_sentinel["exporter_browser"]["status"] == "OK"
    assert health_no_sentinel["exporter_browser"]["installed"] is True
    assert health_no_sentinel["exporter_browser"]["path"] == browser_bin
    assert health_no_sentinel["exporter_browser"]["downloading"] is False

    # 3. Matching .browser.hash -> OK
    sentinel_path = os.path.join(remotion_dir, "node_modules", ".remotion", ".browser.hash")
    expected_hash = compute_remotion_browser_hash(remotion_dir)
    with open(sentinel_path, "w", encoding="utf-8") as f:
        f.write(expected_hash)

    health_ok = repo.check_system_health()
    assert health_ok["exporter_browser"] == {
        "status": "OK",
        "installed": True,
        "path": browser_bin,
        "hash_matches": True,
        "downloading": False,
    }

    # 4. Stale mismatched .browser.hash (e.g. renderer upgraded) -> Missing
    with open(sentinel_path, "w", encoding="utf-8") as f:
        f.write("outdated-hash")

    health_stale = repo.check_system_health()
    assert health_stale["exporter_browser"]["status"] == "Missing"
    assert health_stale["exporter_browser"]["installed"] is False
    assert health_stale["exporter_browser"]["hash_matches"] is False


def test_system_repository_ensure_exporter_browser_success_and_error_cases(temp_workspace):
    """ensure_exporter_browser runs remotion browser ensure, writes .browser.hash, and rejects missing Node or failures."""
    temp_dir, cookies_file = temp_workspace
    remotion_dir = os.path.join(temp_dir, "shared", "remotion")
    local_bin_dir = os.path.join(remotion_dir, "node_modules", ".bin")
    os.makedirs(local_bin_dir, exist_ok=True)
    remotion_bin = os.path.join(local_bin_dir, "remotion.cmd" if sys.platform == "win32" else "remotion")
    with open(remotion_bin, "w", encoding="utf-8") as f:
        f.write("#!/bin/sh\n")
    with open(os.path.join(remotion_dir, "package.json"), "w", encoding="utf-8") as f:
        f.write('{"name": "remotion-test", "dependencies": {"@remotion/renderer": "4.0.0"}}')

    node_dir = os.path.join(temp_dir, "node_bin")
    os.makedirs(node_dir, exist_ok=True)
    node_bin = os.path.join(node_dir, "node.exe" if sys.platform == "win32" else "node")
    with open(node_bin, "w", encoding="utf-8") as f:
        f.write("#!/bin/sh\n")
    os.chmod(node_bin, 0o755)

    # 1. Missing Node raises ValueError before launching Remotion
    missing_node_repo = SystemRepository(
        config_store=InMemoryConfigStore(),
        cookies_path=cookies_file,
        remotion_dir=remotion_dir,
    )
    with patch.object(missing_node_repo.tool_runtime_resolver, "resolve_binary", return_value=None):
        with pytest.raises(ValueError, match="Node.js"):
            missing_node_repo.ensure_exporter_browser()

    # 2. Successful run writes binary + .browser.hash and returns refreshed health
    repo = SystemRepository(
        config_store=InMemoryConfigStore({"NODE_PATH": node_bin}),
        cookies_path=cookies_file,
        remotion_dir=remotion_dir,
    )
    bin_name = "chrome-headless-shell.exe" if sys.platform == "win32" else "chrome-headless-shell"
    recorded = {}

    def fake_runner(cmd, **kwargs):
        recorded["cmd"] = cmd
        recorded["kwargs"] = kwargs
        bdir = os.path.join(remotion_dir, "node_modules", ".remotion", "chrome-headless-shell", "mac-arm64")
        os.makedirs(bdir, exist_ok=True)
        with open(os.path.join(bdir, bin_name), "wb") as bf:
            bf.write(b"chrome-binary")
        return SimpleNamespace(returncode=0, stdout="Downloaded", stderr="")

    res = repo.ensure_exporter_browser(runner=fake_runner)
    assert recorded["cmd"] == [os.path.abspath(remotion_bin), "browser", "ensure"]
    assert recorded["kwargs"]["cwd"] == os.path.abspath(remotion_dir)
    assert node_dir in recorded["kwargs"]["env"]["PATH"]
    assert res["status"] == "ok"
    assert res["exporter_browser"]["status"] == "OK"
    assert res["exporter_browser"]["hash_matches"] is True
    assert res["health"]["exporter_browser"]["installed"] is True
    refreshed = repo.check_system_health()
    assert refreshed["exporter_browser"]["status"] == "OK"
    assert refreshed["exporter_browser"]["hash_matches"] is True

    # 3. Subprocess failure raises RuntimeError
    def fail_runner(cmd, **kwargs):
        return SimpleNamespace(returncode=1, stdout="", stderr="network timeout during download")

    with pytest.raises(RuntimeError, match="network timeout during download"):
        repo.ensure_exporter_browser(runner=fail_runner)


def test_system_repository_ensure_exporter_browser_single_flight(temp_workspace):
    """Concurrent ensure_exporter_browser calls raise ExporterBrowserBusyError while one is in flight."""
    import threading
    from core.system_repository import ExporterBrowserBusyError

    temp_dir, cookies_file = temp_workspace
    remotion_dir = os.path.join(temp_dir, "shared", "remotion")
    os.makedirs(remotion_dir, exist_ok=True)
    node_dir = os.path.join(temp_dir, "node_bin")
    os.makedirs(node_dir, exist_ok=True)
    node_bin = os.path.join(node_dir, "node.exe" if sys.platform == "win32" else "node")
    with open(node_bin, "w", encoding="utf-8") as f:
        f.write("#!/bin/sh\n")
    os.chmod(node_bin, 0o755)

    repo = SystemRepository(
        config_store=InMemoryConfigStore({"NODE_PATH": node_bin}),
        cookies_path=cookies_file,
        remotion_dir=remotion_dir,
    )

    entered = threading.Event()
    release = threading.Event()
    errors = []

    def blocking_runner(cmd, **kwargs):
        entered.set()
        release.wait(timeout=3.0)
        bdir = os.path.join(remotion_dir, "node_modules", ".remotion", "chrome-headless-shell", "mac-arm64")
        os.makedirs(bdir, exist_ok=True)
        bin_name = "chrome-headless-shell.exe" if sys.platform == "win32" else "chrome-headless-shell"
        with open(os.path.join(bdir, bin_name), "wb") as bf:
            bf.write(b"chrome-binary")
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    t = threading.Thread(target=lambda: repo.ensure_exporter_browser(runner=blocking_runner))
    t.start()
    try:
        assert entered.wait(timeout=2.0)
        with pytest.raises(ExporterBrowserBusyError):
            repo.ensure_exporter_browser(runner=blocking_runner)
    except Exception as exc:
        errors.append(exc)
    finally:
        release.set()
        t.join(timeout=2.0)

    assert not errors


@pytest.mark.anyio
async def test_api_ensure_exporter_browser_loopback_and_status_codes(temp_workspace):
    """POST /api/system/ensure-exporter-browser enforces loopback/origin checks and maps errors cleanly."""
    import httpx
    import main
    from core.system_repository import ExporterBrowserBusyError

    repo = SystemRepository(config_store=InMemoryConfigStore(), cookies_path=temp_workspace[1])

    with patch.object(main, "system_repository", repo):
        # 1. Remote client rejected with 403
        remote_transport = httpx.ASGITransport(app=main.app, client=("192.168.1.44", 51234))
        async with httpx.AsyncClient(transport=remote_transport, base_url="http://192.168.1.10:8765") as remote_client:
            remote_res = await remote_client.post(
                "/api/system/ensure-exporter-browser",
                headers={"Origin": "http://localhost:3765"},
            )
            assert remote_res.status_code == 403

        local_transport = httpx.ASGITransport(app=main.app, client=("127.0.0.1", 51234))
        async with httpx.AsyncClient(transport=local_transport, base_url="http://localhost:8765") as local_client:
            # 2. Untrusted or null Origin rejected with 403
            bad_origin = await local_client.post(
                "/api/system/ensure-exporter-browser",
                headers={"Origin": "https://evil.example"},
            )
            assert bad_origin.status_code == 403
            null_origin = await local_client.post(
                "/api/system/ensure-exporter-browser",
                headers={"Origin": "null"},
            )
            assert null_origin.status_code == 403

            # 3. Single-flight conflict -> 409
            with patch.object(repo, "ensure_exporter_browser", side_effect=ExporterBrowserBusyError("Download active")):
                busy_res = await local_client.post(
                    "/api/system/ensure-exporter-browser",
                    headers={"Origin": "http://localhost:8765"},
                )
                assert busy_res.status_code == 409

            # 4. Success -> 200
            with patch.object(
                repo,
                "ensure_exporter_browser",
                return_value={
                    "status": "ok",
                    "message": "Video Exporter Browser downloaded and ready.",
                    "exporter_browser": {"status": "OK", "installed": True},
                    "health": {"exporter_browser": {"status": "OK", "installed": True}},
                },
            ):
                ok_res = await local_client.post(
                    "/api/system/ensure-exporter-browser",
                    headers={"Origin": "http://localhost:8765"},
                )
                assert ok_res.status_code == 200
                assert ok_res.json()["status"] == "ok"


def test_system_repository_sanitizes_and_clears_empty_gemini_api_key_on_update(temp_workspace):
    """Saving empty or '[]' GEMINI_API_KEY sanitizes config_store to '' and updates system health."""
    from fastapi.testclient import TestClient
    import main

    _, cookies_file = temp_workspace
    config_store = InMemoryConfigStore(
        {"GEMINI_API_KEY": '[{"title": "Main", "value": "AIzaRealKey"}]'}
    )
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    repo.update_settings(gemini_api_key="[]")
    assert config_store.get("GEMINI_API_KEY") == ""
    assert repo.get_settings()["GEMINI_API_KEY"] == ""
    health = repo.check_system_health()
    assert health["gemini_api"]["has_key"] is False
    assert health["gemini_api"]["status"] == "Not Configured"

    with patch.object(main, "system_repository", repo):
        client = TestClient(main.app)

        set_res = client.put(
            "/api/system-settings",
            json={"GEMINI_API_KEY": '[{"title": "Main", "value": "AIzaRealKey"}]'},
        )
        assert set_res.status_code == 200
        assert set_res.json() == {"status": "ok"}
        assert repo.check_system_health()["gemini_api"]["has_key"] is True

        clear_empty_res = client.put("/api/system-settings", json={"GEMINI_API_KEY": ""})
        assert clear_empty_res.status_code == 200
        assert clear_empty_res.json() == {"status": "ok"}
        assert config_store.get("GEMINI_API_KEY") == ""
        assert repo.check_system_health()["gemini_api"]["has_key"] is False

        client.put("/api/system-settings", json={"GEMINI_API_KEY": "AIzaAnotherKey"})
        clear_array_res = client.put("/api/system-settings", json={"GEMINI_API_KEY": "[]"})
        assert clear_array_res.status_code == 200
        assert clear_array_res.json() == {"status": "ok"}
        assert config_store.get("GEMINI_API_KEY") == ""
        assert repo.check_system_health()["gemini_api"]["has_key"] is False


def test_system_repository_transcription_engine_persistence_and_validation(temp_workspace):
    """TRANSCRIPTION_ENGINE defaults to tinyasr and migrates legacy tiny/base/small safely."""
    from core.transcription_engines import (
        DEFAULT_TRANSCRIPTION_ENGINE,
        validate_transcription_engine,
    )

    _, cookies_file = temp_workspace

    # Legacy WHISPER_MODEL=small migrates effective engine to tinyasr
    legacy_store = InMemoryConfigStore({"WHISPER_MODEL": "small"})
    legacy_repo = SystemRepository(config_store=legacy_store, cookies_path=cookies_file)
    assert DEFAULT_TRANSCRIPTION_ENGINE == "tinyasr"
    assert legacy_repo.get_transcription_engine() == "tinyasr"
    assert legacy_repo.get_whisper_model() == "medium"
    assert legacy_repo.get_settings()["TRANSCRIPTION_ENGINE"] == "tinyasr"
    assert legacy_repo.get_settings()["WHISPER_MODEL"] == ""

    # Explicit existing medium/large-v3 without TRANSCRIPTION_ENGINE preserves faster-whisper
    power_store = InMemoryConfigStore({"WHISPER_MODEL": "large-v3"})
    power_repo = SystemRepository(config_store=power_store, cookies_path=cookies_file)
    assert power_repo.get_transcription_engine() == "faster-whisper"
    assert power_repo.get_whisper_model() == "large-v3"
    assert power_repo.check_system_health()["transcription_engine"] == {
        "status": "Configured",
        "engine": "faster-whisper",
        "configured": True,
    }

    # Explicit default fresh workspace uses tinyasr
    fresh_store = InMemoryConfigStore()
    fresh_repo = SystemRepository(config_store=fresh_store, cookies_path=cookies_file)
    assert fresh_repo.get_transcription_engine() == "tinyasr"
    assert fresh_repo.check_system_health()["transcription_engine"] == {
        "status": "Default",
        "engine": "tinyasr",
        "configured": False,
    }

    fresh_repo.update_settings(transcription_engine="faster-whisper", whisper_model="medium")
    assert fresh_store.get("TRANSCRIPTION_ENGINE") == "faster-whisper"
    assert fresh_store.get("WHISPER_MODEL") == "medium"
    assert fresh_repo.get_transcription_engine() == "faster-whisper"

    with pytest.raises(ValueError, match="Unsupported transcription engine"):
        fresh_repo.update_settings(transcription_engine="unknown-engine")
    assert fresh_repo.get_transcription_engine() == "faster-whisper"
    assert validate_transcription_engine("  TinyASR  ") == "tinyasr"
    assert validate_transcription_engine("") == "tinyasr"


def test_api_whisper_model_manager_endpoints(temp_workspace):
    """Test GET /api/whisper/models, download 400/409, cancel, and delete endpoints."""
    from fastapi.testclient import TestClient
    import main
    from core.whisper_model_manager import WhisperModelManager

    _, cookies_file = temp_workspace
    downloaded = {"medium"}

    class _FakeStrategy:
        def execute(self):
            downloaded.discard("medium")

    class _FakeCacheInfo:
        def __init__(self):
            self.repos = (
                [
                    SimpleNamespace(
                        repo_id="Systran/faster-whisper-medium",
                        size_on_disk=1_500_000_000,
                        revisions=[SimpleNamespace(commit_hash="h1")],
                    )
                ]
                if "medium" in downloaded
                else []
            )

        def delete_revisions(self, *_hashes):
            return _FakeStrategy()

    manager = WhisperModelManager(
        cache_checker=lambda m: m in downloaded,
        cache_scanner=lambda: _FakeCacheInfo(),
    )
    store = InMemoryConfigStore(
        {"TRANSCRIPTION_ENGINE": "faster-whisper", "WHISPER_MODEL": "medium"}
    )
    repo = SystemRepository(
        config_store=store,
        cookies_path=cookies_file,
        whisper_model_manager=manager,
    )

    events = []

    class _FakeWhisper:
        def unload_all(self):
            events.append("unload_whisper")

    class _FakeComposite:
        faster_whisper = _FakeWhisper()

        def unload_tinyasr(self):
            events.append("unload_tinyasr")

    with patch.object(main, "system_repository", repo), patch.object(
        main, "speech_transcriber", _FakeComposite()
    ):
        client = TestClient(main.app, client=("127.0.0.1", 51234))

        status_res = client.get("/api/whisper/models")
        assert status_res.status_code == 200
        assert status_res.json()["models"]["medium"]["downloaded"] is True
        assert status_res.json()["models"]["large-v3"]["downloaded"] is False

        bad_dl = client.post("/api/whisper/models/base/download")
        assert bad_dl.status_code == 400

        cancel_res = client.post("/api/whisper/models/download/cancel")
        assert cancel_res.status_code == 200

        del_res = client.delete("/api/whisper/models/medium")
        assert del_res.status_code == 200
        body = del_res.json()
        assert body["switched_to_tinyasr"] is True
        assert body["freed_bytes"] == 1_500_000_000
        assert repo.get_transcription_engine() == "tinyasr"
        assert "unload_whisper" in events


def test_tinyasr_cache_inspect_and_clear_and_endpoints(temp_workspace, monkeypatch):
    """GET/DELETE /api/tinyasr/cache inspect and clear revision-scoped cache safely."""
    from fastapi.testclient import TestClient
    import main
    from core.transcription_engines import TINYASR_CACHE_REV_DIR

    tmp_dir, cookies_file = temp_workspace
    cache_root = os.path.join(tmp_dir, "tinyasr_cache")
    rev_dir = os.path.join(cache_root, TINYASR_CACHE_REV_DIR)
    monkeypatch.setenv("YONRU_TINYASR_CACHE_DIR", cache_root)

    config_store = InMemoryConfigStore()
    repo = SystemRepository(config_store=config_store, cookies_path=cookies_file)

    empty = repo.get_tinyasr_cache_status()
    assert empty["pack_count"] == 0
    assert empty["total_size_bytes"] == 0
    assert empty["packs"] == []

    os.makedirs(rev_dir, exist_ok=True)
    vad_path = os.path.join(rev_dir, "silero_vad.onnx.gz")
    id_path = os.path.join(rev_dir, "id-ms.tzf.gz")
    with open(vad_path, "wb") as f:
        f.write(b"v" * 120)
    with open(id_path, "wb") as f:
        f.write(b"m" * 480)

    populated = repo.get_tinyasr_cache_status()
    assert populated["pack_count"] == 2
    assert populated["total_size_bytes"] == 600
    assert {p["file"] for p in populated["packs"]} == {"silero_vad.onnx.gz", "id-ms.tzf.gz"}

    events = []

    class FakeTranscriber:
        def unload_tinyasr(self):
            events.append("unload_tinyasr")

        def unload_all(self):
            events.append("unload_all")

    with patch.object(main, "system_repository", repo), patch.object(
        main, "speech_transcriber", FakeTranscriber()
    ):
        client = TestClient(main.app, client=("127.0.0.1", 51234))

        set_res = client.put("/api/system-settings", json={"TRANSCRIPTION_ENGINE": "tinyasr"})
        assert set_res.status_code == 200
        assert repo.get_transcription_engine() == "tinyasr"

        bad_res = client.put("/api/system-settings", json={"TRANSCRIPTION_ENGINE": "nope"})
        assert bad_res.status_code == 400

        switch_res = client.put(
            "/api/system-settings", json={"TRANSCRIPTION_ENGINE": "faster-whisper"}
        )
        assert switch_res.status_code == 200
        assert "unload_tinyasr" in events

        events.clear()
        get_cache = client.get("/api/tinyasr/cache")
        assert get_cache.status_code == 200
        assert get_cache.json()["pack_count"] == 2
        assert get_cache.json()["total_size_bytes"] == 600

        del_cache = client.delete("/api/tinyasr/cache")
        assert del_cache.status_code == 200
        assert del_cache.json()["status"] == "ok"
        assert del_cache.json()["deleted_count"] == 2
        assert del_cache.json()["pack_count"] == 0
        assert events == ["unload_tinyasr"]
        assert not os.path.exists(vad_path)
        assert not os.path.exists(id_path)





