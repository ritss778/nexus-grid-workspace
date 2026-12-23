#!/usr/bin/env python3
"""NEXUS-GRID WORKSPACE — module catalogue (single source of truth).

Every app, service or container the workspace can work with is described here once. The installer, the backend
(permission gating), the console engine (which back ends load), the menus and the documentation are all driven by
the generated catalog/modules.json.

  python3 catalog/catalog.py            -> writes catalog/modules.json
  python3 tools/check-links.py          -> checks that every link in it answers

Tiers
  required     the workspace cannot run without it (installed as Debian packages by the .deb itself)
  recommended  most organisations want it; the workspace is much more useful with it
  optional     only if your organisation uses that kind of app

Support level of a provider (what the workspace does with it)
  full         full console inside the workspace (read, change, automate)
  signin       used for sign-in / people sync only
  link         a tile that opens the app's own web page, plus a health check

NEXUS-GRID WORKSPACE · Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import json
import os

CS_PAGE = "https://community-scripts.github.io/ProxmoxVE/scripts?id={}"
CS_CT = 'bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/{}.sh)"'
CS_VM = 'bash -c "$(curl -fsSL https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/vm/{}.sh)"'


# ------------------------------------------------------------------ helpers to keep the table short
def F(key, label, kind="text", required=True, default="", help="", placeholder=""):
    """A setting the installer asks for. kind: url | text | secret | number | bool | cidr | email."""
    return {"key": key, "label": label, "type": kind, "required": required, "default": default, "help": help, "placeholder": placeholder}


def URL(key, label, default="", help="", required=True, placeholder=""):
    return F(key, label, "url", required, default, help, placeholder=placeholder or default or "https://")


def SECRET(key, label, help="", required=True):
    return F(key, label, "secret", required, "", help)


def D(port, path="/", match="", tls=None, title=""):
    """Detection fingerprint for the network scan: an open TCP port, optionally an HTTP(S) page whose body,
    headers or <title> match `match` (a case-insensitive regular expression)."""
    return {"port": port, "path": path, "match": match, "tls": tls, "title": title}


def P(pid, name, support="full", official="", docs="", cs=None, cs_vm=None, docker="", detect=(), settings=(), test=None,
      default=False, note="", commercial=False):
    p = {"id": pid, "name": name, "support": support, "default": default, "commercial": commercial, "note": note,
         "links": {"official": official, "docs": docs or official, "docker": docker}, "detect": list(detect),
         "settings": list(settings), "test": test}
    if cs:
        p["links"]["proxmox_lxc"] = CS_PAGE.format(cs)
        p["links"]["proxmox_cmd"] = CS_CT.format(cs)
    if cs_vm:
        p["links"]["proxmox_vm"] = CS_PAGE.format(cs_vm)
        p["links"]["proxmox_vm_cmd"] = CS_VM.format(cs_vm)
    return p


def link_settings(name):
    """What a 'link' provider needs: just its web address."""
    return [URL("PUBLIC_URL", f"{name} web address", help=f"The address people open in their browser for {name}.")]


def LINK(pid, name, official, cs=None, cs_vm=None, docker="", detect=(), note="", commercial=False):
    return P(pid, name, "link", official=official, cs=cs, cs_vm=cs_vm, docker=docker, detect=detect,
             settings=link_settings(name), test={"kind": "http", "url": "PUBLIC_URL"}, note=note, commercial=commercial)


M = []


def MOD(mid, name, cat, tier, desc, providers, areas=(), engine=(), services=(), status="ready", needs=(), builtin=False):
    if not any(p["default"] for p in providers):          # link-only modules: the first listed is the suggested one
        providers[0]["default"] = True
    M.append({"id": mid, "name": name, "category": cat, "tier": tier, "description": desc, "providers": providers,
              "areas": list(areas), "engine": list(engine), "services": list(services), "status": status,
              "needs": list(needs), "builtin": builtin})


# ================================================================== core (installed by the .deb itself)
MOD("core", "NEXUS-GRID WORKSPACE", "Core", "required",
    "The workspace itself: web app, API, console engine, database and web server. Installed automatically.",
    [P("nexus", "NEXUS-GRID WORKSPACE", default=True, official="https://github.com/", note="Installed by this package.")],
    areas=["tab:home", "tab:for-you", "tab:help", "feature:alerts", "feature:permissions", "feature:layout_edit"], builtin=True)

MOD("signin", "Sign-in", "Core", "required",
    "How people sign in. Built-in accounts work out of the box; connect a single sign-on provider whenever you are ready.",
    [P("local", "Built-in accounts", "full", default=True, note="Usernames and passwords stored (hashed) in the workspace database. Always available as a fallback for administrators."),
     P("authentik", "authentik", "full", official="https://goauthentik.io/docs/installation/", cs="authentik",
       docker="https://docs.goauthentik.io/docs/install-config/install/docker-compose",
       detect=[D(9000, "/-/health/live/", ""), D(9443, "/if/flow/initial-setup/", "authentik", tls=True), D(443, "/if/flow/default-authentication-flow/", "authentik", tls=True)],
       settings=[URL("OIDC_ISSUER", "Issuer address", placeholder="https://sso.example.com/application/o/nexus/",
                     help="In authentik: Applications → Providers → your OAuth2 provider → 'OpenID Configuration Issuer'."),
                 F("OIDC_CLIENT_ID", "Client ID"), SECRET("OIDC_CLIENT_SECRET", "Client secret"),
                 SECRET("AUTHENTIK_ADMIN_TOKEN", "Admin API token (optional, enables the Sign-in admin console)", required=False,
                        help="authentik → Directory → Tokens → Create (intent: API).")],
       test={"kind": "oidc", "url": "OIDC_ISSUER"}),
     P("keycloak", "Keycloak", "signin", official="https://www.keycloak.org/getting-started/getting-started-docker", cs="keycloak",
       docker="https://www.keycloak.org/server/containers",
       detect=[D(8080, "/realms/master", "keycloak"), D(8443, "/realms/master", "keycloak", tls=True)],
       settings=[URL("OIDC_ISSUER", "Realm issuer address", placeholder="https://sso.example.com/realms/your-realm",
                     help="Keycloak → Realm settings → Endpoints → OpenID Endpoint Configuration (drop the /.well-known part)."),
                 F("OIDC_CLIENT_ID", "Client ID"), SECRET("OIDC_CLIENT_SECRET", "Client secret")],
       test={"kind": "oidc", "url": "OIDC_ISSUER"}),
     P("authelia", "Authelia", "signin", official="https://www.authelia.com/integration/prologue/get-started/", cs="authelia",
       detect=[D(9091, "/api/health", "")],
       settings=[URL("OIDC_ISSUER", "Issuer address"), F("OIDC_CLIENT_ID", "Client ID"), SECRET("OIDC_CLIENT_SECRET", "Client secret")],
       test={"kind": "oidc", "url": "OIDC_ISSUER"}),
     P("zitadel", "ZITADEL", "signin", official="https://zitadel.com/docs/self-hosting/deploy/overview", cs="zitadel",
       settings=[URL("OIDC_ISSUER", "Issuer address"), F("OIDC_CLIENT_ID", "Client ID"), SECRET("OIDC_CLIENT_SECRET", "Client secret")],
       test={"kind": "oidc", "url": "OIDC_ISSUER"}),
     P("entra", "Microsoft Entra ID", "signin", official="https://learn.microsoft.com/entra/identity-platform/quickstart-register-app", commercial=True,
       settings=[URL("OIDC_ISSUER", "Issuer address", placeholder="https://login.microsoftonline.com/<tenant-id>/v2.0"),
                 F("OIDC_CLIENT_ID", "Application (client) ID"), SECRET("OIDC_CLIENT_SECRET", "Client secret")],
       test={"kind": "oidc", "url": "OIDC_ISSUER"}),
     P("google", "Google Workspace", "signin", official="https://developers.google.com/identity/openid-connect/openid-connect", commercial=True,
       settings=[F("OIDC_ISSUER", "Issuer address", default="https://accounts.google.com"), F("OIDC_CLIENT_ID", "Client ID"), SECRET("OIDC_CLIENT_SECRET", "Client secret")],
       test={"kind": "oidc", "url": "OIDC_ISSUER"})],
    builtin=True)

# ================================================================== identity & access
MOD("directory", "People directory (Active Directory / LDAP)", "Identity & access", "recommended",
    "Brings people, groups and departments in from your directory every 5 minutes, and adds the AD Manager console "
    "(users, groups, computers, OUs, group policy). Without it, people are managed inside the workspace.",
    [P("samba-ad", "Samba Active Directory", "full", default=True, official="https://wiki.samba.org/index.php/Setting_up_Samba_as_an_Active_Directory_Domain_Controller",
       detect=[D(636), D(389)],
       settings=[F("LDAP_HOST", "Domain controller host name", placeholder="dc.corp.example.com", help="Must match the name on the controller's certificate."),
                 F("REALM", "Domain (realm)", placeholder="corp.example.com"),
                 F("BASE_DN", "Base DN", placeholder="DC=corp,DC=example,DC=com"),
                 F("LDAP_BIND", "Read-only bind account", placeholder="CN=svc-nexus,CN=Users,DC=corp,DC=example,DC=com"),
                 SECRET("LDAP_PASS", "Bind account password"),
                 F("LDAP_CA", "Directory CA certificate file", required=False, placeholder="/etc/nexus-grid/credentials/directory-ca.crt",
                   help="Leave empty to use the system's trusted certificates.")],
       test={"kind": "ldap"}),
     P("windows-ad", "Windows Server Active Directory", "full", official="https://learn.microsoft.com/windows-server/identity/ad-ds/deploy/install-active-directory-domain-services--level-100-",
       commercial=True, detect=[D(636), D(389), D(88)],
       settings=[F("LDAP_HOST", "Domain controller host name", placeholder="dc.corp.example.com"), F("REALM", "Domain (realm)", placeholder="corp.example.com"),
                 F("BASE_DN", "Base DN", placeholder="DC=corp,DC=example,DC=com"), F("LDAP_BIND", "Read-only bind account"), SECRET("LDAP_PASS", "Bind account password"),
                 F("LDAP_CA", "Directory CA certificate file", required=False)],
       test={"kind": "ldap"}),
     P("lldap", "LLDAP", "signin", official="https://github.com/lldap/lldap", cs="lldap", detect=[D(17170, "/", "lldap"), D(3890)],
       settings=[F("LDAP_HOST", "LDAP host"), F("BASE_DN", "Base DN"), F("LDAP_BIND", "Bind account"), SECRET("LDAP_PASS", "Bind account password")],
       test={"kind": "ldap"}),
     P("openldap", "OpenLDAP", "signin", official="https://www.openldap.org/doc/admin26/quickstart.html", detect=[D(389), D(636)],
       settings=[F("LDAP_HOST", "LDAP host"), F("BASE_DN", "Base DN"), F("LDAP_BIND", "Bind account"), SECRET("LDAP_PASS", "Bind account password")],
       test={"kind": "ldap"})],
    areas=["tab:identity", "console:ad", "feature:offboard"], engine=["ad"], services=["nexus-ad-bridge"])

MOD("sso-admin", "Sign-in admin console", "Identity & access", "optional",
    "Manage your single sign-on server from the workspace: applications, two-factor policy, people's devices.",
    [P("authentik", "authentik", "full", default=True, official="https://goauthentik.io/docs/installation/", cs="authentik",
       settings=[URL("AUTHENTIK_URL", "authentik address", placeholder="https://sso.example.com"), SECRET("AUTHENTIK_ADMIN_TOKEN", "Admin API token")],
       test={"kind": "http", "url": "AUTHENTIK_URL", "path": "/api/v3/core/users/me/", "auth": "bearer:AUTHENTIK_ADMIN_TOKEN"}),
     LINK("keycloak", "Keycloak admin", "https://www.keycloak.org/docs/latest/server_admin/", cs="keycloak")],
    areas=["console:authentik"], engine=["authentik"], needs=["signin"])

MOD("vault", "Password manager", "Identity & access", "recommended",
    "Shared company passwords. With Vaultwarden the workspace also enables/disables people's vault accounts when they join or leave.",
    [P("vaultwarden", "Vaultwarden", "full", default=True, official="https://github.com/dani-garcia/vaultwarden/wiki", cs="vaultwarden",
       docker="https://hub.docker.com/r/vaultwarden/server", detect=[D(8000, "/api/config", "vaultwarden|bitwarden"), D(80, "/api/config", "vaultwarden|bitwarden"), D(443, "/api/config", "vaultwarden|bitwarden", tls=True)],
       settings=[URL("PUBLIC_URL", "Vaultwarden web address", placeholder="https://vault.example.com"),
                 SECRET("ADMIN_TOKEN", "Admin token", help="The ADMIN_TOKEN you set when installing Vaultwarden (admin page).")],
       test={"kind": "http", "url": "PUBLIC_URL", "path": "/alive"}),
     LINK("bitwarden", "Bitwarden", "https://bitwarden.com/help/install-on-premise-linux/", commercial=True),
     LINK("passbolt", "Passbolt", "https://www.passbolt.com/docs/hosting/install/")],
    areas=["tab:vault", "console:vault"], engine=["vault"])

MOD("certs", "Certificates", "Identity & access", "optional",
    "Keeps an eye on every TLS certificate (expiry) and manages renewals.",
    [P("certwarden", "Cert Warden", "full", default=True, official="https://www.certwarden.com/docs/introduction/", detect=[D(4050, "/", "cert ?warden")],
       settings=[URL("CW_URL", "Cert Warden address", placeholder="http://certwarden:4050"), F("CW_USER", "User name"), SECRET("CW_PASS", "Password")],
       test={"kind": "http", "url": "CW_URL"}),
     LINK("npm", "Nginx Proxy Manager", "https://nginxproxymanager.com/setup/", cs="nginxproxymanager", detect=[D(81, "/", "nginx proxy manager")]),
     LINK("caddy", "Caddy", "https://caddyserver.com/docs/install", cs="caddy")],
    areas=["console:certs"], engine=["certs"], needs=["monitoring"])

MOD("vpn", "VPN", "Identity & access", "optional",
    "Remote access for staff: see devices, issue sign-up keys, remove lost devices.",
    [P("headscale", "Headscale", "full", default=True, official="https://headscale.net/stable/setup/install/official/", cs="headscale",
       detect=[D(8080, "/health", "\"status\"\\s*:\\s*\"pass\"")],
       settings=[URL("HS_URL", "Headscale address", placeholder="https://vpn.example.com"), SECRET("HS_KEY", "API key", help="On the Headscale server: headscale apikeys create")],
       test={"kind": "http", "url": "HS_URL", "path": "/api/v1/user", "auth": "bearer:HS_KEY"}),
     LINK("tailscale", "Tailscale", "https://tailscale.com/kb/1017/install", commercial=True),
     LINK("netbird", "NetBird", "https://docs.netbird.io/selfhosted/selfhosted-quickstart", cs="netbird", cs_vm="netbird-server"),
     LINK("wireguard", "WireGuard (wg-easy)", "https://www.wireguard.com/install/", cs="wireguard"),
     LINK("fortigate-vpn", "FortiClient / FortiGate VPN", "https://docs.fortinet.com/product/fortigate", commercial=True)],
    areas=["console:vpn"], engine=["vpn"])

# ================================================================== devices
MOD("windows-mdm", "Windows device management", "Devices", "recommended",
    "Every Windows PC: health, software, policies, and remote control.",
    [P("fleet-mesh", "Fleet + MeshCentral", "full", default=True, official="https://fleetdm.com/docs/deploy/deploy-fleet", cs="fleet",
       detect=[D(8080, "/", "<title>Fleet"), D(443, "/", "<title>Fleet", tls=True), D(4430, "/", "meshcentral")],
       settings=[URL("FLEET_URL", "Fleet address", placeholder="https://fleet.example.com"), SECRET("FLEET_TOKEN", "Fleet API token", help="Fleet → My account → Get API token."),
                 URL("MESH_URL", "MeshCentral address", placeholder="https://remote.example.com", required=False),
                 F("MESH_USER", "MeshCentral admin user", required=False), SECRET("MESH_PASS", "MeshCentral password", required=False),
                 F("SHELL_SHARE", "Folder with the Windows shell installer", required=False, placeholder="\\\\server\\share\\NexusShell", help="Shown to administrators next to the installer download. For Group Policy deployment.")],
       test={"kind": "http", "url": "FLEET_URL", "path": "/api/v1/fleet/version", "auth": "bearer:FLEET_TOKEN"}),
     LINK("meshcentral", "MeshCentral only", "https://meshcentral.com/docs/MeshCentral2InstallGuide.pdf", cs="meshcentral", detect=[D(443, "/", "meshcentral", tls=True)]),
     LINK("intune", "Microsoft Intune", "https://learn.microsoft.com/mem/intune/fundamentals/deployment-guide-intune-setup", commercial=True)],
    areas=["tab:devices", "console:mdm", "console:terminal"], engine=["mdm"])

MOD("android-mdm", "Android device management", "Devices", "optional",
    "Company phones and tablets: apps, kiosk mode, location, geofences, remote screen, messages. Shown in Unified MDM.",
    [P("headwind", "Headwind MDM (+ Traccar for location)", "full", default=True, official="https://h-mdm.com/download/",
       detect=[D(8080, "/", "headwind"), D(443, "/", "headwind", tls=True)],
       settings=[URL("HMDM_URL", "Headwind MDM address", placeholder="https://mdm.example.com"), F("HMDM_USER", "Admin user"), SECRET("HMDM_PASS", "Admin password"),
                 URL("TRACCAR_URL", "Traccar address (optional)", required=False), F("TRACCAR_USER", "Traccar admin", required=False), SECRET("TRACCAR_PASS", "Traccar password", required=False)],
       test={"kind": "http", "url": "HMDM_URL"}),
     P("nexusmdm", "NEXUS-GRID-MDM (built in, uses the companion Android app)", "full", official="https://github.com/",
       note="Built in: QR enrolment as device owner, remote screen, own location engine with geofences, profiles and remote files. Nothing to install."),
     LINK("traccar", "Traccar only (location)", "https://www.traccar.org/install-digitalocean/", cs="traccar", detect=[D(8082, "/", "traccar")])],
    areas=["console:android", "console:nexusmdm"], engine=["android"], services=["nexus-traccar-viewers"])

MOD("assets", "Asset register", "Devices", "recommended",
    "Every laptop, phone and accessory with who has it; joiners/leavers checklists use it.",
    [P("snipeit", "Snipe-IT", "full", default=True, official="https://snipe-it.readme.io/docs/installation", cs="snipeit",
       docker="https://snipe-it.readme.io/docs/docker", detect=[D(80, "/login", "snipe-it"), D(443, "/login", "snipe-it", tls=True)],
       settings=[URL("SNIPE_URL", "Snipe-IT address", placeholder="https://inventory.example.com"), SECRET("SNIPE_TOKEN", "API token", help="Snipe-IT → your name → Manage API keys."),
                 F("SNIPE_HOST", "Host name Snipe-IT expects", required=False, placeholder="inventory.example.com", help="Only when the address above is an internal one.")],
       test={"kind": "http", "url": "SNIPE_URL", "path": "/api/v1/hardware?limit=1", "auth": "bearer:SNIPE_TOKEN"}),
     LINK("glpi", "GLPI", "https://glpi-install.readthedocs.io/", cs="glpi")],
    areas=["console:assets", "feature:asset_confirm"], engine=["assets"])

MOD("imaging", "PC imaging (network boot)", "Devices", "optional",
    "Re-install PCs over the network from saved images.",
    [P("fog", "FOG Project", "full", default=True, official="https://docs.fogproject.org/en/latest/installation/server/install-fog-server/",
       detect=[D(80, "/fog/management/index.php", "FOG Project|fogproject")],
       settings=[URL("FOG_URL", "FOG address", placeholder="http://fog.example.com/fog"), SECRET("FOG_API_TOKEN", "FOG API token"), SECRET("FOG_USER_TOKEN", "FOG user token")],
       test={"kind": "http", "url": "FOG_URL"})],
    areas=["console:fog"], engine=["fog"])

MOD("printers", "Printers", "Devices", "optional",
    "Printer status, queues and toner, from your print server.",
    [P("cups", "CUPS print server", "full", default=True, official="https://openprinting.github.io/cups/doc/admin.html", detect=[D(631, "/", "cups")],
       settings=[URL("CUPS_URL", "CUPS address", placeholder="https://print.example.com:631"), F("CUPS_USER", "Admin user", required=False), SECRET("CUPS_PASS", "Password", required=False)],
       test={"kind": "http", "url": "CUPS_URL"}),
     LINK("windows-print", "Windows print server", "https://learn.microsoft.com/windows-server/administration/windows-commands/print-command-reference", commercial=True)],
    areas=["console:print"], engine=["print"])

MOD("remote-desktops", "Remote desktops (browser)", "Devices", "optional",
    "Open office PCs and business applications (RDP) in the browser, without installing anything.",
    [P("guacamole", "Apache Guacamole", "full", default=True, official="https://guacamole.apache.org/doc/gug/installing-guacamole.html",
       detect=[D(8080, "/guacamole/", "<title>[^<]*guacamole|guac-")],
       settings=[URL("GUAC_URL", "Guacamole address", placeholder="http://127.0.0.1:8080/guacamole"), F("GUAC_USER", "Admin user"), SECRET("GUAC_PASS", "Admin password")],
       test={"kind": "http", "url": "GUAC_URL"})],
    areas=["tab:remote-desktops", "feature:erp_web"], engine=["erp"], status="preview")

MOD("workspaces", "Browser workspaces", "Devices", "optional",
    "Disposable desktops and browsers streamed to the browser.",
    [P("kasm", "Kasm Workspaces", "full", default=True, official="https://kasmweb.com/docs/latest/install/single_server_install.html", cs="kasm",
       detect=[D(443, "/", "kasm", tls=True)],
       settings=[URL("KASM_URL", "Kasm address"), F("KASM_API_KEY", "API key"), SECRET("KASM_API_SECRET", "API secret")],
       test={"kind": "http", "url": "KASM_URL"})],
    areas=["console:kasm"], engine=["kasm"], status="preview")

# ================================================================== infrastructure
MOD("hypervisor", "Servers & virtual machines", "Infrastructure", "recommended",
    "Your virtualisation host: every VM and container with live load, start/stop, consoles and backups.",
    [P("proxmox", "Proxmox VE", "full", default=True, official="https://www.proxmox.com/en/products/proxmox-virtual-environment/get-started",
       docs="https://pve.proxmox.com/wiki/Installation", detect=[D(8006, "/", "proxmox", tls=True)],
       settings=[F("PVE_HOST", "Proxmox host address", placeholder="pve.example.com"),
                 F("PVE_TOKEN_ID", "API token ID", placeholder="nexus@pve!workspace", help="Datacenter → Permissions → API Tokens → Add (untick 'Privilege separation' or grant PVEAuditor + VM.PowerMgmt)."),
                 SECRET("PVE_TOKEN_SECRET", "API token secret")],
       test={"kind": "http", "url": "https://{PVE_HOST}:8006", "path": "/api2/json/version", "auth": "pve"}),
     LINK("vmware", "VMware ESXi / vCenter", "https://docs.vmware.com/en/VMware-vSphere/index.html", commercial=True, detect=[D(443, "/ui/", "vmware|esxi", tls=True)]),
     LINK("hyperv", "Microsoft Hyper-V", "https://learn.microsoft.com/windows-server/virtualization/hyper-v/get-started/install-hyper-v", commercial=True),
     LINK("xcpng", "XCP-ng / Xen Orchestra", "https://docs.xcp-ng.org/installation/install-xcp-ng/")],
    areas=["tab:servers", "console:servers", "console:power", "console:terminal"], engine=["servers", "power", "terminal"], services=["nexus-pve-exporter"])

MOD("storage", "Storage (NAS)", "Infrastructure", "recommended",
    "Your file server / NAS: disks, pools, shares, snapshots, cloud sync — and the people's file browser.",
    [P("truenas", "TrueNAS", "full", default=True, official="https://www.truenas.com/docs/scale/gettingstarted/install/", cs_vm="truenas-vm",
       detect=[D(443, "/ui/", "truenas", tls=True), D(80, "/ui/", "truenas")],
       settings=[URL("TRUENAS_URL", "TrueNAS address", placeholder="https://nas.example.com"), SECRET("TRUENAS_KEY", "API key", help="TrueNAS → your user (top right) → API Keys → Add."),
                 F("NAS_SHARE", "Files share for people's folders (SMB)", required=False, placeholder="//nas.example.com/Users"),
                 F("NAS_USER", "Service account for the share", required=False), SECRET("NAS_PASS", "Its password", required=False)],
       test={"kind": "truenas", "url": "TRUENAS_URL", "key": "TRUENAS_KEY"}),
     LINK("synology", "Synology DSM", "https://kb.synology.com/en-global/DSM/tutorial/How_to_set_up_your_Synology_NAS", commercial=True, detect=[D(5001, "/", "synology", tls=True), D(5000, "/", "synology")]),
     LINK("qnap", "QNAP QTS", "https://docs.qnap.com/", commercial=True, detect=[D(8080, "/cgi-bin/", "qnap")]),
     LINK("omv", "OpenMediaVault", "https://docs.openmediavault.org/en/stable/installation/index.html")],
    areas=["tab:storage", "tab:files", "console:truenas"], engine=["truenas"], services=["nexus-files"])

MOD("firewall", "Firewall & router", "Infrastructure", "recommended",
    "Your internet gateway: rules, blocked attackers, VPN tunnels, traffic.",
    [P("opnsense", "OPNsense", "full", default=True, official="https://docs.opnsense.org/manual/install.html", cs_vm="opnsense-vm",
       detect=[D(443, "/", "opnsense", tls=True)],
       settings=[URL("OPN_URL", "OPNsense address", placeholder="https://192.168.1.1"), F("OPN_KEY", "API key"), SECRET("OPN_SECRET", "API secret",
                 help="System → Access → Users → your user → API keys (+). A file with key and secret downloads.")],
       test={"kind": "http", "url": "OPN_URL", "path": "/api/core/firmware/status", "auth": "basic:OPN_KEY:OPN_SECRET"}),
     LINK("pfsense", "pfSense", "https://docs.netgate.com/pfsense/en/latest/install/index.html", detect=[D(443, "/", "pfsense", tls=True)]),
     LINK("fortigate", "Fortinet FortiGate", "https://docs.fortinet.com/product/fortigate", commercial=True, detect=[D(443, "/login", "fortigate|fortinet", tls=True)]),
     LINK("cisco", "Cisco (ASA / Firepower / Meraki MX)", "https://www.cisco.com/c/en/us/support/security/index.html", commercial=True),
     LINK("sophos", "Sophos Firewall", "https://docs.sophos.com/nsg/sophos-firewall/latest/Help/en-us/webhelp/onlinehelp/index.html", commercial=True, detect=[D(4444, "/", "sophos", tls=True)]),
     LINK("mikrotik", "MikroTik RouterOS", "https://help.mikrotik.com/docs/display/ROS/Getting+started", cs_vm="mikrotik-routeros", commercial=True),
     LINK("unifi-gw", "UniFi gateway", "https://help.ui.com/hc/en-us/categories/6583256751383", cs="unifi-os-server", commercial=True),
     LINK("netgear-fw", "NETGEAR router / firewall", "https://www.netgear.com/support/", commercial=True)],
    areas=["tab:network", "console:firewall"], engine=["firewall"], services=["nexus-opnsense-exporter"])

MOD("wifi", "Wi-Fi & switches", "Infrastructure", "optional",
    "Access points, switches and connected clients from your network controller.",
    [P("omada", "TP-Link Omada", "full", default=True, official="https://www.tp-link.com/us/support/download/omada-software-controller/", cs="omada",
       detect=[D(8043, "/", "omada", tls=True)],
       settings=[URL("OMADA_URL", "Omada controller address", placeholder="https://omada.example.com:8043"),
                 F("OMADA_CLIENT_ID", "Open API client ID", help="Omada → Global view → Settings → Platform integration → Open API → Add (Client mode)."),
                 SECRET("OMADA_CLIENT_SECRET", "Open API client secret"), F("OMADA_ID", "Omada ID (shown on the same page)")],
       test={"kind": "http", "url": "OMADA_URL", "path": "/api/info"}),
     LINK("unifi", "Ubiquiti UniFi", "https://help.ui.com/hc/en-us/articles/360012282453", cs="unifi-os-server", commercial=True, detect=[D(8443, "/", "unifi", tls=True)]),
     LINK("netgear", "NETGEAR Insight / smart switches", "https://www.netgear.com/business/services/insight/", commercial=True),
     LINK("meraki", "Cisco Meraki", "https://documentation.meraki.com/", commercial=True),
     LINK("aruba", "HPE Aruba Instant On", "https://www.arubainstanton.com/", commercial=True),
     LINK("ruckus", "Ruckus Unleashed", "https://support.ruckuswireless.com/", commercial=True)],
    areas=["console:wifi"], engine=["wifi"])

MOD("ipam", "IP addresses & racks", "Infrastructure", "optional",
    "Documentation of networks, IP addresses, racks and cabling.",
    [P("netbox", "NetBox", "full", default=True, official="https://netboxlabs.com/docs/netbox/en/stable/installation/", cs="netbox",
       detect=[D(8000, "/login/", "netbox"), D(443, "/login/", "netbox", tls=True)],
       settings=[URL("NETBOX_URL", "NetBox address"), SECRET("NETBOX_TOKEN", "API token")],
       test={"kind": "http", "url": "NETBOX_URL", "path": "/api/status/", "auth": "token:NETBOX_TOKEN"}),
     LINK("phpipam", "phpIPAM", "https://phpipam.net/documents/installation/")],
    areas=["console:ipam"], engine=["ipam"])

MOD("cloudflare", "Cloudflare", "Infrastructure", "optional",
    "Public DNS, tunnels and Zero Trust access rules for your domain.",
    [P("cloudflare", "Cloudflare", "full", default=True, official="https://developers.cloudflare.com/fundamentals/api/get-started/create-token/", commercial=True,
       settings=[SECRET("CF_API_TOKEN", "API token", help="Cloudflare → My Profile → API Tokens → Create (Zone:Read, DNS:Edit, Cloudflare Tunnel:Read).")],
       test={"kind": "http", "url": "https://api.cloudflare.com/client/v4", "path": "/user/tokens/verify", "auth": "bearer:CF_API_TOKEN"})],
    areas=["console:cloudflare"], engine=["cloudflare"])

MOD("hosts", "Linux hosts", "Infrastructure", "optional",
    "Services, logs and updates of your Linux servers over SSH (built in, no extra app).",
    [P("ssh", "SSH (built in)", "full", default=True,
       settings=[F("HOSTS", "Servers to manage", required=False, placeholder="192.168.1.20, files01, backup01", help="Comma-separated names or addresses; the installer prints the public key to add on each.")])],
    areas=["console:hosts", "console:apps"], engine=["hosts", "apps"], builtin=True, status="preview")

MOD("lan-tools", "Network tools", "Infrastructure", "recommended",
    "IP scanner, new-device watch, ping/port checks and speed tests (built in, no extra app).",
    [P("builtin", "Built in", "full", default=True, settings=[F("SCAN_CIDR", "Office network(s) to scan", kind="cidr", placeholder="192.168.1.0/24")])],
    areas=["console:netscan", "console:lanwatch", "feature:speedtest"], engine=["netscan", "lanwatch"], builtin=True)

# ================================================================== monitoring & operations
MOD("monitoring", "Monitoring", "Monitoring & operations", "recommended",
    "Live numbers for every server, service and site: the Home status panel, alerts and capacity pages run on it.",
    [P("prometheus", "Prometheus", "full", default=True, official="https://prometheus.io/docs/prometheus/latest/installation/", cs="prometheus",
       docker="https://hub.docker.com/r/prom/prometheus", detect=[D(9090, "/-/healthy", "prometheus")],
       settings=[URL("PROM_URL", "Prometheus address", default="http://127.0.0.1:9090")],
       test={"kind": "http", "url": "PROM_URL", "path": "/api/v1/query?query=up"}),
     LINK("zabbix", "Zabbix", "https://www.zabbix.com/documentation/current/en/manual/installation", cs="zabbix", detect=[D(80, "/zabbix/index.php", "Zabbix SIA|zabbix\\.php")]),
     LINK("checkmk", "Checkmk", "https://docs.checkmk.com/latest/en/intro_setup.html", cs="checkmk"),
     LINK("librenms", "LibreNMS", "https://docs.librenms.org/Installation/", cs="librenms")],
    areas=["tab:monitoring", "feature:estate", "console:posture"], engine=["posture"], services=["nexus-app-exporter"])

MOD("logs", "Logs", "Monitoring & operations", "optional",
    "Search the logs of every server and app in one place.",
    [P("loki", "Grafana Loki", "full", default=True, official="https://grafana.com/docs/loki/latest/setup/install/", cs="loki", detect=[D(3100, "/ready", "ready")],
       settings=[URL("LOKI_URL", "Loki address", default="http://127.0.0.1:3100")], test={"kind": "http", "url": "LOKI_URL", "path": "/ready"}),
     LINK("graylog", "Graylog", "https://go2docs.graylog.org/current/downloading_and_installing_graylog/installing_graylog.html"),
     LINK("wazuh", "Wazuh (security events)", "https://documentation.wazuh.com/current/installation-guide/index.html", cs="wazuh")])

MOD("dashboards", "Charts & dashboards", "Monitoring & operations", "optional",
    "Detailed charts behind the workspace's own numbers.",
    [LINK("grafana", "Grafana", "https://grafana.com/docs/grafana/latest/setup-grafana/installation/", cs="grafana", detect=[D(3000, "/api/health", "database")])],
    needs=["monitoring"])

MOD("uptime", "Uptime & status page", "Monitoring & operations", "optional",
    "Public or internal status page of your services.",
    [LINK("uptimekuma", "Uptime Kuma", "https://github.com/louislam/uptime-kuma/wiki/%F0%9F%94%A7-How-to-Install", cs="uptimekuma", detect=[D(3001, "/", "uptime kuma")])])

MOD("jobs", "Scheduled jobs", "Monitoring & operations", "optional",
    "Knows when a backup or nightly job did not run, and tells you.",
    [P("healthchecks", "Healthchecks", "full", default=True, official="https://healthchecks.io/docs/self_hosted/", cs="healthchecks", detect=[D(8000, "/", "healthchecks")],
       settings=[URL("HC_URL", "Healthchecks address"), SECRET("HC_API_KEY", "Project API key"), SECRET("HC_API_KEY_RO", "Read-only API key", required=False)],
       test={"kind": "http", "url": "HC_URL", "path": "/api/v3/checks/", "auth": "header:X-Api-Key:HC_API_KEY"})],
    areas=["console:jobs"], engine=["jobs"])

MOD("push", "Push notifications", "Monitoring & operations", "recommended",
    "Alerts and announcements to phones and desktops.",
    [P("ntfy", "ntfy", "full", default=True, official="https://docs.ntfy.sh/install/", cs="ntfy", detect=[D(80, "/v1/health", "\"healthy\"\\s*:\\s*true")],
       settings=[URL("NTFY_URL", "ntfy address"), SECRET("NTFY_TOKEN", "Access token", required=False)], test={"kind": "http", "url": "NTFY_URL", "path": "/v1/health"}),
     LINK("gotify", "Gotify", "https://gotify.net/docs/install", cs="gotify")])

MOD("automation", "Automation workflows", "Monitoring & operations", "optional",
    "Build automations without code; the workspace lists and runs them.",
    [P("n8n", "n8n", "full", default=True, official="https://docs.n8n.io/hosting/", cs="n8n", detect=[D(5678, "/healthz", "ok")],
       settings=[URL("N8N_URL", "n8n address"), SECRET("N8N_API_KEY", "API key", help="n8n → Settings → n8n API → Create an API key.")],
       test={"kind": "http", "url": "N8N_URL", "path": "/api/v1/workflows?limit=1", "auth": "header:X-N8N-API-KEY:N8N_API_KEY"})],
    areas=["console:automation"], engine=["automation"], status="preview")

MOD("backups", "Backups", "Monitoring & operations", "recommended",
    "Status of your backup jobs on the home page and in alerts.",
    [LINK("pbs", "Proxmox Backup Server", "https://pbs.proxmox.com/docs/installation.html", cs="proxmox-backup-server", detect=[D(8007, "/", "proxmox", tls=True)]),
     LINK("veeam", "Veeam", "https://helpcenter.veeam.com/", commercial=True)])

# ================================================================== collaboration
MOD("tickets", "Help desk & tickets", "Collaboration", "recommended",
    "Staff raise IT/HR requests; joiner, leaver and approval forms become tickets.",
    [P("zammad", "Zammad", "full", default=True, official="https://docs.zammad.org/en/latest/install/package.html", cs="zammad",
       detect=[D(80, "/", "zammad"), D(443, "/", "zammad", tls=True)],
       settings=[URL("ZAMMAD_URL", "Zammad address"), SECRET("ZAMMAD_TOKEN", "Access token", help="Zammad → avatar → Profile → Token Access (admin.*, ticket.agent).")],
       test={"kind": "http", "url": "ZAMMAD_URL", "path": "/api/v1/users/me", "auth": "token:ZAMMAD_TOKEN"}),
     LINK("glpi", "GLPI", "https://glpi-install.readthedocs.io/", cs="glpi"),
     LINK("freescout", "FreeScout", "https://github.com/freescout-help-desk/freescout/wiki/Installation-Guide", cs="freescout"),
     LINK("osticket", "osTicket", "https://docs.osticket.com/en/latest/Getting%20Started/Installation.html")],
    areas=["tab:tickets"], services=["nexus-tickets"])

MOD("chat", "Chat & calls", "Collaboration", "optional",
    "The workspace's own chat: direct and group chats, one room per team, files and voice notes, voice and video calls, screen sharing and meetings. Matrix Synapse stores the messages; LiveKit carries the calls. See docs/CHAT.md.",
    [P("synapse-livekit", "Matrix Synapse + LiveKit", "full", default=True, official="https://element-hq.github.io/synapse/latest/setup/installation.html",
       docs="https://docs.livekit.io/home/self-hosting/deployment/", docker="https://hub.docker.com/r/matrixdotorg/synapse",
       detect=[D(8008, "/_matrix/client/versions", "versions")],
       settings=[URL("SYNAPSE_URL", "Synapse address (client API)", placeholder="http://synapse.lan:8008"),
                 URL("SYNAPSE_ADMIN_URL", "Synapse admin API address", required=False, help="Leave empty to use the Synapse address."),
                 F("SERVER_NAME", "Matrix server name", placeholder="chat.example.com", help="The server_name in homeserver.yaml."),
                 URL("LIVEKIT_URL", "LiveKit address for browsers (wss://)", placeholder="wss://livekit.example.com"),
                 URL("LIVEKIT_API", "LiveKit API address (from this server)", placeholder="http://livekit.lan:7880"),
                 F("LIVEKIT_KEY", "LiveKit API key"), SECRET("LIVEKIT_SECRET", "LiveKit API secret"),
                 SECRET("JWT_SECRET", "Sign-in secret shared with Synapse", help="The secret of Synapse's JWT login (jwt_config.secret)."),
                 F("BOT_USER", "Bot account (local part)", default="nexusbot", required=False), SECRET("BOT_TOKEN", "Bot access token"),
                 F("EVERYONE_USERS", "People who see every team (comma-separated)", required=False),
                 URL("TICKETS_API", "Tickets helper address (for !ticket)", required=False)],
       test={"kind": "http", "url": "SYNAPSE_URL", "path": "/_matrix/client/versions"})],
    areas=["tab:chat"])

MOD("tasks", "Tasks & boards", "Collaboration", "optional",
    "Kanban boards and to-dos for teams.",
    [P("vikunja", "Vikunja", "full", default=True, official="https://vikunja.io/docs/installing/", cs="vikunja", detect=[D(3456, "/api/v1/info", "vikunja")],
       settings=[URL("VIKUNJA_API_URL", "Vikunja address"), SECRET("VIKUNJA_BROKER_KEY", "Service token")], test={"kind": "http", "url": "VIKUNJA_API_URL", "path": "/api/v1/info"}),
     LINK("planka", "Planka", "https://docs.planka.cloud/docs/welcome/", cs="planka"),
     LINK("openproject", "OpenProject", "https://www.openproject.org/docs/installation-and-operations/", cs="openproject")])

MOD("wiki", "Wiki & guides", "Collaboration", "optional",
    "Company handbook; its pages are searchable from the workspace and by the AI assistant.",
    [P("bookstack", "BookStack", "full", default=True, official="https://www.bookstackapp.com/docs/admin/installation/", cs="bookstack", detect=[D(80, "/login", "bookstack")],
       settings=[URL("PUBLIC_URL", "BookStack address"), F("WIKI_RO_HOST", "Database host (read-only search)", required=False), F("WIKI_RO_USER", "Database user", required=False),
                 SECRET("WIKI_RO_PASSWORD", "Database password", required=False), F("WIKI_RO_DB", "Database name", required=False, default="bookstack")],
       test={"kind": "http", "url": "PUBLIC_URL", "path": "/login"}),
     LINK("wikijs", "Wiki.js", "https://docs.requarks.io/install", cs="wikijs"),
     LINK("outline", "Outline", "https://docs.getoutline.com/s/hosting/", cs="outline")])

MOD("documents", "Document archive", "Collaboration", "optional",
    "Scanned and filed documents with full-text search.",
    [P("paperless", "Paperless-ngx", "full", default=True, official="https://docs.paperless-ngx.com/setup/", cs="paperless-ngx", detect=[D(8000, "/accounts/login/", "paperless")],
       settings=[URL("PAPERLESS_URL", "Paperless address"), SECRET("PAPERLESS_TOKEN", "API token", help="Paperless → your name → My profile → API auth token.")],
       test={"kind": "http", "url": "PAPERLESS_URL", "path": "/api/documents/?page_size=1", "auth": "token:PAPERLESS_TOKEN"})],
    areas=["console:paperless"], engine=["paperless"])

MOD("office", "Office documents in the browser", "Collaboration", "optional",
    "Open and edit Word, Excel and PowerPoint files from the file browser.",
    [P("onlyoffice", "ONLYOFFICE Docs", "full", default=True, official="https://helpcenter.onlyoffice.com/installation/docs-community-install-ubuntu.aspx", cs="onlyoffice",
       detect=[D(80, "/healthcheck", "\\r\\n\\r\\ntrue\\s*$"), D(80, "/web-apps/apps/api/documents/api.js", "DocsAPI")],
       settings=[URL("OFFICE_DS_URL", "ONLYOFFICE address"), SECRET("OFFICE_JWT_SECRET", "JWT secret", help="The JWT secret configured in ONLYOFFICE (local.json → services.CoAuthoring.secret).")],
       test={"kind": "http", "url": "OFFICE_DS_URL", "path": "/healthcheck"}),
     LINK("collabora", "Collabora Online", "https://sdk.collaboraonline.com/docs/installation/index.html")],
    needs=["storage"])

MOD("ai", "AI assistant", "Collaboration", "optional",
    "Ask questions about your guides and documents, on your own hardware (no cloud).",
    [P("ollama", "Ollama (+ Open WebUI)", "full", default=True, official="https://ollama.com/download/linux", cs="ollama", detect=[D(11434, "/api/tags", "models")],
       settings=[URL("LLM_URL", "Ollama address", default="http://127.0.0.1:11434")], test={"kind": "http", "url": "LLM_URL", "path": "/api/tags"}),
     LINK("openwebui", "Open WebUI", "https://docs.openwebui.com/getting-started/", cs="openwebui", detect=[D(8080, "/health", "true")])],
    areas=["console:ai"], engine=["ai"], status="preview")

MOD("translate", "Translation", "Collaboration", "optional",
    "Translate text and documents privately.",
    [P("libretranslate", "LibreTranslate", "full", default=True, official="https://docs.libretranslate.com/guides/installation/", cs="libretranslate", detect=[D(5000, "/languages", "code")],
       settings=[URL("TRANSLATE_URL", "LibreTranslate address")], test={"kind": "http", "url": "TRANSLATE_URL", "path": "/languages"})])

MOD("pdf-tools", "PDF & file tools", "Collaboration", "optional",
    "Merge, split, sign and convert PDFs and files, privately.",
    [LINK("stirling", "Stirling-PDF", "https://docs.stirlingpdf.com/", cs="stirling-pdf"),
     LINK("bentopdf", "BentoPDF", "https://github.com/alam00000/bentopdf", cs="bentopdf"),
     LINK("convertx", "ConvertX", "https://github.com/C4illin/ConvertX", cs="convertx"),
     LINK("pairdrop", "PairDrop (local file sharing)", "https://github.com/schlagmichdoch/PairDrop", cs="pairdrop")])

# ================================================================== workplace (built in, nothing to install)
MOD("workplace", "Workplace", "Workplace", "recommended",
    "Announcements, calendar and room bookings, leave, visitors, polls, kudos, suggestions, birthdays, notes, links, policies.",
    [P("builtin", "Built in", "full", default=True)],
    areas=["feature:announce", "feature:links_edit", "feature:leave_admin", "feature:visitors"], builtin=True)

MOD("people-ops", "Joiners & leavers", "Workplace", "recommended",
    "Onboarding and offboarding forms with automatic account set-up and checklists.",
    [P("builtin", "Built in", "full", default=True)], areas=["feature:offboard"], needs=["directory"], builtin=True)

MOD("operations", "IT operations", "Workplace", "recommended",
    "Incidents, maintenance windows, runbooks and checklists.",
    [P("builtin", "Built in", "full", default=True)], areas=["tab:taskmgr", "tab:control-center"], services=["nexus-taskmgr"], builtin=True)

MOD("billing", "Phone & data bills", "Workplace", "optional",
    "Upload operator bills; see who spent what (built in).",
    [P("builtin", "Built in", "full", default=True)], areas=["feature:billing"], builtin=True)

MOD("downloads", "Software downloads", "Workplace", "optional",
    "A page where people download approved installers (built in).",
    [P("builtin", "Built in", "full", default=True)], areas=["console:downloads", "feature:downloads_page"], engine=["downloads"], builtin=True)

# ================================================================== facilities
MOD("cctv", "CCTV", "Facilities", "optional",
    "Live camera wall and playback from your recorder (RTSP).",
    [P("rtsp-nvr", "Hikvision / Dahua / ONVIF recorder (RTSP)", "full", default=True,
       official="https://www.hikvision.com/en/support/", detect=[D(554), D(8000)],
       settings=[F("NVR_HOST", "Recorder address", placeholder="192.168.1.64"), F("NVR_USER", "Viewer user name"), SECRET("NVR_PASSWORD", "Password"),
                 F("NVR_CHANNELS", "Number of cameras", kind="number", default="16")],
       test={"kind": "tcp", "host": "NVR_HOST", "port": 554}),
     LINK("frigate", "Frigate NVR", "https://docs.frigate.video/frigate/installation", cs="frigate", detect=[D(5000, "/api/version", "")]),
     LINK("shinobi", "Shinobi", "https://docs.shinobi.video/installation", cs="shinobi")],
    areas=["feature:cctv", "console:cctv"], services=["nexus-cctv"])

MOD("phones", "Phone system (PBX)", "Facilities", "optional",
    "Extensions, live calls and call history.",
    [P("grandstream", "Grandstream UCM", "full", default=True, official="https://www.grandstream.com/support", commercial=True, detect=[D(8089, "/", "grandstream", tls=True)],
       settings=[URL("PBX_URL", "PBX address", placeholder="https://pbx.example.com:8089"), F("PBX_USER", "API user"), SECRET("PBX_PASS", "API password"),
                 F("PBX_WS", "Browser calling: PBX WebSocket", required=False, placeholder="wss://pbx.example.com:8089/ws", help="Only for calls from the dashboard (service nexus-phone)."),
                 F("SIP_DOMAIN", "Browser calling: SIP domain", required=False, placeholder="pbx.example.com"),
                 F("SIP_REALM", "Browser calling: SIP realm", required=False, default="grandstream")],
       test={"kind": "http", "url": "PBX_URL"}),
     LINK("freepbx", "FreePBX", "https://wiki.freepbx.org/", cs="freepbx"),
     LINK("asterisk", "Asterisk", "https://docs.asterisk.org/Getting-Started/Installing-Asterisk/", cs="asterisk")],
    areas=["console:pbx"], engine=["pbx"], services=["nexus-phone"])

MOD("home-automation", "Building automation", "Facilities", "optional",
    "Lights, climate and sensors.",
    [LINK("homeassistant", "Home Assistant", "https://www.home-assistant.io/installation/", cs="homeassistant", cs_vm="haos-vm", detect=[D(8123, "/", "home assistant")])])

MOD("music", "Office music", "Facilities", "optional",
    "A shared music player in the top bar.",
    [P("builtin", "Built in (YouTube Music)", "full", default=True)], services=["nexus-media"], builtin=True)


# ------------------------------------------------------------------ output
def build():
    ids = [m["id"] for m in M]
    assert len(ids) == len(set(ids)), "duplicate module id"
    for m in M:
        assert m["tier"] in ("required", "recommended", "optional"), m["id"]
        assert any(p["default"] for p in m["providers"]), f"{m['id']}: no default provider"
        assert m["status"] in ("ready", "preview"), m["id"]
        for n in m["needs"]:
            assert n in ids, f"{m['id']} needs unknown {n}"
    out = {"product": "NEXUS-GRID WORKSPACE", "owner": "NEXUS-GRIDS", "author": "Ritesh Vyas", "schema": 1,
           "categories": list(dict.fromkeys(m["category"] for m in M)), "modules": M}
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "modules.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
    print(f"{path}: {len(M)} modules, {sum(len(m['providers']) for m in M)} providers")


if __name__ == "__main__":
    build()
