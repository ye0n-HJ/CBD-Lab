"""Loopback HTTP server for the CBD Lab UI and API."""

import argparse
from dataclasses import dataclass, field
import hashlib
from http import HTTPStatus
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import socket
import threading
import time
from urllib.parse import urlsplit

from .runtime import Connection, Runtime
from .store import Store


PROJECT_ROOT = Path(__file__).resolve().parent.parent
WEB_ROOT = PROJECT_ROOT / "web"
PUBLIC_FILES = {
    "/cbd.html": ("index.html", "text/html"),
    "/cbd.js": ("js/cbd.js", "text/javascript"),
    "/cbd-config.js": ("js/cbd-config.js", "text/javascript"),
    "/cbd-seed.js": ("js/cbd-seed.js", "text/javascript"),
    "/cbd-seed-data.js": ("js/cbd-seed-data.js", "text/javascript"),
    "/cbd-conversation.js": ("js/cbd-conversation.js", "text/javascript"),
    "/cbd.css": ("css/cbd.css", "text/css"),
    "/cbd-conversation.css": ("css/cbd-conversation.css", "text/css"),
}


class ApiError(ValueError):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


@dataclass
class BrowserSession:
    connection: Connection = field(default_factory=Connection)
    touched: float = field(default_factory=time.monotonic)


class LabServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = not hasattr(socket, "SO_EXCLUSIVEADDRUSE")

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def __init__(self, port, data_dir=None):
        directory = data_dir or os.environ.get("CBD_LAB_DATA_DIR") or PROJECT_ROOT / "data"
        self.cbd = Runtime(Store(directory))
        install_id = hashlib.sha256(str(Path(directory).resolve()).encode()).hexdigest()[:12]
        self.device_cookie = "cbd_device_" + install_id
        super().__init__(("127.0.0.1", port), Handler)
        self.clients = {}
        self.clients_lock = threading.Lock()
        self.cookie_name = f"lab_session_{self.server_port}"
        self.hosts = {f"127.0.0.1:{self.server_port}", f"localhost:{self.server_port}"}
        if self.server_port == 80:
            self.hosts.update(("127.0.0.1", "localhost"))

    def client(self, token):
        now = time.monotonic()
        with self.clients_lock:
            stale = [k for k, v in self.clients.items() if now - v.touched > 4 * 3600]
            for key in stale:
                del self.clients[key]
            existing = self.clients.get(token)
            if existing:
                existing.touched = now
                return existing, None
            if len(self.clients) >= 32:
                raise ApiError(429, "열려 있는 브라우저 세션이 너무 많습니다.")
            token = secrets.token_urlsafe(32)
            space = BrowserSession()
            self.clients[token] = space
            return space, token


class Handler(BaseHTTPRequestHandler):
    server_version = "CBDLab"

    def setup(self):
        super().setup()
        self.connection.settimeout(15)
        self.new_cookie = None
        self.new_device = None

    def log_message(self, fmt, *args):
        # Requests and provider credentials should not be written to terminal logs.
        pass

    def respond(self, status, body, mime):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        if self.new_cookie:
            self.send_header("Set-Cookie", f"{self.server.cookie_name}={self.new_cookie}; "
                             "Path=/; HttpOnly; SameSite=Strict")
        if self.new_device:
            self.send_header("Set-Cookie", f"{self.server.device_cookie}={self.new_device}; "
                             "Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_json(self, status, data):
        body = json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8")
        self.respond(status, body, "application/json; charset=utf-8")

    def guard_origin(self):
        hosts = self.headers.get_all("Host", [])
        if len(hosts) != 1 or hosts[0].lower() not in self.server.hosts:
            raise ApiError(403, "로컬 서버 주소로 접속해 주세요.")
        origin = self.headers.get("Origin")
        if origin is not None and origin.lower() != "http://" + hosts[0].lower():
            raise ApiError(403, "다른 출처의 요청은 허용되지 않습니다.")
        if self.headers.get("Sec-Fetch-Site", "").lower() == "cross-site":
            raise ApiError(403, "연습 페이지에서 다시 요청해 주세요.")

    def workspace(self):
        jar = SimpleCookie()
        try:
            jar.load(self.headers.get("Cookie", ""))
        except CookieError:
            jar.clear()
        cookie = jar.get(self.server.cookie_name)
        space, self.new_cookie = self.server.client(cookie.value if cookie else None)
        return space

    def request_data(self):
        if self.headers.get_content_type() != "application/json":
            raise ApiError(415, "JSON 형식으로 요청해 주세요.")
        if self.headers.get("Transfer-Encoding") or len(self.headers.get_all("Content-Length", [])) != 1:
            raise ApiError(411, "요청 길이를 확인해 주세요.")
        try:
            size = int(self.headers["Content-Length"])
        except ValueError:
            raise ApiError(400, "요청 길이 형식이 올바르지 않습니다.") from None
        if not 0 < size <= 128 * 1024:
            raise ApiError(413, "요청 크기가 허용 범위를 벗어났습니다.")
        try:
            raw = self.rfile.read(size)
            if len(raw) != size:
                raise ValueError
            data = json.loads(raw.decode("utf-8"))
        except (ValueError, RecursionError):
            raise ApiError(400, "올바른 UTF-8 JSON을 입력해 주세요.") from None
        if not isinstance(data, dict):
            raise ApiError(400, "요청은 JSON 객체여야 합니다.")
        return data

    def device_id(self):
        jar = SimpleCookie()
        try:
            jar.load(self.headers.get("Cookie", ""))
        except CookieError:
            jar.clear()
        entry = jar.get(self.server.device_cookie)
        value = entry.value if entry else ""
        if not re.fullmatch(r"[0-9a-f]{64}", value):
            value = self.new_device = secrets.token_hex(32)
        return hashlib.sha256(value.encode()).hexdigest()

    def static(self, path):
        if path in ("/", "/index.html", "/ko", "/ko/", "/en", "/en/"):
            path = "/cbd.html"
        if path not in PUBLIC_FILES:
            raise ApiError(404, "파일을 찾을 수 없습니다.")
        filename, mime = PUBLIC_FILES[path]
        self.respond(200, (WEB_ROOT / filename).read_bytes(), mime + "; charset=utf-8")

    def dispatch(self):
        self.guard_origin()
        path = urlsplit(self.path).path
        if self.command in ("GET", "HEAD"):
            self.static(path)
            return
        if self.command != "POST":
            raise ApiError(405, "지원하지 않는 요청 방식입니다.")
        if not path.startswith("/api/cbd/"):
            raise ApiError(404, "요청 경로를 확인해 주세요.")
        data = self.request_data()
        session = self.workspace()
        try:
            result = self.server.cbd.dispatch(path[len("/api/cbd/"):], self.device_id(), session.connection, data)
        except (TypeError, KeyError):
            raise ApiError(400, "Invalid request fields / 입력 항목을 확인하세요.") from None
        except ValueError as error:
            status = getattr(error, "status", None)
            raise ApiError(status if type(status) is int and 400 <= status < 600 else 400, str(error)) from None
        self.send_json(200, result)

    def handle_api(self):
        try:
            self.dispatch()
        except ApiError as error:
            self.send_json(error.status, {"error": str(error)})
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            self.close_connection = True
        except (OSError, ValueError):
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "로컬 요청을 처리하지 못했습니다."})

    do_GET = do_HEAD = do_POST = do_OPTIONS = handle_api


def main():
    parser = argparse.ArgumentParser(description="CBD Lab - Local AI Agent Security Playground")
    parser.add_argument("--port", default=8788, type=int, help="로컬 포트 (기본 8788)")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("포트는 0~65535 범위여야 합니다.")
    try:
        server = LabServer(args.port)
    except OSError:
        parser.exit(1, "포트를 열 수 없습니다. --port로 다른 포트를 지정해 주세요.\n")
    with server:
        print(f"CBD Lab: http://127.0.0.1:{server.server_port}/ (Ctrl+C to stop)", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
