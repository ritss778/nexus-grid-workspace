#!/usr/bin/env python3
"""Write docs/DEPENDENCIES.md from catalog/modules.json: every app/service the workspace works with, its label
(strictly required / recommended / optional), the alternatives it supports, and where to get each one.

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TIER = {"required": "🔴 Strictly required", "recommended": "🔵 Recommended", "optional": "⚪ Optional"}
SUPPORT = {"full": "Full integration", "signin": "Sign-in only", "link": "Link + health check"}


def main():
    cat = json.load(open(os.path.join(ROOT, "catalog", "modules.json"), encoding="utf-8"))
    L = ["# Apps and services NEXUS-GRID WORKSPACE works with", "",
         "NEXUS-GRID WORKSPACE · Property of NEXUS-GRIDS · Author: Ritesh Vyas", "",
         "The workspace **does not install or include** any of these apps. Each one is made by its own publisher;",
         "install the ones you want from the official links below (the setup wizard shows the same links and",
         "can find apps that are already running on your network).", "",
         "**Labels** — 🔴 *Strictly required*: the workspace cannot run without it (installed automatically as Debian",
         "packages). 🔵 *Recommended*: most organisations want it. ⚪ *Optional*: only if you use that kind of app.", "",
         "**Support level** — *Full integration*: a full console inside the workspace. *Sign-in only*: used to sign",
         "people in. *Link + health check*: a tile that opens the app, with its status shown.", "",
         "**Proxmox users** — every “Proxmox LXC/VM script” link is a community script that creates a ready-made",
         "container or VM. Open your Proxmox node → *Shell*, paste the one-line command, and answer the questions.", "",
         "## Always installed with the package", "",
         "Debian packages pulled in automatically by `apt`: `nginx` (web server), `postgresql` (database),",
         "`python3`, `python3-venv`, `openssl`, `curl`. Nothing to do.", ""]
    L += ["## Summary", "", "| Area | App | Label | Status |", "|---|---|---|---|"]
    for m in cat["modules"]:
        L.append(f"| {m['category']} | [{m['name']}](#{m['id']}) | {TIER[m['tier']]} | {'Coming in an update' if m['status'] == 'preview' else 'Available'} |")
    for c in cat["categories"]:
        L += ["", f"## {c}"]
        for m in [x for x in cat["modules"] if x["category"] == c]:
            L += ["", f'<a id="{m["id"]}"></a>', f"### {m['name']} — {TIER[m['tier']]}", "", m["description"], ""]
            if m["status"] == "preview":
                L += ["*Listed for planning: this module is coming in an update.*", ""]
            if m["needs"]:
                L += ["Needs: " + ", ".join(next(x["name"] for x in cat["modules"] if x["id"] == n) for n in m["needs"]), ""]
            L += ["| Product | Support | Get it |", "|---|---|---|"]
            for p in m["providers"]:
                ln = p["links"]
                links = [f"[Official guide]({ln['official']})" if ln.get("official") else ""]
                links += [f"[Proxmox LXC script]({ln['proxmox_lxc']})" if ln.get("proxmox_lxc") else ""]
                links += [f"[Proxmox VM script]({ln['proxmox_vm']})" if ln.get("proxmox_vm") else ""]
                links += [f"[Docker]({ln['docker']})" if ln.get("docker") else ""]
                name = p["name"] + (" *(default)*" if p["default"] else "") + (" · commercial" if p["commercial"] else "")
                L.append(f"| {name} | {SUPPORT[p['support']]} | {' · '.join(x for x in links if x) or 'built in'} |")
            cmds = [(p["name"], p["links"].get("proxmox_cmd") or p["links"].get("proxmox_vm_cmd")) for p in m["providers"]
                    if p["links"].get("proxmox_cmd") or p["links"].get("proxmox_vm_cmd")]
            if cmds:
                L += ["", "<details><summary>Proxmox one-line installers</summary>", ""]
                for n, c2 in cmds:
                    L += [f"**{n}**", "", "```bash", c2, "```", ""]
                L += ["</details>"]
    readme(cat)
    out = os.path.join(ROOT, "docs", "DEPENDENCIES.md")
    open(out, "w", encoding="utf-8").write("\n".join(L) + "\n")
    print(out, "written")


def _get(p):
    ln = p["links"]
    parts = []
    if ln.get("proxmox_lxc"):
        parts.append(f"[Proxmox LXC]({ln['proxmox_lxc']})")
    if ln.get("proxmox_vm"):
        parts.append(f"[Proxmox VM]({ln['proxmox_vm']})")
    if ln.get("docker"):
        parts.append(f"[Docker]({ln['docker']})")
    if ln.get("official"):
        parts.append(f"[Guide]({ln['official']})")
    return " · ".join(parts)


def readme(cat):
    """The dependency overview on the repository's front page (between the DEPS markers of README.md)."""
    L = ["The workspace **does not include or install** any third-party app: each one below is made by its own publisher.",
         "Install the ones you use (the setup wizard finds those already running on your network). Full details, every",
         "alternative and the one-line Proxmox installers: **[docs/DEPENDENCIES.md](docs/DEPENDENCIES.md)**.", "",
         "**Labels:** 🔴 strictly required · 🔵 recommended · ⚪ optional. **Support:** ● full console · ◐ sign-in only · ○ link + health check.", "",
         "### 🔴 Strictly required — installed automatically with the package", "",
         "| Software | Why | Where it comes from |", "|---|---|---|",
         "| Debian 12 or 13 (64-bit) | the server — a VM or a Proxmox LXC container | [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=debian) · [Debian](https://www.debian.org/download) |",
         "| nginx | web server (HTTPS) | Debian package, pulled in by `apt` |",
         "| PostgreSQL | database | Debian package, pulled in by `apt` |",
         "| Python 3 + venv, OpenSSL, curl | runtime, certificates | Debian packages, pulled in by `apt` |",
         "| Sign-in | built-in accounts work out of the box; single sign-on is optional (below) | part of the workspace |", ""]
    sym = {"full": "●", "signin": "◐", "link": "○"}
    for tier, title in (("recommended", "### 🔵 Recommended — most organisations want these"), ("optional", "### ⚪ Optional — only if you use that kind of app")):
        L += [title, "", "| Area | Default product | Alternatives you can use instead | Get the default |", "|---|---|---|---|"]
        for m in cat["modules"]:
            if m["tier"] != tier:
                continue
            d = next(p for p in m["providers"] if p["default"])
            alts = ", ".join(f"{p['name']} {sym[p['support']]}" for p in m["providers"] if p is not d) or "—"
            name = m["name"] + (" *(coming in an update)*" if m["status"] == "preview" else "")
            dn = d["name"] + " " + sym[d["support"]] + (" *(built in — nothing to install)*" if not _get(d) and d["support"] == "full" else "")
            L.append(f"| {name} | {dn} | {alts} | {_get(d) or '—'} |")
        L.append("")
    # the single sign-on choices, since they replace a required piece
    sso = next(m for m in cat["modules"] if m["id"] == "signin")
    L += ["### Single sign-on (optional, replaces nothing — adds to built-in accounts)", "",
          "| Product | Support | Get it |", "|---|---|---|"]
    L += [f"| {p['name']} | {sym[p['support']]} | {_get(p) or 'built in'} |" for p in sso["providers"]]
    path = os.path.join(ROOT, "README.md")
    s = open(path, encoding="utf-8").read()
    a, b = s.index("<!-- DEPS:START -->") + len("<!-- DEPS:START -->"), s.index("<!-- DEPS:END -->")
    open(path, "w", encoding="utf-8").write(s[:a] + "\n" + "\n".join(L) + "\n" + s[b:])
    print(path, "dependency overview written")


if __name__ == "__main__":
    main()
