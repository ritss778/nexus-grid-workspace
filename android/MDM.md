# NEXUS-GRID MDM — state and plan (updated 18 Dec 2026, app 2.29.0)

## Two ways a device is managed

| | **Google-enrolled (recommended for company devices)** | **NEXUS-GRID launcher / Headwind** (today's phones) |
|---|---|---|
| How it is enrolled | Factory reset → tap the welcome screen 6 times → scan the QR code from *Android (Google) → Enrolment* | Install the NEXUS-GRID app, sign in (or Headwind QR) |
| Who owns the device | Google's Android Device Policy (device owner, automatic) | NEXUS-GRID app (device owner only if provisioned so) |
| Install apps | **From Google Play, no APKs, no Google accounts** | APK links only (Required apps) |
| Location history | NEXUS-GRID app on the device (below) | NEXUS-GRID app / Headwind + Traccar |

The Google link is done: enterprise **NEXUS-GRID Arbitrage** (`enterprises/LC01hxx16y`). On 18 Dec it had **0 devices and 0 policies** — nothing has been enrolled through Google yet.

## Installing apps from Google Play (no APKs, no Google accounts)
- **No Google accounts or Gmail addresses are needed** — not for staff, not on the devices. A Google-enrolled device gets an anonymous *managed Google Play* account automatically. Your Microsoft e-mail domain is irrelevant to this.
- Google delivers the correct build for each device (CPU type, Android version, screen) — this is what fixes the "wrong APK / crashes" problem.
- Three ways to add an app to a policy:
  1. Dashboard → **Android (Google) → Policies → Add app from Play Store**: paste a Play Store link (or `com.whatsapp`). The app's name, publisher and permissions are checked with Google first.
  2. **Phone**: in the Play Store app tap *Share* → **Add to company devices** (NEXUS-GRID). Only people with full access to the Android (Google) console see this option.
  3. **Policies → Google Play store (browse, private apps)** (superadmin): Google's own managed Play window — search and pick apps, and **Private apps** to upload your own APK (e.g. the NEXUS-GRID app) once; Google then hosts it for your company only. Free; no developer account.
- Install rules: *Always installed* (cannot be removed), *Available in the Play Store*, *Installed once*. Permissions: *Grant all* (default) or *Ask the user*.
- **NEXUS-GRID app on Google-enrolled devices**: policy setting *NEXUS-GRID app on these devices* → *home screen* or *kiosk*. NEXUS-GRID then gets every permission and the delegated powers it uses (hide/block apps, grant permissions). Needs the NEXUS-GRID app uploaded once as a private app (option 3).

## Our own MDM (app 2.29.0) — no Traccar, no MQTT, no extra ports
Everything runs on the NEXUS-GRID server over normal HTTPS (and one WebSocket), so it works through Cloudflare (proxy or Tunnel) with **no port forwarding**. Headwind needed MQTT on port 31000 and Traccar on 5055; NEXUS-GRID needs neither.

**One-scan enrolment (for the site technician):** Manage → Android Launcher & Kiosk → **Enrolment QR** → create a QR (name, optional Wi-Fi, kiosk / location / hide Android panel / remote control). On the phone: factory reset → tap the first welcome screen 6 times → scan. Android downloads NEXUS-GRID from our server, makes it the **device owner**, and NEXUS-GRID registers itself (`POST /api/launcher/v2/provision`), grants itself every permission, becomes the home screen, turns location on and starts its services. No typing, no sign-in, no Google account.
- Two things Android never lets an app switch on by itself, even as device owner: **notification access** and the **remote-support (accessibility) service**. Both are one switch each in NEXUS-GRID's control centre (pull down in NEXUS-GRID → Notifications card).

**Location (our own engine, `backend/app/launcher_track.py`):** the phone records positions (moving: every 10 s – 5 min and every 25 m; still: every 5 min – 1 h), keeps them offline, uploads in batches. The server stores 180 days, cleans the route (bad fixes, jumps, standing-still jitter), finds **stops** (60 m for 5 min+) and **trips** (300 m+), and checks **geofences**. Pages: Manage → **Map & geofences** (web `/manage/launcher-map`, also native): Live, History & routes (playback, stops, trips, geofence events), Geofences (click the map / "add at my position"), Alerts.
- Geofence alerts: entering or leaving a place sends a dashboard notification (and phone push) to the chosen people. Edge hysteresis stops flapping.
- Traccar is no longer used for NEXUS-GRID phones (the forwarder and its credential were removed). Headwind phones still use Traccar until they are re-enrolled with the NEXUS-GRID QR.

**Live link + remote screen (`backend/app/launcher_link.py`):** each enrolled phone keeps one WebSocket open (`/api/launcher/v2/link`, device token). From a device card: **View screen** / **View & control**, **Ring**, **Locate now**, **Lock**, **Refresh policy**, **Message**, (superadmin: restart).
- Screen share: Android shows its own "start sharing" prompt **every time**; nothing is captured until the person taps Start; a notification "<admin> is viewing your screen — Stop" shows the whole time. Taps/typing only when IT switched *remote control* on for the device **and** the person switched on NEXUS-GRID remote support. Every session and command is in the audit log.

**Android's status bar / notification panel / quick settings off:** device setting *Hide Android's status bar & quick settings* (managed phones). NEXUS-GRID's own control centre replaces them: brightness, Wi-Fi, Bluetooth, torch, rotation, volume, and now the **phone's notifications** (tap to open, × to dismiss, Clear all). Notifications stay on the phone; they are not sent to the server.

**Cloudflare:** a reset phone has nobody signed in, so two device-only paths need a Cloudflare Access *bypass* (they are protected by our own device/enrolment tokens): `home.example.com/app/api/launcher/v2` and `/app/api/launcher/apk`. Without it QR enrolment cannot download the app, and existing phones lose background sync ~24 h after sign-in. The admin screen viewer (`/app/api/launcher/screen/…`) stays behind Access.

## Exit PIN set from the dashboard — already built
Manage → Android Launcher & Kiosk → per device or default **Exit PIN**. The phone only ever receives a salted PBKDF2 hash.

## Permissions
36 permissions declared (2.27.2); on Google-enrolled devices *Grant all* grants them at install with no prompt; on NEXUS-GRID device-owner phones NEXUS-GRID grants location + notifications to itself. **Camera and microphone are not declared** (see boundary).

## Still to do
1. Remote file browser (visible, logged) — not built.
2. Test QR enrolment and screen share on a real factory-reset phone (no emulator here).

## Boundary
Remote screen/file support is built as something the device shows. Silent camera/microphone recording of staff is the legal line in most countries even on company hardware: it needs a visible indicator, a written policy staff are told about, and sign-off before it is built.

## Host changes outside the repos (18 Dec 2026)
- (removed 18 Dec) the Traccar credential drop-in — NEXUS-GRID no longer talks to Traccar.
- nginx: WebSocket location for `/app/api/launcher/(v2/link|screen/…)` (1 h timeouts).
- `/etc/nginx/snippets/nexus-app.conf` — `location = /app/mdm-play.html` with its own CSP; the inline script is pinned by **sha256 hash: rebuild → recompute and update the hash** whenever mdm-play.html changes.
- Backups: scratchpad copies of amapi_admin.py and nexus-app.conf from before the change.

## Build / release
`ANDROID_HOME=/opt/android-sdk /opt/gradle-9.9.3/bin/gradle :app:lintStandardRelease :app:assembleStandardRelease :app:assembleHmdmRelease --no-daemon` → apksigner verify both → copy to `/opt/nexus-grid/deploy/nexus-workspace-v2.apk` and `nexus-workspace-hmdm.apk`. Never change the signing key. No door code in the app.
