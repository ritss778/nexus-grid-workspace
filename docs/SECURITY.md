# Security Architecture & Controls

This document describes the security controls implemented in **NEXUS-GRID WORKSPACE**, verified directly against the backend, nginx packaging, and release tooling.

---

## 1. Permission Model (`backend/app/authz.py`)

Every page, menu tile, console, and API endpoint is authorised on the server by a single permission engine (`authz.py`).

### Roles & Scopes
- **Roles:** Mapped in priority order from directory groups configured in `/etc/nexus-grid/settings.json` (`roles.admin_groups`, `roles.siteadmin_groups`, `roles.viewer_groups`, division staff groups, `roles.staff_groups`, and `roles.staff_ous`), or stored directly on built-in local accounts (`User.local_role`):
  - `admin` — Administrator
  - `siteadmin` — Site administrator
  - `viewer` — Owner (read-only across most administrative/estate areas)
  - `staff` — Staff
  - `none` — No access (service accounts matching `^(svc-|administrator$|guest$|krbtgt$)|_ldap$` always resolve to `none`)
- **Superadmins:** Configured via `roles.superadmins` in `settings.json` or `User.local_superadmin` on built-in administrator accounts.
- **Junior admins:** Listed in `roles.junior_admins`. Capped by `JUNIOR_CAPS` (`feature:permissions: read`) so they can inspect permissions without modifying them or promoting themselves.
- **Organisational scopes:** `division` and `department` from synced directory records are used by HR, workflow approvals, and layout resolution.

### Permission Levels & Areas
- **Levels:** `none < read < modify < full`.
  - On consoles (`backend/app/consoles.py`), `read` allows `GET` only (`read`-only routes that expose secrets are further blocked by `READ_ONLY_DENY`), `modify` allows non-destructive `POST` actions, and `full` allows all routes including destructive operations matching `DESTRUCTIVE` (`delete`, `remove`, `wipe`, `kill`, `power`, `logout`, `disconnect`, `reset`, `disable`, `unlink`, `deauth`, `hangup`, `uninstall`, `purge`, `revoke`, `lock`, `unenroll`, `reboot`, `shutdown`).
- **Area types:**
  - `tab:*` — Workspace tabs (`home`, `for-you`, `tickets`, `vault`, `howto`, `remote-desktops`, `files`, `help`, `control-center`, `taskmgr`, `identity`, `devices`, `servers`, `network`, `storage`, `apps`, `monitoring`).
  - `console:*` — Admin consoles (`ad`, `mdm`, `android`, `amapi`, `vpn`, `apps`, `servers`, `assets`, `fog`, `terminal`, `truenas`, `downloads`, `cloudflare`, `firewall`, `certs`, `print`, `paperless`, `wifi`, `ipam`, `jobs`, `ai`, `lanwatch`, `kasm`, `hosts`, `posture`, `authentik`, `automation`, `netscan`, `vault`, `pbx`, `cctv`, `power`).
  - `feature:*` — Fine-grained feature flags: `cctv`, `erp_web`, `downloads_page`, `alerts`, `estate`, `speedtest`, `layout_edit`, `permissions`, `billing`, `asset_confirm`, `visitors`, `leave_admin`, `announce`, `links_edit`, `offboard`, `workflows_admin`, `fleet_admin`, `stores_admin`, `training_admin`, `travel_admin`.
- **Hard limits:**
  - **Module gating:** If a module is switched off in `settings.json` (or has a `preview` status in `catalog/modules.json`, or uses a `link`-only provider for a `console:*` area), every area owned by that module evaluates to `none` — **for superadmins too**.
  - **Superadmin-only areas:** `SUPERADMIN_ONLY` (`console:power`, `console:automation`, `console:certs`) cannot be granted to non-superadmins by any rule.
  - **Owner read-only defaults:** `OWNER_READ` (`feature:billing`, `feature:asset_confirm`) defaults to `read` for `viewer` and `none` for others unless explicitly granted by rule.

### Precedence (`authz.explain`)
1. Module switched off → `none`
2. Superadmin → `full`
3. `SUPERADMIN_ONLY` area → `none`
4. Per-user rule → rule level
5. Group / department / division rules → highest matching level
6. Role rule → rule level
7. Built-in role default (`_default()`)

---

## 2. Sessions, Passwords & CSRF (`backend/app/auth.py`, `consoles.py`)

- **Server-side sessions:** Stored in PostgreSQL (`sessions` table), so service restarts and upgrades do not sign users out. The browser cookie `nexus_sid` holds a 32-byte random token (`secrets.token_urlsafe(32)`); PostgreSQL stores only its SHA-256 digest.
- **Cookie attributes:** `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`.
- **Session timeouts:** Idle timeout defaults to **8 hours** (`SESSION_IDLE`), and absolute maximum lifetime defaults to **7 days** (`SESSION_MAX`), configurable in `/etc/nexus-grid/nexus.env`. Disabled user accounts are invalidated immediately on the next request.
- **CSRF protection:** Each session carries a 24-byte random CSRF token (`Session.csrf`) returned by `/api/me`. Every state-changing request (`POST`, `PUT`, `PATCH`, `DELETE`) reaching `auth.current()` must supply a matching `X-CSRF-Token` header verified with `secrets.compare_digest`. Legacy `/auth/logout-get` rejects requests where `Sec-Fetch-Site` is `cross-site`.
- **Built-in password hashing:** Passwords for local accounts use `scrypt` (`n=2^15`, `r=8`, `p=1`, 16-byte random salt, 32-byte output) and constant-time verification (`secrets.compare_digest`), rejecting empty passwords or inputs over 512 characters.
- **Login rate limiting:** `/auth/password` and `/api/console/unlock` enforce in-memory sliding-window limits of **5 failed attempts per 15 minutes per username** and **20 per 15 minutes per client IP** (in addition to nginx rate limiting).
- **Console password unlock (`backend/app/consoles.py`):** Opening admin consoles requires an explicit directory password unlock:
  - The password is encrypted with **AES-256-GCM**: PostgreSQL stores the nonce + ciphertext (`sessions.unlock_blob`), while the 256-bit key is stored only in a path-scoped cookie (`nexus_ck`, `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/app/api/console`). Neither a database dump nor the cookie alone can recover the password.
  - Console unlock expires after **30 minutes** of inactivity (`UNLOCK_IDLE`) or **4 hours** maximum (`UNLOCK_MAX`), and can be locked manually via `/api/console/lock`.
- **Android app sign-in handoff (`backend/app/appauth.py`):** The Android app authenticates via Chrome Custom Tabs and receives a minted app session over `nexusworkspace://signin` encrypted with an ephemeral P-256 ECDH key, HKDF-SHA256, and AES-256-GCM bound to the app's state parameter.

---

## 3. Single Sign-On & Directory Options (`backend/app/auth.py`, `ad.py`, `catalog/catalog.py`)

| Option | Protocol & Details |
|---|---|
| **Built-in accounts** | Always available as local accounts (`scrypt` password hashes in PostgreSQL); can act as administrator fallback. |
| **OpenID Connect (OIDC)** | Authorization Code flow with **PKCE (`S256`)**, `nonce` validation, signed `state` bound to an `HttpOnly`/`Secure`/`SameSite=Lax` cookie (`nexus_oidc_bind`, 600 s max age), and JWKS signature + `iss`/`aud` verification via `authlib`. Supports **authentik** (full integration + admin console), **Keycloak**, **Authelia**, **ZITADEL**, **Microsoft Entra ID**, and **Google Workspace**. Optional `OIDC_INTERNAL` routes server-to-server token/discovery calls directly over the LAN. |
| **Active Directory / LDAP** | Optional read-only `ldap3` sync over **LDAPS** (with optional custom CA certificate `LDAP_CA`), resolving nested group memberships, divisions, and departments. Directory password login (`pwlogin` switch) can be disabled by managers once SSO is active. |

Redirect targets after sign-in are validated by `_safe_next()` to permit only local paths (blocking `//`, `\`, and control characters).

---

## 4. Audit Log (`backend/app/models.py`, `api.py`, `consoles.py`)

Security-relevant and administrative events are recorded in the PostgreSQL `audit` table (`at`, `actor`, `action`, `target`, `detail` JSON, `ip` from `X-Real-IP`):
- Authentication events (`signin`, `signin.failed`, `signin.refused`, `console.unlock`, `console.unlock_failed`, `console.lock`).
- Access control & configuration (`rule.set`, `rule.delete`, `access-groups.rules`, `layout.save`, `layout.delete`, `session.revoke`, `switch.pwlogin`, `sites.save`).
- Console mutations: every `POST` to `/api/console/{area}/{route}` is audited before forwarding to the engine, with fields whose names contain `pass`, `secret`, `token`, `_tmp`, or `contents` stripped from `detail`.
- Workplace and HR actions: profile/bank/payslip actions (`hr.bank_change` masks IBANs to the last 4 digits), attendance corrections, workflows, fleet, travel, stock movements, meetings, shift handovers, visitors, announcements, policies, offboarding, and file downloads (`mypc.get`, `erp/downloads`).

Managers and read-only owners can inspect the latest entries via `/api/admin/audit` (up to 1000 rows), `/manage/system`, and `/compliance`.

---

## 5. File Upload & Download Protections

Verified in `backend/app/workflows.py`, `hr.py`, `photos.py`, `registers.py`, `training.py`, `consoles.py`, `mypc.py`, and `erp.py`:

- **Pre-decode size checks (`workflows.py:decode_upload`):** Base64 payload string length is checked against `max_bytes * 4 // 3 + 8` *before* decoding, and decoded byte length is checked again (`12 MB` max for workflow attachments, expiry register files, and training certificates; `8 MB` max for payslips).
- **Filename sanitisation:** Uploaded filenames are stripped to safe characters (`re.sub(r"[^\w.() -]", "_", ...)`). Download headers build a header-safe ASCII filename plus an RFC 5987 UTF-8 `filename*` value (`workflows.py:file_headers`), removing CR/LF characters.
- **Content verification & re-encoding:**
  - **Payslips (`hr.py`):** Batch uploads are capped at 500 files, 8 MB each, and checked for `%PDF` magic bytes.
  - **Profile photos (`photos.py`):** Uploads are capped at 12 MB, protected against decompression bombs (`Image.MAX_IMAGE_PIXELS = 60_000_000`), validated for finite geometry numbers, and re-rendered server-side by Pillow into a 512×512 JPEG (`image/jpeg`). AD `thumbnailPhoto` imports sniff JPEG/PNG/WebP magic bytes and cap size at 200 KB.
- **Download isolation headers:** User-uploaded files, Paperless pass-through files, and MyPC drops are served with:
  - `X-Content-Type-Options: nosniff`
  - `Cache-Control: private, no-store`
  - `Content-Disposition: attachment` by default (`inline` only for PDF and JPEG/PNG/WebP/GIF images)
  - Strict download `Content-Security-Policy` (`sandbox; default-src 'none'; ...` for non-PDFs, `frame-ancestors 'self'` for PDFs) and `Cross-Origin-Resource-Policy: same-origin` (in `file_headers`).
- **Path & query guards:**
  - `consoles.py` rejects `?` and `#` in console routes and `..` path segments.
  - `mypc.py` (superadmin-only) rejects `..` segments, stores temporary chunks in `0700` dirs / `0600` files up to 95 MB, and binds 600-second one-time download tokens to the requesting user.
  - `api.py:/gate` normalises `X-Original-URI` and blocks `..` segments.
- **CSV formula protection:** Workflow CSV exports (`workflows.py`) prefix values starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'`.

---

## 6. nginx & Systemd Hardening (`packaging/`)

### nginx Configuration (`packaging/nginx/nexus-grid.conf.tpl`, `sec-headers.conf`, `proxy-headers.conf`)
- **TLS & transport:** HTTP (port 80) redirects permanently (`301`) to HTTPS (port 443); TLS 1.2 and 1.3 only, modern AEAD cipher suites, `ssl_session_tickets off`, `server_tokens off`.
- **Security headers (`sec-headers.conf`, included at server level and repeated inside every location that sets `add_header`):**
  - `Strict-Transport-Security "max-age=31536000"`
  - `X-Content-Type-Options nosniff`
  - `Referrer-Policy same-origin`
  - `X-Frame-Options SAMEORIGIN`
  - `Permissions-Policy "camera=(), microphone=(), geolocation=(self), payment=()"`
  - `Cross-Origin-Opener-Policy same-origin-allow-popups`
  - `X-Permitted-Cross-Domain-Policies none`
- **Content Security Policy:** Main app sets `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'self'`, and `report-uri /app/api/csp-report`. `/app/icons/` uses a sandboxed `default-src 'none'` CSP, and `/app/gw.html` locks `connect-src 'none'` and `form-action 'none'`.
- **Proxy header scrubbing (`proxy-headers.conf`):** Clears `X-Dash-User`, `X-Dash-Role`, `X-Nexus-User`, and `X-Nexus-IP` on incoming client requests before forwarding to `127.0.0.1:8200`, and sets `X-Real-IP` / `X-Forwarded-For` from `$remote_addr`.
- **Rate limits:**
  - `nx_auth` (`10r/m`, `burst=5 nodelay`) on `/app/auth/(login|password|callback)` and `/app/api/console/unlock`.
  - `nx_public` (`30r/m`, `burst=10 nodelay`) on `/portal/join/` (with `client_max_body_size 8m`).

### Systemd & Secrets Isolation
- `nexus-app` (`127.0.0.1:8200`) and `nexus-engine` (`127.0.0.1:8201`) bind to loopback only and run as the unprivileged `nexus` user with `NoNewPrivileges=yes`, `ProtectSystem=strict`, `ProtectHome=yes`, `PrivateTmp=yes`, `PrivateDevices=yes`, `CapabilityBoundingSet=`, `RestrictNamespaces=yes`, `SystemCallArchitectures=native`, and `UMask=0027`.
- Secrets in `/etc/nexus-grid/nexus.env` and `/etc/nexus-grid/credentials/<module>.env` are created atomically with `0640` permissions (`root:nexus`).

---

## 7. Release Gate (`tools/check-clean.py`, `packaging/build-deb.sh`)

Before packaging a release `.deb`, `packaging/build-deb.sh` runs `tools/check-clean.py` **twice**:
1. Against the full repository source tree (filenames and text file contents).
2. Against the compiled `frontend/dist` bundle (`what actually ships`).

`tools/check-clean.py` loads `patterns.txt` (regular expressions) and `people.txt` (case-insensitive whole-word literals) from the folder pointed to by `NEXUS_DENYLIST` and refuses the build if any match is found. **The deny-list itself is private and is not stored in this repository.** Builds run without `NEXUS_DENYLIST` are marked `~dev`.

---

## 8. External Network Calls

The workspace runs on-premises and installs offline from bundled Debian dependencies and Python wheels. Aside from the third-party apps you explicitly configure (such as your OIDC provider, LDAPS directory, Cloudflare API, or mail/push services), the codebase makes or offers the following external calls:

| Feature | Destination | Where it runs | Notes |
|---|---|---|---|
| **Live flight map & tracking** (`travel.py`) | `https://api.adsb.lol/v2/` | Server-side only | Free community ADS-B data (ODbL, no key). Cached (30 s nearby, 45 s callsign) and rate-limited to at most 1 upstream call/s. Browsers never contact `adsb.lol`. |
| **Sites weather** (`live.py`, `OverviewDrawer.tsx`) | `https://api.open-meteo.com/v1/forecast` | Server-side (`live.py`) and browser (`OverviewDrawer.tsx`) | Only when sites have coordinates configured; server-side responses are cached for 900 s per rounded coordinate. |
| **Internet speed test** (`HomeWidgets.tsx`) | `https://speed.cloudflare.com/` | Browser (on demand) | Runs only when an authorised user clicks the WAN speed test. |
| **Office music** (`MusicPlayer.tsx`) | `youtube.com`, `i.ytimg.com`, `accounts.google.com`, `googleapis.com` | Browser (optional module) | Loaded only when the Office music player is opened/used. |
| **Travel deep links & outbound links** | Comparison sites, airlines, Flightradar24, FlightAware, OpenStreetMap, external docs | Browser (on click) | Passive hyperlinks opened only when a user clicks them. |

---

## 9. Reporting a Vulnerability

If you discover a security vulnerability in NEXUS-GRID WORKSPACE, please report it **privately** to the repository owner via GitHub (for example, through GitHub Security Advisories / private vulnerability reporting or direct contact with the repository owner) rather than opening a public issue.

Include a clear description of the issue, steps to reproduce, affected version (`VERSION`), and any relevant configuration details.

## Personal data at rest (0.11.0)

HR contact and bank fields, payslips, document numbers and files, request attachments, phone bills and HR form drafts
are stored encrypted (AES-256-GCM, `backend/app/crypt.py`, values start with `enc1:`; files with `GENC1`). The 32-byte
master key is `/etc/nexus-grid/credentials/nexus-data.key` (base64, `root:nexus 0640`), created by the package on first
install and never replaced. Keep an offline copy: without it, encrypted fields and files cannot be read after a
rebuild. Chat sign-in tokens (`im_sessions`) and scheduled chat messages use the same key.
