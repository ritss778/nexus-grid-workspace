#!/usr/bin/env python3
"""NEXUS-GRID WORKSPACE — web demo: serves the web app with the fictional demo data, no server or database needed.
Same answering rules as the Android demo (android/.../data/Demo.kt).

  python3 demo/build/serve.py [port]          then open http://localhost:8800/
  (the web app must be built first: cd frontend && npm ci && npm run build)

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import http.server
import json
import mimetypes
import os
import random
import sys
import time
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = json.load(open(os.path.join(ROOT, "demo", "data", "api.json"), encoding="utf-8"))
ROUTES, PATTERNS = DATA["routes"], DATA.get("patterns", [])
DIST = os.environ.get("NEXUS_DIST", os.path.join(ROOT, "frontend", "dist"))
GEN = time.mktime(time.strptime(DATA.get("generated", time.strftime("%Y-%m-%d")), "%Y-%m-%d"))
DATE = __import__("re").compile(r"\b(20\d\d)-(\d\d)-(\d\d)")


def fresh(text):
    """Move every date forward by the days since the data was generated, so 'upcoming' always means upcoming."""
    days = int((time.time() - GEN) // 86400)
    if days <= 0:
        return text
    def mv(m):
        t = time.mktime((int(m.group(1)), int(m.group(2)), int(m.group(3)), 12, 0, 0, 0, 0, -1)) + days * 86400
        return time.strftime("%Y-%m-%d", time.localtime(t))
    return DATE.sub(mv, text)


SAVED = {"ok": True, "demo": True, "message": "Demo mode — changes are not saved."}


def api(method, pq):
    if method not in ("GET", "HEAD"):
        return 200, SAVED
    path = pq.split("?")[0]
    for k in ("GET " + pq, "GET " + path):
        if k in ROUTES:
            return 200, ROUTES[k]
    for k in ROUTES:
        if k.startswith("GET " + path + "?"):
            return 200, ROUTES[k]
    segs = path.split("/")
    for _m, pat, body in PATTERNS:
        ps = pat.split("/")
        if len(ps) == len(segs) and all(a == "*" or a == b for a, b in zip(ps, segs)):
            return 200, body
    if path.endswith("/photo") or "/snap/" in path:
        return 404, {"detail": "No picture in demo mode"}
    if path in ("/app/api/prom/query", "/app/api/prom/query_range"):
        return 200, {"status": "success", "data": {"resultType": "vector", "result": [{"metric": {}, "value": [int(time.time()), str(random.randint(20, 80))]}]}}
    if path.startswith("/app/api/console/"):
        return 200, ROUTES.get("GET " + "/".join(segs[:5]) + "/overview", [])
    return 200, {}


class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def handle_any(self):
        u = urllib.parse.urlsplit(self.path)
        pq = u.path + ("?" + u.query if u.query else "")
        if "/cctv/snap/" in u.path or "/cctv/mjpeg/" in u.path:
            ch = int(([x for x in u.path.split("/") if x.isdigit()] or ["1"])[-1])
            return self._send(200, open(os.path.join(ROOT, "demo", "data", f"cam{(ch - 1) % 4 + 1}.png"), "rb").read(), "image/png")
        if u.path.startswith("/app/auth/"):
            return self._send(204, b"", "text/plain")
        if u.path.startswith(("/app/api/", "/api/", "/app/svc/", "/portal/onboard", "/files/api/")):
            code, body = api(self.command, pq.replace("/api/", "/app/api/", 1) if u.path.startswith("/api/") else pq)
            return self._send(code, fresh(json.dumps(body)).encode(), "application/json")
        rel = u.path[len("/app/"):] if u.path.startswith("/app/") else u.path.lstrip("/")
        f = os.path.normpath(os.path.join(DIST, rel))
        if not f.startswith(DIST) or not os.path.isfile(f):
            f = os.path.join(DIST, "index.html")             # every page of the single-page app
        self._send(200, open(f, "rb").read(), mimetypes.guess_type(f)[0] or "application/octet-stream")

    do_GET = do_HEAD = do_POST = do_PUT = do_DELETE = do_PATCH = handle_any


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8800
    print(f"NEXUS-GRID WORKSPACE web demo on http://localhost:{port}/  (fictional data — Aurora Trading Group)")
    http.server.ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
