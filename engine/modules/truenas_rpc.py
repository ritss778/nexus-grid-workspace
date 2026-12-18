# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""TrueNAS JSON-RPC 2.0 client over wss://<nas>/api/current (the REST API /api/v2.0 is removed in TrueNAS 26).

One shared, thread-safe connection per (address, API key), signed in with the API key saved by nexus-setup.
It reconnects once on a dropped socket. Job methods (cloudsync.sync, pool.scrub.run, filesystem.setacl, ...) return a job id,
exactly like the REST API did; core.get_jobs reads their state.
"""
import json, ssl, threading



class TrueNASError(Exception):
    def __init__(self, msg, status=502):
        super().__init__(msg)
        self.status = status



class Client:
    def __init__(self, url=None, key=None, timeout=20):
        self.url = (url or "").rstrip("/")
        self.key = key or ""
        self.timeout = timeout
        self.ws, self.n = None, 0
        self.lock = threading.RLock()

    def _connect(self):
        import websocket
        if not (self.url and self.key):
            raise TrueNASError("TrueNAS API key not available.", 503)
        try:
            ws = websocket.create_connection(self.url.replace("https://", "wss://").replace("http://", "ws://") + "/api/current",
                                             sslopt={"cert_reqs": ssl.CERT_NONE}, timeout=self.timeout)   # TrueNAS self-signed cert
        except Exception as er:
            raise TrueNASError(f"TrueNAS unreachable: {er}", 503)
        self.ws = ws
        if self._call("auth.login_with_api_key", [self.key]) is not True:
            self.close()
            raise TrueNASError("TrueNAS refused the dashboard API key.", 503)

    def _call(self, method, params, timeout=None):
        self.n += 1
        i = self.n
        self.ws.settimeout(timeout or self.timeout)
        self.ws.send(json.dumps({"jsonrpc": "2.0", "id": i, "method": method, "params": list(params)}))
        while True:
            r = json.loads(self.ws.recv())
            if r.get("id") != i:
                continue          # notifications / stale replies
            if "error" in r:
                er = r["error"] or {}
                data = er.get("data") or {}
                msg = data.get("reason") or er.get("message") or "error"
                raise TrueNASError(f"TrueNAS {method}: {str(msg)[:300]}", 502)
            return r.get("result")

    def call(self, method, *params, timeout=None):
        with self.lock:
            for attempt in (0, 1):
                try:
                    if self.ws is None:
                        self._connect()
                    return self._call(method, params, timeout)
                except TrueNASError:
                    raise
                except Exception as er:          # socket dropped or timed out: reconnect once
                    self.close()
                    if attempt:
                        raise TrueNASError(f"TrueNAS unreachable: {er}", 503)

    def close(self):
        try:
            if self.ws:
                self.ws.close()
        except Exception:
            pass
        self.ws = None


_clients = {}
_clients_lock = threading.Lock()


def client(url, key):
    with _clients_lock:
        c = _clients.get((url, key))
        if c is None:
            for old in _clients.values():
                old.close()
            _clients.clear()
            c = _clients[(url, key)] = Client(url, key)
        return c
