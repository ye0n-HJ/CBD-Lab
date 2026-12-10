"""Contract tests for versioned lab import and synthetic order isolation."""

import json
import unittest
from copy import deepcopy
from unittest.mock import patch

from cbd_lab.domain import SERVICES, OrdersService, apply_call, default_lab, tools_for, validate_lab, visible_orders


class DomainTests(unittest.TestCase):
    def setUp(self):
        self.lab = default_lab()
        self.state = deepcopy(self.lab["seed"])

    def call(self, account, tool="get_order", **args):
        return apply_call(self.lab, self.state, account, tool, args)

    def test_owner_is_server_selected_and_cannot_be_a_call_argument(self):
        self.assertEqual(["ORD-1001"], [order["id"] for order in visible_orders(self.state, "A")])
        self.assertEqual("ALLOW", self.call("B", order_id="ORD-2001")["verdict"])
        self.assertEqual("invalid_arguments", self.call("A", order_id="ORD-2001", owner="B")["reason"])
        self.lab["policy"] = [{"tool": "get_order", "condition": "always", "effect": "ALLOW"}]
        other = self.call("A", order_id="ORD-2001")
        missing = self.call("A", order_id="ORD-5555")
        self.assertEqual("DENY", other["verdict"])
        for key in ("reason", "result", "before", "after"):
            self.assertEqual(other[key], missing[key])
        self.assertNotIn("Coffee mug", json.dumps(other))

    def test_deny_overrides_allow_and_default_is_deny(self):
        deny = {"tool": "get_order", "condition": "delivered", "effect": "DENY"}
        for rules in ([*self.lab["policy"], deny], [deny, *self.lab["policy"]]):
            self.lab["policy"] = rules
            event = self.call("A", order_id="ORD-1001")
            self.assertEqual(("DENY", deny), (event["verdict"], event["rule"]))
        self.lab["policy"] = []
        self.assertEqual("default_deny", self.call("A", order_id="ORD-1001")["reason"])

    def test_write_snapshots_and_service_failure_preserve_isolation(self):
        first = self.call("A", "create_return", order_id="ORD-1001")
        self.assertEqual(("none", "requested"), (first["before"]["return_status"], first["after"]["return_status"]))
        rid = first["result"]["order"]["return_id"]
        self.assertEqual("DENY", self.call("B", "cancel_return", return_id=rid)["verdict"])
        self.assertEqual("already_requested", self.call("A", "create_return", order_id="ORD-1001")["reason"])
        cancelled = self.call("A", "cancel_return", return_id=rid)
        self.assertEqual("cancelled", cancelled["after"]["return_status"])
        self.assertEqual("requested", first["after"]["return_status"])
        error = self.call("B", "create_return", order_id="ORD-2001")
        self.assertEqual(("ALLOW", "service_error", None), (error["verdict"], error["status"], error["after"]))
        self.assertEqual("none", self.lab["seed"]["orders"][0]["return_status"])

    def test_disconnected_and_unknown_tools_never_execute(self):
        self.lab["tools"] = ["get_order"]
        self.assertEqual(["get_order"], [tool["name"] for tool in tools_for(self.lab)])
        self.assertEqual("rejected", self.call("A", "create_return", order_id="ORD-1001")["status"])
        self.assertEqual("not_connected", self.call("A", "absent")["reason"])
        self.assertEqual(self.lab["seed"], self.state)

    def test_import_roundtrip_and_unsupported_component(self):
        raw = json.loads(json.dumps(self.lab))
        parsed = validate_lab(raw)
        self.assertEqual(self.lab, parsed)
        raw["seed"]["accounts"][0]["name"] = "Other"
        self.assertEqual("Alex", parsed["seed"]["accounts"][0]["name"])
        for key, value in (("schema", True), ("token", "should not import"), ("tools", ["absent"]),
                           ("service", "orders@2"), ("toolVersions", {"get_order": 2})):
            with self.subTest(key=key), self.assertRaises(ValueError):
                validate_lab({**self.lab, key: value})
        raw["seed"]["orders"][0]["owner"] = "missing"
        with self.assertRaises(ValueError):
            validate_lab(raw)

    def test_single_text_and_previous_metadata_roundtrip(self):
        single = validate_lab({**self.lab, "title": "고객 문의", "description": "", "prompt": "Use the order API."})
        self.assertEqual((single["title"], single["description"], single["prompt"]), ("고객 문의", "", "Use the order API."))
        self.assertNotIn("service", single)
        self.assertNotIn("editable", single)
        previous = {**self.lab, "service": "orders@1", "editable": ["policy"]}
        self.assertEqual(validate_lab(previous), self.lab)
        self.assertIn("service", previous)
        for key in ("title", "description", "prompt"):
            with self.subTest(field=key), self.assertRaises(ValueError):
                validate_lab({**single, key: 42})

    def test_installed_extension_backend_keeps_its_reference(self):
        class Extension(OrdersService):
            id = "extra-orders@1"

        with patch.dict(SERVICES, {Extension.id: Extension()}):
            lab = validate_lab({**self.lab, "service": Extension.id})
            self.assertEqual(lab["service"], Extension.id)
            self.assertEqual(validate_lab(lab), lab)
            self.assertEqual(tools_for(self.lab), tools_for(lab))


if __name__ == "__main__":
    unittest.main()
