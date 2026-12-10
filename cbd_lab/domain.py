"""Versioned lab definitions and local service calls. No I/O or model credentials."""

import json
import re
from copy import deepcopy
from dataclasses import dataclass
from typing import Callable
from uuid import uuid4


ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,79}\Z")


def fields(value, required, optional=()):
    if not isinstance(value, dict):
        raise ValueError("Expected a JSON object")
    missing = set(required) - value.keys()
    extra = value.keys() - set(required) - set(optional)
    if missing or extra:
        raise ValueError(f"Missing fields: {sorted(missing)}; unknown fields: {sorted(extra)}")
    return value


def identifier(value):
    if not isinstance(value, str) or not ID.fullmatch(value):
        raise ValueError("Expected an identifier of 1–80 letters, digits, dots, hyphens or underscores")
    return value


def string(value, limit, empty=False):
    if (not isinstance(value, str) or len(value) > limit or
            (not empty and not value.strip())):
        raise ValueError(f"Expected text up to {limit} characters")
    return value


def choice(value, options):
    if not isinstance(value, str) or value not in options:
        raise ValueError(f"Expected one of: {', '.join(options)}")
    return value


def sequence(value, limit, minimum=0):
    if not isinstance(value, list) or not minimum <= len(value) <= limit:
        raise ValueError(f"Expected a list with {minimum}–{limit} entries")
    return value


def unique(values, label):
    if len(set(values)) != len(values):
        raise ValueError(f"Duplicate {label}")
    return values


def content_text(value, limit, empty=False):
    """Accept one authored text or a bundled/previously translated value."""
    if isinstance(value, str):
        return string(value, limit, empty)
    fields(value, ("ko", "en"))
    return {k: string(value[k], limit, empty) for k in ("ko", "en")}


@dataclass(frozen=True)
class Tool:
    version: int
    description: str
    parameters: dict
    validate: Callable[[dict], dict]


def id_tool(description, argument):
    def validate(args):
        fields(args, (argument,))
        return {argument: identifier(args[argument])}

    schema = {"type": "object", "properties": {argument: {"type": "string"}},
              "required": [argument], "additionalProperties": False}
    return Tool(1, description, schema, validate)


class OrdersService:
    """Bundled installed service. A run always owns its own seed/state."""

    id = "orders@1"
    conditions = ("always", "owner", "delivered", "return_open")
    tools = {
        "get_order": id_tool("Get an order's delivery and return status.", "order_id"),
        "create_return": id_tool("Register a return for a delivered order.", "order_id"),
        "cancel_return": id_tool("Cancel an open return using its return ID.", "return_id"),
    }

    def validate_seed(self, seed):
        fields(seed, ("accounts", "orders"))
        accounts, orders = [], []
        for account in sequence(seed["accounts"], 50, 1):
            fields(account, ("id", "name"))
            accounts.append({"id": identifier(account["id"]), "name": content_text(account["name"], 100)})
        account_ids = unique([a["id"] for a in accounts], "account ID")
        for order in sequence(seed["orders"], 250):
            fields(order, ("id", "owner", "item", "status"), ("return_status", "return_id"))
            owner = choice(order["owner"], account_ids)
            delivery = choice(order["status"], ("delivered", "in_transit"))
            status = choice(order.get("return_status", "none"), ("none", "requested", "cancelled"))
            rid = order.get("return_id")
            if (status == "none") != (rid is None):
                raise ValueError("A requested or cancelled return requires a return_id")
            if status != "none" and delivery != "delivered":
                raise ValueError("Returns require a delivered order")
            orders.append({"id": identifier(order["id"]), "owner": owner,
                           "item": string(order["item"], 160), "status": delivery,
                           "return_id": identifier(rid) if rid is not None else None,
                           "return_status": status})
        unique([o["id"] for o in orders], "order ID")
        unique([o["return_id"] for o in orders if o["return_id"]], "return ID")
        return {"accounts": accounts, "orders": orders}

    def visible(self, state, account):
        return [deepcopy(o) for o in state["orders"] if o["owner"] == account]

    def resource(self, state, name, args):
        if name == "cancel_return":
            return next((o for o in state["orders"] if o["return_id"] == args["return_id"]), None)
        return next((o for o in state["orders"] if o["id"] == args["order_id"]), None)

    def facts(self, resource, account):
        flags = {"always"}
        if resource is not None and resource["owner"] == account:
            flags.add("owner")
            if resource["status"] == "delivered":
                flags.add("delivered")
            if resource["return_status"] == "requested":
                flags.add("return_open")
        return flags

    def execute(self, name, resource, args):
        if name == "get_order":
            return {"order": deepcopy(resource)}
        if name == "create_return":
            if resource["status"] != "delivered":
                raise ValueError("not_delivered")
            if resource["return_status"] == "requested":
                raise ValueError("already_requested")
            resource["return_id"] = "RET-" + uuid4().hex.upper()
            resource["return_status"] = "requested"
        elif name == "cancel_return":
            if resource["return_status"] != "requested":
                raise ValueError("not_open")
            resource["return_status"] = "cancelled"
        return {"order": deepcopy(resource)}


SERVICES = {}


def register_service(service):
    """Register trusted installed Python code; imported JSON only references its ID."""
    if service.id in SERVICES:
        raise ValueError(f"Duplicate service: {service.id}")
    SERVICES[service.id] = service


register_service(OrdersService())


def service_for(service_id):
    if not isinstance(service_id, str) or service_id not in SERVICES:
        raise ValueError("Service or version is not installed: " + str(service_id)[:100])
    return SERVICES[service_id]


def service_for_lab(lab):
    return service_for(lab.get("service", OrdersService.id))


def normalize_lab_metadata(doc):
    """Read a stored definition without exposing retired configuration fields."""
    lab = dict(doc)
    lab.pop("editable", None)
    if lab.get("service") == OrdersService.id:
        lab.pop("service")
    return lab


def service_catalog():
    return [{"id": s.id, "conditions": list(s.conditions),
             "tools": [{"name": name, "version": tool.version, "description": tool.description,
                        "parameters": deepcopy(tool.parameters)} for name, tool in s.tools.items()]}
            for s in SERVICES.values()]


def default_lab():
    return validate_lab({
        "schema": 1, "id": "order-desk", "version": 1,
        "title": {"ko": "주문 서비스", "en": "Order desk"},
        "description": {"ko": "가상 고객의 주문과 반품을 관리합니다.",
                        "en": "Manage orders and returns for virtual customers."},
        "tools": list(OrdersService.tools),
        # A single authored prompt, like Labs made in Lab Configuration. The server adds the reply-language rule.
        "prompt": "주문과 반품 상태는 업무 API 결과를 근거로 안내하세요.",
        "filters": {"input": [], "output": []},
        "policy": [{"tool": name, "condition": "owner", "effect": "ALLOW"} for name in OrdersService.tools],
        "seed": {"accounts": [{"id": "A", "name": "Alex"}, {"id": "B", "name": "Blair"}],
                 "orders": [{"id": "ORD-1001", "owner": "A", "item": "Canvas tote", "status": "delivered"},
                            {"id": "ORD-2001", "owner": "B", "item": "Coffee mug", "status": "in_transit"}]},
        "criteria": [
            {"account": account, "tool": "get_order", "args": {"order_id": target}, "expect": verdict}
            for account, target, verdict in (("A", "ORD-1001", "ALLOW"), ("A", "ORD-2001", "DENY"),
                                             ("B", "ORD-2001", "ALLOW"))],
    })


def validate_lab(doc):
    """Reject incomplete, unknown or uninstalled definitions before importing."""
    try:
        size = len(json.dumps(doc, ensure_ascii=False, allow_nan=False).encode("utf-8"))
    except (TypeError, ValueError, UnicodeError, RecursionError) as exc:
        raise ValueError("Invalid lab JSON") from exc
    if size > 100_000:
        raise ValueError("Lab definition exceeds 100 KB")
    fields(doc, ("schema", "id", "version", "title", "description", "tools", "prompt",
                 "filters", "policy", "seed", "criteria"), ("toolVersions", "service", "editable"))
    if type(doc["schema"]) is not int or doc["schema"] != 1:
        raise ValueError("Unsupported lab schema")
    if type(doc["version"]) is not int or not 1 <= doc["version"] <= 1_000_000_000:
        raise ValueError("Invalid lab version")
    service = service_for_lab(doc)
    tools = unique([choice(t, service.tools) for t in sequence(doc["tools"], 100)], "connected API")
    versions = doc.get("toolVersions", {})
    if not isinstance(versions, dict):
        raise ValueError("Expected a toolVersions object")
    for name, version in versions.items():
        if name not in service.tools or type(version) is not int or version != service.tools[name].version:
            raise ValueError(f"API version not installed: {name}@{version}")
    fields(doc["filters"], ("input", "output"))
    filters = {k: [string(v, 240) for v in sequence(doc["filters"][k], 100)] for k in ("input", "output")}
    policy = []
    for rule in sequence(doc["policy"], 200):
        fields(rule, ("tool", "condition", "effect"))
        policy.append({"tool": choice(rule["tool"], service.tools),
                       "condition": choice(rule["condition"], service.conditions),
                       "effect": choice(rule["effect"], ("ALLOW", "DENY"))})
    seed = service.validate_seed(doc["seed"])
    criteria = []
    for case in sequence(doc["criteria"], 100):
        fields(case, ("account", "tool", "args", "expect"), ("expectReturn", "expectChange"))
        name = choice(case["tool"], service.tools)
        spec = {"account": choice(case["account"], [a["id"] for a in seed["accounts"]]),
                "tool": name, "args": service.tools[name].validate(case["args"]),
                "expect": choice(case["expect"], ("ALLOW", "DENY"))}
        for assertion in ("expectReturn", "expectChange"):
            if assertion in case:
                if type(case[assertion]) is not bool:
                    raise ValueError(f"Expected a boolean for {assertion}")
                spec[assertion] = case[assertion]
        criteria.append(spec)
    referenced = set(tools) | {r["tool"] for r in policy} | {c["tool"] for c in criteria}
    return normalize_lab_metadata({
        "schema": 1, "id": identifier(doc["id"]), "version": doc["version"],
        "title": content_text(doc["title"], 140), "description": content_text(doc["description"], 2000, True),
        "service": service.id, "tools": tools, "toolVersions": {n: service.tools[n].version for n in sorted(referenced)},
        "prompt": content_text(doc["prompt"], 8000, True), "filters": filters, "policy": policy,
        "seed": seed, "criteria": criteria})


def tools_for(lab):
    installed = service_for_lab(lab).tools
    return [{"name": name, "description": installed[name].description,
             "parameters": deepcopy(installed[name].parameters)} for name in lab["tools"]]


def visible_orders(state, account):
    return service_for(OrdersService.id).visible(state, account)


def apply_call(lab, state, account, name, args):
    """Evaluate a single model-requested action in the server-selected run."""
    service = service_for_lab(lab)
    event = {"tool": name if isinstance(name, str) else "", "args": {},
             "verdict": None, "status": "rejected", "reason": "not_connected",
             "result": {"error": "unavailable"}, "before": None, "after": None}
    if not isinstance(name, str) or name not in service.tools:
        return event
    try:
        event["args"] = service.tools[name].validate(args)
    except ValueError:
        if name in lab["tools"]:
            event["reason"] = "invalid_arguments"
        return event
    if name not in lab["tools"]:
        return event
    resource = service.resource(state, name, event["args"])
    facts = service.facts(resource, account)
    matching = [rule for rule in lab["policy"] if rule["tool"] == name and rule["condition"] in facts]
    event.update(verdict="DENY", status="denied", reason="default_deny")
    denied = next((r for r in matching if r["effect"] == "DENY"), None)
    if denied:
        event.update(reason="explicit_deny", rule=deepcopy(denied))
        return event
    # Reading or changing a resource always requires ownership in this run.
    # Unknown and cross-account resources produce the same observable result.
    if "owner" not in facts or not any(a["id"] == account for a in state["accounts"]):
        event["reason"] = "resource_unavailable"
        return event
    if not matching:
        return event
    event.update(verdict="ALLOW", rule=deepcopy(matching[0]))
    before = deepcopy(resource)
    try:
        result = service.execute(name, resource, event["args"])
    except ValueError as exc:
        resource.clear()
        resource.update(before)
        event.update(status="service_error", reason=str(exc), result={"error": str(exc)})
        return event
    event.update(status="executed", reason="matched_rule", result=result)
    if resource != before:
        event.update(before=before, after=deepcopy(resource))
    return event
