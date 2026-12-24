# Features & Modules

NEXUS-GRID WORKSPACE is modular: each module can be enabled or disabled in `/etc/nexus-grid/settings.json` (via `nexus-setup`), and every page, menu item, and API endpoint enforces server-side permissions in [`backend/app/authz.py`](../backend/app/authz.py).

Unless noted otherwise, **superadmins** have `full` access to every enabled module, and disabling a module hides its areas (`tab:*`, `console:*`, `feature:*`) for everyone.

---

## Core Workspace & Navigation

### Home, Today & Personal Inbox
- **What it does:** Personal start page with configurable cards, live health/KPI panels (when permitted), today's overview (meetings, leave, visitors, birthdays), personal notifications (bills, approvals, equipment confirmations, payslips, reminders), and quick-create actions.
- **Who can use it:** Any signed-in user (`tab:home`, `tab:for-you`). Estate/KPI/alert panels on Home require `feature:estate`, `feature:alerts`, `feature:speedtest`, or `feature:cctv`.
  - **Home** greets with photo, designation and department (and a birthday wish), has movable cards, a Cards / List switch on Tasks, Tickets, Requests, People and Announcements, and the **Estate** tab for staff with `feature:estate`: health score, 12 live KPIs with 24-hour trends, traffic, every Proxmox storage, backup pipeline per site, speed test, weekly updates and NAS disk maintenance (scrub / SMART schedule).
  - **Personal Home cards:** small action cards that only the people listed in `settings.json` → `personal_cards` see (see [GUIDES.md](GUIDES.md#personal-home-cards)).
- **Main screens:** `/` (Home), `/today`, `/inbox`, `/t/apps` / `/appcenter`, `/android` (inside the Android launcher).

### KILO assistant
- **What it does:** A 3D corner robot on every page (replaces the old "Ask the AI" page). Answers from the workspace's own guides and wiki on your private model, shows the person's open tasks and tickets in synced tabs, plus achievements and fun facts. Organisation facts come from `settings.json` → `org.about` and the optional `/etc/nexus-grid/org_profile.json`.
- **Privacy:** identity comes only from the signed-in session; what the model may see is assembled on the server for that person and their permissions, so a tricked model cannot reveal anything else. Chats are not stored.
- **Who can use it:** Every signed-in user. Without a model server it still offers search, tasks and tickets.
- **Main screens:** the robot in the bottom corner (`/api/kilo`).

### Asking KILO about colleagues
- **What it does:** "Who is …", "what is the number of …", "which car does … drive": job title, department, division, company number, company equipment and company car, put together by fixed rules without the language model.
- **Privacy:** only people of the reader's own division and the head office. Passport, salary, bank, home address, personal numbers, health and leave are never read here, for nobody.

### Notifications
- **What it does:** one hub for messages, calls, meetings, personal notices and alerts on the web (also when closed), the Android app and the Windows shell. A caller is announced by name.
- **Main screens:** the bell, **Preferences → Notifications** (`/api/notify`).

### KILO Store
- **What it does:** company apps for Android phones and Windows PCs. The files come from one folder that IT fills; phones and PCs install them, the PC's agent without administrator rights for the person.
- **Who can use it:** everyone; an app may be limited to divisions. Owners (`store.owners`) set names, silent switches and visibility. Set-up: [tools/repo](../tools/repo/README.md).
- **Main screens:** `/store`.

### Chat & calls (module `chat`)
- **What it does:** The workspace's own chat on Matrix Synapse with LiveKit calls: direct and group chats, one room per team plus "Everyone" and "IT Help", files, photos and voice notes, reactions, replies, edits, forwarding, search, "seen", online status, pinned and muted chats, chat info with shared files and members, voice and video calls, screen sharing and group meetings with links. Incoming calls ring on every page. `!ticket` / `!task` in IT Help, and any message can become a ticket or task. Chat / Call / Video buttons on every profile.
- **Teams kept apart:** people only see and join the rooms of their own team(s); administrators and the `EVERYONE_USERS` list see all. The same rule is enforced inside Synapse by `tools/chat/nexus_divisions.py`.
- **Server side also includes** polls, pinned and saved messages, status / Do not disturb, threads, scheduled messages, AI chat summaries and chat stats (their screens follow in a later release).
- **Who can use it:** Everyone with `tab:chat` (default: all staff) when the module is on. Set-up: [CHAT.md](CHAT.md).
- **Main screens:** `/chat`.

---

---

## People & HR

### My HR & HR Profiles
- **What it does:** Self-service HR profile (directory identity, line manager, leave balance, monthly attendance summary, payslips, personal expiry documents, open HR letter/request status). Employees edit their own contact, address, blood group, and emergency contact details; bank details change only through an approved `bank_change` workflow request. HR can view/edit profiles, import profiles via CSV, and batch-upload monthly PDF payslips matched by username or employee number.
- **Who can use it:**
  - **Self-service:** Any signed-in employee sees and updates their own record.
  - **Line managers:** See direct reports (`hr.can_see`) on Team views.
  - **HR desk & payslips:** Superadmins and members of the configured `HR` team (`teams.py`, e.g., `HR staff` or division-scoped `HR {division}` templates). Note: `feature:leave_admin` does **not** grant HR profile, bank, or payslip access.
  - **Owners (`viewer`):** Can open the HR desk view as read-only in navigation, while sensitive HR endpoints scope to HR teams and superadmins.
- **Main screens:** `/my-hr`, `/hr` (HR desk).

### Employee Data Updates & Reporting Lines
- **What it does:** A superadmin creates a time-limited link through which HR fill in every employee's details; a superadmin approves per field, per person or all at once, and approved values are written to the directory, the HR record, registers and the photo. Employees can request changes to their own details from their profile (approval needed). New hires added on the form get a disabled directory account on approval. Profiles show "Reports to" and direct reports; the Directory has a reporting-line view and an org chart.
- **Who can use it:** Superadmins create links and approve; HR named on a link (or any HR) fill it in; employees see their own requests.
- **Main screens:** `/people` → Data updates tab, `/hr-update/<link>` (the HR form), profiles (`/people/<username>`), `/people` → Org chart.

### Engagement
- **What it does:** Ideas board with votes, an anonymous weekly pulse, goals, badges, points and rewards.
- **Who can use it:** Everyone; HR / superadmins see pulse results (anonymous, minimum group size) and manage rewards.
- **Main screens:** `/ideas`, `/pulse`, `/progress` (goals & badges), `/rewards`.

### Leave Planner
- **What it does:** Request annual, sick, unpaid, or other leave (including half-day requests and weekend-aware working day calculation), view personal leave balance and history, approve/decline team requests, and view upcoming team leave.
- **Who can use it:**
  - **All staff:** Submit and cancel their own requests.
  - **Approvers:** Superadmins, HR (`SG-Dept-HR`), department managers (`SG-Managers-<Division>-<Department>`), and anyone granted `feature:leave_admin` (`full`).
- **Main screens:** `/leave`, `/team`.

### Attendance
- **What it does:** Daily attendance record combining corrections, approved leave/holidays, optional time-clock terminal bridge (`NEXUS_TIMECLOCK_URL`), and mobile/browser check-in/check-out (with optional geolocation). Employees can raise an `Attendance correction` workflow request.
- **Who can use it:**
  - **All staff:** View own attendance and punch in/out.
  - **Line managers & HR:** View team/division attendance sheets (`team_of`).
  - **Attendance editors:** Configured via `att_editors` setting (defaults to superadmins when empty); only editors can directly record attendance corrections (the original record remains visible alongside the correction).
- **Main screens:** `/attendance`, `/attendance?tab=sheet`, `/team`.

### Training & Certifications
- **What it does:** Course catalogue with categories, validity periods, due-day windows, and audience rules (same targeting spec as workflows). Nightly background loop assigns mandatory courses, sends due/overdue reminders (14, 7, 1 days before due, weekly overdue), and triggers re-certification 30 days before expiry. Employees log completions and upload certificates (up to 12 MB); HR/training admins verify records and review the compliance matrix.
- **Who can use it:**
  - **All staff:** View assigned courses, self-enrol where allowed, and submit completions/certificates.
  - **Training admins:** Superadmins, `HR` team members, and anyone granted `feature:training_admin` (`full`).
- **Main screens:** `/training`, `/training?tab=admin`.

### Document & Contract Expiry Register
- **What it does:** Tracks expiring staff and company records (passports, visas, work permits, medical certificates, driving licences, trade licences, insurance, leases, contracts, SSL/domains) with attached scans, tiered reminders (60, 30, 14, 7, 1 days before expiry and weekly once expired), and one-tap renewal via the `document_renewal` workflow.
- **Who can use it:**
  - **All staff:** View their own expiring documents.
  - **Managers:** View their team's documents.
  - **Register admins:** Superadmins, `feature:workflows_admin` (`full`), and configured `HR` / `Accounts` / `Admin` / `IT` / `Transport` teams for their items.
- **Main screens:** `/expiry`.

### Joiners & Leavers (Onboarding & Offboarding)
- **What it does:**
  - **Joiners:** Guided onboarding workflow and public joiner token form (`/portal/join/<token>`) feeding directory/app account setup and follow-up checklists.
  - **Leavers:** Planned departure cases with checklists, handover tracking, scheduled or immediate offboarding jobs (`lifecycle.py`), reusable sharable leaving-request links (`/portal/join/<token>`), and automatic cleanup of workspace sessions/alerts/bookings/leave/visitors.
- **Who can use it:**
  - **Onboarding:** HR and IT staff (`feature:estate` + HR check in UI; `/portal/join/<token>` is a rate-limited token-gated public form).
  - **Offboarding:** Superadmins and anyone granted `feature:offboard` (`full`; module `people-ops`, requires `directory` module).
- **Main screens:** `/onboarding`, `/offboarding`.

### People 360 Directory, Birthdays & Shout-outs
- **What it does:** Unified employee profile pulling AD account/groups, Windows PCs, Android tablets, VPN nodes, PBX extension, SIM/bills, Snipe-IT equipment, tickets, and asset confirmations; monthly company birthday calendar and greetings; peer recognition shout-outs (`kudos`).
- **Who can use it:**
  - **Directory (`/people`):** Superadmins, `admin`, `siteadmin`, and `viewer` can browse everyone; all other users can view only their own profile (`/people/<username>`). Requires at least one console enabled in navigation.
  - **Birthdays & Shout-outs:** All signed-in users (with `feature:announce` `full` or sender rights to delete shout-outs).
- **Main screens:** `/people`, `/people/:username`, `/birthdays`, `/kudos`.

### Equipment Confirmations & Phone Bills
- **What it does:** Staff confirm the IT hardware assigned to them; IT/managers audit equipment confirmation forms (`/asset-confirm`). Optional phone & data billing module tracks SIM lines and monthly operator bills (`/billing`).
- **Who can use it:**
  - **My equipment / My phone bill:** Any signed-in user sees their own assigned assets and SIM line bills.
  - **Administration:** `feature:asset_confirm` and `feature:billing` (by default `read` for `viewer`, `full` for superadmins, `none` for others unless granted by rule).
- **Main screens:** `/my-assets`, `/asset-confirm`, `/billing`.

---

## Requests & Approvals

### Requests Engine & Workflow Designer
- **What it does:** Data-driven workflow engine (`backend/app/workflows.py`) seeded with **31 built-in forms** across 8 categories (Money, HR, Purchasing, Plant floor, Transport, Facilities, IT, General). Supports custom form fields (including money, file uploads up to 12 MB, vehicles, drivers, and catalogue stock lines), conditional step rules, SLA reminders/escalations, out-of-office delegation, scheduled recurring requests, CSV export (formula-injection safe), and webhooks (`wf_webhook`).
- **Who can use it:**
  - **All staff:** Raise workflows permitted by `start`, act on assigned/delegated steps, and view requests they raised or can view (`viewers`).
  - **Workflow designers:** Superadmins and anyone granted `feature:workflows_admin` (`full`). *(Note: workflows carrying built-in module hooks such as bank changes, stock movements, or fleet bookings remain restricted to superadmins for editing.)*
- **Main screens:** `/requests`, `/requests/:id`, `/manage/workflows`.

---

## Operations

### Fleet & Drivers
- **What it does:** Vehicle register (plate, type, site, odometer, insurance/registration/permit/service dates, optional Traccar GPS ID), driver register (licence details and expiry), trip scheduling and driver execution (start/end odometer, 15-point pre-trip safety check), fuel logs, and defect tracking. Integrates with `vehicle_trip`, `fuel_request`, and `vehicle_defect` workflows and alerts on expiring documents or due services.
- **Who can use it:**
  - **Transport desk:** Superadmins and anyone granted `feature:fleet_admin` (`full`).
  - **Driver register:** people whose job title is Driver are added by themselves and switched off when they leave; the desk can overrule both.
  - **Drivers:** Registered drivers can see and run their own trips, pre-trip checks, fuel logs, and defect reports.
- **Main screens:** `/fleet`.

### Stores & Inventory
- **What it does:** Multi-store (warehouse) stock management: SKU catalogue, moving-average unit costs, full stock movements ledger (receive, issue, return, transfer, adjust, count), physical stock counts, low-stock alerts, one-step reorder purchase requisitions, and CSV import/export. Integrates with `stores_requisition`, `ppe_request`, and `purchase_requisition` workflows.
- **Who can use it:**
  - **All staff:** Browse catalogue/levels where permitted and request stock via workflows.
  - **Store keepers:** Assigned per store (`Store.keepers`) to post stock movements and counts in their stores.
  - **Stores admins:** Superadmins and anyone granted `feature:stores_admin` (`full`) manage catalogue, stores, costs, and all warehouses.
- **Main screens:** `/stores`.

### Travel & Flights
- **What it does:** Employee business trip requests, travel desk approval and booking (flight legs, PNR, cost, booking channel), prefilled flight-search deep links (7 comparison sites and 22 airlines, without price scraping), editable travel agents list, and a live flight map/tracker powered server-side by `adsb.lol`.
- **Who can use it:**
  - **All staff:** Request trips for themselves and view/cancel their own pending/approved trips.
  - **Managers:** See trips for people in their team (`hr.can_see`).
  - **Travel desk:** Superadmins, `HR` team members, and anyone granted `feature:travel_admin` (`full`).
- **Main screens:** `/travel`.

### Shift Handover
- **What it does:** Site/area/shift handover logs capturing summary, open issues, safety status (`ok`, `near_miss`, `incident`), custom production KPIs, staff count, and receiving-person acknowledgement. Safety incidents/near misses automatically notify Operations, Safety, and Management teams.
- **Who can use it:** Any signed-in user can view and log handovers (with `on_behalf_of` support for shared plant tablets) and acknowledge handovers handed to them.
- **Main screens:** `/shift`.

### Meetings & Actions
- **What it does:** Meeting agendas, minutes, decisions, and follow-up action items with owners, due dates, and automated due/overdue reminders. Standalone actions can also be assigned outside meetings.
- **Who can use it:** Any signed-in user. Meeting records are private to the organiser, attendees, and superadmins; action items are visible to their owners and creators.
- **Main screens:** `/meetings`.

### Sites & Plants
- **What it does:** Directory of offices, plants, and branches showing local time, working hours/days, business notes, map coordinates, and live weather forecasts (server-side cached from Open-Meteo).
- **Who can use it:** All signed-in users can view; dashboard managers (`feature:permissions` `full` or superadmin) can edit the sites list.
- **Main screens:** `/sites`.

---

## Workplace & Collaboration

### Announcements, Polls, Suggestions, Policies & Links
- **What it does:**
  - **Announcements:** Company bulletins (`info`, `important`, `urgent`) with pinned notices, expiry dates, and read receipts.
  - **Polls:** Single- or multi-choice company polls with optional closing dates.
  - **Suggestions:** Named or anonymous feedback box (`idea`, `problem`, `praise`, `other`) with status tracking and management replies.
  - **Policies:** Versioned company policies with mandatory read-acknowledgements and pending-reader tracking.
  - **Links board:** Categorised directory of internal/external bookmarks.
- **Who can use it:**
  - **All staff:** Read announcements, vote in polls, submit suggestions, acknowledge policies, and browse links.
  - **Publishers:** Users with `feature:announce` (`full`) post/delete announcements, create polls, manage suggestions, and publish/retire policies; users with `feature:links_edit` (`full`) edit the links board.
- **Main screens:** `/announcements`, `/polls`, `/suggestions`, `/policies`, `/links`.

### Company Calendar, Room & Vehicle Bookings, Visitors
- **What it does:**
  - **Calendar:** Public holidays, company events, and deadlines filtered by site.
  - **Rooms & cars:** Resource scheduler for meeting rooms, projectors, and pool vehicles with clash detection, weekly recurrence (up to 12 weeks), and optional approval.
  - **Visitors:** Reception check-in/check-out log and staff pre-registration for expected guests.
- **Who can use it:**
  - **Calendar:** All staff read; `feature:announce` (`full`) adds/removes events.
  - **Bookings:** All staff book rooms/cars and cancel their own bookings; superadmins/admins manage resources and approve pending bookings.
  - **Visitors:** All staff can register and view their own expected visitors; reception/IT/owners (`feature:visitors`) manage the full reception log.
- **Main screens:** `/calendar`, `/bookings`, `/visitors`.

### Notes, Tasks, Wiki, Documents, Files, Guides & Tools
- **What it does:**
  - **Notes:** Private personal sticky notes and checklists (`/notes`).
  - **Tasks & boards:** Integration with Vikunja project boards using per-user broker tokens (`/tasks`).
  - **Wiki & How-to guides:** Read-only sanitised BookStack viewer (`/docs`) and audience-scoped built-in guides (`/guides`).
  - **Office documents:** View-first Word/Excel/PowerPoint editing via ONLYOFFICE Docs (`/documents`, `/doc`).
  - **Files:** Dual-pane file manager UI (`/explorer`, gated by `tab:files`; requires the `nexus-files` helper service, still on the porting list).
  - **Help desk & tickets:** Integration with Zammad (`/tickets`, gated by `tab:tickets`).
  - **Downloads:** IT-published software and `.rdp` files (`/downloads`, gated by `feature:downloads_page`).
  - **Tools:** Data explorer (`/data-explorer`), private LibreTranslate translator (`/translate`), Uptime Kuma status page (`/status`), phone alerts via ntfy (`/push`), and service ecosystem map (`/ecosystem`).
- **Who can use it:** Signed-in users, subject to module enablement and area permissions (`tab:tickets`, `tab:files`, `tab:vault`, `feature:downloads_page`, `feature:erp_web`).
- **Main screens:** `/notes`, `/tasks`, `/docs`, `/guides`, `/documents`, `/doc`, `/explorer`, `/tickets`, `/downloads`, `/data-explorer`, `/translate`, `/status`, `/push`, `/ecosystem`.

---

## IT & Infrastructure

### Monitoring, Maps, Reliability & IT Operations
- **What it does:**
  - **Overview:** Executive SLA/risk dashboard (`/executive`), printable estate report (`/report`), and service ecosystem (`/ecosystem`).
  - **Monitoring:** Active Prometheus alerts (`/alerts`, `feature:alerts`), downtime incidents (`/incidents`), planned maintenance windows (`/maintenance`), disk capacity forecasts (`/capacity`), internet speed tests (`/speed`), and Loki log search (`/logs`).
  - **Maps:** Interactive infrastructure topology (`/infrastructure`), 3D exploded stack (`/infra3d`), old `/estate3d` links open the 3D stack.
  - **Devices & CCTV:** Device 360 across Fleet, MeshCentral, Headwind, NEXUS-GRID-MDM, Headscale, Snipe-IT, and IP scanner (`/devices`), live task manager (`/taskmanager`, `tab:taskmgr`), and RTSP CCTV wall (`/cctv`, `feature:cctv`).
  - **Security & reliability:** Certificate/audit compliance centre (`/compliance`), SSO health overview (`/sso`), backups & safety score (`/reliability`).
  - **Bug reports:** everyone can report a problem with screenshots (`/bugs`); IT triages them and can copy a support summary.
  - **Runbooks & toolbox:** Daily/weekly/monthly IT checklist (`/checklist`), IT runbooks (`/runbooks`), and RFC1918 LAN ping/port/DNS/subnet toolbox (`/toolbox`).
- **Who can use it:** Staff roles (`admin`, `siteadmin`, `viewer`, or `feature:estate`), with write actions on maintenance windows, runbooks, and checklist definitions restricted to superadmins.
- **Main screens:** Routes listed above under the **IT** sidebar section.

### Admin Consoles (`/control`, `/consoles/:area`)
- **What it does:** Unified, permission-gated consoles unlocked with a separate AD password challenge (`consoles.py`):
  - **Identity & access:** `ad` (AD Manager), `vault` (Vaultwarden), `authentik` (Sign-in admin).
  - **Security & compliance:** `firewall` (OPNsense), `certs` (Cert Warden — *superadmin only*).
  - **Network & edge:** `wifi` (TP-Link Omada), `ipam` (NetBox), `vpn` (Headscale), `cloudflare` (Cloudflare), `netscan` (IP scanner).
  - **Endpoints & MDM:** `mdm` (Windows Fleet + MeshCentral), `android` (Headwind MDM + Traccar), `nexusmdm` (built-in Android MDM: QR enrolment as device owner, live link with remote screen and commands, own location engine with routes, stops, trips and geofence alerts, profiles, remote files and device info) — all shown together in **Unified MDM** with a cross-OS live map, `assets` (Snipe-IT), `fog` (FOG Project), `print` (CUPS).
  - **Compute, storage & SRE:** `servers` (Proxmox/ERP servers), `truenas` (TrueNAS incl. Antivirus & Threats), `jobs` (Healthchecks), `power` (Power manager — *superadmin only*).
  - **Platform:** `paperless` (Paperless-ngx), `pbx` (Grandstream UCM), `downloads` (Downloads publisher).
  - *(Consoles still in preview / next releases: `apps`, `hosts`, `posture`, `ai`, `kasm`, `automation`, `lanwatch`, `terminal`.)*
- **Who can use it:** Controlled per `console:<area>` (`none`, `read`, `modify`, `full`). `siteadmin` defaults to `full` on `ad`, `mdm`, `assets`, `netscan`, `print`; `viewer` defaults to `read` (except `terminal` denied); `console:power`, `console:automation`, and `console:certs` are `SUPERADMIN_ONLY`.

---

## Administration & Companion Apps

### Manage & Superadmin Tools
- **What it does:** View synced users and effective access (`/manage/users`), create/delete permission rules (`/manage/rules`), manage AD access groups under `OU=Dashboard Access` (`/manage/access`), customise layouts/themes per scope (`/manage/layouts`), manage enrolled Android launcher devices and kiosk policies (`/manage/launcher`), inspect active sessions, toggle break-glass switches (`pwlogin`), and view the audit log (`/manage/system`). Superadmins also get `/automations` and `/gateway` (API gateway telemetry).
- **Who can use it:** Dashboard managers (`superadmin` or `feature:permissions` `full`); `viewer` and `roles.junior_admins` receive read-only access on permissions (`feature:permissions` `read`). Layout designers (`feature:layout_edit`) can edit department designs. `/automations` and `/gateway` are superadmin-only.
- **Main screens:** `/manage/users`, `/manage/rules`, `/manage/access`, `/manage/layouts`, `/manage/launcher`, `/manage/workflows`, `/manage/system`, `/automations`, `/gateway`.

### Companion Android App (`android/`)
- **What it does:** Native Kotlin + Jetpack Compose companion app and managed launcher/kiosk (`com.nexusgrid.workspace`) with five build flavours (`app` normal staff app `com.nexusgrid.app` without launcher or administrator rights, `standard` Device Owner launcher, `full` with remote control and phone notifications for NEXUS-GRID-MDM, `hmdm` Headwind MDM work/kiosk app, and `demo` offline showcase). Version 2.33: native screens for requests & approvals, workflows, My HR, HR desk, team, attendance, shift, expiry, fleet, stores, training, meetings, travel, data explorer, access groups, 3D infrastructure and CCTV; movable Home cards; native files, wallpapers and appearance. Signs in via browser Custom Tab with encrypted ECDH handoff (`appauth.py`).
- **Who can use it:** Any workspace user; managed device registration and kiosk controls are governed by `backend/app/launcher.py` (`admin` / `siteadmin` / `superadmin`).
