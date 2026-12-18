# Changelog

All notable changes to **NEXUS-GRID WORKSPACE** documented in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and `VERSION` are listed here in reverse chronological order.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Release dates are omitted where not recorded in the repository release notes.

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
