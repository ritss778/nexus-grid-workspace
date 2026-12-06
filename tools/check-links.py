#!/usr/bin/env python3
"""NEXUS-GRID WORKSPACE — check that every link in catalog/modules.json answers (and that every Proxmox
community-script installer the catalogue points to really exists). Exit 1 if any link is broken.

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import concurrent.futures as cf
import json
import os
import re
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = "Mozilla/5.0 (X11; Linux x86_64) nexus-grid-link-check"


def fetch(url):
    for method in ("HEAD", "GET"):                       # some sites refuse HEAD
        try:
            req = urllib.request.Request(url, method=method, headers={"User-Agent": UA, "Accept": "text/html,*/*"})
            with urllib.request.urlopen(req, timeout=25) as r:
                return r.status
        except urllib.error.HTTPError as e:
            if method == "GET" or e.code not in (403, 405, 400, 404, 501):
                return e.code
        except Exception as e:                           # noqa: BLE001 - report, don't crash
            if method == "GET":
                return f"{type(e).__name__}: {str(e)[:80]}"
    return "?"


def main():
    cat = json.load(open(os.path.join(ROOT, "catalog", "modules.json"), encoding="utf-8"))
    links = {}
    for m in cat["modules"]:
        for p in m["providers"]:
            for k, v in p["links"].items():
                if not v:
                    continue
                if k.endswith("_cmd"):                     # the one-line installer: check the script file itself
                    v = re.search(r"https://raw\.githubusercontent\.com/\S+?\.sh", v).group(0)
                links.setdefault(v, []).append(f"{m['id']}/{p['id']}:{k}")
    bad = 0
    with cf.ThreadPoolExecutor(16) as ex:
        for url, st in zip(links, ex.map(fetch, links)):
            if st in (403, 429):                         # the site answered but blocks robots (Cloudflare etc.): a person gets through
                print(f"WARN   {st} (robot check)  {url}")
                continue
            ok = isinstance(st, int) and st < 400
            if not ok:
                bad += 1
                print(f"BROKEN {st}  {url}  ({', '.join(links[url][:3])})")
    print(f"{len(links)} links checked, {bad} broken")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
