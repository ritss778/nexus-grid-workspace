# TrueNAS helpers (NEXUS-GRID WORKSPACE)

Property of NEXUS-GRIDS · Author Ritesh Vyas.

These scripts run on the NAS as root **cron jobs** (TrueNAS › System › Advanced › Cron Jobs). They log to syslog. Point TrueNAS
syslog at the workspace's log server, and the dashboard alerts and the TrueNAS › Antivirus page pick them up.

| Script | Schedule | What it does | Log tag |
|---|---|---|---|
| `av-scan.sh hourly` | every hour (e.g. :20) | scans files that **arrived** in the last 70 min (ctime: roaming profiles keep old modification times) | `clamav-scan`, `clamav-alert`, `clamav-status` |
| `av-scan.sh full` | nightly | scans every file | same |
| `disk-maint.sh` | Sundays 06:00 | 1st Sunday: SMART extended test · 3rd Sunday: ZFS scrub · other Sundays: SMART short test | `disk-maint` (`STARTED …`) |
| `disk-report.sh` | daily 05:30 | last self-test, bad-sector counters and last scrub result | `disk-maint` (`RESULT` / `FAILED`) |

Setup:
1. Install the **ClamAV** app from the TrueNAS community catalogue. Give it no published ports and set `disable_milterd`.
   - Mount the folders to scan read-write at `/scandir` (first folder) and `/scan/<Name>` (more folders).
   - Mount a root-only quarantine dataset at `/quarantine`.
2. Copy the scripts to a root-only folder on the pool that **is not mounted into the container**, for example `/mnt/<pool>/.nexus-tools/`.
   Then edit the settings at the top of each script.
3. Create the cron jobs (user root) as in the table, with `/bin/sh /mnt/<pool>/.nexus-tools/<script> …`.
   - TrueNAS limits cron commands to 1024 characters and treats `%` specially; that's why the scripts are files.
4. If you use `disk-maint.sh`, turn off TrueNAS' own scrub task so the scrub doesn't run twice.

ZFS has no defragmentation. Regular scrubs and SMART tests are the ZFS equivalent of disk maintenance.
