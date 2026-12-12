"""本地 WebDAV 测试服务器（CDP 端到端验收用）：

用法：python tools/_dav_test_server.py [port]
- 根目录 = %TEMP%/xdir-dav-test（自动创建）
- 账号 dav@test / 密码 app-pass-123（Basic 认证，401 拒绝其余）
- 动词：OPTIONS / PROPFIND (Depth 0/1) / MKCOL / PUT / GET / DELETE
- PROPFIND 响应 = D: 前缀 multistatus（href 百分号编码，与坚果云同形）

仅绑定 127.0.0.1，验收结束即弃。
"""
import base64
import html
import os
import sys
import tempfile
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

USER = "dav@test"
PASS = "app-pass-123"
ROOT = os.path.join(tempfile.gettempdir(), "xdir-dav-test")

XML_HDR = '<?xml version="1.0" encoding="utf-8"?>\n'


def dav_path(url_path: str) -> str:
    rel = urllib.parse.unquote(url_path).lstrip("/")
    p = os.path.abspath(os.path.join(ROOT, rel))
    if not (p == os.path.abspath(ROOT) or p.startswith(os.path.abspath(ROOT) + os.sep)):
        raise PermissionError("path traversal")
    return p


class DavHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        print("[dav]", self.command, self.path, "-", args[1] if len(args) > 1 else "")

    def _auth_ok(self) -> bool:
        h = self.headers.get("Authorization", "")
        if not h.startswith("Basic "):
            return False
        try:
            cred = base64.b64decode(h[6:]).decode("utf-8")
        except Exception:
            return False
        return cred == f"{USER}:{PASS}"

    def _deny(self):
        self.send_response(401)
        self.send_header("WWW-Authenticate", 'Basic realm="dav"')
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _send(self, code, body=b"", ctype="application/xml; charset=utf-8", extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _prop_entry(self, fs_path, url_path):
        is_dir = os.path.isdir(fs_path)
        href = urllib.parse.quote(url_path)
        if is_dir and not href.endswith("/"):
            href += "/"
        size = 0 if is_dir else os.path.getsize(fs_path)
        coll = "<D:collection/>" if is_dir else ""
        return (
            "<D:response>"
            f"<D:href>{href}</D:href>"
            "<D:propstat><D:prop>"
            f"<D:resourcetype>{coll}</D:resourcetype>"
            f"<D:getcontentlength>{size}</D:getcontentlength>"
            "</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>"
            "</D:response>"
        )

    def do_OPTIONS(self):
        if not self._auth_ok():
            return self._deny()
        self._send(
            200,
            b"",
            "text/plain",
            {"Allow": "OPTIONS, PROPFIND, MKCOL, PUT, GET, DELETE"},
        )

    def do_PROPFIND(self):
        if not self._auth_ok():
            return self._deny()
        try:
            p = dav_path(self.path)
        except PermissionError:
            return self._send(403, b"", "text/plain")
        if not os.path.exists(p):
            return self._send(404, b"", "text/plain")
        depth = self.headers.get("Depth", "infinity")
        entries = [self._prop_entry(p, self.path)]
        if depth == "1" and os.path.isdir(p):
            for name in sorted(os.listdir(p)):
                child_url = self.path.rstrip("/") + "/" + urllib.parse.quote(name)
                entries.append(self._prop_entry(os.path.join(p, name), child_url))
        body = (
            XML_HDR
            + '<D:multistatus xmlns:D="DAV:">'
            + "".join(entries)
            + "</D:multistatus>"
        ).encode("utf-8")
        self._send(207, body)

    def do_MKCOL(self):
        if not self._auth_ok():
            return self._deny()
        try:
            p = dav_path(self.path)
        except PermissionError:
            return self._send(403, b"", "text/plain")
        if os.path.exists(p):
            return self._send(405, b"", "text/plain")
        os.makedirs(p, exist_ok=True)
        self._send(201, b"", "text/plain")

    def do_PUT(self):
        if not self._auth_ok():
            return self._deny()
        try:
            p = dav_path(self.path)
        except PermissionError:
            return self._send(403, b"", "text/plain")
        length = int(self.headers.get("Content-Length", "0"))
        data = self.rfile.read(length)
        existed = os.path.exists(p)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "wb") as f:
            f.write(data)
        self._send(201 if not existed else 204, b"", "text/plain")

    def do_GET(self):
        if not self._auth_ok():
            return self._deny()
        try:
            p = dav_path(self.path)
        except PermissionError:
            return self._send(403, b"", "text/plain")
        if not os.path.isfile(p):
            return self._send(404, b"", "text/plain")
        with open(p, "rb") as f:
            data = f.read()
        self._send(200, data, "application/octet-stream")

    def do_DELETE(self):
        if not self._auth_ok():
            return self._deny()
        try:
            p = dav_path(self.path)
        except PermissionError:
            return self._send(403, b"", "text/plain")
        if not os.path.exists(p):
            return self._send(404, b"", "text/plain")
        if os.path.isdir(p):
            import shutil

            shutil.rmtree(p, ignore_errors=True)
        else:
            os.remove(p)
        self._send(204, b"", "text/plain")


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8477
    os.makedirs(ROOT, exist_ok=True)
    srv = ThreadingHTTPServer(("127.0.0.1", port), DavHandler)
    print(f"[dav] serving {ROOT} on 127.0.0.1:{port} (user={USER} pass={PASS})")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
