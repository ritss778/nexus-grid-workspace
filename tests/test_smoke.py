import compileall
import os
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _read(*parts):
    return (ROOT.joinpath(*parts)).read_text(encoding="utf-8")


class SmokeTests(unittest.TestCase):
    def test_python_compiles(self):
        for folder in ("backend/app", "gateway", "engine", "installer", "catalog", "common"):
            ok = compileall.compile_dir(str(ROOT / folder), quiet=1)
            self.assertTrue(ok, f"Failed to compile {folder}")

    def test_catalog_valid(self):
        r = subprocess.run([sys.executable, str(ROOT / "catalog" / "catalog.py")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_nginx_template_hardened(self):
        tpl = _read("packaging", "nginx", "nexus-grid.conf.tpl")
        self.assertIn("ssl_ciphers ", tpl)
        self.assertIn("ssl_session_tickets off;", tpl)
        self.assertGreaterEqual(tpl.count("sec-headers.conf;"), 5)
        proxy_hdr = _read("packaging", "nginx", "proxy-headers.conf")
        self.assertIn("X-Forwarded-For $remote_addr;", proxy_hdr)

    def test_security_guards_present(self):
        consoles = _read("backend", "app", "consoles.py")
        self.assertIn('if "?" in unq_route or "#" in unq_route:', consoles)
        self.assertIn("{ENGINE}/{area}/{norm_route}", consoles)

        gw = _read("gateway", "gateway.py")
        self.assertIn("hmac.compare_digest", gw)
        self.assertIn('if "?" in raw_path or "#" in raw_path', gw)

        appauth = _read("backend", "app", "appauth.py")
        self.assertIn("auth._resolve_session(req, db)", appauth)
        self.assertIn("hmac.compare_digest(csrf_token, s.csrf)", appauth)


if __name__ == "__main__":
    unittest.main()
