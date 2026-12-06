<p align="center"><img src="installer/ui/mark.svg" width="96" alt="NEXUS-GRID"></p>

<h1 align="center">NEXUS-GRID WORKSPACE</h1>
<p align="center"><b>One workspace for your organisation's IT and people.</b><br>
Property of <b>NEXUS-GRIDS</b> · Designed and written by <b>Ritesh Vyas</b></p>

---

NEXUS-GRID WORKSPACE brings the apps your organisation already runs into one web page — sign-in, people, devices,
servers, storage, network, help desk, monitoring — and adds workplace tools of its own (announcements, calendar and
rooms, leave, visitors, joiners and leavers, IT operations).

It is **modular**: switch on only what you use, and pick the product you have — authentik *or* Keycloak, OPNsense
*or* FortiGate, Samba AD *or* Windows AD, and so on. The guided setup finds the apps already running on your network.

## What you need

| | |
|---|---|
| A server | **Debian 13** (or 12), 64-bit, 2 CPU cores, **2 GB memory**, 10 GB disk. A Proxmox container (LXC) is perfect. |
| A browser | On any computer of the same network, for the guided setup. |
| Internet | Only to download the package. The installation itself works offline. |

No Proxmox container yet? On your Proxmox node open **Shell** and paste
(community script — [details](https://community-scripts.github.io/ProxmoxVE/scripts?id=debian)):

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/debian.sh)"
```

## Install in three steps

1. **Copy the package to the server** (`nexus-grid-workspace_<version>_amd64.deb`) and install it:
   ```bash
   sudo apt update
   sudo apt install ./nexus-grid-workspace_*_amd64.deb
   ```
2. **Note the address and setup code** the installer prints, for example
   `https://192.168.1.50:9443` and `ABCD-EFGH-JKLM`. (Lost it? Run `sudo nexus-setup code`.)
3. **Open the address in your browser**, type the code, and follow the steps:
   your organisation → your administrator account → *scan your network* → choose your apps → install.
   Your browser warns that the setup page's certificate is not trusted — that is expected; choose
   *Advanced → Continue*.

When it finishes, open `https://<your server>/` and sign in with the administrator account you created.

No browser handy? `sudo nexus-setup text` asks the essentials in the terminal; connect your apps later.

## The apps it works with

Every app is labelled **🔴 Strictly required**, **🔵 Recommended** or **⚪ Optional**, with links to its official
install guide and (for Proxmox) a one-line community installer — see **[docs/DEPENDENCIES.md](docs/DEPENDENCIES.md)**.
The workspace never installs third-party apps itself: you install them from their publishers.

## Everyday commands

| Command | What it does |
|---|---|
| `sudo nexus-setup` | Open the guided setup again (connect more apps, change settings) |
| `sudo nexus-scan network` | List the apps found on your network |
| `sudo nexus-scan host` | This server's hardware and software |
| `sudo nexus-ctl status` | Is everything running? |
| `sudo nexus-ctl logs` | Recent log lines |
| `sudo nexus-ctl password <user>` | New password for a built-in account |

## Where things are

| | |
|---|---|
| Program | `/opt/nexus-grid` |
| Settings | `/etc/nexus-grid/settings.json` · secrets: `/etc/nexus-grid/nexus.env`, `/etc/nexus-grid/credentials/` (root and the workspace only) |
| Certificate | `/etc/nexus-grid/tls/workspace.crt` + `.key` — replace with your own and run `sudo systemctl reload nginx` |
| Database | PostgreSQL database `nexus` |

## Remove

`sudo apt remove nexus-grid-workspace` stops and removes the program (settings and database stay).
`sudo apt purge nexus-grid-workspace` also deletes the settings. The database is never deleted automatically.

## Building from source

```bash
NEXUS_DENYLIST=/path/to/private/denylist packaging/build-deb.sh     # -> packaging/out/*.deb
```
`tools/check-clean.py` (release gate), `tools/check-links.py` (every catalogue link answers),
`tools/gen-docs.py` and `tools/gen-notice.py` (documentation) run as part of a release.
Architecture and roadmap: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

© 2026 NEXUS-GRIDS. All rights reserved. Proprietary software — see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
