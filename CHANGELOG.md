# Changelog

All notable changes to **NEXUS-GRID WORKSPACE** documented in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and `VERSION` are listed here in reverse chronological order.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Release dates are omitted where not recorded in the repository release notes.

## [0.13.0]

### Added
- **Notifications on every device.** Messages, calls, meetings and alerts reach the browser (also when the dashboard is closed), the Android app and the Windows shell. When somebody calls, KILO says who it is. Each person switches it on once per device and chooses what they want; Do not disturb and quiet mode are respected.
- **KILO Store**: the organisation's own app store for Android phones and Windows PCs, in the web app, the phone app and the shell. Files put into one folder appear in the store; an app can be limited to divisions. See [tools/repo](tools/repo/README.md).
- **Update server** (`tools/repo`, optional): the Android app and the Windows shell update themselves, also outside the office, without exposing the server. Publishing needs one restricted key, and only builds with your own signature are accepted.
- **KILO knows the staff**: ask who somebody is and get job title, department, division, company number, company equipment and company car. Only people you may see are named. Private details (passport, salary, bank, home address, personal numbers) are never read for this and never given.
- **Normal Android app** (flavour `app`, package `com.nexusgrid.app`): no launcher, no device administrator, no kiosk. It asks for location only where a feature needs it. The managed launcher builds stay as they were.
- **Windows shell**: movable, resizable and hideable dock, VPN that connects by itself, chat and call cards, an administrator prompt by KILO instead of the Windows one (Windows' own stays as the fallback), and self-update through the agent.
- **People with the job title Driver** are added to the driver register by themselves.
- **CCTV page** rebuilt: grid, full camera view with sound, and a wall for TVs.
- Phone locations can be exported to Excel.

### Changed
- The Windows shell is called **KILO-Shell** and the Android app **KILO-Workspace**, both with a waving KILO as icon. Package names and services keep their ids, so updates install over older builds.
- Infrastructure consoles (servers, firewall, storage, VPN, certificates and similar) open only for superadmins, administrators and junior admins. A permission rule can lower that but no longer open them to anybody else.

### Fixed
- **KILO's answers from a language model** failed in 0.12.0 because of a wrong name in the code.
- Deleting a Windows device policy returned an error.
- The stock import template and several time zones assumed one particular organisation.
- Many small errors found in a long test: settings of the Windows shell that did nothing, dock icons that moved on a quick click, buttons covered on TVs, memory leaks in the shell and the Android app.

### Before you upgrade
- The new web server file has one more line, `include /etc/nexus-grid/nginx.d/*.conf;`. You need it only for the update server; [tools/repo](tools/repo/README.md) says where to put it.

## [0.12.0]

### Added
- **Windows shell** (source: `winshell/`, `filecore/`, `phonecore/`): a native desktop for Windows 10 and 11 drawn by a game engine instead of a browser, with the agent, an optional sign-in screen, installer project and Group Policy templates. Managed under Consoles → Windows shell. Build, sign and roll-out: [docs/WINDOWS.md](docs/WINDOWS.md).
- **Windows updates console** for administrators: approve and schedule updates in rings through the agent.
- **Asset manager** on Snipe-IT: scoped per division, with import and export, labels and SIM cards, plus a wizard that links PCs and tablets to asset records.
- **Calls through your phone system** in the browser, with a relay that checks every call against the division rules (`nexus-phone`, off until you enable it).
- **War room, wallboard and security centre**, a tamper-evident audit log, emergency lockout with preview and undo, management register, reviews, one-to-ones, skills, internal jobs, marketplace, canteen, emergency cards, settings hub.
- **Automation studio and document library**. Both need the optional API gateway (`gateway/`), which is not in the package yet.
- **KILO** can prepare a ticket, task or request; nothing happens until you confirm, and the server checks your rights again.
- **Android app 2.34.1**: file tools (archives, duplicates, compare, bulk rename), licences page and fixes for small screens.

### Changed
- **Divisions are settings.** `structure.divisions` now drives names, colours, data separation, ERP health, owner groups, asset prefixes and site clocks. An organisation without divisions is not split at all. See [docs/GUIDES.md](docs/GUIDES.md#division-options).
- Links in mails, QR codes and phone alerts use the dashboard address from the setup.

## [0.11.1]

### Fixed
- **Chat & calls can now be switched on in the setup wizard.** In 0.11.0 the `chat` module was missing from the catalogue the package ships, so it could not be turned on. Chat menus and profile Chat / Call / Video buttons now follow the module (`tab:chat`).
- Android device management: the built-in NEXUS-GRID-MDM is listed as a provider; the Google Android Management provider (removed in 0.11.0) is gone from the catalogue.

### Documentation
- New [docs/GUIDES.md](docs/GUIDES.md): first week, encryption key backup, teams and HR, chat & calls, KILO with a private model and organisation facts, Android enrolment, employee data updates, personal Home cards, upgrades, troubleshooting.
- README, FEATURES, ARCHITECTURE, SECURITY and DEPENDENCIES updated for 0.11.

## [0.11.0]

### Added
- **Chat & calls** (new optional module `chat`, `/chat`): the dashboard's own chat on Matrix Synapse with LiveKit calls — direct chats, groups and one room per team, files, photos and voice notes, reactions, replies, edits, forwarding, message search, "seen", online status, pinned and muted chats, chat info with shared files and members, voice and video calls, screen sharing and group meetings (meeting links), incoming calls ring on every page, missed-call notices, "!ticket" / "!task" and message → ticket / task. Backend for polls, pinned and saved messages, status / Do not disturb, threads, scheduled messages, AI chat summaries and chat stats is included (its screens follow in a later release). Teams are kept apart in the app and inside Synapse (`tools/chat/nexus_divisions.py`). Set-up: [docs/CHAT.md](docs/CHAT.md). Chat / Call / Video buttons on people's profiles.
- **KILO assistant**: a 3D corner robot replaces "Ask the AI" — chat on your private model with server-side privacy scoping, synced Tasks / Tickets tabs, achievements and fun facts. Organisation facts come from `settings.json` → `org.about`; an optional public organisation profile can be placed in `/etc/nexus-grid/org_profile.json`.
- **Engagement**: ideas board with votes, anonymous weekly pulse, goals, badges, points and rewards.
- **Own Android MDM (NEXUS-GRID-MDM)** inside **Unified MDM** (one console for Windows, Linux, macOS, iOS and Android, cross-OS live map, routes and export): QR enrolment as device owner, live link with remote screen and commands, own location engine with routes, stops, trips and geofence alerts, profiles, remote files and device info. Old Android links redirect.
- **Employee data updates**: HR fills in every employee's details through a time-limited link; a superadmin approves per field, per person or all at once; changes are applied to the directory, HR record, registers and photo. Employees can update their own details from their profile (approval needed); new hires added on the form get a disabled directory account on approval.
- **Reporting lines**: "Reports to" and direct reports on profiles, a reporting-line view and a Directory org chart. AD console: manager field, 20 more user fields, all-attributes panel, attribute editor (superadmin), LDAP query, domain & controllers, Recycle Bin restore; AD Tree drag-and-drop moves, multi-select and its own right-click menu.
- **Personal data encrypted at rest** (AES-256-GCM): HR contact and bank fields, payslips, document numbers and files, request attachments, phone bills, HR form drafts. The package creates `/etc/nexus-grid/credentials/nexus-data.key` on first install — keep an offline copy.
- **Bug reports** page (`/bugs`) for everyone, with screenshots, triage and a "copy for support" summary.
- **Home → Estate** tab: health score, 12 live KPIs with 24-hour trends, traffic, every Proxmox storage, backup pipeline per site, speed test, weekly updates and NAS disk maintenance (scrub / SMART schedule).
- **Policies**: PDF documents per version, inline viewer and an ONLYOFFICE view-only link.
- **Personal Home cards** (`settings.json` → `personal_cards`): small action cards only the listed people see.
- Home greeting with photo, designation and department; birthday wish; Cards / List switch on Tasks, Tickets, Requests, People and Announcements; shared search bars; Access & permissions hub.
- **Android app 2.33.0**: native-only shell with screens for requests & approvals, workflows, My HR, HR desk, team, attendance, shift, expiry, fleet, stores, training, meetings, travel, data explorer, access groups, 3D infrastructure and CCTV; movable Home cards; native files, wallpapers and appearance; web-matched design; a "full" edition with remote control and phone notifications.

### Changed
- Themes simplified to Light and Dark with auto-contrast accents; motion and colour layer (`polish4.css`) honouring reduced motion.
- Division HR routing uses the HR team settings (`teams.HR.group_templates`) — organisation-wide HR hears about everyone, division HR only about their own division.
- Database: trigram / reverse indexes for search at start-up.
- nginx: `Permissions-Policy` allows camera, microphone and screen capture for the dashboard's own address (calls, voice notes, screen sharing).

### Removed
- The Android (Google / AMAPI) console; the 3D Estate page (old links go to the 3D stack); the legacy Home insights view.

## [0.10.6]

### Changed
- **TrueNAS: moved from the REST API to JSON-RPC over the websocket API** (`wss://<nas>/api/current`). TrueNAS removes the REST API (`/api/v2.0`) in TrueNAS 26; the TrueNAS console and every action (cloud sync, snapshots, scrub, SMB shares, alerts, directory services, antivirus scan) now use the new API, so upgrading the NAS no longer breaks the console.
- New `engine/modules/truenas_rpc.py`: one shared, thread-safe connection per NAS address and API key, signs in with the existing API key, reconnects once on a dropped socket.
- The installer's TrueNAS **Test connection** now signs in over the websocket API and reports the TrueNAS version.

## [0.10.5]

### Added
- **Travel & flights** module (`/travel`, `backend/app/travel.py`): employee trip requests; approval and booking workflow for the travel desk (HR or `feature:travel_admin`) covering flight legs, PNR, cost, and booking channel; notifications to travellers and the travel desk; and audit log entries.
- Prefilled flight search deep links across 7 comparison sites and 22 airlines (with configurable airport list via `travel_airports` and map centre via `travel_home`), plus an editable list of travel agents. No flight prices are scraped or stored.
- Live flight map and flight tracking powered by `adsb.lol` (ODbL, no API key), fetched server-side with short caching and capped at one upstream call per second.

## [0.10.4]

### Changed
- **Faster page loading and interactions:** lazy-loading for below-the-fold images; optimistic UI updates with server rollback for ticks, read marks, pins, task completion, and shift acknowledgements (excluding deletes, approvals, and admin actions).
- **UI polish:** animated line-drawing empty states (honouring reduced motion), loading skeletons replacing bare spinners, and dark-mode contrast and icon fixes.
- **Query performance:** replaced N+1 per-row queries in the admin catalog, workflow definitions, polls, leavers, and request list / counts / stats / CSV export permission checks (verified against 54,648 synthetic checks).
- **Database indexing:** added 29 idempotent indexes on frequently filtered columns created at startup (`backend/app/perf_indexes.py`).

## [0.10.3]

### Added
- **Interaction polish** (`frontend/src/motion/`, respecting reduced motion and the light-effects setting): hold-to-confirm on dangerous actions; progress buttons (spinner, then tick or shake) for uploads, syncs, and saves; origin-aware menus; expanding search boxes; velocity-stretch sliders; sliding tab highlights; liquid-fill favourites; switch squash; magnetic primary buttons; and skeleton-to-content fades.

### Changed
- **Offline banner:** verifies connectivity with a real request before reporting offline, hides as soon as the server responds, rechecks every 10 seconds, and can be dismissed.
- **UI/UX audit:** added Retry buttons on error states, double-click guards on busy buttons, timer/listener cleanup on page close, shared focus and Escape handling across dialogs, screen-reader labels, improved contrast, mobile horizontal-scroll fixes, and safe link validation.

### Fixed
- **HR scope fix:** leave administrators no longer receive company-wide HR access to profiles, bank details, and payslips; access remains restricted to HR teams and superadmins.

## [0.10.2]

### Added
- **Files** manager UI (in the style of rustyfiles): tabs with saved sessions and dual pane (`F5` copy, `F6` move); Details, Grid, List, Columns, and Photos views with grouping; DirectLook (`Space`) with two-file text compare; colour tags, the Shelf, undo/redo, and bulk rename; on-demand folder sizes and disk-usage treemap; archive browsing with extract and compress; 30-day recycle bin; Quick Jump (`Ctrl+K`); 9 themes; and phone layout. *(Depends on the file service's archive, recycle-bin, tag, and usage endpoints; the file service itself remains on the porting list.)*
- **TrueNAS antivirus:** Antivirus and Threats views in the TrueNAS console (ClamAV app status, scans, detections, and "Scan all now"), plus NAS helper scripts in `tools/truenas/` (arrival-time antivirus scans with ransomware heuristics, weekly disk maintenance, and daily disk reports).
- **New alerts:** NAS alerts (virus found, possible ransomware, antivirus silent or failing, disk maintenance started or failed) and Windows server alerts (security log cleared, new service, account created or added to a group, software installed, Defender detection).

## [0.10.1]

Refinement release on top of `0.10.0` with the same feature set.

### Changed
- **Frontend performance:** cut first-page load size roughly in half via per-page code splitting (3D views, console specs, music player, and drawers loaded on demand), a shared visibility-aware poller per URL, in-memory infrastructure map caching with background Cloudflare refresh, single-query line-manager resolution (2–3x faster team and HR pages), and meeting lists without per-row queries.
- **Build pipeline:** `frontend/src/consoles/meta.ts` is generated from `consoles/specs.ts` by `scripts/export-catalog.mjs` on every build.
- **UX & accessibility:** dialog focus trapping and return-to-trigger, in-app confirm/prompt dialogs, error states with Retry, horizontal scrolling for wide tables on phones, 44 px touch targets, non-zooming form inputs, and unified motion timing honouring reduced motion.

### Fixed
- **Security & validation:** uploads are size-checked before decoding via one shared decoder; the compatibility permissions endpoint cannot grant superadmin-only areas; invalid numeric inputs return HTTP 400 instead of 500; external links are validated; and legacy widgets escape server data.
- **Bug fixes:** profile item request username lookup, page scroll jump on background refresh, Escape closing more than the topmost dialog, chart popup timer leaks, stale toggles in console drawers, and Home layout width on phone screens.

## [0.10.0]

Baseline release in the `0.10.x` series (following the `0.9.x` packaging baseline in `packaging/out/`).

### Added
- Offline `.deb` installation on Debian 13 with guided browser/terminal setup (`nexus-setup`), network scanner (`nexus-scan`), and CLI administration (`nexus-ctl`).
- Core workspace, built-in and OIDC single sign-on, read-only directory sync, permission engine (`authz.py`), and module gating.
- Workplace modules: Requests & approvals engine (31 built-in forms), Fleet & drivers, Shift handover, Expiry register, HR self-service and HR desk, Stores & inventory, Attendance, Training & certifications, Meetings & actions, announcements, calendar & rooms, leave, visitors, joiners & leavers, polls, kudos, suggestions, policies, and personal notes.
- Admin consoles: AD Manager, Password manager (Vaultwarden), Certificates (Cert Warden), VPN (Headscale), Windows MDM (Fleet + MeshCentral), Android MDM (Headwind MDM + Google Android Management), Assets (Snipe-IT), Imaging (FOG), Printers (CUPS), Proxmox VE (Servers and Power manager), TrueNAS, Firewall (OPNsense), Wi-Fi & switches (Omada), IP addresses (NetBox), Cloudflare, IP scanner, Monitoring (Prometheus), Scheduled jobs (Healthchecks), Help desk (Zammad), Documents (Paperless-ngx), Phone system (Grandstream UCM), and Downloads.
