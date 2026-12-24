<p align="center"><img src="installer/ui/mark.svg" width="96" alt="NEXUS-GRID"></p>

<h1 align="center">NEXUS-GRID WORKSPACE</h1>
<p align="center"><b>One workspace for your organisation's IT and people.</b><br>
Property of <b>NEXUS-GRIDS</b> · Designed and written by <b>Ritesh Vyas</b></p>

---

**Current version:** `0.11.1` — see [CHANGELOG.md](CHANGELOG.md).

NEXUS-GRID WORKSPACE brings an organisation's existing IT systems and day-to-day workplace operations into one self-hosted web application and companion Android app. Staff get one place for their HR record, leave, attendance, requests, travel, equipment, company news, support tickets, and chat and calls with colleagues — with **KILO**, a private assistant that answers from the workspace and your own guides. IT and operations teams get role-gated admin consoles, live infrastructure health, fleet and stores tracking, and a unified directory of people and devices.

It is **modular by design**: switch on only the modules you run, and pick the product you already have — authentik *or* Keycloak, OPNsense *or* FortiGate, Samba AD *or* Windows AD, TrueNAS *or* Synology, and so on. Switching a module off hides its pages, menu items, tiles, and API endpoints for everyone, superadmins included. A guided setup wizard scans your network to help discover running services.

## What's inside

Everything below is built into the workspace and controlled by server-side permissions ([full feature reference](docs/FEATURES.md)):

| Area | Modules & capabilities |
|---|---|
| **People & HR** | Employee profiles (self-service + HR desk), employee data updates (HR fills a time-limited link, a superadmin approves per field), reporting lines & org chart, payslip distribution & read tracking, leave planner & calendar, attendance (time-clock terminal bridge + browser/phone check-in + editor corrections), shift handover logs, training & certifications, document & contract expiry register, joiners & leavers (onboarding/offboarding checklists & sharable forms), equipment confirmation forms, birthdays, shout-outs (kudos), People 360 directory, engagement (ideas board, anonymous weekly pulse, goals, badges, points & rewards). |
| **Requests & approvals** | Workflow engine with 31 built-in forms across Money, HR, Purchasing, Plant floor, Transport, Facilities, IT, and General; visual workflow designer, conditional rules, SLA reminders/escalations, out-of-office delegation, scheduled requests, CSV export, and optional webhook notifications. |
| **Operations** | Fleet & drivers (vehicles, pre-trip checks, trips, fuel logs, defects, licence/insurance alerts), stores & inventory (warehouses, SKU catalogue, stock movements ledger, stock counts, reorder), meetings & actions (minutes, decisions, tracked action items with reminders), travel & flights (trip requests, bookings, flight search deep links, travel agent list, live flight map via server-side cached `adsb.lol`), sites & plants (local time, hours, weather), phone & data billing. |
| **IT & infrastructure** | Device 360 (Windows, Android, VPN, Snipe-IT, IP scanner), infrastructure topology map, 3D stack view, Home **Estate** tab (health score, live KPIs with 24-hour trends, storage, backup pipeline, NAS disk maintenance), executive overview & printable estate report, monitoring alerts, incidents, maintenance windows, capacity forecasts, internet speed test, log search (Loki), backups & reliability, IT checklist, runbooks, LAN toolbox (ping/port/DNS/subnet), SSO overview, and 20+ admin consoles (AD Manager, Vaultwarden, Cert Warden, Headscale VPN, Fleet + MeshCentral, **Unified MDM** (Windows, Linux, macOS, iOS and Android in one console with a cross-OS live map) incl. the built-in **NEXUS-GRID-MDM** for Android (QR enrolment, remote screen, own location engine, geofences, profiles, remote files), Headwind MDM, Snipe-IT, FOG, CUPS, Proxmox VE + Power manager, TrueNAS incl. ClamAV antivirus/threats, OPNsense, TP-Link Omada, NetBox, Cloudflare, IP scanner, Healthchecks, Paperless-ngx, Grandstream UCM, Downloads). |
| **Workplace & collaboration** | **Chat & calls** (direct, group and team chats, files, voice notes, voice/video calls, screen sharing, meetings — on Matrix Synapse + LiveKit, teams kept apart), **KILO** assistant (private model, privacy-scoped answers, synced tasks & tickets), Today view, personal inbox, announcements with read receipts, company calendar & room/car bookings, reception visitor log, polls, anonymous/named suggestion box, policies with versioned acknowledgements and PDF viewer, bug reports with screenshots, company links board, tasks & project boards (Vikunja), wiki (BookStack), office document editing (ONLYOFFICE Docs), private translation (LibreTranslate), personal notes, data explorer, service status (Uptime Kuma), software downloads. |
| **Administration & mobile** | Fine-grained permission engine (`none`, `read`, `modify`, `full`), AD access-group sync, per-department/division/role/user layout designer, personal Home cards, active sessions & break-glass switches, audit log, and a companion Android app 2.33 & kiosk launcher (`com.nexusgrid.workspace`; native screens for requests, HR, attendance, fleet, stores, training, meetings, travel and more). |

> [!TIP]
> New in **0.13**: notifications and calls on every device, KILO Store, an update server for the Android app and the Windows shell, KILO that knows your colleagues, and a normal Android app without administrator rights.
>
> New in **0.12**: the native Windows shell, Windows updates console, asset manager, calls through your phone system, war room, wallboard and security centre.
>
> New in **0.11**: chat & calls, KILO, engagement, Unified MDM with the built-in Android MDM, employee data updates, reporting lines, personal data encrypted at rest, bug reports and the Estate tab. See [CHANGELOG.md](CHANGELOG.md) and the task guides in [docs/GUIDES.md](docs/GUIDES.md).

> [!NOTE]
> A small set of modules (browser RDP via Guacamole, Kasm Workspaces, Linux hosts over SSH, n8n automation workflows, the Ollama models console, and helper-service daemons such as `nexus-files`) are listed as *Coming in an update* in the catalogue and remain disabled until ported. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for current status and roadmap.

## See it first — demo

**[demo/](demo/)** holds a ready-to-install **Android demo app** (`NEXUS-GRID-Workspace-Demo.apk`) and a web demo:
every screen, filled with a fictional company (*Aurora Trading Group*), no server and no internet needed.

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

## What it depends on

<!-- DEPS:START -->
The workspace **does not include or install** any third-party app: each one below is made by its own publisher.
Install the ones you use (the setup wizard finds those already running on your network). Full details, every
alternative and the one-line Proxmox installers: **[docs/DEPENDENCIES.md](docs/DEPENDENCIES.md)**.

**Labels:** 🔴 strictly required · 🔵 recommended · ⚪ optional. **Support:** ● full console · ◐ sign-in only · ○ link + health check.

### 🔴 Strictly required — installed automatically with the package

| Software | Why | Where it comes from |
|---|---|---|
| Debian 12 or 13 (64-bit) | the server — a VM or a Proxmox LXC container | [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=debian) · [Debian](https://www.debian.org/download) |
| nginx | web server (HTTPS) | Debian package, pulled in by `apt` |
| PostgreSQL | database | Debian package, pulled in by `apt` |
| Python 3 + venv, OpenSSL, curl | runtime, certificates | Debian packages, pulled in by `apt` |
| Sign-in | built-in accounts work out of the box; single sign-on is optional (below) | part of the workspace |

### 🔵 Recommended — most organisations want these

| Area | Default product | Alternatives you can use instead | Get the default |
|---|---|---|---|
| People directory (Active Directory / LDAP) | Samba Active Directory ● | Windows Server Active Directory ●, LLDAP ◐, OpenLDAP ◐ | [Guide](https://wiki.samba.org/index.php/Setting_up_Samba_as_an_Active_Directory_Domain_Controller) |
| Password manager | Vaultwarden ● | Bitwarden ○, Passbolt ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=vaultwarden) · [Docker](https://hub.docker.com/r/vaultwarden/server) · [Guide](https://github.com/dani-garcia/vaultwarden/wiki) |
| Windows device management | Fleet + MeshCentral ● | MeshCentral only ○, Microsoft Intune ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=fleet) · [Guide](https://fleetdm.com/docs/deploy/deploy-fleet) |
| Asset register | Snipe-IT ● | GLPI ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=snipeit) · [Docker](https://snipe-it.readme.io/docs/docker) · [Guide](https://snipe-it.readme.io/docs/installation) |
| Servers & virtual machines | Proxmox VE ● | VMware ESXi / vCenter ○, Microsoft Hyper-V ○, XCP-ng / Xen Orchestra ○ | [Guide](https://www.proxmox.com/en/products/proxmox-virtual-environment/get-started) |
| Storage (NAS) | TrueNAS ● | Synology DSM ○, QNAP QTS ○, OpenMediaVault ○ | [Proxmox VM](https://community-scripts.github.io/ProxmoxVE/scripts?id=truenas-vm) · [Guide](https://www.truenas.com/docs/scale/gettingstarted/install/) |
| Firewall & router | OPNsense ● | pfSense ○, Fortinet FortiGate ○, Cisco (ASA / Firepower / Meraki MX) ○, Sophos Firewall ○, MikroTik RouterOS ○, UniFi gateway ○, NETGEAR router / firewall ○ | [Proxmox VM](https://community-scripts.github.io/ProxmoxVE/scripts?id=opnsense-vm) · [Guide](https://docs.opnsense.org/manual/install.html) |
| Network tools | Built in ● *(built in — nothing to install)* | — | — |
| Monitoring | Prometheus ● | Zabbix ○, Checkmk ○, LibreNMS ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=prometheus) · [Docker](https://hub.docker.com/r/prom/prometheus) · [Guide](https://prometheus.io/docs/prometheus/latest/installation/) |
| Push notifications | ntfy ● | Gotify ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=ntfy) · [Guide](https://docs.ntfy.sh/install/) |
| Backups | Proxmox Backup Server ○ | Veeam ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=proxmox-backup-server) · [Guide](https://pbs.proxmox.com/docs/installation.html) |
| Help desk & tickets | Zammad ● | GLPI ○, FreeScout ○, osTicket ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=zammad) · [Guide](https://docs.zammad.org/en/latest/install/package.html) |
| Workplace | Built in ● *(built in — nothing to install)* | — | — |
| Joiners & leavers | Built in ● *(built in — nothing to install)* | — | — |
| IT operations | Built in ● *(built in — nothing to install)* | — | — |

### ⚪ Optional — only if you use that kind of app

| Area | Default product | Alternatives you can use instead | Get the default |
|---|---|---|---|
| Sign-in admin console | authentik ● | Keycloak admin ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=authentik) · [Guide](https://goauthentik.io/docs/installation/) |
| Certificates | Cert Warden ● | Nginx Proxy Manager ○, Caddy ○ | [Guide](https://www.certwarden.com/docs/introduction/) |
| VPN | Headscale ● | Tailscale ○, NetBird ○, WireGuard (wg-easy) ○, FortiClient / FortiGate VPN ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=headscale) · [Guide](https://headscale.net/stable/setup/install/official/) |
| Android device management | Headwind MDM (+ Traccar for location) ● | NEXUS-GRID-MDM (built in, uses the companion Android app) ●, Traccar only (location) ○ | [Guide](https://h-mdm.com/download/) |
| PC imaging (network boot) | FOG Project ● | — | [Guide](https://docs.fogproject.org/en/latest/installation/server/install-fog-server/) |
| Printers | CUPS print server ● | Windows print server ○ | [Guide](https://openprinting.github.io/cups/doc/admin.html) |
| Remote desktops (browser) *(coming in an update)* | Apache Guacamole ● | — | [Guide](https://guacamole.apache.org/doc/gug/installing-guacamole.html) |
| Browser workspaces *(coming in an update)* | Kasm Workspaces ● | — | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=kasm) · [Guide](https://kasmweb.com/docs/latest/install/single_server_install.html) |
| Wi-Fi & switches | TP-Link Omada ● | Ubiquiti UniFi ○, NETGEAR Insight / smart switches ○, Cisco Meraki ○, HPE Aruba Instant On ○, Ruckus Unleashed ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=omada) · [Guide](https://www.tp-link.com/us/support/download/omada-software-controller/) |
| IP addresses & racks | NetBox ● | phpIPAM ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=netbox) · [Guide](https://netboxlabs.com/docs/netbox/en/stable/installation/) |
| Cloudflare | Cloudflare ● | — | [Guide](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) |
| Linux hosts *(coming in an update)* | SSH (built in) ● *(built in — nothing to install)* | — | — |
| Logs | Grafana Loki ● | Graylog ○, Wazuh (security events) ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=loki) · [Guide](https://grafana.com/docs/loki/latest/setup/install/) |
| Charts & dashboards | Grafana ○ | — | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=grafana) · [Guide](https://grafana.com/docs/grafana/latest/setup-grafana/installation/) |
| Uptime & status page | Uptime Kuma ○ | — | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=uptimekuma) · [Guide](https://github.com/louislam/uptime-kuma/wiki/%F0%9F%94%A7-How-to-Install) |
| Scheduled jobs | Healthchecks ● | — | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=healthchecks) · [Guide](https://healthchecks.io/docs/self_hosted/) |
| Automation workflows *(coming in an update)* | n8n ● | — | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=n8n) · [Guide](https://docs.n8n.io/hosting/) |
| Chat & calls | Matrix Synapse + LiveKit ● | — | [Docker](https://hub.docker.com/r/matrixdotorg/synapse) · [Guide](https://element-hq.github.io/synapse/latest/setup/installation.html) |
| Tasks & boards | Vikunja ● | Planka ○, OpenProject ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=vikunja) · [Guide](https://vikunja.io/docs/installing/) |
| Wiki & guides | BookStack ● | Wiki.js ○, Outline ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=bookstack) · [Guide](https://www.bookstackapp.com/docs/admin/installation/) |
| Document archive | Paperless-ngx ● | — | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=paperless-ngx) · [Guide](https://docs.paperless-ngx.com/setup/) |
| Office documents in the browser | ONLYOFFICE Docs ● | Collabora Online ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=onlyoffice) · [Guide](https://helpcenter.onlyoffice.com/installation/docs-community-install-ubuntu.aspx) |
| AI assistant *(coming in an update)* | Ollama (+ Open WebUI) ● | Open WebUI ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=ollama) · [Guide](https://ollama.com/download/linux) |
| Translation | LibreTranslate ● | — | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=libretranslate) · [Guide](https://docs.libretranslate.com/guides/installation/) |
| PDF & file tools | Stirling-PDF ○ | BentoPDF ○, ConvertX ○, PairDrop (local file sharing) ○ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=stirling-pdf) · [Guide](https://docs.stirlingpdf.com/) |
| Phone & data bills | Built in ● *(built in — nothing to install)* | — | — |
| Software downloads | Built in ● *(built in — nothing to install)* | — | — |
| CCTV | Hikvision / Dahua / ONVIF recorder (RTSP) ● | Frigate NVR ○, Shinobi ○ | [Guide](https://www.hikvision.com/en/support/) |
| Phone system (PBX) | Grandstream UCM ● | FreePBX ○, Asterisk ○ | [Guide](https://www.grandstream.com/support) |
| Building automation | Home Assistant ○ | — | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=homeassistant) · [Proxmox VM](https://community-scripts.github.io/ProxmoxVE/scripts?id=haos-vm) · [Guide](https://www.home-assistant.io/installation/) |
| Office music | Built in (YouTube Music) ● *(built in — nothing to install)* | — | — |

### Single sign-on (optional, replaces nothing — adds to built-in accounts)

| Product | Support | Get it |
|---|---|---|
| Built-in accounts | ● | built in |
| authentik | ● | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=authentik) · [Docker](https://docs.goauthentik.io/docs/install-config/install/docker-compose) · [Guide](https://goauthentik.io/docs/installation/) |
| Keycloak | ◐ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=keycloak) · [Docker](https://www.keycloak.org/server/containers) · [Guide](https://www.keycloak.org/getting-started/getting-started-docker) |
| Authelia | ◐ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=authelia) · [Guide](https://www.authelia.com/integration/prologue/get-started/) |
| ZITADEL | ◐ | [Proxmox LXC](https://community-scripts.github.io/ProxmoxVE/scripts?id=zitadel) · [Guide](https://zitadel.com/docs/self-hosting/deploy/overview) |
| Microsoft Entra ID | ◐ | [Guide](https://learn.microsoft.com/entra/identity-platform/quickstart-register-app) |
| Google Workspace | ◐ | [Guide](https://developers.google.com/identity/openid-connect/openid-connect) |
<!-- DEPS:END -->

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
| Data encryption key | `/etc/nexus-grid/credentials/nexus-data.key` — created on first install; **keep an offline copy** (without it, encrypted HR data cannot be read after a rebuild) |
| Database | PostgreSQL database `nexus` |

## Security at a glance

- **Server-side authorization:** Every page, console, feature, and API route checks permissions on the server (`none < read < modify < full`), with module-level gating and `SUPERADMIN_ONLY` guards for sensitive consoles.
- **Sessions & CSRF:** Random session tokens stored as SHA-256 hashes in PostgreSQL (`HttpOnly`, `Secure`, `SameSite=Lax` cookies), idle and max lifetimes, and per-session `X-CSRF-Token` validation on state-changing requests.
- **Console unlock:** Admin consoles require a separate password unlock sealed with AES-256-GCM (ciphertext in PostgreSQL, key in a path-scoped `Strict` `HttpOnly` cookie).
- **Hardened HTTP & systemd:** TLS 1.2/1.3 with `server_tokens off`, HSTS, CSP, `X-Frame-Options`, `X-Content-Type-Options`, auth rate limits, and sandboxed systemd units (`NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome=yes`).
- **Personal data at rest:** HR contact and bank fields, payslips, document numbers and files, request attachments and phone bills are stored encrypted with AES-256-GCM; the key lives outside the database.
- **Chat privacy:** teams are kept apart both in the workspace and inside Synapse; calls go to your own LiveKit server, never a third party.
- **Audit trail & release gate:** Security-sensitive and administrative actions write to the PostgreSQL `audit` table; `tools/check-clean.py` scans both the source tree and built frontend bundle against a private deny-list before release packaging.

Full details, external network calls, and vulnerability reporting: **[docs/SECURITY.md](docs/SECURITY.md)**.

## Tech stack

| Layer | Technology |
|---|---|
| Backend API | Python 3, FastAPI, SQLAlchemy 2, Pydantic, Uvicorn (`127.0.0.1:8200`) |
| Console engine | Python 3 HTTP engine (`127.0.0.1:8201`) loading enabled console modules |
| Database | PostgreSQL (`nexus` database) |
| Frontend web app | React 18, TypeScript, Vite |
| Web server / proxy | nginx (TLS termination, static SPA, security headers, rate limiting) |
| Packaging & OS | Debian 12 / 13 (`amd64` `.deb`), systemd units, offline Python wheels |
| Chat & calls | Matrix Synapse (messages) + LiveKit (WebRTC calls), `livekit-client` in the web app |
| AI | KILO assistant on a private Ollama model (optional), three.js robot |
| Windows shell | `winshell/` (Godot 4 + C#, agent, sign-in screen, MSI project), `filecore/` (Rust), `phonecore/` (C++) |
| Mobile companion | Android app (`android/`, Kotlin + Jetpack Compose, package `com.nexusgrid.workspace`) |

## Upgrading

To upgrade an existing installation, copy the newer `.deb` package to the server and install it over the old one:

```bash
sudo apt install ./nexus-grid-workspace_<version>_amd64.deb
```

During upgrade (`packaging/debian/postinst`):
- Your configuration (`/etc/nexus-grid/settings.json`, `nexus.env`, `credentials/`, TLS certificates) and PostgreSQL database are kept untouched.
- The workspace rebuilds `/opt/nexus-grid/venv` offline from the Python wheels bundled inside the package.
- Database schema updates run automatically (`python -m app.manage init`, adding any new tables or columns without dropping existing data).
- On the first install of `0.11` or later the package creates the data encryption key if it is missing — copy it somewhere safe.
- `nexus-app` and `nexus-engine` are restarted (`systemctl try-restart`); active user sessions live in PostgreSQL and survive the restart.

## Remove

`sudo apt remove nexus-grid-workspace` stops and removes the program (settings and database stay).
`sudo apt purge nexus-grid-workspace` also deletes `/etc/nexus-grid`, `/var/log/nexus-grid`, `/var/lib/nexus-grid`, and the nginx site configuration. The PostgreSQL database is never deleted automatically (`sudo -u postgres dropdb nexus` if you want to remove it).

## Documentation

| Document | Contents |
|---|---|
| [docs/FEATURES.md](docs/FEATURES.md) | Module-by-module guide: capabilities, permissions, and main screens |
| [docs/WINDOWS.md](docs/WINDOWS.md) | Windows shell: build, sign, install and Group Policy |
| [docs/GUIDES.md](docs/GUIDES.md) | Step-by-step guides: first week, teams, chat & calls, KILO, Android enrolment, employee data updates, encryption key, upgrades |
| [docs/CHAT.md](docs/CHAT.md) | Setting up chat & calls (Synapse + LiveKit), settings and privacy |
| [docs/SECURITY.md](docs/SECURITY.md) | Permission model, sessions, CSRF, SSO, audit log, upload/download safety, nginx headers, external calls |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System architecture, configuration files, release status, and roadmap |
| [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md) | Supported third-party apps, support levels, and setup links |
| [CHANGELOG.md](CHANGELOG.md) | Release history (`0.9.0` to `0.11.1`) |
| [docs/THIRD-PARTY.md](docs/THIRD-PARTY.md) | Open-source library licences shipped with the workspace |
| [NOTICE.md](NOTICE.md) | Copyright, LGPL v3 notices, and third-party trademark note |

## Building from source

```bash
NEXUS_DENYLIST=/path/to/private/denylist packaging/build-deb.sh     # -> packaging/out/*.deb
```
`tools/check-clean.py` (release gate), `tools/check-links.py` (every catalogue link answers),
`tools/gen-docs.py` and `tools/gen-notice.py` (documentation) run as part of a release.

---

© 2026 NEXUS-GRIDS. All rights reserved. Proprietary software — see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
