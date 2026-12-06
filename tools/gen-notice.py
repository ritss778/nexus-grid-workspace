#!/usr/bin/env python3
"""Write docs/THIRD-PARTY.md: every open-source component shipped with NEXUS-GRID WORKSPACE and its licence,
read from the installed packages themselves (Python: the build virtualenv; web app: frontend/node_modules).

  tools/gen-notice.py /path/to/venv/bin/python

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def python_packages(py):
    code = r"""
import importlib.metadata as md, json
out = []
for d in md.distributions():
    m = d.metadata
    lic = m.get("License-Expression") or ""
    if not lic:
        cls = [c.split("::")[-1].strip() for c in (m.get_all("Classifier") or []) if c.startswith("License ::")]
        lic = ", ".join(cls) or (m.get("License") or "").splitlines()[0][:80] if (m.get("License") or cls) else "see package"
    out.append({"name": m["Name"], "version": m["Version"], "license": lic or "see package", "home": m.get("Home-page") or ""})
print(json.dumps(out))
"""
    return sorted(json.loads(subprocess.check_output([py, "-c", code])), key=lambda x: x["name"].lower())


def npm_packages():
    """Production dependencies of the web app (what ends up in the browser bundle), with their transitive ones."""
    fe = os.path.join(ROOT, "frontend")
    pkg = json.load(open(os.path.join(fe, "package.json")))
    todo = list(pkg.get("dependencies", {}))
    seen = {}
    while todo:
        n = todo.pop()
        if n in seen:
            continue
        p = os.path.join(fe, "node_modules", n, "package.json")
        if not os.path.exists(p):
            continue
        j = json.load(open(p))
        lic = j.get("license") or (j.get("licenses") or [{}])[0].get("type", "see package")
        if isinstance(lic, dict):
            lic = lic.get("type", "see package")
        seen[n] = {"name": n, "version": j.get("version", ""), "license": lic}
        todo += list((j.get("dependencies") or {}).keys())
    return sorted(seen.values(), key=lambda x: x["name"].lower())


def main():
    py = sys.argv[1] if len(sys.argv) > 1 else sys.executable
    lines = ["# Third-party components", "",
             "NEXUS-GRID WORKSPACE (property of NEXUS-GRIDS, author Ritesh Vyas) ships the open-source components below.",
             "Each remains under its own licence; their copyright notices and licence texts are in the package files",
             "(Python: `/opt/nexus-grid/venv/lib/python3*/site-packages/*.dist-info/`; web app: the publishers' repositories).",
             "", "Third-party *applications* the workspace connects to (sign-in servers, help desks, monitoring …) are not",
             "included: you install them yourself from their publishers, under their publishers' licences.", "",
             "## Icons and artwork", "",
             "| Set | Licence | Where |", "|---|---|---|",
             "| Simple Icons (product logos) | CC0-1.0 | `frontend/public/icons/brand/LICENSE-simple-icons.md` |",
             "| Dashboard Icons (product logos) | see licence file | `frontend/public/icons/brand/LICENSE-dashboard-icons.txt` |",
             "| Fluent UI Emoji (3D icons) | MIT | `frontend/public/icons/3d/LICENSE-fluentui-emoji.txt` |",
             "", "Product names and logos belong to their owners and are used only to show which app is which.", "",
             "## Python packages (server)", "", "| Package | Version | Licence |", "|---|---|---|"]
    lines += [f"| {p['name']} | {p['version']} | {p['license']} |" for p in python_packages(py)]
    lines += ["", "## JavaScript packages (web app)", "", "| Package | Version | Licence |", "|---|---|---|"]
    lines += [f"| {p['name']} | {p['version']} | {p['license']} |" for p in npm_packages()]
    out = os.path.join(ROOT, "docs", "THIRD-PARTY.md")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    open(out, "w", encoding="utf-8").write("\n".join(lines) + "\n")
    print(out, "written")


if __name__ == "__main__":
    main()
