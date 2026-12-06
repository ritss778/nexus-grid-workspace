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
    out = os.path.join(ROOT, "docs", "DEPENDENCIES.md")
    open(out, "w", encoding="utf-8").write("\n".join(L) + "\n")
    print(out, "written")


if __name__ == "__main__":
    main()
