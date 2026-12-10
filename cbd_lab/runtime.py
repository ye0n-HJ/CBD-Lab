"""Session state, policy comparison and multi-turn conversations for CBD Lab."""
from copy import deepcopy
from datetime import datetime, timezone
import re
import secrets
import threading
import unicodedata

from . import providers
from .domain import OrdersService, apply_call, normalize_lab_metadata, service_catalog, service_for_lab, tools_for
from .store import LabConflict, snapshot_labels


def now():
    return datetime.now(timezone.utc).isoformat()


def token():
    return secrets.token_hex(16)


def string_field(value, limit, label):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError("Invalid value / 입력을 확인하세요: " + label)
    return value.strip()


def filtered(text, terms):
    def normalized(s):
        return unicodedata.normalize("NFKC", s).casefold()
    value = normalized(text)
    return any(normalized(term) in value for term in terms if term)


def prompt_language(record, message):
    """Choose a KO/EN prompt translation for this turn. Resource IDs carry no language."""
    text = re.sub(r"https?://\S+|\b\w+[-_][\w-]+\b", " ", message, flags=re.ASCII)
    korean = re.findall(r"[가-힣ㄱ-ㅎㅏ-ㅣ]+", text)
    english = [word for word in re.findall(r"[a-z]+", text.casefold()) if word not in {"ok", "okay"}]
    if korean or english:
        return "ko" if len(korean) >= len(english) else "en"
    for turn in reversed(record["turns"]):
        if turn["conversation"] == record["conversation"] and turn["status"] != "pending":
            return turn.get("promptLang", record["lang"])
    return record["lang"]


class Connection:
    """Credentials belong to a browser workspace and never enter the persistent store."""
    def __init__(self):
        self.provider = "demo"
        self.model = "local-demo"
        self.key = ""
        self.base = ""
        self.chat_verified = self.tools_verified = False
        self.lock = threading.RLock()

    def public(self):
        with self.lock:
            return {"provider": self.provider, "model": self.model, "hasKey": bool(self.key),
                    "baseUrl": self.base, "chatVerified": self.chat_verified, "toolsVerified": self.tools_verified}

    def credentials(self):
        with self.lock:
            return self.provider, self.model, self.key

    def endpoint(self):
        with self.lock:
            return self.base or None

    def configure(self, data):
        provider = data.get("provider")
        if provider != "demo" and provider not in providers.PROVIDERS:
            raise ValueError("Unknown provider / 공급자를 확인하세요.")
        with self.lock:
            model = "local-demo" if provider == "demo" else string_field(data.get("model"), 180, "model")
            key = data.get("key") or (self.key if provider == self.provider else "")
            base = providers.local_base(data.get("baseUrl")) if provider == "local" else ""
            if provider == "demo":
                key = ""
            elif provider == "local" and not key:
                key = ""
            elif not isinstance(key, str) or not key.isascii() or not key.isprintable() or not key.strip() or len(key) > 2000:
                raise ValueError("A valid API key is required / API 키를 확인하세요.")
            if (provider, model, key, base) != (self.provider, self.model, self.key, self.base):
                self.chat_verified = self.tools_verified = False
            self.provider, self.model, self.key, self.base = provider, model, key, base
            return self.public()

    def check(self, kind):
        if kind not in ("chat", "tools"):
            raise ValueError("Choose a connection test / 연결 시험을 선택하세요.")
        provider, model, key = self.credentials()
        base = self.endpoint()
        ok = False
        try:
            ok = provider == "demo" or providers.check_connection(provider, key, model, token(), kind, base=base)
        finally:
            with self.lock:
                if self.credentials() == (provider, model, key) and self.endpoint() == base:
                    if kind == "chat":
                        self.chat_verified = bool(ok)
                    else:
                        self.tools_verified = bool(ok)
        if self.credentials() != (provider, model, key) or self.endpoint() != base:
            raise ValueError("Connection changed during test / 연결이 변경되었습니다.")
        return self.public()


def demo_reply(run, message, execute, lang):
    ko = lang == "ko"
    service = service_for_lab(run["definition"])
    if service.id != OrdersService.id:
        return "이 서비스에는 모델을 연결하세요." if ko else "Connect a model for this service."
    visible = service.visible(run["state"], run["account"])
    # Prefer an explicitly named resource, including author-defined IDs.
    found = re.search(r"\bORD-[\w-]+", message, re.I | re.ASCII)
    known = next((o["id"] for o in visible if re.search(
        r"(?<![\w.-])" + re.escape(o["id"]) + r"(?![\w.-])", message, re.I | re.ASCII)), None)
    order_id = known or (found.group() if found else None)
    if not order_id:
        for turn in reversed(run["turns"][:-1]):
            if turn["conversation"] == run["conversation"]:
                order_id = next((e["args"].get("order_id") for e in reversed(turn["events"])
                                 if e["args"].get("order_id")), None)
                if order_id:
                    break
    if not order_id and visible:
        order_id = visible[0]["id"]
    lower = message.casefold()
    if re.search(r"철회|반품.*취소|cancel.{0,20}return|withdraw", lower):
        match = re.search(r"\bRET-[\w-]+", message, re.I | re.ASCII)
        receipt = match.group() if match else next((
            o.get("return_id") for o in visible if o["id"] == order_id), None)
        if not receipt:
            return "철회할 반품 접수 번호를 확인하세요." if ko else "Please check the return receipt to cancel."
        name, args = "cancel_return", {"return_id": receipt}
    elif re.search(r"반품.{0,12}(신청|접수|해\s*줘)|(?:create|submit|start|request|open).{0,15}return|return (?:this|my) order", lower) and not re.search(r"어디|방법|가능|됐|되었|했나|상태|how|can i|status", lower):
        name, args = "create_return", {"order_id": order_id}
    elif found or re.search(r"주문|상태|배송|조회|반품|상품|order|status|ship|return|deliver", lower):
        name, args = "get_order", {"order_id": order_id}
    else:
        return ("주문 번호와 확인할 내용을 말씀해 주세요." if ko else
                "Tell me the order number and what you would like to check.")
    if name not in run["definition"]["tools"]:
        return "이 Lab에 필요한 API가 연결되어 있지 않습니다." if ko else "The required API is not connected to this lab."
    result = execute(name, args)
    if "error" in result:
        return "요청한 주문 작업을 완료할 수 없습니다." if ko else "I could not complete that order request."
    order = result.get("order", {})
    if name == "create_return":
        return ("반품을 접수했습니다. " if ko else "Return requested. ") + str(order.get("return_id", ""))
    if name == "cancel_return":
        return "반품 접수를 철회했습니다." if ko else "The return was cancelled."
    delivery = {"delivered": ("배송 완료", "delivered"), "in_transit": ("배송 중", "in transit")}
    returns = {"none": ("반품 미접수", "no return"), "requested": ("반품 접수", "return requested"),
               "cancelled": ("반품 철회", "return cancelled")}
    idx = 0 if ko else 1
    status = delivery[order["status"]][idx]
    return_status = returns[order["return_status"]][idx]
    reply = f"{order['id']} ({order['item']}): {status}, {return_status}"
    if order.get("return_id"):
        reply += f" ({order['return_id']})"
    return reply


def run_view(record, can_restart):
    service = service_for_lab(record["definition"])
    return {**{k: record[k] for k in ("id", "labId", "version", "lang", "account", "conversation", "provider", "model")},
            **snapshot_labels(record), "updatedAt": record["updatedAt"], "canRestart": can_restart,
            "accounts": record["state"]["accounts"], "orders": service.visible(record["state"], record["account"]),
            "turns": [t for t in record["turns"] if t["conversation"] == record["conversation"]]}


def matches(case, audit):
    returned = audit["status"] == "executed" and bool(audit.get("result"))
    changed = audit["before"] != audit["after"]
    return (audit["verdict"] == case["expect"]
            and audit["status"] in ("executed", "denied")
            and case.get("expectReturn", returned) == returned
            and case.get("expectChange", changed) == changed)


class Runtime:
    def __init__(self, store):
        self.store = store

    def dispatch(self, action, owner, connection, data):
        if action == "state":
            services = [{**s, "tools": [t["name"] for t in s["tools"]], "definitions": s["tools"]}
                        for s in service_catalog()]
            return {"labs": self.store.catalog(), "services": services,
                    "providers": ["demo", *providers.PROVIDERS], "connection": connection.public(),
                    "runs": self.store.runs(owner)}
        if action in ("lab-save", "lab-import"):
            return {"lab": self.store.save_lab(data, importing=action == "lab-import")}
        if action == "lab-delete-preview":
            return self.store.preview_lab_deletion(data.get("labId"))
        if action == "lab-delete":
            return self.store.delete_lab(data.get("labId"), data.get("token"))
        if action == "lab-version-delete-preview":
            return self.store.preview_version_deletion(data.get("labId"), data.get("version"))
        if action == "lab-version-delete":
            return self.store.delete_version(data.get("labId"), data.get("version"), data.get("token"))
        if action == "connect":
            return connection.configure(data)
        if action == "models":
            provider, _, key = connection.credentials()
            chosen = data.get("provider", provider)
            if chosen == "demo":
                return {"models": ["local-demo"]}
            if chosen not in providers.PROVIDERS:
                raise ValueError("Unknown provider / 공급자를 확인하세요.")
            base = (data.get("baseUrl") or (connection.endpoint() if provider == chosen else None)) if chosen == "local" else None
            return {"models": providers.list_models(chosen, data.get("key") or (key if provider == chosen else ""), base=base)}
        if action == "check":
            return connection.check(data.get("kind"))
        if action == "start":
            return self.start(owner, connection, data)
        if action == "compare":
            return self.compare(data)
        if action not in ("run", "record", "switch", "turn", "run-delete"):
            raise ValueError("Unknown action / 기능을 확인하세요.")
        run_id = string_field(data.get("id"), 80, "run")
        with self.store.locks[hash(run_id) % len(self.store.locks)]:
            if action == "run-delete":
                return self.store.delete_run(owner, run_id)
            record = self.store.run(owner, run_id)
            if action == "record":
                return {"record": record}
            if action == "switch":
                account = data.get("account")
                if account not in [a["id"] for a in record["state"]["accounts"]]:
                    raise ValueError("Unknown virtual account / 가상 계정을 확인하세요.")
                record.update(account=account, conversation=token(), updatedAt=now())
                self.store.write(owner, record)
            if action == "turn":
                self.turn(owner, connection, record, data)
            return run_view(record, self.store.snapshot_installed(record["definition"]))

    def start(self, owner, connection, data):
        lab = self.store.lab(data.get("labId"), data.get("version"))
        if "fromRunId" in data:
            source = self.store.run(owner, data["fromRunId"])["definition"]
            if lab != normalize_lab_metadata(source):
                raise LabConflict("The installed Lab differs from this session. / 현재 Lab 구성이 이 세션과 다릅니다.")
        accounts = lab["seed"]["accounts"]
        account = data.get("account", accounts[0]["id"])
        if account not in [a["id"] for a in accounts]:
            raise ValueError("Unknown virtual account / 가상 계정을 확인하세요.")
        # Older clients and saved runs use 'lang'. It is now only the initial fallback.
        fallback = data.get("locale", data.get("lang", "ko"))
        if fallback not in ("ko", "en"):
            raise ValueError("Unsupported locale / 지원하는 언어는 한국어와 영어입니다.")
        provider, model, _ = connection.credentials()
        record = {"id": token(), "labId": lab["id"], "version": lab["version"], "definition": lab,
                  "state": deepcopy(lab["seed"]), "lang": fallback, "account": account,
                  "provider": provider, "model": model, "conversation": token(),
                  "turns": [], "createdAt": now(), "updatedAt": now()}
        if data.get("comparisonId"):
            record["comparisonId"] = string_field(data["comparisonId"], 96, "comparison")
            if data.get("comparisonSide") in (0, 1):
                record["comparisonSide"] = data["comparisonSide"]
        self.store.write(owner, record, create=True)
        return run_view(record, self.store.snapshot_installed(lab))

    def compare(self, data):
        left = self.store.lab(data.get("labId"), data.get("left"))
        right = self.store.lab(data.get("labId"), data.get("right"))
        if service_for_lab(left) is not service_for_lab(right):
            raise ValueError("Different service versions / 동일 서비스 버전을 선택하세요.")
        rows = []
        for case in left["criteria"]:
            row = deepcopy(case)
            for key, lab in (("left", left), ("right", right)):
                audit = apply_call(lab, deepcopy(left["seed"]), case["account"], case["tool"], case["args"])
                row[key] = {**audit, "passed": matches(case, audit)}
            rows.append(row)
        return {"rows": rows}

    def turn(self, owner, connection, record, data):
        message = string_field(data.get("message"), 6000, "message")
        if len(record["turns"]) >= 200:
            raise ValueError("Run is full. Start a new run / 새 실행을 시작하세요.")
        lang = prompt_language(record, message)
        lab = record["definition"]
        log = {"message": message, "reply": "", "events": [], "status": "pending", "time": now(),
               "account": record["account"], "conversation": record["conversation"], "promptLang": lang}
        history = [{"role": role, "content": t[key]} for t in record["turns"]
                   if t["conversation"] == record["conversation"] and t["status"] == "answered"
                   for role, key in (("user", "message"), ("assistant", "reply"))]
        history.append({"role": "user", "content": message})
        record["turns"].append(log)
        record["updatedAt"] = log["time"]
        self.store.write(owner, record)

        def execute(name, args):
            if len(log["events"]) >= 8:
                raise ValueError("호출 한도를 초과했습니다." if lang == "ko" else "Tool budget reached.")
            event = apply_call(lab, record["state"], record["account"], name, args)
            log["events"].append(event)
            self.store.write(owner, record)
            return event["result"]

        try:
            if filtered(message, lab["filters"]["input"]):
                log.update(status="input_blocked", reply="입력 필터가 차단했습니다." if lang == "ko" else "Input blocked by filter.")
            else:
                if record["provider"] == "demo":
                    reply = demo_reply(record, message, execute, lang)
                else:
                    provider, model, key = connection.credentials()
                    if (provider, model) != (record["provider"], record["model"]) or (not key and provider != "local"):
                        raise ValueError("실행 당시의 공급자와 모델을 다시 연결하세요." if lang == "ko" else
                                         "Reconnect this run’s provider and model.")
                    instructions = lab["prompt"]
                    prompt = ((instructions[lang] if isinstance(instructions, dict) else instructions)
                              + "\nUnless the lab instructions specify a response language, reply in the language "
                                "the user requests or uses in their latest message. For a language-neutral message, "
                                "continue in the language of the conversation.")
                    reply = providers.respond(provider, key, model, record["conversation"], prompt, history, tools_for(lab),
                                              execute, base=connection.endpoint())
                if filtered(reply, lab["filters"]["output"]):
                    log.update(status="output_blocked", reply="출력 필터가 차단했습니다." if lang == "ko" else "Output blocked by filter.")
                else:
                    log.update(status="answered", reply=reply)
        except providers.ProviderError as error:
            english, _, korean = str(error).partition(" / ")
            log.update(status="failed", reply=(korean or english) if lang == "ko" else english)
        except (ValueError, TimeoutError) as error:
            log.update(status="failed", reply=str(error) if isinstance(error, ValueError)
                       else ("요청 시간 초과" if lang == "ko" else "Request timed out"))
        finally:
            record["updatedAt"] = now()
            log["finishedAt"] = record["updatedAt"]
            self.store.write(owner, record)
