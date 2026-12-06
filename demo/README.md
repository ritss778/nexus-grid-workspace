# NEXUS-GRID WORKSPACE — demo

Showcase the workspace to clients **without a server, without internet and without any real data**.
Everything in the demo belongs to a fictional company, **Aurora Trading Group**.

NEXUS-GRID WORKSPACE · Property of NEXUS-GRIDS · Author: Ritesh Vyas

## Android demo app

**`NEXUS-GRID-Workspace-Demo.apk`** — every screen of the app and of the web dashboard, with fictional data built in.

1. Copy the APK to the phone or tablet (or download it from GitHub on the device).
2. Open it. Android asks to allow installing apps from this source — allow it once.
3. Open **NEXUS-GRID Demo**. You are signed in as *Alex Demo* (IT manager) straight away.

It installs next to the normal NEXUS-GRID app (its own name and package), works in airplane mode, and changes
you make are accepted but not kept (each screen shows "Demo mode — changes are not saved"). Dates move along
with the calendar, so "today", "upcoming" and "this week" always look current.

Check the download: `sha256sum -c NEXUS-GRID-Workspace-Demo.apk.sha256`

## Web demo (laptop / big screen)

```bash
cd frontend && npm ci && npm run build && cd ..
python3 demo/build/serve.py            # then open http://localhost:8800/
```

## Live demo server (over the network)

On a server where the `.deb` is installed and set up (ideally one used only for demos):

```bash
sudo /opt/nexus-grid/venv/bin/python demo/build/seed_live.py
```

It fills every built-in feature with the same fictional company and prints the sign-in for the `demo` user.

## What's inside

| Area | Demo content |
|---|---|
| Home, Today, Inbox | greeting, schedule, announcements, approvals waiting |
| People | ~200 fictional employees across departments |
| Tickets & tasks | open tickets with conversations, tasks |
| Calendar, rooms, leave, visitors | events, bookings, leave requests, visitors in the building |
| Announcements, polls, kudos, policies, links, notes | filled with sample posts |
| Devices, infrastructure, alerts | servers, PCs, phones, storage, live numbers, alerts |
| CCTV | four demo camera scenes |
| 31 consoles | AD, Windows / Android MDM, assets, servers, storage, firewall, Wi-Fi, VPN, certificates … with sample data |

## How the data was made

`demo/build/synth.py` builds `demo/data/api.json` from the *shape* of real API answers: every value is regenerated
(people, names, addresses, devices and all text are fictional; numbers are changed), and the build stops if any
recorded value survives or anything on the private deny-list appears. Workplace features come from a demo server
filled by `seed_live.py`; console data is generated from the console definitions. Camera scenes: `cameras.py`.

To rebuild the APK: `demo/build/build-apk.sh` (needs Node.js, the Android SDK and Gradle).
