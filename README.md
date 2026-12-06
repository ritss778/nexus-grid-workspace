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
| Android device management | Headwind MDM (+ Traccar for location) ● | Traccar only (location) ○, Google Android Enterprise ○ | [Guide](https://h-mdm.com/download/) |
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
