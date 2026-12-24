# NEXUS-GRID WORKSPACE — architecture, status and roadmap

NEXUS-GRID WORKSPACE · Property of NEXUS-GRIDS · Author: Ritesh Vyas

## How it fits together

```
 browser ──HTTPS──▶ nginx (443) ──┬──▶ web app (React, /opt/nexus-grid/frontend/dist)
                                  └──▶ /app/* ──▶ backend API (FastAPI, 127.0.0.1:8200) ──▶ PostgreSQL (database "nexus")
                                                        │
                                                        └──▶ console engine (127.0.0.1:8201) ──▶ your apps' APIs
 setup:  nexus-setup ──▶ setup wizard (HTTPS :9443, one-time code) ──▶ writes /etc/nexus-grid ──▶ starts the services
```

| Part | Where | What |
|---|---|---|
| `catalog/catalog.py` → `modules.json` | single source of truth | every module: tier (required / recommended / optional), providers (alternatives), support level, settings, install links, scan fingerprints, permission areas, console back ends |
| `common/nexus_settings.py` | shared by everything | reads `/etc/nexus-grid/settings.json`, `nexus.env`, `credentials/<module>.env`; decides which modules and areas are on |
| `backend/` | API | sign-in (built-in accounts, any OIDC provider, directory passwords), permissions, people, workplace features |
| `engine/` | console back ends | one module per integration; only enabled, fully supported modules are loaded |
| `gateway/` | API gateway (optional) | `gateway.py` — loopback allow-listed proxy for service API keys (`127.0.0.1`, read by `backend/app/gw.py` and `/api/gateway`); not yet bundled in `packaging/build-deb.sh` |
| `frontend/` | web app | menus and tiles come from the permissions (modules off ⇒ areas off ⇒ hidden) and `/api/product` (addresses) |
| `installer/` | setup | `setup_server.py` (wizard API), `setup_apply.py` (writes config, database, nginx, services), `setup_text.py` (terminal setup), `nexus_scan.py` (host + network scan), `ui/` (wizard) |
| `packaging/` | Debian package | `build-deb.sh`, maintainer scripts, systemd units, nginx template, commands (`nexus-setup`, `nexus-scan`, `nexus-ctl`) |
| `android/` | Android app | the companion launcher / app (package `com.nexusgrid.workspace`) |
| `tools/` | release tools | `check-clean.py` (gate), `check-links.py`, `gen-docs.py`, `gen-notice.py` |

### Modularity in one rule
A module that is switched off (or whose chosen product is "link only") makes every permission **area** it owns
answer *none* — for everyone, superadmins included. Pages, menu entries, tiles and API calls of that module disappear
together, and the console engine does not load its back end. Turning a module on is a setting, not a code change.

### Alternatives
Each module lists several providers. *Full* providers have a console; *sign-in* providers are used to sign people in
(any OpenID Connect server works: authentik, Keycloak, Authelia, ZITADEL, Entra ID, Google); *link* providers get a
tile that opens their own page and a health check (FortiGate, Cisco, NETGEAR, UniFi, Synology, Zabbix …).
Adding a provider = one entry in `catalog/catalog.py` (+ a console module for *full* support).

### Configuration files (written by the installer)
| File | Mode | Holds |
|---|---|---|
| `/etc/nexus-grid/settings.json` | 0644 | organisation, web address, modules on/off + provider, structure (divisions, departments, locations), role groups |
| `/etc/nexus-grid/nexus.env` | 0640 root:nexus | database password, session key, engine key … (generated) |
| `/etc/nexus-grid/credentials/<module>.env` | 0640 root:nexus | addresses and keys of each connected app |
| `/etc/nexus-grid/installed` | 0644 | marks a configured server (services start only when present) |

Optional keys in `settings.json` (advanced; edit by hand, then `nexus-ctl restart`): `structure.locations`,
`known_devices`, `app_servers`, `alert_exclude_vms`, `hidden_guests`, `guests`, `service_hosts`, `public_urls`,
`never_block`, `mail_domains`, `onboarding_groups`, `onboarding_ous`, `onboarding_software`, `backup_exempt`.

Teams and roles for requests & approvals, HR, registers, training and stores (all optional; defaults match job titles):
`teams` (e.g. `{"HR": {"groups": ["HR staff"], "group_templates": ["HR {division}"], "titles": ["HR"]}, "Accounts": {...}}` —
team names HR, Accounts, Admin, IT, Management, Purchasing, Stores, Operations, Safety, Maintenance, Security, Transport),
`roles.junior_admins` (administrators who cannot change permissions), `roles.manager_group_prefix` (groups named
`<prefix><Division>…` mark a division's managers), `org.currencies` (request forms), `org.timezone` (reminders, digests).

## Status of release 0.13.0

- `backend/app/notifyhub.py` is the one place that decides who is told what: web push (worker `/nexus-sw.js`), a live link to the Android app and the Windows shell, and the call cards. The push key is made on first use and stored encrypted.
- `backend/app/appstore.py` and `tools/repo/`: KILO Store and the update server. Both are optional; without them the store is empty and nothing updates itself.
- `backend/app/kilopeople.py` answers questions about colleagues by fixed rules; the language model takes no part in it.
- New optional settings: `store`, `vpn` and `test_ous` in `settings.json`, `NEXUS_REPO_URL` for the application. See [GUIDES.md](GUIDES.md#kilo-store-updates-and-the-vpn-on-pcs).
- The CCTV page needs a recorder service at `/svc/cctv` (snapshots, MJPEG, HLS), which is not in the package yet.

## Status of release 0.12.0

- New source folders: `winshell/`, `filecore/`, `phonecore/` (see [WINDOWS.md](WINDOWS.md)) and `phone/` (call relay, service `nexus-phone`, off by default). The Debian package holds the server side only; Windows installers are built and signed by each organisation.
- Divisions, sites and currencies come from `settings.json`; `tests/test_divisions.py` checks the separation rules.
- Automation studio and document library need the API gateway and answer "not configured" until it is set up.

## Status of release 0.11.1

- The `chat` module is in the catalogue source (`catalog/catalog.py`), so the setup wizard offers it; chat menus and profile buttons follow `tab:chat` (module off ⇒ hidden).
- Android device management lists the built-in NEXUS-GRID-MDM; the Google Android Management provider is gone.
- New guides: [GUIDES.md](GUIDES.md).

## Status of release 0.11.0

- Ported 73 changes from the production line: chat & calls, KILO, engagement, NEXUS-GRID-MDM in Unified MDM, employee data updates, reporting lines, encryption at rest, bug reports, the Estate tab and Android 2.33.
- New files and settings:

| Where | What |
|---|---|
| `/etc/nexus-grid/credentials/nexus-data.key` | 32-byte data encryption key (base64, `root:nexus 0640`), made by the package once — keep an offline copy |
| `/etc/nexus-grid/credentials/chat.env` | chat settings (see [CHAT.md](CHAT.md)) |
| `settings.json` → `personal_cards` | per-person Home cards |
| `settings.json` → `org.about`, `/etc/nexus-grid/org_profile.json` | what KILO knows about the organisation |
| `tools/chat/nexus_divisions.py` | Synapse module that keeps teams apart |

- Deliberately not included (site-specific in production): door / face-terminal control, bulk password resets, AD restructure plans, mailbox mapping.

## Status of release 0.10.6

- TrueNAS console and the installer's connection test use JSON-RPC over the TrueNAS websocket API (`engine/modules/truenas_rpc.py`) instead of the REST API `/api/v2.0`, which TrueNAS 26 removes. Same API key; no settings change needed.

## Status of release 0.10.5

- New Travel & flights module (`/travel`, `backend/app/travel.py`): trip requests by employees, travel desk (HR or permission `feature:travel_admin`) approves and books (flight legs, PNR, cost, booked via), notices to traveller and desk, audit log entries.
- Flight search as prefilled deep links (7 comparison sites, 22 airlines; airport list and map centre configurable via settings travel_airports / travel_home) plus an editable list of travel agents; no prices are scraped or stored.
- Live flight map and flight tracking from adsb.lol (free, no key, ODbL), fetched server-side with a short cache and at most one upstream call per second.

## Status of release 0.10.4

- Faster pages: images below the first screen load lazily; ticks, read marks, pins, task done and shift acknowledgements update instantly and roll back with a message if the server refuses (never for deletes, approvals or admin actions).
- Empty states with a short line drawing that draws itself (respects reduced motion); loading skeletons instead of bare spinners; dark-mode contrast and icon fixes.
- Backend: one query instead of one per row in the admin catalog, workflow definitions, polls, leavers, and the request list / counts / stats / CSV export permission checks (same answers, verified on 54,648 synthetic checks).
- 29 indexes on frequently filtered columns, created at start-up (`backend/app/perf_indexes.py`, idempotent).

## Status of release 0.10.3

0.10.3 adds on top of 0.10.2:
- **Interaction polish across the workspace:**
  - hold to confirm on every dangerous action;
  - progress buttons (spinner, then a tick or a shake) for uploads, syncs and saves;
  - menus that open from where you clicked;
  - search boxes that expand;
  - sliders with velocity stretch, a sliding highlight on tabs, a liquid fill on favourites;
  - squash on switches, a magnetic pull on primary buttons, and skeletons that fade into content.
  
  All of it is in `frontend/src/motion/`, and it honours reduced motion and the light-effects setting.
- **Offline banner:** it now checks with a real request before saying you are offline, hides as soon as the server answers, rechecks every 10 seconds, and can be dismissed. Phones often report "offline" wrongly when a VPN or private DNS is on.
- **UI/UX audit:**
  - a Retry button on every error state;
  - double-click guards on busy buttons;
  - timers and listeners cleaned up when a page closes;
  - focus and Escape handling shared by all dialogs;
  - labels for screen readers, better contrast, no sideways scrolling on phones;
  - safe links everywhere.
- **HR scope fix:** leave administrators no longer get company-wide HR access to profiles, bank details and payslips. Only the HR teams and superadmins do.

## Status of release 0.10.2

0.10.2 adds on top of 0.10.1:
- **Files: a new file manager** in the style of rustyfiles:
  - tabs with saved sessions and a dual pane (F5 copy, F6 move);
  - Details, Grid, List, Columns and Photos views, with grouping;
  - DirectLook (Space) with a two-file text compare;
  - colour tags, the Shelf, undo/redo and bulk rename;
  - folder sizes on demand and a disk-usage treemap;
  - archives that open like folders, with extract and compress;
  - a recycle bin (30 days), Quick Jump (Ctrl+K), 9 themes and a phone layout.
  
  It needs the file service's archive, recycle-bin, tag and usage endpoints. The file service itself is still on the porting list.
- **TrueNAS antivirus:** the TrueNAS console gets Antivirus and Threats views (ClamAV app status, scans, detections, "Scan all now").
  `tools/truenas/` has the NAS scripts: antivirus scans by arrival time with ransomware heuristics, weekly disk maintenance and a daily disk report.
- **New alerts:**
  - NAS: virus found, possible ransomware, antivirus silent or failing, disk maintenance started or failed;
  - Windows servers: security log cleared, new service, account created or added to a group, software installed, Defender detection.

## Status of release 0.10.1

0.10.1 is a refinement release on top of 0.10.0 (same features):
- Faster: first page load about half the size (code split per page; 3D, console specs, music and drawers load on demand);
  one shared, visibility-aware poller per URL; infrastructure map served from memory (Cloudflare refreshed in the background);
  line managers resolved in one query (team and HR pages 2-3x faster); meeting lists without per-row queries.
- Safer: uploads size-checked before decoding (one shared decoder); the compat permissions endpoint cannot grant
  superadmin-only areas; invalid numbers return 400 instead of 500; external links validated; legacy widgets escape server data.
- Fixed: profile item requests (username lookup), page jumping to the top on background refresh, Escape closing more than the
  topmost dialog, chart popup timer leaks, stale toggles in console drawers, Home wider than a phone screen.
- UX: focus moves into dialogs and returns to the trigger; in-app confirm/prompt dialogs; error states with Retry; wide tables
  scroll on phones; 44 px touch targets; inputs never zoom the page; unified motion timing honouring reduced motion.
- `frontend/src/consoles/meta.ts` is generated from `consoles/specs.ts` by `scripts/export-catalog.mjs` on every build.


Installs from the `.deb` on a fresh Debian 13 (tested end to end: wizard → install → sign-in) and offline.
Ready: core, sign-in (built-in + OIDC), directory sync, permissions/modularity, workplace features (incl. requests &
approvals engine with 31 built-in forms, fleet & drivers, shift handover, expiry register, HR self-service and HR desk,
stores & inventory, attendance, training & certifications, meetings & actions), and the consoles
of: AD, password manager, certificates, VPN, Windows MDM, Android MDM, assets, imaging, printers, Proxmox (servers,
power), TrueNAS, OPNsense, Wi-Fi (Omada), NetBox, Cloudflare, IP scanner, monitoring, scheduled jobs, help desk,
documents, phone system, downloads.

### Still to port (next releases) — listed in the wizard as "Coming in an update"
| Area | What remains |
|---|---|
| Remote desktops | the browser RDP gateway and business-app sessions |
| Browser workspaces, automation, AI | the API gateway service they go through |
| Linux hosts, Docker hosts, web terminal | the SSH helper and terminal websocket service |
| Security self-test | checks generated from the configured public addresses |
| Helper services | file browser, CCTV wall, music, ticket helper, task manager, alerts, exporters |
| Automation runners | joiners/leavers account runner, identity sync, nightly backup + restore test |
| Per-module reverse proxies | nginx blocks generated per enabled module (wiki, NetBox, n8n, office …) |
| Android app | new signing key (NEXUS-GRIDS), server address set at first start |
| Chat screens | polls, threads, status, saved messages and scheduled sends (back end shipped in 0.11.0) |

## Roadmap
1. **Docker** (next): one image per service (web app, API, engine) + `docker-compose.yml` with PostgreSQL; the same
   settings files mounted from a volume; the wizard runs in a first-start container.
2. **Proxmox VE community script**: an `ct/nexus-grid-workspace.sh` that creates a Debian 13 container and installs the
   `.deb` — to be proposed to the community-scripts project (needs a public download URL for the package).
3. Port the components above, one module at a time; each lands as "ready" in the catalogue when it reads all its
   settings from the installer and passes the release gate.
