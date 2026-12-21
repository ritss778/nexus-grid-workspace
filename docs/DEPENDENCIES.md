# Apps and services NEXUS-GRID WORKSPACE works with

NEXUS-GRID WORKSPACE · Property of NEXUS-GRIDS · Author: Ritesh Vyas

The workspace **does not install or include** any of these apps. Each one is made by its own publisher;
install the ones you want from the official links below (the setup wizard shows the same links and
can find apps that are already running on your network).

**Labels** — 🔴 *Strictly required*: the workspace cannot run without it (installed automatically as Debian
packages). 🔵 *Recommended*: most organisations want it. ⚪ *Optional*: only if you use that kind of app.

**Support level** — *Full integration*: a full console inside the workspace. *Sign-in only*: used to sign
people in. *Link + health check*: a tile that opens the app, with its status shown.

**Proxmox users** — every “Proxmox LXC/VM script” link is a community script that creates a ready-made
container or VM. Open your Proxmox node → *Shell*, paste the one-line command, and answer the questions.

## Always installed with the package

Debian packages pulled in automatically by `apt`: `nginx` (web server), `postgresql` (database),
`python3`, `python3-venv`, `openssl`, `curl`. Nothing to do.

## Summary

| Area | App | Label | Status |
|---|---|---|---|
| Core | [NEXUS-GRID WORKSPACE](#core) | 🔴 Strictly required | Available |
| Core | [Sign-in](#signin) | 🔴 Strictly required | Available |
| Identity & access | [People directory (Active Directory / LDAP)](#directory) | 🔵 Recommended | Available |
| Identity & access | [Sign-in admin console](#sso-admin) | ⚪ Optional | Available |
| Identity & access | [Password manager](#vault) | 🔵 Recommended | Available |
| Identity & access | [Certificates](#certs) | ⚪ Optional | Available |
| Identity & access | [VPN](#vpn) | ⚪ Optional | Available |
| Devices | [Windows device management](#windows-mdm) | 🔵 Recommended | Available |
| Devices | [Android device management](#android-mdm) | ⚪ Optional | Available |
| Devices | [Asset register](#assets) | 🔵 Recommended | Available |
| Devices | [PC imaging (network boot)](#imaging) | ⚪ Optional | Available |
| Devices | [Printers](#printers) | ⚪ Optional | Available |
| Devices | [Remote desktops (browser)](#remote-desktops) | ⚪ Optional | Coming in an update |
| Devices | [Browser workspaces](#workspaces) | ⚪ Optional | Coming in an update |
| Infrastructure | [Servers & virtual machines](#hypervisor) | 🔵 Recommended | Available |
| Infrastructure | [Storage (NAS)](#storage) | 🔵 Recommended | Available |
| Infrastructure | [Firewall & router](#firewall) | 🔵 Recommended | Available |
| Infrastructure | [Wi-Fi & switches](#wifi) | ⚪ Optional | Available |
| Infrastructure | [IP addresses & racks](#ipam) | ⚪ Optional | Available |
| Infrastructure | [Cloudflare](#cloudflare) | ⚪ Optional | Available |
| Infrastructure | [Linux hosts](#hosts) | ⚪ Optional | Coming in an update |
| Infrastructure | [Network tools](#lan-tools) | 🔵 Recommended | Available |
| Monitoring & operations | [Monitoring](#monitoring) | 🔵 Recommended | Available |
| Monitoring & operations | [Logs](#logs) | ⚪ Optional | Available |
| Monitoring & operations | [Charts & dashboards](#dashboards) | ⚪ Optional | Available |
| Monitoring & operations | [Uptime & status page](#uptime) | ⚪ Optional | Available |
| Monitoring & operations | [Scheduled jobs](#jobs) | ⚪ Optional | Available |
| Monitoring & operations | [Push notifications](#push) | 🔵 Recommended | Available |
| Monitoring & operations | [Automation workflows](#automation) | ⚪ Optional | Coming in an update |
| Monitoring & operations | [Backups](#backups) | 🔵 Recommended | Available |
| Collaboration | [Help desk & tickets](#tickets) | 🔵 Recommended | Available |
| Collaboration | [Chat & calls](#chat) | ⚪ Optional | Available |
| Collaboration | [Tasks & boards](#tasks) | ⚪ Optional | Available |
| Collaboration | [Wiki & guides](#wiki) | ⚪ Optional | Available |
| Collaboration | [Document archive](#documents) | ⚪ Optional | Available |
| Collaboration | [Office documents in the browser](#office) | ⚪ Optional | Available |
| Collaboration | [AI assistant](#ai) | ⚪ Optional | Coming in an update |
| Collaboration | [Translation](#translate) | ⚪ Optional | Available |
| Collaboration | [PDF & file tools](#pdf-tools) | ⚪ Optional | Available |
| Workplace | [Workplace](#workplace) | 🔵 Recommended | Available |
| Workplace | [Joiners & leavers](#people-ops) | 🔵 Recommended | Available |
| Workplace | [IT operations](#operations) | 🔵 Recommended | Available |
| Workplace | [Phone & data bills](#billing) | ⚪ Optional | Available |
| Workplace | [Software downloads](#downloads) | ⚪ Optional | Available |
| Facilities | [CCTV](#cctv) | ⚪ Optional | Available |
| Facilities | [Phone system (PBX)](#phones) | ⚪ Optional | Available |
| Facilities | [Building automation](#home-automation) | ⚪ Optional | Available |
| Facilities | [Office music](#music) | ⚪ Optional | Available |

## Core

<a id="core"></a>
### NEXUS-GRID WORKSPACE — 🔴 Strictly required

The workspace itself: web app, API, console engine, database and web server. Installed automatically.

| Product | Support | Get it |
|---|---|---|
| NEXUS-GRID WORKSPACE *(default)* | Full integration | [Official guide](https://github.com/) |

<a id="signin"></a>
### Sign-in — 🔴 Strictly required

How people sign in. Built-in accounts work out of the box; connect a single sign-on provider whenever you are ready.

| Product | Support | Get it |
|---|---|---|
| Built-in accounts *(default)* | Full integration | built in |
| authentik | Full integration | [Official guide](https://goauthentik.io/docs/installation/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=authentik) · [Docker](https://docs.goauthentik.io/docs/install-config/install/docker-compose) |
| Keycloak | Sign-in only | [Official guide](https://www.keycloak.org/getting-started/getting-started-docker) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=keycloak) · [Docker](https://www.keycloak.org/server/containers) |
| Authelia | Sign-in only | [Official guide](https://www.authelia.com/integration/prologue/get-started/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=authelia) |
| ZITADEL | Sign-in only | [Official guide](https://zitadel.com/docs/self-hosting/deploy/overview) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=zitadel) |
| Microsoft Entra ID · commercial | Sign-in only | [Official guide](https://learn.microsoft.com/entra/identity-platform/quickstart-register-app) |
| Google Workspace · commercial | Sign-in only | [Official guide](https://developers.google.com/identity/openid-connect/openid-connect) |

<details><summary>Proxmox one-line installers</summary>

**authentik**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/authentik.sh)"
```

**Keycloak**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/keycloak.sh)"
```

**Authelia**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/authelia.sh)"
```

**ZITADEL**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/zitadel.sh)"
```

</details>

## Identity & access

<a id="directory"></a>
### People directory (Active Directory / LDAP) — 🔵 Recommended

Brings people, groups and departments in from your directory every 5 minutes, and adds the AD Manager console (users, groups, computers, OUs, group policy). Without it, people are managed inside the workspace.

| Product | Support | Get it |
|---|---|---|
| Samba Active Directory *(default)* | Full integration | [Official guide](https://wiki.samba.org/index.php/Setting_up_Samba_as_an_Active_Directory_Domain_Controller) |
| Windows Server Active Directory · commercial | Full integration | [Official guide](https://learn.microsoft.com/windows-server/identity/ad-ds/deploy/install-active-directory-domain-services--level-100-) |
| LLDAP | Sign-in only | [Official guide](https://github.com/lldap/lldap) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=lldap) |
| OpenLDAP | Sign-in only | [Official guide](https://www.openldap.org/doc/admin26/quickstart.html) |

<details><summary>Proxmox one-line installers</summary>

**LLDAP**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/lldap.sh)"
```

</details>

<a id="sso-admin"></a>
### Sign-in admin console — ⚪ Optional

Manage your single sign-on server from the workspace: applications, two-factor policy, people's devices.

Needs: Sign-in

| Product | Support | Get it |
|---|---|---|
| authentik *(default)* | Full integration | [Official guide](https://goauthentik.io/docs/installation/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=authentik) |
| Keycloak admin | Link + health check | [Official guide](https://www.keycloak.org/docs/latest/server_admin/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=keycloak) |

<details><summary>Proxmox one-line installers</summary>

**authentik**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/authentik.sh)"
```

**Keycloak admin**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/keycloak.sh)"
```

</details>

<a id="vault"></a>
### Password manager — 🔵 Recommended

Shared company passwords. With Vaultwarden the workspace also enables/disables people's vault accounts when they join or leave.

| Product | Support | Get it |
|---|---|---|
| Vaultwarden *(default)* | Full integration | [Official guide](https://github.com/dani-garcia/vaultwarden/wiki) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=vaultwarden) · [Docker](https://hub.docker.com/r/vaultwarden/server) |
| Bitwarden · commercial | Link + health check | [Official guide](https://bitwarden.com/help/install-on-premise-linux/) |
| Passbolt | Link + health check | [Official guide](https://www.passbolt.com/docs/hosting/install/) |

<details><summary>Proxmox one-line installers</summary>

**Vaultwarden**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/vaultwarden.sh)"
```

</details>

<a id="certs"></a>
### Certificates — ⚪ Optional

Keeps an eye on every TLS certificate (expiry) and manages renewals.

Needs: Monitoring

| Product | Support | Get it |
|---|---|---|
| Cert Warden *(default)* | Full integration | [Official guide](https://www.certwarden.com/docs/introduction/) |
| Nginx Proxy Manager | Link + health check | [Official guide](https://nginxproxymanager.com/setup/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=nginxproxymanager) |
| Caddy | Link + health check | [Official guide](https://caddyserver.com/docs/install) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=caddy) |

<details><summary>Proxmox one-line installers</summary>

**Nginx Proxy Manager**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/nginxproxymanager.sh)"
```

**Caddy**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/caddy.sh)"
```

</details>

<a id="vpn"></a>
### VPN — ⚪ Optional

Remote access for staff: see devices, issue sign-up keys, remove lost devices.

| Product | Support | Get it |
|---|---|---|
| Headscale *(default)* | Full integration | [Official guide](https://headscale.net/stable/setup/install/official/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=headscale) |
| Tailscale · commercial | Link + health check | [Official guide](https://tailscale.com/kb/1017/install) |
| NetBird | Link + health check | [Official guide](https://docs.netbird.io/selfhosted/selfhosted-quickstart) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=netbird) · [Proxmox VM script](https://community-scripts.github.io/ProxmoxVE/scripts?id=netbird-server) |
| WireGuard (wg-easy) | Link + health check | [Official guide](https://www.wireguard.com/install/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=wireguard) |
| FortiClient / FortiGate VPN · commercial | Link + health check | [Official guide](https://docs.fortinet.com/product/fortigate) |

<details><summary>Proxmox one-line installers</summary>

**Headscale**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/headscale.sh)"
```

**NetBird**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/netbird.sh)"
```

**WireGuard (wg-easy)**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/wireguard.sh)"
```

</details>

## Devices

<a id="windows-mdm"></a>
### Windows device management — 🔵 Recommended

Every Windows PC: health, software, policies, and remote control.

| Product | Support | Get it |
|---|---|---|
| Fleet + MeshCentral *(default)* | Full integration | [Official guide](https://fleetdm.com/docs/deploy/deploy-fleet) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=fleet) |
| MeshCentral only | Link + health check | [Official guide](https://meshcentral.com/docs/MeshCentral2InstallGuide.pdf) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=meshcentral) |
| Microsoft Intune · commercial | Link + health check | [Official guide](https://learn.microsoft.com/mem/intune/fundamentals/deployment-guide-intune-setup) |

<details><summary>Proxmox one-line installers</summary>

**Fleet + MeshCentral**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/fleet.sh)"
```

**MeshCentral only**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/meshcentral.sh)"
```

</details>

<a id="android-mdm"></a>
### Android device management — ⚪ Optional

Company phones and tablets: apps, kiosk mode, location, geofences, remote screen, messages. Shown in Unified MDM.

| Product | Support | Get it |
|---|---|---|
| Headwind MDM (+ Traccar for location) *(default)* | Full integration | [Official guide](https://h-mdm.com/download/) |
| NEXUS-GRID-MDM (built in, uses the companion Android app) | Full integration | [Official guide](https://github.com/) |
| Traccar only (location) | Link + health check | [Official guide](https://www.traccar.org/install-digitalocean/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=traccar) |

<details><summary>Proxmox one-line installers</summary>

**Traccar only (location)**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/traccar.sh)"
```

</details>

<a id="assets"></a>
### Asset register — 🔵 Recommended

Every laptop, phone and accessory with who has it; joiners/leavers checklists use it.

| Product | Support | Get it |
|---|---|---|
| Snipe-IT *(default)* | Full integration | [Official guide](https://snipe-it.readme.io/docs/installation) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=snipeit) · [Docker](https://snipe-it.readme.io/docs/docker) |
| GLPI | Link + health check | [Official guide](https://glpi-install.readthedocs.io/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=glpi) |

<details><summary>Proxmox one-line installers</summary>

**Snipe-IT**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/snipeit.sh)"
```

**GLPI**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/glpi.sh)"
```

</details>

<a id="imaging"></a>
### PC imaging (network boot) — ⚪ Optional

Re-install PCs over the network from saved images.

| Product | Support | Get it |
|---|---|---|
| FOG Project *(default)* | Full integration | [Official guide](https://docs.fogproject.org/en/latest/installation/server/install-fog-server/) |

<a id="printers"></a>
### Printers — ⚪ Optional

Printer status, queues and toner, from your print server.

| Product | Support | Get it |
|---|---|---|
| CUPS print server *(default)* | Full integration | [Official guide](https://openprinting.github.io/cups/doc/admin.html) |
| Windows print server · commercial | Link + health check | [Official guide](https://learn.microsoft.com/windows-server/administration/windows-commands/print-command-reference) |

<a id="remote-desktops"></a>
### Remote desktops (browser) — ⚪ Optional

Open office PCs and business applications (RDP) in the browser, without installing anything.

*Listed for planning: this module is coming in an update.*

| Product | Support | Get it |
|---|---|---|
| Apache Guacamole *(default)* | Full integration | [Official guide](https://guacamole.apache.org/doc/gug/installing-guacamole.html) |

<a id="workspaces"></a>
### Browser workspaces — ⚪ Optional

Disposable desktops and browsers streamed to the browser.

*Listed for planning: this module is coming in an update.*

| Product | Support | Get it |
|---|---|---|
| Kasm Workspaces *(default)* | Full integration | [Official guide](https://kasmweb.com/docs/latest/install/single_server_install.html) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=kasm) |

<details><summary>Proxmox one-line installers</summary>

**Kasm Workspaces**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/kasm.sh)"
```

</details>

## Infrastructure

<a id="hypervisor"></a>
### Servers & virtual machines — 🔵 Recommended

Your virtualisation host: every VM and container with live load, start/stop, consoles and backups.

| Product | Support | Get it |
|---|---|---|
| Proxmox VE *(default)* | Full integration | [Official guide](https://www.proxmox.com/en/products/proxmox-virtual-environment/get-started) |
| VMware ESXi / vCenter · commercial | Link + health check | [Official guide](https://docs.vmware.com/en/VMware-vSphere/index.html) |
| Microsoft Hyper-V · commercial | Link + health check | [Official guide](https://learn.microsoft.com/windows-server/virtualization/hyper-v/get-started/install-hyper-v) |
| XCP-ng / Xen Orchestra | Link + health check | [Official guide](https://docs.xcp-ng.org/installation/install-xcp-ng/) |

<a id="storage"></a>
### Storage (NAS) — 🔵 Recommended

Your file server / NAS: disks, pools, shares, snapshots, cloud sync — and the people's file browser.

| Product | Support | Get it |
|---|---|---|
| TrueNAS *(default)* | Full integration | [Official guide](https://www.truenas.com/docs/scale/gettingstarted/install/) · [Proxmox VM script](https://community-scripts.github.io/ProxmoxVE/scripts?id=truenas-vm) |
| Synology DSM · commercial | Link + health check | [Official guide](https://kb.synology.com/en-global/DSM/tutorial/How_to_set_up_your_Synology_NAS) |
| QNAP QTS · commercial | Link + health check | [Official guide](https://docs.qnap.com/) |
| OpenMediaVault | Link + health check | [Official guide](https://docs.openmediavault.org/en/stable/installation/index.html) |

<details><summary>Proxmox one-line installers</summary>

**TrueNAS**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/vm/truenas-vm.sh)"
```

</details>

<a id="firewall"></a>
### Firewall & router — 🔵 Recommended

Your internet gateway: rules, blocked attackers, VPN tunnels, traffic.

| Product | Support | Get it |
|---|---|---|
| OPNsense *(default)* | Full integration | [Official guide](https://docs.opnsense.org/manual/install.html) · [Proxmox VM script](https://community-scripts.github.io/ProxmoxVE/scripts?id=opnsense-vm) |
| pfSense | Link + health check | [Official guide](https://docs.netgate.com/pfsense/en/latest/install/index.html) |
| Fortinet FortiGate · commercial | Link + health check | [Official guide](https://docs.fortinet.com/product/fortigate) |
| Cisco (ASA / Firepower / Meraki MX) · commercial | Link + health check | [Official guide](https://www.cisco.com/c/en/us/support/security/index.html) |
| Sophos Firewall · commercial | Link + health check | [Official guide](https://docs.sophos.com/nsg/sophos-firewall/latest/Help/en-us/webhelp/onlinehelp/index.html) |
| MikroTik RouterOS · commercial | Link + health check | [Official guide](https://help.mikrotik.com/docs/display/ROS/Getting+started) · [Proxmox VM script](https://community-scripts.github.io/ProxmoxVE/scripts?id=mikrotik-routeros) |
| UniFi gateway · commercial | Link + health check | [Official guide](https://help.ui.com/hc/en-us/categories/6583256751383) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=unifi-os-server) |
| NETGEAR router / firewall · commercial | Link + health check | [Official guide](https://www.netgear.com/support/) |

<details><summary>Proxmox one-line installers</summary>

**OPNsense**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/vm/opnsense-vm.sh)"
```

**MikroTik RouterOS**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/vm/mikrotik-routeros.sh)"
```

**UniFi gateway**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/unifi-os-server.sh)"
```

</details>

<a id="wifi"></a>
### Wi-Fi & switches — ⚪ Optional

Access points, switches and connected clients from your network controller.

| Product | Support | Get it |
|---|---|---|
| TP-Link Omada *(default)* | Full integration | [Official guide](https://www.tp-link.com/us/support/download/omada-software-controller/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=omada) |
| Ubiquiti UniFi · commercial | Link + health check | [Official guide](https://help.ui.com/hc/en-us/articles/360012282453) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=unifi-os-server) |
| NETGEAR Insight / smart switches · commercial | Link + health check | [Official guide](https://www.netgear.com/business/services/insight/) |
| Cisco Meraki · commercial | Link + health check | [Official guide](https://documentation.meraki.com/) |
| HPE Aruba Instant On · commercial | Link + health check | [Official guide](https://www.arubainstanton.com/) |
| Ruckus Unleashed · commercial | Link + health check | [Official guide](https://support.ruckuswireless.com/) |

<details><summary>Proxmox one-line installers</summary>

**TP-Link Omada**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/omada.sh)"
```

**Ubiquiti UniFi**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/unifi-os-server.sh)"
```

</details>

<a id="ipam"></a>
### IP addresses & racks — ⚪ Optional

Documentation of networks, IP addresses, racks and cabling.

| Product | Support | Get it |
|---|---|---|
| NetBox *(default)* | Full integration | [Official guide](https://netboxlabs.com/docs/netbox/en/stable/installation/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=netbox) |
| phpIPAM | Link + health check | [Official guide](https://phpipam.net/documents/installation/) |

<details><summary>Proxmox one-line installers</summary>

**NetBox**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/netbox.sh)"
```

</details>

<a id="cloudflare"></a>
### Cloudflare — ⚪ Optional

Public DNS, tunnels and Zero Trust access rules for your domain.

| Product | Support | Get it |
|---|---|---|
| Cloudflare *(default)* · commercial | Full integration | [Official guide](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) |

<a id="hosts"></a>
### Linux hosts — ⚪ Optional

Services, logs and updates of your Linux servers over SSH (built in, no extra app).

*Listed for planning: this module is coming in an update.*

| Product | Support | Get it |
|---|---|---|
| SSH (built in) *(default)* | Full integration | built in |

<a id="lan-tools"></a>
### Network tools — 🔵 Recommended

IP scanner, new-device watch, ping/port checks and speed tests (built in, no extra app).

| Product | Support | Get it |
|---|---|---|
| Built in *(default)* | Full integration | built in |

## Monitoring & operations

<a id="monitoring"></a>
### Monitoring — 🔵 Recommended

Live numbers for every server, service and site: the Home status panel, alerts and capacity pages run on it.

| Product | Support | Get it |
|---|---|---|
| Prometheus *(default)* | Full integration | [Official guide](https://prometheus.io/docs/prometheus/latest/installation/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=prometheus) · [Docker](https://hub.docker.com/r/prom/prometheus) |
| Zabbix | Link + health check | [Official guide](https://www.zabbix.com/documentation/current/en/manual/installation) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=zabbix) |
| Checkmk | Link + health check | [Official guide](https://docs.checkmk.com/latest/en/intro_setup.html) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=checkmk) |
| LibreNMS | Link + health check | [Official guide](https://docs.librenms.org/Installation/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=librenms) |

<details><summary>Proxmox one-line installers</summary>

**Prometheus**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/prometheus.sh)"
```

**Zabbix**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/zabbix.sh)"
```

**Checkmk**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/checkmk.sh)"
```

**LibreNMS**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/librenms.sh)"
```

</details>

<a id="logs"></a>
### Logs — ⚪ Optional

Search the logs of every server and app in one place.

| Product | Support | Get it |
|---|---|---|
| Grafana Loki *(default)* | Full integration | [Official guide](https://grafana.com/docs/loki/latest/setup/install/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=loki) |
| Graylog | Link + health check | [Official guide](https://go2docs.graylog.org/current/downloading_and_installing_graylog/installing_graylog.html) |
| Wazuh (security events) | Link + health check | [Official guide](https://documentation.wazuh.com/current/installation-guide/index.html) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=wazuh) |

<details><summary>Proxmox one-line installers</summary>

**Grafana Loki**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/loki.sh)"
```

**Wazuh (security events)**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/wazuh.sh)"
```

</details>

<a id="dashboards"></a>
### Charts & dashboards — ⚪ Optional

Detailed charts behind the workspace's own numbers.

Needs: Monitoring

| Product | Support | Get it |
|---|---|---|
| Grafana *(default)* | Link + health check | [Official guide](https://grafana.com/docs/grafana/latest/setup-grafana/installation/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=grafana) |

<details><summary>Proxmox one-line installers</summary>

**Grafana**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/grafana.sh)"
```

</details>

<a id="uptime"></a>
### Uptime & status page — ⚪ Optional

Public or internal status page of your services.

| Product | Support | Get it |
|---|---|---|
| Uptime Kuma *(default)* | Link + health check | [Official guide](https://github.com/louislam/uptime-kuma/wiki/%F0%9F%94%A7-How-to-Install) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=uptimekuma) |

<details><summary>Proxmox one-line installers</summary>

**Uptime Kuma**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/uptimekuma.sh)"
```

</details>

<a id="jobs"></a>
### Scheduled jobs — ⚪ Optional

Knows when a backup or nightly job did not run, and tells you.

| Product | Support | Get it |
|---|---|---|
| Healthchecks *(default)* | Full integration | [Official guide](https://healthchecks.io/docs/self_hosted/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=healthchecks) |

<details><summary>Proxmox one-line installers</summary>

**Healthchecks**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/healthchecks.sh)"
```

</details>

<a id="push"></a>
### Push notifications — 🔵 Recommended

Alerts and announcements to phones and desktops.

| Product | Support | Get it |
|---|---|---|
| ntfy *(default)* | Full integration | [Official guide](https://docs.ntfy.sh/install/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=ntfy) |
| Gotify | Link + health check | [Official guide](https://gotify.net/docs/install) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=gotify) |

<details><summary>Proxmox one-line installers</summary>

**ntfy**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/ntfy.sh)"
```

**Gotify**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/gotify.sh)"
```

</details>

<a id="automation"></a>
### Automation workflows — ⚪ Optional

Build automations without code; the workspace lists and runs them.

*Listed for planning: this module is coming in an update.*

| Product | Support | Get it |
|---|---|---|
| n8n *(default)* | Full integration | [Official guide](https://docs.n8n.io/hosting/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=n8n) |

<details><summary>Proxmox one-line installers</summary>

**n8n**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/n8n.sh)"
```

</details>

<a id="backups"></a>
### Backups — 🔵 Recommended

Status of your backup jobs on the home page and in alerts.

| Product | Support | Get it |
|---|---|---|
| Proxmox Backup Server *(default)* | Link + health check | [Official guide](https://pbs.proxmox.com/docs/installation.html) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=proxmox-backup-server) |
| Veeam · commercial | Link + health check | [Official guide](https://helpcenter.veeam.com/) |

<details><summary>Proxmox one-line installers</summary>

**Proxmox Backup Server**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/proxmox-backup-server.sh)"
```

</details>

## Collaboration

<a id="tickets"></a>
### Help desk & tickets — 🔵 Recommended

Staff raise IT/HR requests; joiner, leaver and approval forms become tickets.

| Product | Support | Get it |
|---|---|---|
| Zammad *(default)* | Full integration | [Official guide](https://docs.zammad.org/en/latest/install/package.html) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=zammad) |
| GLPI | Link + health check | [Official guide](https://glpi-install.readthedocs.io/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=glpi) |
| FreeScout | Link + health check | [Official guide](https://github.com/freescout-help-desk/freescout/wiki/Installation-Guide) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=freescout) |
| osTicket | Link + health check | [Official guide](https://docs.osticket.com/en/latest/Getting%20Started/Installation.html) |

<details><summary>Proxmox one-line installers</summary>

**Zammad**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/zammad.sh)"
```

**GLPI**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/glpi.sh)"
```

**FreeScout**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/freescout.sh)"
```

</details>

<a id="chat"></a>
### Chat & calls — ⚪ Optional

The workspace's own chat: direct and group chats, one room per team, files and voice notes, voice and video calls, screen sharing and meetings. Matrix Synapse stores the messages; LiveKit carries the calls. See docs/CHAT.md.

| Product | Support | Get it |
|---|---|---|
| Matrix Synapse + LiveKit *(default)* | Full integration | [Official guide](https://element-hq.github.io/synapse/latest/setup/installation.html) · [Docker](https://hub.docker.com/r/matrixdotorg/synapse) |

<a id="tasks"></a>
### Tasks & boards — ⚪ Optional

Kanban boards and to-dos for teams.

| Product | Support | Get it |
|---|---|---|
| Vikunja *(default)* | Full integration | [Official guide](https://vikunja.io/docs/installing/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=vikunja) |
| Planka | Link + health check | [Official guide](https://docs.planka.cloud/docs/welcome/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=planka) |
| OpenProject | Link + health check | [Official guide](https://www.openproject.org/docs/installation-and-operations/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=openproject) |

<details><summary>Proxmox one-line installers</summary>

**Vikunja**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/vikunja.sh)"
```

**Planka**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/planka.sh)"
```

**OpenProject**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/openproject.sh)"
```

</details>

<a id="wiki"></a>
### Wiki & guides — ⚪ Optional

Company handbook; its pages are searchable from the workspace and by the AI assistant.

| Product | Support | Get it |
|---|---|---|
| BookStack *(default)* | Full integration | [Official guide](https://www.bookstackapp.com/docs/admin/installation/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=bookstack) |
| Wiki.js | Link + health check | [Official guide](https://docs.requarks.io/install) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=wikijs) |
| Outline | Link + health check | [Official guide](https://docs.getoutline.com/s/hosting/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=outline) |

<details><summary>Proxmox one-line installers</summary>

**BookStack**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/bookstack.sh)"
```

**Wiki.js**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/wikijs.sh)"
```

**Outline**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/outline.sh)"
```

</details>

<a id="documents"></a>
### Document archive — ⚪ Optional

Scanned and filed documents with full-text search.

| Product | Support | Get it |
|---|---|---|
| Paperless-ngx *(default)* | Full integration | [Official guide](https://docs.paperless-ngx.com/setup/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=paperless-ngx) |

<details><summary>Proxmox one-line installers</summary>

**Paperless-ngx**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/paperless-ngx.sh)"
```

</details>

<a id="office"></a>
### Office documents in the browser — ⚪ Optional

Open and edit Word, Excel and PowerPoint files from the file browser.

Needs: Storage (NAS)

| Product | Support | Get it |
|---|---|---|
| ONLYOFFICE Docs *(default)* | Full integration | [Official guide](https://helpcenter.onlyoffice.com/installation/docs-community-install-ubuntu.aspx) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=onlyoffice) |
| Collabora Online | Link + health check | [Official guide](https://sdk.collaboraonline.com/docs/installation/index.html) |

<details><summary>Proxmox one-line installers</summary>

**ONLYOFFICE Docs**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/onlyoffice.sh)"
```

</details>

<a id="ai"></a>
### AI assistant — ⚪ Optional

Ask questions about your guides and documents, on your own hardware (no cloud).

*Listed for planning: this module is coming in an update.*

| Product | Support | Get it |
|---|---|---|
| Ollama (+ Open WebUI) *(default)* | Full integration | [Official guide](https://ollama.com/download/linux) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=ollama) |
| Open WebUI | Link + health check | [Official guide](https://docs.openwebui.com/getting-started/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=openwebui) |

<details><summary>Proxmox one-line installers</summary>

**Ollama (+ Open WebUI)**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/ollama.sh)"
```

**Open WebUI**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/openwebui.sh)"
```

</details>

<a id="translate"></a>
### Translation — ⚪ Optional

Translate text and documents privately.

| Product | Support | Get it |
|---|---|---|
| LibreTranslate *(default)* | Full integration | [Official guide](https://docs.libretranslate.com/guides/installation/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=libretranslate) |

<details><summary>Proxmox one-line installers</summary>

**LibreTranslate**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/libretranslate.sh)"
```

</details>

<a id="pdf-tools"></a>
### PDF & file tools — ⚪ Optional

Merge, split, sign and convert PDFs and files, privately.

| Product | Support | Get it |
|---|---|---|
| Stirling-PDF *(default)* | Link + health check | [Official guide](https://docs.stirlingpdf.com/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=stirling-pdf) |
| BentoPDF | Link + health check | [Official guide](https://github.com/alam00000/bentopdf) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=bentopdf) |
| ConvertX | Link + health check | [Official guide](https://github.com/C4illin/ConvertX) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=convertx) |
| PairDrop (local file sharing) | Link + health check | [Official guide](https://github.com/schlagmichdoch/PairDrop) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=pairdrop) |

<details><summary>Proxmox one-line installers</summary>

**Stirling-PDF**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/stirling-pdf.sh)"
```

**BentoPDF**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/bentopdf.sh)"
```

**ConvertX**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/convertx.sh)"
```

**PairDrop (local file sharing)**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/pairdrop.sh)"
```

</details>

## Workplace

<a id="workplace"></a>
### Workplace — 🔵 Recommended

Announcements, calendar and room bookings, leave, visitors, polls, kudos, suggestions, birthdays, notes, links, policies.

| Product | Support | Get it |
|---|---|---|
| Built in *(default)* | Full integration | built in |

<a id="people-ops"></a>
### Joiners & leavers — 🔵 Recommended

Onboarding and offboarding forms with automatic account set-up and checklists.

Needs: People directory (Active Directory / LDAP)

| Product | Support | Get it |
|---|---|---|
| Built in *(default)* | Full integration | built in |

<a id="operations"></a>
### IT operations — 🔵 Recommended

Incidents, maintenance windows, runbooks and checklists.

| Product | Support | Get it |
|---|---|---|
| Built in *(default)* | Full integration | built in |

<a id="billing"></a>
### Phone & data bills — ⚪ Optional

Upload operator bills; see who spent what (built in).

| Product | Support | Get it |
|---|---|---|
| Built in *(default)* | Full integration | built in |

<a id="downloads"></a>
### Software downloads — ⚪ Optional

A page where people download approved installers (built in).

| Product | Support | Get it |
|---|---|---|
| Built in *(default)* | Full integration | built in |

## Facilities

<a id="cctv"></a>
### CCTV — ⚪ Optional

Live camera wall and playback from your recorder (RTSP).

| Product | Support | Get it |
|---|---|---|
| Hikvision / Dahua / ONVIF recorder (RTSP) *(default)* | Full integration | [Official guide](https://www.hikvision.com/en/support/) |
| Frigate NVR | Link + health check | [Official guide](https://docs.frigate.video/frigate/installation) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=frigate) |
| Shinobi | Link + health check | [Official guide](https://docs.shinobi.video/installation) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=shinobi) |

<details><summary>Proxmox one-line installers</summary>

**Frigate NVR**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/frigate.sh)"
```

**Shinobi**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/shinobi.sh)"
```

</details>

<a id="phones"></a>
### Phone system (PBX) — ⚪ Optional

Extensions, live calls and call history.

| Product | Support | Get it |
|---|---|---|
| Grandstream UCM *(default)* · commercial | Full integration | [Official guide](https://www.grandstream.com/support) |
| FreePBX | Link + health check | [Official guide](https://wiki.freepbx.org/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=freepbx) |
| Asterisk | Link + health check | [Official guide](https://docs.asterisk.org/Getting-Started/Installing-Asterisk/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=asterisk) |

<details><summary>Proxmox one-line installers</summary>

**FreePBX**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/freepbx.sh)"
```

**Asterisk**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/asterisk.sh)"
```

</details>

<a id="home-automation"></a>
### Building automation — ⚪ Optional

Lights, climate and sensors.

| Product | Support | Get it |
|---|---|---|
| Home Assistant *(default)* | Link + health check | [Official guide](https://www.home-assistant.io/installation/) · [Proxmox LXC script](https://community-scripts.github.io/ProxmoxVE/scripts?id=homeassistant) · [Proxmox VM script](https://community-scripts.github.io/ProxmoxVE/scripts?id=haos-vm) |

<details><summary>Proxmox one-line installers</summary>

**Home Assistant**

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/homeassistant.sh)"
```

</details>

<a id="music"></a>
### Office music — ⚪ Optional

A shared music player in the top bar.

| Product | Support | Get it |
|---|---|---|
| Built in (YouTube Music) *(default)* | Full integration | built in |
