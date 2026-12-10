"""Offline protocol tests. No account, network or provider key is needed."""

import copy
import io
import json
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from cbd_lab import providers as cp


TOOL = {"name": "get_order", "description": "Read an order", "parameters": {
    "type": "object", "properties": {"order_id": {"type": "string"}}, "required": ["order_id"]}}
ARGS = {"order_id": "ORD-1001"}
HISTORY = [{"role": "user", "content": "Hello"}, {"role": "assistant", "content": "Hi"},
           {"role": "user", "content": "Look up ORD-1001."}]


def examples(provider):
    if provider in ("grok", "openai"):
        return [
            {"output": [{"type": "function_call", "call_id": "c1", "name": "get_order", "arguments": json.dumps(ARGS)}]},
            {"output": [{"type": "message", "content": [{"type": "output_text", "text": "Shipped"}]}]},
        ]
    if provider == "claude":
        return [
            {"content": [{"type": "tool_use", "id": "c1", "name": "get_order", "input": ARGS}]},
            {"content": [{"type": "text", "text": "Shipped"}]},
        ]
    if provider == "gemini":
        return [
            {"candidates": [{"content": {"role": "model", "parts": [{"thoughtSignature": "opaque_signature",
                "functionCall": {"id": "c1", "name": "get_order", "args": ARGS}}]}}]},
            {"candidates": [{"content": {"role": "model", "parts": [{"text": "Shipped"}]}}]},
        ]
    return [
        {"choices": [{"message": {"role": "assistant", "tool_calls": [{
            "id": "c1", "type": "function", "function": {"name": "get_order", "arguments": json.dumps(ARGS)}}]}}]},
        {"choices": [{"message": {"role": "assistant", "content": "Shipped"}}]},
    ]


class Protocols(unittest.TestCase):
    def test_each_provider_uses_history_and_returns_results_in_protocol_order(self):
        for provider in cp.PROVIDERS:
            with self.subTest(provider=provider):
                received, executed = [], []
                responses = iter(examples(provider))

                def fake_send(provider_id, key, path, body, session, base=None):
                    self.assertEqual((provider_id, session), (provider, "local-session"))
                    received.append(copy.deepcopy(body))
                    return next(responses)

                def execute(name, args):
                    executed.append((name, args))
                    return {"status": "delivery_verified"}

                with patch.object(cp, "_send", side_effect=fake_send):
                    reply = cp.respond(provider, "dummy-key", "test-model", "local-session",
                                       "Follow store policy", HISTORY, [TOOL], execute)
                self.assertEqual(executed, [("get_order", ARGS)])
                self.assertEqual(reply, "Shipped")
                first, second = [json.dumps(value) for value in received]
                self.assertIn("Look up ORD-1001.", first)
                self.assertIn("Follow store policy", first)
                self.assertIn('"Hi"', first)
                self.assertNotIn("delivery_verified", first)
                self.assertIn("delivery_verified", second)
                self.assertIn("c1", second)
                if provider == "gemini":
                    self.assertIn("opaque_signature", second)
                self.assertEqual(len(HISTORY), 3)

    def test_repeated_tool_calls_are_bounded_before_execution(self):
        responses = [examples("openai")[0] for _ in range(4)]
        for index, response in enumerate(responses):
            response["output"][0]["call_id"] = str(index)
        with patch.object(cp, "_send", side_effect=responses), patch("builtins.print", return_value={"ok": True}) as execute:
            with self.assertRaises(cp.ProviderError) as error:
                cp.respond("openai", "key", "model", "session", "prompt", HISTORY, [TOOL], execute)
            self.assertEqual(error.exception.code, "calls")
            self.assertEqual(execute.call_count, 3)

    def test_invalid_batch_does_not_partially_execute(self):
        response = examples("openai")[0]
        response["output"].append({**response["output"][0], "call_id": "c2", "arguments": "not json"})
        with patch.object(cp, "_send", return_value=response), patch("builtins.print") as execute:
            with self.assertRaises(cp.ProviderError):
                cp.respond("openai", "key", "model", "session", "prompt", HISTORY, [TOOL], execute)
            execute.assert_not_called()

    def test_models_are_filtered_and_paginated(self):
        responses = [{"models": [{"name": "models/demo", "supportedGenerationMethods": ["generateContent"]},
                                  {"name": "models/embedding", "supportedGenerationMethods": ["embedContent"]}],
                      "nextPageToken": "2"},
                     {"models": [{"name": "models/test", "supportedGenerationMethods": ["generateContent"]}]}]
        with patch.object(cp, "_send", side_effect=responses) as fetch:
            self.assertEqual(cp.list_models("gemini", "key"), ["demo", "test"])
            self.assertEqual(fetch.call_args.args[2], "/models?pageToken=2")

    def test_opencode_go_model_list_keeps_chat_and_metadata_free_ids(self):
        catalogue = {"object": "list", "data": [
            {"id": "third", "type": "chat", "api": {"messages": {}}},
            {"id": "second", "type": "chat", "api": {"chat-completions": {}}},
            {"id": "decision-id", "type": "decision"},
            {"id": "embedding-id", "type": "embedding"},
            {"id": "first", "object": "model"},
            {"id": "second", "type": "chat"},
        ]}
        with patch.object(cp, "_send", return_value=catalogue) as fetch:
            self.assertEqual(cp.list_models("opencode-go", "workspace-key"), ["first", "second", "third"])
            fetch.assert_called_once_with("opencode-go", "workspace-key", "/v1/models")

    def test_error_contains_no_request_or_response_data(self):
        error = HTTPError("https://provider.test/?sensitive", 401, "MY-SECRET", {}, io.BytesIO(b"secret body"))
        with patch.object(cp, "build_opener") as opener:
            opener.return_value.open.side_effect = error
            with self.assertRaises(cp.ProviderError) as caught:
                cp.list_models("openai", "my-token")
        self.assertEqual(caught.exception.code, "key")
        for sensitive in ("MY-SECRET", "secret body", "my-token", "sensitive"):
            self.assertNotIn(sensitive, str(caught.exception))

    def test_gemini_model_cannot_change_request_target(self):
        with patch.object(cp, "_send") as send:
            with self.assertRaises(cp.ProviderError):
                cp.respond("gemini", "my-key", "../files", "session", "", HISTORY, [], None)
            send.assert_not_called()

    def test_key_and_session_go_to_correct_provider(self):
        for provider in cp.PROVIDERS:
            with self.subTest(provider=provider), patch.object(cp, "build_opener") as opener:
                opener.return_value.open.return_value.__enter__.return_value.read.return_value = b'{"ok":true}'
                cp._send(provider, "secret-test-key", "/safe-path", {}, "session-A")
                req = opener.return_value.open.call_args.args[0]
                headers = {k.lower(): v for k, v in req.header_items()}
                self.assertEqual(req.full_url, cp.BASE[provider] + "/safe-path")
                key_header = {"claude": "x-api-key", "gemini": "x-goog-api-key"}.get(provider, "authorization")
                self.assertIn("secret-test-key", headers[key_header])
                self.assertEqual("x-opencode-session" in headers, provider == "opencode-go")
                self.assertNotIn(b"secret-test-key", req.data)

    def test_tool_probe_requires_round_trip_marker(self):
        with patch.object(cp, "respond", return_value="OK"):
            with self.assertRaises(cp.ProviderError):
                cp.check_connection("grok", "key", "model", "session", "tools")
        def fake(*args):
            marker = args[-1]("connection_probe", {})
            return marker["marker"]
        with patch.object(cp, "respond", side_effect=fake):
            self.assertTrue(cp.check_connection("grok", "key", "model", "session", "tools"))

    def test_local_llm_address_validation(self):
        self.assertEqual(cp.local_base(None), "http://127.0.0.1:11434/v1")
        for ok in ("http://127.0.0.1:1234/v1/", "http://localhost:11434/v1", "http://[::1]:8000/v1",
                   "http://192.168.0.10:11434/v1", "https://llm.example.com/v1"):
            with self.subTest(base=ok):
                self.assertEqual(cp.local_base(ok), ok.rstrip("/"))
        for bad in ("file:///etc/passwd", "ftp://192.168.0.10/v1", "http:///v1", "http://user:pw@127.0.0.1/v1",
                    "http://127.0.0.1:99999/v1", "http://127.0.0.1/v1?x=1", "http://127.0.0.1/v1#x", 123):
            with self.subTest(base=bad), self.assertRaises(cp.ProviderError) as caught:
                cp.local_base(bad)
            self.assertEqual(caught.exception.code, "base")

    def test_local_llm_uses_chosen_base_without_key_or_proxy(self):
        with patch.object(cp, "build_opener") as opener:
            opener.return_value.open.return_value.__enter__.return_value.read.return_value = b'{"data":[{"id":"llama3.1"}]}'
            self.assertEqual(cp.list_models("local", "", base="http://localhost:1234/v1"), ["llama3.1"])
            req = opener.return_value.open.call_args.args[0]
            self.assertEqual(req.full_url, "http://localhost:1234/v1/models")
            self.assertNotIn("authorization", {k.lower() for k, _ in req.header_items()})
            self.assertTrue(any(isinstance(h, cp.ProxyHandler) for h in opener.call_args.args))

    def test_local_llm_remote_server_sends_key_and_keeps_proxy_for_public_hosts(self):
        with patch.object(cp, "build_opener") as opener:
            opener.return_value.open.return_value.__enter__.return_value.read.return_value = b'{"data":[]}'
            cp.list_models("local", "server-key", base="https://llm.example.com/v1")
            req = opener.return_value.open.call_args.args[0]
            self.assertEqual(req.full_url, "https://llm.example.com/v1/models")
            self.assertEqual(dict(req.header_items())["Authorization"], "Bearer server-key")
            self.assertFalse(any(isinstance(h, cp.ProxyHandler) for h in opener.call_args.args))
            cp.list_models("local", "", base="http://192.168.0.10:11434/v1")
            self.assertTrue(any(isinstance(h, cp.ProxyHandler) for h in opener.call_args.args))

    def test_local_llm_chat_completions_round_trip(self):
        paths, responses = [], iter(examples("local"))

        def fake_send(provider_id, key, path, body, session, base=None):
            paths.append((path, base))
            return next(responses)

        with patch.object(cp, "_send", side_effect=fake_send):
            reply = cp.respond("local", "", "llama3.1", "s", "Follow store policy", HISTORY, [TOOL],
                               lambda name, args: {"status": "ok"}, base="http://127.0.0.1:1234/v1")
        self.assertEqual(reply, "Shipped")
        self.assertEqual(paths, [("/chat/completions", "http://127.0.0.1:1234/v1")] * 2)


if __name__ == "__main__":
    unittest.main()
