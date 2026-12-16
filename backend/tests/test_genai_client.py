import unittest
from unittest.mock import MagicMock, patch
import os
import sys
import time

# Path resolution
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import core.genai_client as genai_client
from core.gemini_errors import InvalidApiKeyFormatError
from core.genai_client import (
    GeminiGenAIClient,
    MockGenAIClient,
    build_hook_discovery_response_schema,
    get_hook_discovery_response_schema,
)

class TestGenAIClient(unittest.TestCase):
    def test_mock_genai_client_response(self):
        client = MockGenAIClient("mock-json-response")
        response = client.generate_json("Test Prompt", "test-model")
        
        self.assertEqual(response, "mock-json-response")
        self.assertEqual(client.last_prompt, "Test Prompt")
        self.assertEqual(client.last_model_name, "test-model")

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_delegation(self, mock_sdk_client):
        mock_instance = MagicMock()
        mock_sdk_client.return_value = mock_instance
        
        mock_response = MagicMock()
        mock_response.text = '{"status": "ok"}'
        mock_instance.models.generate_content.return_value = mock_response
        
        client = GeminiGenAIClient(api_key="fake-key")
        res = client.generate_json("Prompt Content", "gemini-model")
        
        self.assertEqual(res, '{"status": "ok"}')
        self.assertTrue(mock_instance.models.generate_content.called)

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_fallback_success(self, mock_sdk_client):
        # Reset degradation cache before test
        GeminiGenAIClient._degradation_cache.clear()
        
        mock_client_1 = MagicMock()
        mock_client_1.models.generate_content.side_effect = Exception("429 Quota Exceeded")
        
        mock_client_2 = MagicMock()
        mock_response = MagicMock()
        mock_response.text = '{"status": "fallback_ok"}'
        mock_client_2.models.generate_content.return_value = mock_response
        
        # Side effect for client instantiation based on API key passed
        def client_side_effect(api_key=None):
            if api_key == "key1":
                return mock_client_1
            elif api_key == "key2":
                return mock_client_2
            raise Exception("Unexpected key")
            
        mock_sdk_client.side_effect = client_side_effect
        
        client = GeminiGenAIClient(api_key="key1, key2")
        res = client.generate_json("Prompt Content", "gemini-model")
        
        # Verify it fallback successfully to key2
        self.assertEqual(res, '{"status": "fallback_ok"}')
        self.assertIn("key1", GeminiGenAIClient._degradation_cache)
        self.assertFalse(GeminiGenAIClient._degradation_cache["key1"]["permanent"])
        
        # Verify key1 is skipped on next run without instantiating mock_client_1
        mock_client_1.models.generate_content.reset_mock()
        res_second = client.generate_json("Second Prompt", "gemini-model")
        self.assertEqual(res_second, '{"status": "fallback_ok"}')
        mock_client_1.models.generate_content.assert_not_called()

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_permanent_degradation(self, mock_sdk_client):
        # Reset degradation cache before test
        GeminiGenAIClient._degradation_cache.clear()
        
        mock_client_1 = MagicMock()
        mock_client_1.models.generate_content.side_effect = Exception("400 API_KEY_INVALID")
        
        mock_client_2 = MagicMock()
        mock_response = MagicMock()
        mock_response.text = '{"status": "fallback_ok"}'
        mock_client_2.models.generate_content.return_value = mock_response
        
        def client_side_effect(api_key=None):
            if api_key == "key1":
                return mock_client_1
            elif api_key == "key2":
                return mock_client_2
            raise Exception("Unexpected key")
            
        mock_sdk_client.side_effect = client_side_effect
        
        client = GeminiGenAIClient(api_key="key1, key2")
        res = client.generate_json("Prompt Content", "gemini-model")
        
        self.assertEqual(res, '{"status": "fallback_ok"}')
        self.assertTrue(GeminiGenAIClient._degradation_cache["key1"]["permanent"])
        
        # Clear degradation manually
        GeminiGenAIClient.clear_degradation("key1")
        self.assertNotIn("key1", GeminiGenAIClient._degradation_cache)

    def test_gemini_client_json_parsing(self):
        # Verify JSON array format parses keys and titles correctly
        json_config = '[{"title": "Work Key", "value": "key1"}, {"title": "Backup Key", "value": "key2"}]'
        client = GeminiGenAIClient(api_key=json_config)
        
        self.assertEqual(client.api_keys, ["key1", "key2"])
        self.assertEqual(client.key_titles["key1"], "Work Key")
        self.assertEqual(client.key_titles["key2"], "Backup Key")

    def test_gemini_client_json_parsing_fallback(self):
        # Verify that legacy plain text list still parses successfully
        client = GeminiGenAIClient(api_key="key1, key2")
        
        self.assertEqual(client.api_keys, ["key1", "key2"])
        self.assertEqual(client.key_titles["key1"], "Key #1")
        self.assertEqual(client.key_titles["key2"], "Key #2")

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_503_does_not_degrade_or_rotate_keys(self, mock_sdk_client):
        GeminiGenAIClient._degradation_cache.clear()

        mock_client_1 = MagicMock()
        mock_client_1.models.generate_content.side_effect = Exception(
            "503 UNAVAILABLE. This model is currently experiencing high demand."
        )
        mock_client_2 = MagicMock()

        def client_side_effect(api_key=None):
            return mock_client_1 if api_key == "key1" else mock_client_2

        mock_sdk_client.side_effect = client_side_effect

        client = GeminiGenAIClient(api_key="key1, key2")
        with self.assertRaises(Exception):
            client.generate_json("Prompt Content", "gemini-3.5-flash-lite")

        mock_client_2.models.generate_content.assert_not_called()

        # Verify key1 was NOT degraded by confirming the very next call still uses key1 and succeeds.
        mock_response = MagicMock()
        mock_response.text = '{"status": "recovered"}'
        mock_client_1.models.generate_content.side_effect = None
        mock_client_1.models.generate_content.return_value = mock_response

        res = client.generate_json("Second Prompt", "gemini-3.5-flash-lite")
        self.assertEqual(res, '{"status": "recovered"}')
        self.assertEqual(mock_client_1.models.generate_content.call_count, 2)
        mock_client_2.models.generate_content.assert_not_called()

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_network_error_does_not_degrade_or_rotate_keys(self, mock_sdk_client):
        GeminiGenAIClient._degradation_cache.clear()

        mock_client_1 = MagicMock()
        mock_client_1.models.generate_content.side_effect = ConnectionError(
            "Connection timed out after 5000ms"
        )
        mock_client_2 = MagicMock()

        def client_side_effect(api_key=None):
            return mock_client_1 if api_key == "key1" else mock_client_2

        mock_sdk_client.side_effect = client_side_effect

        client = GeminiGenAIClient(api_key="key1, key2")
        with self.assertRaises(ConnectionError):
            client.generate_json("Prompt Content", "gemini-3.5-flash-lite")

        mock_client_2.models.generate_content.assert_not_called()

        mock_response = MagicMock()
        mock_response.text = '{"status": "online"}'
        mock_client_1.models.generate_content.side_effect = None
        mock_client_1.models.generate_content.return_value = mock_response

        res = client.generate_json("Second Prompt", "gemini-3.5-flash-lite")
        self.assertEqual(res, '{"status": "online"}')
        self.assertEqual(mock_client_1.models.generate_content.call_count, 2)
        mock_client_2.models.generate_content.assert_not_called()

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_forwards_optional_temperature_and_response_schema(self, mock_sdk_client):
        mock_instance = MagicMock()
        mock_sdk_client.return_value = mock_instance
        mock_response = MagicMock()
        mock_response.text = "[]"
        mock_instance.models.generate_content.return_value = mock_response

        client = GeminiGenAIClient(api_key="fake-key")

        # 1. Default call leaves temperature and response_schema unset
        client.generate_json("Default Prompt", "gemini-3.5-flash-lite")
        default_cfg = mock_instance.models.generate_content.call_args.kwargs["config"]
        self.assertEqual(default_cfg.response_mime_type, "application/json")
        self.assertIsNone(default_cfg.temperature)
        self.assertIsNone(default_cfg.response_schema)

        # 2. Explicit structured call forwards temperature=0.2 and get_hook_discovery_response_schema()
        schema = get_hook_discovery_response_schema()
        client.generate_json(
            "Structured Prompt",
            "gemini-3.5-flash-lite",
            response_schema=schema,
            temperature=0.2,
        )
        structured_cfg = mock_instance.models.generate_content.call_args.kwargs["config"]
        self.assertAlmostEqual(structured_cfg.temperature, 0.2)
        self.assertEqual(structured_cfg.response_schema, schema)

        # 3. Gemini 4 models omit legacy temperature while keeping response_schema
        for model_id in ("gemini-4-hydrogen", "gemini-4-carbon", "gemini-4-neon"):
            client.generate_json(
                f"{model_id} Prompt",
                model_id,
                response_schema=schema,
                temperature=0.2,
            )
            gemini_4_cfg = mock_instance.models.generate_content.call_args.kwargs["config"]
            self.assertIsNone(gemini_4_cfg.temperature)
            self.assertEqual(gemini_4_cfg.response_schema, schema)

    def test_hook_discovery_response_schema_property_ordering(self):
        schema = build_hook_discovery_response_schema()
        assert schema.items is not None
        self.assertEqual(
            schema.items.property_ordering,
            ["theme", "start_id", "end_id", "virality_score", "virality_reason"],
        )
        self.assertEqual(
            schema.items.required,
            ["theme", "start_id", "end_id", "virality_score", "virality_reason"],
        )
        self.assertIs(get_hook_discovery_response_schema(), genai_client.HOOK_DISCOVERY_RESPONSE_SCHEMA)

    @patch('google.genai.Client')
    def test_gemini_client_non_ascii_key_permanently_degrades_and_fails_over(self, mock_genai_client):
        bad_key = "AQ.Ab8RNbad_client_failover\u00e5\u222b"
        good_key = "valid_fallback_key_failover"
        GeminiGenAIClient.clear_degradation(bad_key)
        GeminiGenAIClient.clear_degradation(good_key)

        try:
            mock_valid_client = MagicMock()
            mock_response = MagicMock()
            mock_response.text = '{"status": "fallback_ok"}'
            mock_valid_client.models.generate_content.return_value = mock_response
            mock_genai_client.return_value = mock_valid_client

            client = GeminiGenAIClient(api_key=f"{bad_key}, {good_key}")
            res = client.generate_json("Prompt Content", "gemini-4-hydrogen")

            self.assertEqual(res, '{"status": "fallback_ok"}')
            mock_genai_client.assert_called_once_with(api_key=good_key)

            # Even 1 hour later, the malformed key remains permanently skipped.
            future = time.time() + 3600
            mock_valid_client.models.generate_content.side_effect = Exception("429 Quota Exceeded")
            with patch("core.genai_client.time.time", return_value=future):
                client_after_hour = GeminiGenAIClient(api_key=f"{good_key}, {bad_key}")
                with self.assertRaisesRegex(Exception, "429 Quota Exceeded"):
                    client_after_hour.generate_json("Second Prompt", "gemini-4-hydrogen")
        finally:
            GeminiGenAIClient.clear_degradation(bad_key)
            GeminiGenAIClient.clear_degradation(good_key)

    @patch('google.genai.Client')
    def test_gemini_client_only_non_ascii_key_raises_invalid_format_error(self, mock_genai_client):
        bad_key = "AQ.Ab8RNbad_client_only\u00e5\u222b"
        GeminiGenAIClient.clear_degradation(bad_key)

        try:
            client = GeminiGenAIClient(api_key=bad_key)
            with self.assertRaises(InvalidApiKeyFormatError):
                client.generate_json("Prompt Content", "gemini-4-hydrogen")

            mock_genai_client.assert_not_called()
        finally:
            GeminiGenAIClient.clear_degradation(bad_key)

    @staticmethod
    def _make_two_key_client_factory(
        primary_key: str,
        primary_client: MagicMock,
        backup_key: str,
        backup_client: MagicMock,
    ):
        def client_side_effect(api_key=None):
            if api_key == primary_key:
                return primary_client
            if api_key == backup_key:
                return backup_client
            raise AssertionError(f"Unexpected key: {api_key}")

        return client_side_effect

    @patch('google.genai.Client')
    def test_clear_degradation_permanent_only_clears_auth_failure(self, mock_sdk_client):
        mock_client_1 = MagicMock()
        mock_client_1.models.generate_content.side_effect = Exception("400 API_KEY_INVALID")

        mock_client_2 = MagicMock()
        mock_client_2.models.generate_content.return_value = MagicMock(text='{"status": "fallback"}')

        mock_sdk_client.side_effect = self._make_two_key_client_factory(
            "perm_only_auth_key", mock_client_1, "perm_only_backup_key", mock_client_2
        )
        try:
            client = GeminiGenAIClient(api_key="perm_only_auth_key, perm_only_backup_key")
            res1 = client.generate_json("p1", "gemini-4-hydrogen")
            self.assertEqual(res1, '{"status": "fallback"}')

            GeminiGenAIClient.clear_degradation("perm_only_auth_key", permanent_only=True)

            mock_client_1.models.generate_content.side_effect = None
            mock_client_1.models.generate_content.return_value = MagicMock(text='{"status": "recovered"}')
            mock_client_2.models.generate_content.reset_mock()

            res2 = client.generate_json("p2", "gemini-4-hydrogen")
            self.assertEqual(res2, '{"status": "recovered"}')
            mock_client_2.models.generate_content.assert_not_called()
        finally:
            GeminiGenAIClient.clear_degradation("perm_only_auth_key")
            GeminiGenAIClient.clear_degradation("perm_only_backup_key")

    @patch('google.genai.Client')
    def test_clear_degradation_permanent_only_preserves_quota_cooldown(self, mock_sdk_client):
        mock_client_1 = MagicMock()
        mock_client_1.models.generate_content.side_effect = Exception(
            "429 RESOURCE_EXHAUSTED Quota exceeded"
        )

        mock_client_2 = MagicMock()
        mock_client_2.models.generate_content.return_value = MagicMock(text='{"status": "fallback"}')

        mock_sdk_client.side_effect = self._make_two_key_client_factory(
            "perm_only_quota_key", mock_client_1, "perm_only_backup_key_2", mock_client_2
        )
        try:
            client = GeminiGenAIClient(api_key="perm_only_quota_key, perm_only_backup_key_2")
            res1 = client.generate_json("p1", "gemini-4-hydrogen")
            self.assertEqual(res1, '{"status": "fallback"}')

            GeminiGenAIClient.clear_degradation("perm_only_quota_key", permanent_only=True)

            mock_client_1.models.generate_content.reset_mock()
            res2 = client.generate_json("p2", "gemini-4-hydrogen")
            self.assertEqual(res2, '{"status": "fallback"}')
            mock_client_1.models.generate_content.assert_not_called()
        finally:
            GeminiGenAIClient.clear_degradation("perm_only_quota_key")
            GeminiGenAIClient.clear_degradation("perm_only_backup_key_2")

    def test_gemini_client_json_empty_placeholder_and_string_arrays(self):
        empty_client = GeminiGenAIClient(api_key="[]")
        self.assertEqual(empty_client.api_keys, [])
        self.assertEqual(empty_client.key_titles, {})

        placeholder_client = GeminiGenAIClient(
            api_key='[{"title": "Dummy", "value": "your_gemini_api_key_here"}]'
        )
        self.assertEqual(placeholder_client.api_keys, [])
        self.assertEqual(placeholder_client.key_titles, {})

        string_array_client = GeminiGenAIClient(api_key='["key1", "key2"]')
        self.assertEqual(string_array_client.api_keys, ["key1", "key2"])
        self.assertEqual(string_array_client.key_titles, {"key1": "Key #1", "key2": "Key #2"})

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_sets_model_tier_http_timeout_and_closes_client(self, mock_sdk_client):
        GeminiGenAIClient._degradation_cache.clear()
        mock_instance = MagicMock()
        mock_response = MagicMock()
        mock_response.text = "[]"
        mock_instance.models.generate_content.return_value = mock_response
        mock_sdk_client.return_value = mock_instance

        client = GeminiGenAIClient(api_key="timeout-key")

        for model_id in (
            "gemini-3.5-flash-lite",
            "gemini-3.6-flash",
            "gemini-4-hydrogen",
            "gemini-3.8-flash",
        ):
            mock_instance.close.reset_mock()
            client.generate_json("p", model_id)
            cfg = mock_instance.models.generate_content.call_args.kwargs["config"]
            self.assertIsNotNone(cfg.http_options)
            self.assertEqual(cfg.http_options.timeout, 120_000)
            mock_instance.close.assert_called_once()

        for flagship_id in ("gemini-4-carbon", "gemini-4-neon"):
            mock_instance.close.reset_mock()
            client.generate_json("p", flagship_id)
            cfg = mock_instance.models.generate_content.call_args.kwargs["config"]
            self.assertIsNotNone(cfg.http_options)
            self.assertEqual(cfg.http_options.timeout, 180_000)
            mock_instance.close.assert_called_once()

        # Client is also closed when generate_content raises
        mock_instance.close.reset_mock()
        mock_instance.models.generate_content.side_effect = RuntimeError("503 UNAVAILABLE")
        with self.assertRaises(RuntimeError):
            client.generate_json("p", "gemini-4-hydrogen")
        mock_instance.close.assert_called_once()

if __name__ == '__main__':
    unittest.main()
