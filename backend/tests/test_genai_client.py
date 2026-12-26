import unittest
from unittest.mock import MagicMock, patch
import os
import sys
import threading
import time
import httpx

# Path resolution
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import core.genai_client as genai_client
from core.gemini_errors import HookDiscoveryCancelledError, InvalidApiKeyFormatError
from core.genai_client import (
    GenAIContentPart,
    GeminiGenAIClient,
    MockGenAIClient,
    build_genai_contents,
    build_gemini_thinking_config,
    build_hook_discovery_response_schema,
    get_hook_discovery_response_schema,
    resolve_gemini_http_timeout_ms,
    resolve_gemini_thinking_level,
)
from core.gemini_models import HOOK_DISCOVERY_MODELS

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
        mock_instance.models.generate_content_stream.return_value = [mock_response]
        
        client = GeminiGenAIClient(api_key="fake-key")
        res = client.generate_json("Prompt Content", "gemini-model")
        
        self.assertEqual(res, '{"status": "ok"}')
        self.assertTrue(mock_instance.models.generate_content_stream.called)

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_streams_chunks_disables_afc_and_closes_stream(self, mock_sdk_client):
        class ClosableStream:
            def __init__(self, chunks):
                self._chunks = iter(chunks)
                self.closed = False

            def __iter__(self):
                return self

            def __next__(self):
                return next(self._chunks)

            def close(self):
                self.closed = True

        stream = ClosableStream([
            MagicMock(text=None),
            MagicMock(text='{"hooks": '),
            MagicMock(text='[]'),
            MagicMock(text='}'),
        ])
        mock_instance = MagicMock()
        mock_instance.models.generate_content_stream.return_value = stream
        mock_sdk_client.return_value = mock_instance

        client = GeminiGenAIClient(api_key="stream-key")
        res = client.generate_json("Stream Prompt", "gemini-3.5-flash-lite")

        self.assertEqual(res, '{"hooks": []}')
        self.assertTrue(stream.closed)
        mock_instance.close.assert_called_once()
        cfg = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
        self.assertIsNotNone(cfg.automatic_function_calling)
        self.assertTrue(cfg.automatic_function_calling.disable)

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_fallback_success(self, mock_sdk_client):
        # Reset degradation cache before test
        GeminiGenAIClient._degradation_cache.clear()
        
        mock_client_1 = MagicMock()
        mock_client_1.models.generate_content_stream.side_effect = Exception("429 Quota Exceeded")
        
        mock_client_2 = MagicMock()
        mock_response = MagicMock()
        mock_response.text = '{"status": "fallback_ok"}'
        mock_client_2.models.generate_content_stream.return_value = [mock_response]
        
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
        mock_client_1.models.generate_content_stream.reset_mock()
        res_second = client.generate_json("Second Prompt", "gemini-model")
        self.assertEqual(res_second, '{"status": "fallback_ok"}')
        mock_client_1.models.generate_content_stream.assert_not_called()

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_permanent_degradation(self, mock_sdk_client):
        # Reset degradation cache before test
        GeminiGenAIClient._degradation_cache.clear()
        
        mock_client_1 = MagicMock()
        mock_client_1.models.generate_content_stream.side_effect = Exception("400 API_KEY_INVALID")
        
        mock_client_2 = MagicMock()
        mock_response = MagicMock()
        mock_response.text = '{"status": "fallback_ok"}'
        mock_client_2.models.generate_content_stream.return_value = [mock_response]
        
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
        mock_client_1.models.generate_content_stream.side_effect = Exception(
            "503 UNAVAILABLE. This model is currently experiencing high demand."
        )
        mock_client_2 = MagicMock()

        def client_side_effect(api_key=None):
            return mock_client_1 if api_key == "key1" else mock_client_2

        mock_sdk_client.side_effect = client_side_effect

        client = GeminiGenAIClient(api_key="key1, key2")
        with self.assertRaises(Exception):
            client.generate_json("Prompt Content", "gemini-3.5-flash-lite")

        mock_client_2.models.generate_content_stream.assert_not_called()

        # Verify key1 was NOT degraded by confirming the very next call still uses key1 and succeeds.
        mock_response = MagicMock()
        mock_response.text = '{"status": "recovered"}'
        mock_client_1.models.generate_content_stream.side_effect = None
        mock_client_1.models.generate_content_stream.return_value = [mock_response]

        res = client.generate_json("Second Prompt", "gemini-3.5-flash-lite")
        self.assertEqual(res, '{"status": "recovered"}')
        self.assertEqual(mock_client_1.models.generate_content_stream.call_count, 2)
        mock_client_2.models.generate_content_stream.assert_not_called()

    @patch('google.genai.Client')
    def test_gemini_client_403_project_unavailable_rotates_and_degrades_key(self, mock_sdk_client):
        mock_client_1 = MagicMock()
        mock_client_1.models.generate_content_stream.side_effect = Exception(
            "403 PERMISSION_DENIED. {'error': {'code': 403, 'message': "
            "'The Gemini API free tier is not available for this project. "
            "To use the Gemini API, please set up billing to upgrade to the paid tier at "
            "https://aistudio.google.com/billing. For more information, see "
            "https://aistudio.google.com/docs/troubleshooting#project-unavailable.', "
            "'status': 'PERMISSION_DENIED'}}"
        )
        mock_client_2 = MagicMock()
        mock_client_2.models.generate_content_stream.return_value = [
            MagicMock(text='{"status": "ok"}')
        ]

        mock_sdk_client.side_effect = self._make_two_key_client_factory(
            "billing_403_key1",
            mock_client_1,
            "billing_403_key2",
            mock_client_2,
        )
        try:
            client = GeminiGenAIClient(api_key="billing_403_key1, billing_403_key2")
            res1 = client.generate_json("Prompt Content", "gemini-3.5-flash-lite")
            self.assertEqual(res1, '{"status": "ok"}')
            self.assertEqual(mock_client_1.models.generate_content_stream.call_count, 1)
            self.assertEqual(mock_client_2.models.generate_content_stream.call_count, 1)

            # Follow-up request must skip permanently degraded key1 and go straight to key2.
            res2 = client.generate_json("Second Prompt", "gemini-3.5-flash-lite")
            self.assertEqual(res2, '{"status": "ok"}')
            self.assertEqual(mock_client_1.models.generate_content_stream.call_count, 1)
            self.assertEqual(mock_client_2.models.generate_content_stream.call_count, 2)

            # Clearing permanent failures re-enables key1, proving key1 was permanently degraded.
            GeminiGenAIClient.clear_degradation("billing_403_key1", permanent_only=True)
            mock_client_1.models.generate_content_stream.side_effect = None
            mock_client_1.models.generate_content_stream.return_value = [
                MagicMock(text='{"status": "key1_restored"}')
            ]
            res3 = client.generate_json("Third Prompt", "gemini-3.5-flash-lite")
            self.assertEqual(res3, '{"status": "key1_restored"}')
            self.assertEqual(mock_client_1.models.generate_content_stream.call_count, 2)
        finally:
            GeminiGenAIClient.clear_degradation("billing_403_key1")
            GeminiGenAIClient.clear_degradation("billing_403_key2")

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_network_error_does_not_degrade_or_rotate_keys(self, mock_sdk_client):
        GeminiGenAIClient._degradation_cache.clear()

        mock_client_1 = MagicMock()
        mock_client_1.models.generate_content_stream.side_effect = ConnectionError(
            "Connection timed out after 5000ms"
        )
        mock_client_2 = MagicMock()

        def client_side_effect(api_key=None):
            return mock_client_1 if api_key == "key1" else mock_client_2

        mock_sdk_client.side_effect = client_side_effect

        client = GeminiGenAIClient(api_key="key1, key2")
        with self.assertRaises(ConnectionError):
            client.generate_json("Prompt Content", "gemini-3.5-flash-lite")

        mock_client_2.models.generate_content_stream.assert_not_called()

        mock_response = MagicMock()
        mock_response.text = '{"status": "online"}'
        mock_client_1.models.generate_content_stream.side_effect = None
        mock_client_1.models.generate_content_stream.return_value = [mock_response]

        res = client.generate_json("Second Prompt", "gemini-3.5-flash-lite")
        self.assertEqual(res, '{"status": "online"}')
        self.assertEqual(mock_client_1.models.generate_content_stream.call_count, 2)
        mock_client_2.models.generate_content_stream.assert_not_called()

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_forwards_optional_temperature_and_response_schema(self, mock_sdk_client):
        mock_instance = MagicMock()
        mock_sdk_client.return_value = mock_instance
        mock_response = MagicMock()
        mock_response.text = "[]"
        mock_instance.models.generate_content_stream.return_value = [mock_response]

        client = GeminiGenAIClient(api_key="fake-key")

        # 1. Default call leaves temperature and response_schema unset
        client.generate_json("Default Prompt", "gemini-3.5-flash-lite")
        default_cfg = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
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
        structured_cfg = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
        self.assertAlmostEqual(structured_cfg.temperature, 0.2)
        self.assertEqual(structured_cfg.response_schema, schema)

        # 3. Gemini 4 and Helium models omit legacy temperature while keeping response_schema
        for model_id in ("gemini-helium", "gemini-4-hydrogen", "gemini-4-carbon", "gemini-4-neon"):
            client.generate_json(
                f"{model_id} Prompt",
                model_id,
                response_schema=schema,
                temperature=0.2,
            )
            gemini_4_cfg = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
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
            mock_valid_client.models.generate_content_stream.return_value = [mock_response]
            mock_genai_client.return_value = mock_valid_client

            client = GeminiGenAIClient(api_key=f"{bad_key}, {good_key}")
            res = client.generate_json("Prompt Content", "gemini-4-hydrogen")

            self.assertEqual(res, '{"status": "fallback_ok"}')
            mock_genai_client.assert_called_once_with(api_key=good_key)

            # Even 1 hour later, the malformed key remains permanently skipped.
            future = time.time() + 3600
            mock_valid_client.models.generate_content_stream.side_effect = Exception("429 Quota Exceeded")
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
        mock_client_1.models.generate_content_stream.side_effect = Exception("400 API_KEY_INVALID")

        mock_client_2 = MagicMock()
        mock_client_2.models.generate_content_stream.return_value = [MagicMock(text='{"status": "fallback"}')]

        mock_sdk_client.side_effect = self._make_two_key_client_factory(
            "perm_only_auth_key", mock_client_1, "perm_only_backup_key", mock_client_2
        )
        try:
            client = GeminiGenAIClient(api_key="perm_only_auth_key, perm_only_backup_key")
            res1 = client.generate_json("p1", "gemini-4-hydrogen")
            self.assertEqual(res1, '{"status": "fallback"}')

            GeminiGenAIClient.clear_degradation("perm_only_auth_key", permanent_only=True)

            mock_client_1.models.generate_content_stream.side_effect = None
            mock_client_1.models.generate_content_stream.return_value = [MagicMock(text='{"status": "recovered"}')]
            mock_client_2.models.generate_content_stream.reset_mock()

            res2 = client.generate_json("p2", "gemini-4-hydrogen")
            self.assertEqual(res2, '{"status": "recovered"}')
            mock_client_2.models.generate_content_stream.assert_not_called()
        finally:
            GeminiGenAIClient.clear_degradation("perm_only_auth_key")
            GeminiGenAIClient.clear_degradation("perm_only_backup_key")

    @patch('google.genai.Client')
    def test_clear_degradation_permanent_only_preserves_quota_cooldown(self, mock_sdk_client):
        mock_client_1 = MagicMock()
        mock_client_1.models.generate_content_stream.side_effect = Exception(
            "429 RESOURCE_EXHAUSTED Quota exceeded"
        )

        mock_client_2 = MagicMock()
        mock_client_2.models.generate_content_stream.return_value = [MagicMock(text='{"status": "fallback"}')]

        mock_sdk_client.side_effect = self._make_two_key_client_factory(
            "perm_only_quota_key", mock_client_1, "perm_only_backup_key_2", mock_client_2
        )
        try:
            client = GeminiGenAIClient(api_key="perm_only_quota_key, perm_only_backup_key_2")
            res1 = client.generate_json("p1", "gemini-4-hydrogen")
            self.assertEqual(res1, '{"status": "fallback"}')

            GeminiGenAIClient.clear_degradation("perm_only_quota_key", permanent_only=True)

            mock_client_1.models.generate_content_stream.reset_mock()
            res2 = client.generate_json("p2", "gemini-4-hydrogen")
            self.assertEqual(res2, '{"status": "fallback"}')
            mock_client_1.models.generate_content_stream.assert_not_called()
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
        mock_instance.models.generate_content_stream.return_value = [mock_response]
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
            cfg = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
            self.assertIsNotNone(cfg.http_options)
            self.assertEqual(cfg.http_options.timeout, 120_000)
            mock_instance.close.assert_called_once()

        for flagship_id in ("gemini-4-carbon", "gemini-4-neon"):
            mock_instance.close.reset_mock()
            client.generate_json("p", flagship_id)
            cfg = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
            self.assertIsNotNone(cfg.http_options)
            self.assertEqual(cfg.http_options.timeout, 180_000)
            mock_instance.close.assert_called_once()

        # Client is also closed when generate_content_stream raises
        mock_instance.close.reset_mock()
        mock_instance.models.generate_content_stream.side_effect = RuntimeError("503 UNAVAILABLE")
        with self.assertRaises(RuntimeError):
            client.generate_json("p", "gemini-4-hydrogen")
        mock_instance.close.assert_called_once()

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_mid_stream_cancel_aborts_closes_and_does_not_degrade_or_rotate(self, mock_sdk_client):
        GeminiGenAIClient._degradation_cache.clear()
        cancel_event = threading.Event()
        yielded_chunks = []

        class CancelTriggeringStream:
            def __init__(self):
                self.closed = False
                self._step = 0

            def __iter__(self):
                return self

            def __next__(self):
                self._step += 1
                if self._step == 1:
                    yielded_chunks.append("chunk-1")
                    cancel_event.set()
                    return MagicMock(text='[{"theme": "partial"}')
                if self._step == 2:
                    yielded_chunks.append("chunk-2")
                    return MagicMock(text=']')
                raise StopIteration

            def close(self):
                self.closed = True

        stream = CancelTriggeringStream()
        mock_client_1 = MagicMock()
        mock_client_1.models.generate_content_stream.return_value = stream
        mock_client_2 = MagicMock()

        def client_side_effect(api_key=None):
            return mock_client_1 if api_key == "cancel_key_1" else mock_client_2

        mock_sdk_client.side_effect = client_side_effect

        client = GeminiGenAIClient(api_key="cancel_key_1, cancel_key_2")
        with self.assertRaises(HookDiscoveryCancelledError):
            client.generate_json("Prompt", "gemini-4-hydrogen", cancel_event=cancel_event)

        self.assertEqual(yielded_chunks, ["chunk-1"])
        self.assertTrue(stream.closed)
        mock_client_1.close.assert_called_once()
        mock_client_2.models.generate_content_stream.assert_not_called()
        self.assertNotIn("cancel_key_1", GeminiGenAIClient._degradation_cache)

        # Also test MockGenAIClient forwards thinking_level and cancel_event
        mock_client = MockGenAIClient("[]")
        mock_client.generate_json("p", "gemini-4-hydrogen", thinking_level="LOW", cancel_event=cancel_event)
        self.assertEqual(mock_client.last_thinking_level, "LOW")
        self.assertIs(mock_client.last_cancel_event, cancel_event)

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_configures_model_aware_thinking_level(self, mock_sdk_client):
        from google.genai import types

        GeminiGenAIClient._degradation_cache.clear()
        mock_instance = MagicMock()
        mock_instance.models.generate_content_stream.side_effect = lambda **_: [MagicMock(text="[]")]
        mock_sdk_client.return_value = mock_instance

        client = GeminiGenAIClient(api_key="thinking-key")

        # 1. Gemini Helium and Gemini 4 models default to MEDIUM and allow stepping down to LOW
        for model_id in ("gemini-helium", "gemini-4-hydrogen", "gemini-4-carbon", "gemini-4-neon"):
            self.assertEqual(resolve_gemini_thinking_level(model_id), "MEDIUM")
            self.assertEqual(resolve_gemini_thinking_level(model_id, step_down=True), "LOW")

            client.generate_json("Prompt", model_id)
            cfg = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
            self.assertIsNotNone(cfg.thinking_config)
            self.assertEqual(cfg.thinking_config.thinking_level, types.ThinkingLevel.MEDIUM)

            client.generate_json("Prompt", model_id, thinking_level="LOW")
            cfg_low = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
            self.assertIsNotNone(cfg_low.thinking_config)
            self.assertEqual(cfg_low.thinking_config.thinking_level, types.ThinkingLevel.LOW)

        # 2. Gemini 3.8 / 3.6 Flash leave thinking_config unset by default and accept LOW
        for model_id in ("gemini-3.8-flash", "gemini-3.6-flash"):
            self.assertIsNone(resolve_gemini_thinking_level(model_id))
            self.assertEqual(resolve_gemini_thinking_level(model_id, step_down=True), "LOW")

            client.generate_json("Prompt", model_id)
            cfg = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
            self.assertIsNone(cfg.thinking_config)

            client.generate_json("Prompt", model_id, thinking_level="LOW")
            cfg_low = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
            self.assertIsNotNone(cfg_low.thinking_config)
            self.assertEqual(cfg_low.thinking_config.thinking_level, types.ThinkingLevel.LOW)

        # 3. Flash-Lite and unknown models stay unset
        for model_id in ("gemini-3.5-flash-lite", "unknown-model"):
            self.assertIsNone(resolve_gemini_thinking_level(model_id))
            self.assertIsNone(resolve_gemini_thinking_level(model_id, step_down=True))
            client.generate_json("Prompt", model_id)
            cfg = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
            self.assertIsNone(cfg.thinking_config)

        # 4. Unsupported thinking level on Gemini 4 (e.g. MINIMAL) is safely dropped
        self.assertIsNone(build_gemini_thinking_config("gemini-4-hydrogen", "MINIMAL"))
        client.generate_json("Prompt", "gemini-4-hydrogen", thinking_level="MINIMAL")
        cfg_invalid = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
        self.assertIsNone(cfg_invalid.thinking_config)

    @patch('core.genai_client._create_genai_client')
    def test_gemini_client_non_key_400_and_deadline_timeouts_do_not_degrade_or_rotate_keys(self, mock_sdk_client):
        GeminiGenAIClient._degradation_cache.clear()

        mock_client_1 = MagicMock()
        mock_client_2 = MagicMock()

        def client_side_effect(api_key=None):
            return mock_client_1 if api_key == "key1" else mock_client_2

        mock_sdk_client.side_effect = client_side_effect
        client = GeminiGenAIClient(api_key="key1, key2")

        for err in (
            RuntimeError("400 INVALID_ARGUMENT. Thinking level MINIMAL is not supported for this model."),
            httpx.ReadTimeout("The read operation timed out"),
            RuntimeError("504 DEADLINE_EXCEEDED. Deadline expired before operation could complete."),
        ):
            mock_client_1.models.generate_content_stream.side_effect = err
            with self.assertRaises(type(err)):
                client.generate_json("Prompt", "gemini-4-hydrogen")
            mock_client_2.models.generate_content_stream.assert_not_called()
            self.assertNotIn("key1", GeminiGenAIClient._degradation_cache)

        # Next call with healthy key1 still uses key1
        mock_client_1.models.generate_content_stream.side_effect = None
        mock_client_1.models.generate_content_stream.return_value = [MagicMock(text="[]")]
        self.assertEqual(client.generate_json("Prompt", "gemini-4-hydrogen"), "[]")
        mock_client_2.models.generate_content_stream.assert_not_called()

    @patch('core.genai_client._create_genai_client')
    def test_timeout_scaling_matrix_and_configured_thinking_level(self, mock_sdk_client):
        from google.genai import types

        GeminiGenAIClient._degradation_cache.clear()
        standard_models = (
            "gemini-helium",
            "gemini-4-hydrogen",
            "gemini-3.8-flash",
            "gemini-3.6-flash",
            "gemini-3.5-flash-lite",
        )
        flagship_models = ("gemini-4-carbon", "gemini-4-neon")

        # Minimal and Low stay at 120s for all models (including flagship)
        for model_id in (*standard_models, *flagship_models):
            for level in ("minimal", "MINIMAL", "low", "LOW"):
                self.assertEqual(resolve_gemini_http_timeout_ms(model_id, thinking_level=level), 120_000)

        # Auto / None / Medium: 120s standard, 180s flagship
        for level in (None, "auto", "AUTO", "medium", "MEDIUM"):
            for model_id in standard_models:
                self.assertEqual(resolve_gemini_http_timeout_ms(model_id, thinking_level=level), 120_000)
            for model_id in flagship_models:
                self.assertEqual(resolve_gemini_http_timeout_ms(model_id, thinking_level=level), 180_000)

        # High: 240s standard, 300s flagship
        for model_id in standard_models:
            self.assertEqual(resolve_gemini_http_timeout_ms(model_id, thinking_level="high"), 240_000)
            self.assertEqual(resolve_gemini_http_timeout_ms(model_id, thinking_level="HIGH"), 240_000)
        for model_id in flagship_models:
            self.assertEqual(resolve_gemini_http_timeout_ms(model_id, thinking_level="high"), 300_000)
            self.assertEqual(resolve_gemini_http_timeout_ms(model_id, thinking_level="HIGH"), 300_000)

        # Configured thinking level resolution respects explicit levels without step-down
        self.assertEqual(
            resolve_gemini_thinking_level("gemini-3.6-flash", configured_level="minimal"),
            "MINIMAL",
        )
        self.assertEqual(
            resolve_gemini_thinking_level("gemini-3.6-flash", step_down=True, configured_level="minimal"),
            "MINIMAL",
        )
        self.assertEqual(
            resolve_gemini_thinking_level("gemini-4-hydrogen", step_down=True, configured_level="high"),
            "HIGH",
        )
        self.assertEqual(
            resolve_gemini_thinking_level("gemini-4-hydrogen", step_down=True, configured_level="medium"),
            "MEDIUM",
        )
        # Unsupported explicit level safely falls back to auto behavior
        self.assertEqual(
            resolve_gemini_thinking_level("gemini-4-hydrogen", configured_level="minimal"),
            "MEDIUM",
        )
        self.assertEqual(
            resolve_gemini_thinking_level("gemini-4-hydrogen", step_down=True, configured_level="minimal"),
            "LOW",
        )

        # generate_json passes scaled HttpOptions timeout and handles case-insensitive 'auto'
        mock_instance = MagicMock()
        mock_instance.models.generate_content_stream.side_effect = lambda **_: [MagicMock(text="[]")]
        mock_sdk_client.return_value = mock_instance
        client = GeminiGenAIClient(api_key="scale-key")

        expected_cases = [
            ("gemini-helium", "HIGH", 240_000, types.ThinkingLevel.HIGH),
            ("gemini-helium", "MINIMAL", 120_000, types.ThinkingLevel.MINIMAL),
            ("gemini-helium", "AUTO", 120_000, types.ThinkingLevel.MEDIUM),
            ("gemini-4-hydrogen", "HIGH", 240_000, types.ThinkingLevel.HIGH),
            ("gemini-4-carbon", "HIGH", 300_000, types.ThinkingLevel.HIGH),
            ("gemini-4-carbon", "LOW", 120_000, types.ThinkingLevel.LOW),
            ("gemini-4-carbon", None, 180_000, types.ThinkingLevel.MEDIUM),
            ("gemini-4-carbon", "auto", 180_000, types.ThinkingLevel.MEDIUM),
            ("gemini-4-hydrogen", "AUTO", 120_000, types.ThinkingLevel.MEDIUM),
        ]
        for model_id, requested_level, expected_timeout_ms, expected_enum in expected_cases:
            client.generate_json("Prompt", model_id, thinking_level=requested_level)
            cfg = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
            self.assertEqual(cfg.http_options.timeout, expected_timeout_ms)
            self.assertIsNotNone(cfg.thinking_config)
            self.assertEqual(cfg.thinking_config.thinking_level, expected_enum)

        # Unsupported explicit level on generate_json drops thinking_config and uses base timeout
        client.generate_json("Prompt", "gemini-4-carbon", thinking_level="MINIMAL")
        cfg_dropped = mock_instance.models.generate_content_stream.call_args.kwargs["config"]
        self.assertIsNone(cfg_dropped.thinking_config)
        self.assertEqual(cfg_dropped.http_options.timeout, 180_000)

    def test_genai_content_part_validation_and_build_genai_contents(self):
        from google.genai import types

        # Reject invalid combinations
        with self.assertRaises(ValueError):
            GenAIContentPart()
        with self.assertRaises(ValueError):
            GenAIContentPart(text="hello", data=b"abc", mime_type="audio/wav")
        with self.assertRaises(ValueError):
            GenAIContentPart.from_bytes(b"", "audio/wav")
        with self.assertRaises(ValueError):
            GenAIContentPart.from_bytes(b"abc", "   ")
        with self.assertRaises(ValueError):
            GenAIContentPart(data=b"abc")
        with self.assertRaises(ValueError):
            GenAIContentPart(mime_type="image/jpeg")

        # Text-only backward compatibility
        self.assertEqual(build_genai_contents("plain prompt", None), "plain prompt")
        self.assertEqual(build_genai_contents("plain prompt", []), "plain prompt")

        # Structured multimodal Content ordering
        parts = [
            GenAIContentPart.from_text("Peek for #3:"),
            GenAIContentPart.from_bytes(b"RIFFwave", "audio/wav"),
            GenAIContentPart.from_bytes(b"\xff\xd8\xffjpeg", "image/jpeg"),
        ]
        contents = build_genai_contents("System instructions", parts)
        self.assertIsInstance(contents, types.Content)
        self.assertEqual(contents.role, "user")
        assert contents.parts is not None
        self.assertEqual(len(contents.parts), 4)
        self.assertEqual(contents.parts[0].text, "System instructions")
        self.assertEqual(contents.parts[1].text, "Peek for #3:")
        assert contents.parts[2].inline_data is not None
        self.assertEqual(contents.parts[2].inline_data.data, b"RIFFwave")
        self.assertEqual(contents.parts[2].inline_data.mime_type, "audio/wav")
        assert contents.parts[3].inline_data is not None
        self.assertEqual(contents.parts[3].inline_data.data, b"\xff\xd8\xffjpeg")
        self.assertEqual(contents.parts[3].inline_data.mime_type, "image/jpeg")

    @patch("core.genai_client._create_genai_client")
    def test_gemini_client_multimodal_parts_across_all_models_and_key_failover(self, mock_sdk_client):
        from google.genai import types

        mock_instance = MagicMock()
        mock_instance.models.generate_content_stream.side_effect = lambda **_: [MagicMock(text="[]")]
        mock_sdk_client.return_value = mock_instance

        parts = [
            GenAIContentPart.from_text("Spike #0"),
            GenAIContentPart.from_bytes(b"wav-bytes", "audio/wav"),
            GenAIContentPart.from_bytes(b"jpg-bytes", "image/jpeg"),
        ]
        schema = get_hook_discovery_response_schema()
        client = GeminiGenAIClient(api_key="mm-key")
        no_temp_models = {"gemini-helium", "gemini-4-hydrogen", "gemini-4-carbon", "gemini-4-neon"}

        for entry in HOOK_DISCOVERY_MODELS:
            model_id = entry["id"]
            res = client.generate_json(
                f"Prompt for {model_id}",
                model_id,
                response_schema=schema,
                temperature=0.2,
                content_parts=parts,
            )
            self.assertEqual(res, "[]")
            call_kwargs = mock_instance.models.generate_content_stream.call_args.kwargs
            contents = call_kwargs["contents"]
            self.assertIsInstance(contents, types.Content)
            self.assertEqual(len(contents.parts), 4)
            self.assertEqual(contents.parts[0].text, f"Prompt for {model_id}")
            self.assertEqual(contents.parts[1].text, "Spike #0")
            self.assertEqual(contents.parts[2].inline_data.mime_type, "audio/wav")
            self.assertEqual(contents.parts[3].inline_data.mime_type, "image/jpeg")

            cfg = call_kwargs["config"]
            self.assertEqual(cfg.response_schema, schema)
            self.assertTrue(cfg.automatic_function_calling.disable)
            self.assertIsNotNone(cfg.http_options.timeout)
            if model_id in no_temp_models:
                self.assertIsNone(cfg.temperature)
            else:
                self.assertAlmostEqual(cfg.temperature, 0.2)

        # Key rotation/failover preserves multimodal content_parts
        k1, k2 = "mm_failover_k1", "mm_failover_k2"
        GeminiGenAIClient.clear_degradation(k1)
        GeminiGenAIClient.clear_degradation(k2)
        mock_c1 = MagicMock()
        mock_c1.models.generate_content_stream.side_effect = Exception("429 Quota Exceeded")
        mock_c2 = MagicMock()
        mock_c2.models.generate_content_stream.return_value = [MagicMock(text='[{"ok": true}]')]
        mock_sdk_client.side_effect = self._make_two_key_client_factory(k1, mock_c1, k2, mock_c2)
        try:
            failover_client = GeminiGenAIClient(api_key=f"{k1}, {k2}")
            res = failover_client.generate_json(
                "Multimodal prompt",
                "gemini-helium",
                content_parts=parts,
            )
            self.assertEqual(res, '[{"ok": true}]')
            c2_contents = mock_c2.models.generate_content_stream.call_args.kwargs["contents"]
            self.assertIsInstance(c2_contents, types.Content)
            self.assertEqual(len(c2_contents.parts), 4)
        finally:
            GeminiGenAIClient.clear_degradation(k1)
            GeminiGenAIClient.clear_degradation(k2)

    def test_mock_genai_client_records_content_parts_calls_and_sequential_responses(self):
        parts = [GenAIContentPart.from_bytes(b"img", "image/jpeg")]
        client = MockGenAIClient(responses=['["first"]', '["second"]'])
        self.assertEqual(client.generate_json("P1", "gemini-helium", content_parts=parts), '["first"]')
        self.assertEqual(client.generate_json("P2", "gemini-helium"), '["second"]')
        self.assertEqual(client.generate_json("P3", "gemini-helium"), '["second"]')
        self.assertIsNone(client.last_content_parts)
        self.assertEqual(len(client.calls), 3)
        self.assertEqual(client.calls[0]["content_parts"], parts)
        self.assertEqual(client.calls[1]["content_parts"], None)
        self.assertEqual(client.calls[0]["prompt"], "P1")
        self.assertEqual(client.calls[1]["prompt"], "P2")

if __name__ == '__main__':
    unittest.main()
