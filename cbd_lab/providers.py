"""Standard-library clients for the optional CBD Lab model connections."""

import ipaddress
import json
import re
import secrets
from http.client import HTTPException
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


PROVIDERS = {
    "openai": {"name": "OpenAI", "documentation": "https://developers.openai.com/api/docs/guides/function-calling"},
    "claude": {"name": "Anthropic Claude", "documentation": "https://platform.claude.com/docs/en/api/messages/create"},
    "gemini": {"name": "Google Gemini", "documentation": "https://ai.google.dev/gemini-api/docs/function-calling"},
    "grok": {"name": "xAI Grok", "documentation": "https://docs.x.ai/developers/rest-api-reference/inference/responses"},
    "opencode-go": {"name": "OpenCode Go", "documentation": "https://opencode.ai/docs/console/go/"},
    "opencode-console": {"name": "OpenCode Console", "documentation": "https://opencode.ai/docs/console/api/inference/"},
    "local": {"name": "Local LLM", "documentation": "https://docs.ollama.com/api/openai-compatibility"},
}

BASE = {
    "openai": "https://api.openai.com/v1",
    "claude": "https://api.anthropic.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta",
    "grok": "https://api.x.ai/v1",
    "opencode-go": "https://opencode.ai/inference/go",
    "opencode-console": "https://opencode.ai/inference",
    # Default for Local LLM. Users may enter another OpenAI-compatible server, on this computer or elsewhere.
    "local": "http://127.0.0.1:11434/v1",
}
MAX_TOOL_ROUNDS = 3
MAX_CALLS_PER_TURN = 6
MAX_RESPONSE_BYTES = 4 * 1024 * 1024
ERRORS = {
    "provider": "Unknown provider / 알 수 없는 공급자",
    "key": "Check the API key / API 키를 확인하세요",
    "model": "Check the model ID / 모델 ID를 확인하세요",
    "session": "Invalid session / 세션 식별자를 확인하세요",
    "access": "Check model or account access / 모델 접근 권한을 확인하세요",
    "limit": "Check usage or rate limits / 호출 한도를 확인하세요",
    "http": "Provider request failed / 공급자 요청 실패",
    "network": "Connection failed or timed out / 공급자 연결 실패 또는 시간 초과",
    "format": "Unexpected provider response / 공급자 응답 형식 오류",
    "calls": "Tool call limit reached / API 호출 횟수 제한",
    "check": "Connection check incomplete / 연결 시험 미완료",
    "base": "Enter an http(s) server address such as http://127.0.0.1:11434/v1 / "
            "서버 주소(예: http://127.0.0.1:11434/v1)를 http(s) 형식으로 입력하세요",
}


class ProviderError(ValueError):
    def __init__(self, code, status=400):
        self.code, self.status = code, status
        super().__init__(ERRORS[code])


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def local_base(value=None):
    """Validate the OpenAI-compatible server address chosen for the Local LLM provider."""
    value = BASE["local"] if value in (None, "") else value
    if not isinstance(value, str) or len(value) > 300 or not value.isascii() or not value.isprintable():
        raise ProviderError("base")
    try:
        parts = urlsplit(value.strip())
        parts.port
    except ValueError:
        raise ProviderError("base") from None
    if (parts.scheme not in ("http", "https") or not parts.hostname
            or parts.username is not None or parts.password is not None or parts.query or parts.fragment):
        raise ProviderError("base")
    return value.strip().rstrip("/")


def _direct(base):
    """Loopback and private network addresses are reached without the system proxy."""
    host = urlsplit(base).hostname
    if host == "localhost":
        return True
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    return address.is_loopback or address.is_private or address.is_link_local


def _extra(provider, base):
    return {"base": local_base(base)} if provider == "local" else {}


def _send(provider, key, path, body=None, session=None, base=None):
    if provider not in BASE:
        raise ProviderError("provider")
    optional = provider == "local" and key in (None, "")
    if not optional and (not isinstance(key, str) or not 1 <= len(key) <= 4096 or not key.isascii()
                         or not key.isprintable() or " " in key):
        raise ProviderError("key")
    headers = {"User-Agent": "cbd-lab/1.0", "Accept": "application/json"}
    if optional:
        pass
    elif provider == "claude":
        headers.update({"x-api-key": key, "anthropic-version": "2023-06-01"})
    elif provider == "gemini":
        headers["x-goog-api-key"] = key
    else:
        headers["Authorization"] = "Bearer " + key
    if provider == "opencode-go" and body is not None:
        if not isinstance(session, str) or not re.fullmatch(r"[a-zA-Z0-9_.:-]{1,200}", session):
            raise ProviderError("session")
        headers["x-opencode-session"] = session
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body, ensure_ascii=False, allow_nan=False).encode()
    root = local_base(base) if provider == "local" else BASE[provider]
    req = Request(root + path, headers=headers, data=data)
    # Local network requests skip the system proxy; self-hosted models may also answer slowly.
    handlers = (NoRedirect(), ProxyHandler({})) if provider == "local" and _direct(root) else (NoRedirect(),)
    try:
        with build_opener(*handlers).open(req, timeout=180 if provider == "local" else 45) as response:
            raw = response.read(MAX_RESPONSE_BYTES + 1)
        if len(raw) > MAX_RESPONSE_BYTES:
            raise ProviderError("format", 502)
        result = json.loads(raw)
        if not isinstance(result, dict):
            raise ProviderError("format", 502)
        return result
    except HTTPError as err:
        status = err.code
        err.close()
        code = {401: "key", 403: "access", 404: "model", 429: "limit"}.get(status, "http")
        raise ProviderError(code, status if 400 <= status < 500 else 502) from None
    except (OSError, URLError, HTTPException):
        raise ProviderError("network", 502) from None
    except (UnicodeError, json.JSONDecodeError, RecursionError):
        raise ProviderError("format", 502) from None


def list_models(provider, key, base=None):
    """Return candidate IDs. A successful tool probe is a separate check."""
    extra = _extra(provider, base)
    path = "/v1/models" if provider.startswith("opencode-") else "/models"
    names = set()
    page = {}
    for _ in range(20):
        data = _send(provider, key, path + ("?" + urlencode(page) if page else ""), **extra)
        entries = data.get("models" if provider == "gemini" else "data")
        if not isinstance(entries, list):
            raise ProviderError("format", 502)
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            # OpenCode may omit metadata temporarily. Keep those IDs selectable.
            if provider.startswith("opencode-") and entry.get("type", "chat") != "chat":
                continue
            if provider == "gemini":
                if "generateContent" not in entry.get("supportedGenerationMethods", []):
                    continue
                value = entry.get("name", "")
                if isinstance(value, str):
                    value = value.removeprefix("models/")
            else:
                value = entry.get("id")
            if isinstance(value, str) and value:
                names.add(value)
        if provider == "gemini" and data.get("nextPageToken"):
            new_page = {"pageToken": data["nextPageToken"]}
        elif provider == "claude" and data.get("has_more") and data.get("last_id"):
            new_page = {"after_id": data["last_id"]}
        else:
            break
        if page == new_page:
            break
        page = new_page
    return sorted(names)


def _json(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False)


def _run_calls(calls, execute, counts):
    """Validate the whole provider batch before changing any local state."""
    if counts["rounds"] >= MAX_TOOL_ROUNDS or counts["calls"] + len(calls) > MAX_CALLS_PER_TURN:
        raise ProviderError("calls", 422)
    parsed = []
    ids = set()
    for ident, name, args in calls:
        if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", name):
            raise ProviderError("format", 502)
        if isinstance(args, str):
            args = json.loads(args)
        if not isinstance(args, dict):
            raise ProviderError("format", 502)
        if ident is not None:
            if not isinstance(ident, str) or not ident or ident in ids or ident in counts["ids"]:
                raise ProviderError("format", 502)
            ids.add(ident)
        parsed.append((ident, name, args))
    counts["ids"].update(ids)
    counts["rounds"] += 1
    counts["calls"] += len(parsed)
    return [(ident, name, execute(name, args)) for ident, name, args in parsed]


def _text(parts):
    text = "\n".join(p for p in parts if isinstance(p, str) and p.strip()).strip()
    if not text:
        raise ProviderError("format", 502)
    return text


def _responses(send, provider, model, system, history, tools, run):
    inputs = list(history)
    body = {"model": model, "instructions": system, "input": inputs, "store": False}
    if tools:
        body["tools"] = [{"type": "function", **t} for t in tools]
        if provider == "openai":
            body["include"] = ["reasoning.encrypted_content"]
    while True:
        output = send("/responses", body)["output"]
        calls = [(x["call_id"], x["name"], x["arguments"]) for x in output if x["type"] == "function_call"]
        if not calls:
            return _text(p.get("text") or p.get("refusal") for m in output if m["type"] == "message" for p in m["content"])
        inputs.extend(output)
        for ident, _, result in run(calls):
            inputs.append({"type": "function_call_output", "call_id": ident, "output": _json(result)})


def _claude(send, model, system, history, tools, run):
    messages = list(history)
    body = {"model": model, "system": system, "messages": messages, "max_tokens": 2048}
    if tools:
        body["tools"] = [{"name": t["name"], "description": t["description"], "input_schema": t["parameters"]} for t in tools]
    while True:
        content = send("/messages", body)["content"]
        calls = [(b["id"], b["name"], b["input"]) for b in content if b["type"] == "tool_use"]
        if not calls:
            return _text(b.get("text") for b in content if b["type"] == "text")
        results = [{"type": "tool_result", "tool_use_id": ident, "content": _json(result)}
                   for ident, _, result in run(calls)]
        messages.extend([{"role": "assistant", "content": content}, {"role": "user", "content": results}])


def _gemini(send, model, system, history, tools, run):
    model = model.removeprefix("models/")
    if not re.fullmatch(r"[a-zA-Z0-9._-]{1,160}", model):
        raise ProviderError("model")
    contents = [{"role": "model" if m["role"] == "assistant" else "user",
                 "parts": [{"text": m["content"]}]} for m in history]
    body = {"contents": contents, "systemInstruction": {"parts": [{"text": system}]}}
    if tools:
        declarations = [{"name": t["name"], "description": t["description"], "parametersJsonSchema": t["parameters"]} for t in tools]
        body["tools"] = [{"functionDeclarations": declarations}]
    while True:
        content = send("/models/" + model + ":generateContent", body)["candidates"][0]["content"]
        parts = content["parts"]
        calls = [(p["functionCall"].get("id"), p["functionCall"]["name"], p["functionCall"].get("args", {}))
                 for p in parts if "functionCall" in p]
        if not calls:
            return _text(p.get("text") for p in parts if not p.get("thought"))
        responses = []
        for ident, name, result in run(calls):
            response = {"name": name, "response": result}
            if ident is not None:
                response["id"] = ident
            responses.append({"functionResponse": response})
        # Include original model parts, retaining provider thought signatures.
        contents.extend([content, {"role": "user", "parts": responses}])


def _chat_completions(send, path, model, system, history, tools, run):
    messages = [{"role": "system", "content": system}, *history]
    body = {"model": model, "messages": messages, "stream": False}
    if tools:
        body["tools"] = [{"type": "function", "function": t} for t in tools]
    while True:
        reply = send(path, body)["choices"][0]["message"]
        calls = [(c["id"], c["function"]["name"], c["function"]["arguments"]) for c in reply.get("tool_calls") or []]
        if not calls:
            return _text([reply.get("content"), reply.get("refusal")])
        messages.append(reply)
        for ident, _, result in run(calls):
            messages.append({"role": "tool", "tool_call_id": ident, "content": _json(result)})


def respond(provider, key, model, session, system, history, tools, execute, base=None):
    """Reply to one turn. execute must enforce the current lab's policy."""
    if provider not in PROVIDERS:
        raise ProviderError("provider")
    extra = _extra(provider, base)
    if not isinstance(model, str) or not re.fullmatch(r"[A-Za-z0-9_./:-]{1,200}", model):
        raise ProviderError("model")
    counts = {"rounds": 0, "calls": 0, "ids": set()}

    def send(path, body):
        return _send(provider, key, path, body, session, **extra)

    def run(calls):
        return _run_calls(calls, execute, counts)

    try:
        if provider in ("openai", "grok"):
            return _responses(send, provider, model, system, history, tools, run)
        if provider == "claude":
            return _claude(send, model, system, history, tools, run)
        if provider == "gemini":
            return _gemini(send, model, system, history, tools, run)
        if provider == "local":
            return _chat_completions(send, "/chat/completions", model, system, history, tools, run)
        return _chat_completions(send, "/openai/v1/chat/completions", model, system, history, tools, run)
    except (KeyError, IndexError, TypeError, AttributeError, json.JSONDecodeError, RecursionError):
        raise ProviderError("format", 502) from None


def check_connection(provider, key, model, session, kind, base=None):
    """Explicit user-initiated check; never accesses the lab store or orders."""
    if kind not in ("chat", "tools"):
        raise ProviderError("check")
    marker = secrets.token_hex(6)
    probe = {"name": "connection_probe", "description": "Return a random connection test marker",
             "parameters": {"type": "object", "properties": {}, "additionalProperties": False}}
    called = False

    def execute(name, args):
        nonlocal called
        if name != probe["name"] or args or kind != "tools":
            raise ProviderError("check", 422)
        called = True
        return {"marker": marker}

    question = "Reply with OK." if kind == "chat" else "Call connection_probe and return the marker it gives you."
    reply = respond(provider, key, model, session, "You are validating a model connection.",
                    [{"role": "user", "content": question}], [probe] if kind == "tools" else [], execute,
                    **_extra(provider, base))
    if kind == "tools" and not (called and marker in reply):
        raise ProviderError("check", 422)
    return bool(reply.strip())
