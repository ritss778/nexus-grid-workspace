# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Notification center engine for the your organisation master dashboard (admins only, read-only).

Evaluates the rules below against Prometheus (metrics) and Loki (logs) every ~30 s and returns the active
problems, grouped by category and severity, with 'since' timestamps and a recently-resolved list.
Rules are plain data: add or tune one, then `systemctl restart dash-portal`.
"""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import json, re, threading, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

_EXCL = "|".join(__import__("re").escape(n) for n in (_NS.data.get("alert_exclude_vms") or [])) or "^$"   # VMs left out of CPU/memory alerts
PROM = _NS.url("monitoring", "PROM_URL", "http://127.0.0.1:9090") + "/api/v1/query"
LOKI = _NS.url("logs", "LOKI_URL", "http://127.0.0.1:3100") + "/loki/api/v1/"
G = _NS.url("dashboards")                     # Grafana, when connected
PVE = (f"https://{_NS.get('hypervisor', 'PVE_HOST')}:8006/" if _NS.get("hypervisor", "PVE_HOST") else "")
CATS = {"vm": "VMs & Containers", "windows": "Windows & ERP", "network": "Network", "directory": "Directory",
        "apps": "Apps & Services", "backup": "Backups & Storage", "security": "Security", "logs": "Logs", "monitoring": "Monitoring"}

C, W, I = "critical", "warning", "info"

# Prometheus rules: (id, category, severity, PromQL that returns ONLY problem series, title, detail, link, unit)
# {label} placeholders come from the series labels; {v} is the value.
P = [
    # ---------------- VMs & containers (Proxmox)
    ("vm-down", "vm", C, 'pve_up == 0 and on(vmid) max_over_time(pve_up[24h]) == 1', "{name} stopped / not responding",
     "{type} {vmid} was running in the last 24 h and is now down.", PVE, ""),
    ("vm-stopped", "vm", I, 'pve_up == 0 unless on(vmid) max_over_time(pve_up[24h]) == 1', "{name} is powered off",
     "{type} {vmid} has been stopped for over 24 h (ignore if intentional).", PVE, ""),
    ("vm-mem-crit", "vm", C, '100 * pve_memory_usage_bytes{name!~"' + _EXCL + '"} / pve_memory_size_bytes > 90 and on(vmid) pve_up == 1', "{name} RAM at {v}%",
     "Memory almost exhausted on {type} {vmid}. Expect slowness or crashes.", PVE, "%"),
    ("vm-mem-warn", "vm", W, '100 * pve_memory_usage_bytes{name!~"' + _EXCL + '"} / pve_memory_size_bytes > 80 <= 90 and on(vmid) pve_up == 1', "{name} RAM at {v}%",
     "High memory use on {type} {vmid}.", PVE, "%"),
    ("vm-cpu-crit", "vm", C, '100 * avg_over_time(pve_cpu_usage_ratio{name!~"' + _EXCL + '"}[10m]) > 90 and on(vmid) pve_up == 1', "{name} CPU at {v}% (10 min)",
     "Sustained CPU saturation on {type} {vmid}.", PVE, "%"),
    ("vm-cpu-warn", "vm", W, '100 * avg_over_time(pve_cpu_usage_ratio{name!~"' + _EXCL + '"}[10m]) > 75 <= 90 and on(vmid) pve_up == 1', "{name} CPU at {v}% (10 min)",
     "High sustained CPU on {type} {vmid}.", PVE, "%"),
    ("ct-disk-crit", "vm", C, '100 * pve_disk_usage_bytes{type="lxc"} / pve_disk_size_bytes{type="lxc"} > 90', "{name} disk {v}% full",
     "Container root disk nearly full.", PVE, "%"),
    ("ct-disk-warn", "vm", W, '100 * pve_disk_usage_bytes{type="lxc"} / pve_disk_size_bytes{type="lxc"} > 80 <= 90', "{name} disk {v}% full",
     "Container root disk filling up.", PVE, "%"),
    ("ct-agent-down", "vm", C, 'up{job="node_ct"} == 0', "Container {instance} not responding",
     "Its monitoring agent stopped answering — the container may be hung or down.", PVE, ""),
    ("node-cpu", "vm", W, '100 * avg_over_time(pve_node_cpu_usage_ratio[10m]) > 85', "Proxmox host CPU at {v}%", "Sustained host CPU load on {node}.", PVE, "%"),
    ("node-mem", "vm", C, '100 * pve_node_memory_usage_bytes / pve_node_memory_size_bytes > 92', "Proxmox host RAM at {v}%", "Host {node} is close to swapping/OOM.", PVE, "%"),
    ("node-mem-w", "vm", W, '100 * pve_node_memory_usage_bytes / pve_node_memory_size_bytes > 85 <= 92', "Proxmox host RAM at {v}%", "Host {node} memory high.", PVE, "%"),
    ("node-iowait", "vm", W, '100 * avg_over_time(pve_node_iowait_ratio[10m]) > 15', "Proxmox disk I/O wait {v}%", "Storage is slowing guests down on {node}.", PVE, "%"),
    ("node-root", "vm", W, '100 * pve_node_rootfs_used_bytes / pve_node_rootfs_size_bytes > 85', "Proxmox root disk {v}% full", "Host {node} system disk.", PVE, "%"),
    ("node-swap", "vm", W, '100 * pve_node_swap_used_bytes / pve_node_swap_size_bytes > 50', "Proxmox swap {v}% used", "Host {node} is swapping.", PVE, "%"),
    ("fs-crit", "vm", C, '100 * (1 - node_filesystem_avail_bytes{fstype!~"tmpfs|overlay|squashfs|ramfs"} / node_filesystem_size_bytes) > 90', "Disk {mountpoint} on {instance} {v}% full",
     "Filesystem almost full.", f"{G}/d/services", "%"),
    # ---------------- Windows & ERP
    ("win-down", "windows", C, 'up{job="windows"} == 0', "ERP server {host} not responding", "The Windows monitoring agent is unreachable — server down, hung or network issue.",
     f"{G}/d/windows-erp", ""),
    ("win-mem-crit", "windows", C, '100 * (1 - windows_memory_available_bytes / windows_memory_physical_total_bytes) > 92', "{host} RAM at {v}%",
     "Windows is almost out of memory — SQL Server/Tally may slow down or fail.", f"{G}/d/windows-erp", "%"),
    ("win-mem-warn", "windows", W, '100 * (1 - windows_memory_available_bytes / windows_memory_physical_total_bytes) > 85 <= 92', "{host} RAM at {v}%",
     "High memory use (SQL Server usually takes what it can; check if users report slowness).", f"{G}/d/windows-erp", "%"),
    ("win-cpu", "windows", C, '100 * (1 - avg by (host) (rate(windows_cpu_time_seconds_total{mode="idle"}[10m]))) > 90', "{host} CPU at {v}% (10 min)",
     "Sustained CPU saturation.", f"{G}/d/windows-erp", "%"),
    ("win-cpu-w", "windows", W, '100 * (1 - avg by (host) (rate(windows_cpu_time_seconds_total{mode="idle"}[10m]))) > 75 <= 90', "{host} CPU at {v}% (10 min)",
     "High sustained CPU.", f"{G}/d/windows-erp", "%"),
    ("win-disk-crit", "windows", C, '100 * windows_logical_disk_free_bytes{volume=~"[A-Z]:"} / windows_logical_disk_size_bytes < 10', "{host} drive {volume} only {v}% free",
     "Drive almost full — databases and backups will fail.", f"{G}/d/windows-erp", "%"),
    ("win-disk-warn", "windows", W, '100 * windows_logical_disk_free_bytes{volume=~"[A-Z]:"} / windows_logical_disk_size_bytes < 20 >= 10', "{host} drive {volume} {v}% free",
     "Drive filling up.", f"{G}/d/windows-erp", "%"),
    ("sql-down", "windows", C, 'windows_service_state{service="MSSQLSERVER",state="running"} == 0', "SQL Server stopped on {host}", "MSSQLSERVER is not running — ERP is down.",
     f"{G}/d/windows-erp", ""),
    ("sqlagent-down", "windows", W, 'windows_service_state{service="SQLSERVERAGENT",state="running"} == 0', "SQL Agent stopped on {host}", "Scheduled SQL jobs (backups!) won't run.",
     f"{G}/d/windows-erp", ""),
    ("tally-down", "windows", C, 'windows_service_state{service=~"Tally Gateway.*",state="running"} == 0', "Tally Gateway stopped on {host}", "{service} is not running.", f"{G}/d/windows-erp", ""),
    ("defender-down", "windows", W, 'windows_service_state{service="WinDefend",state="running"} == 0', "Microsoft Defender not running on {host}", "Antivirus service is stopped.",
     f"{G}/d/windows-erp", ""),
    ("rdp-svc-down", "windows", C, 'windows_service_state{service="TermService",state="running"} == 0', "Remote Desktop service stopped on {host}", "Users can't connect by RDP.",
     f"{G}/d/windows-erp", ""),
    ("rdp-port-down", "windows", C, 'probe_success{service=~".*RDP"} == 0', "{service} not reachable", "TCP 3389 is not answering.", f"{G}/d/services", ""),
    ("win-uptime", "windows", I, '(time() - windows_system_boot_time_timestamp) / 86400 > 45', "{host} not restarted for {v} days", "Windows updates usually need a restart — plan one.",
     f"{G}/d/windows-erp", " d"),
    # ---------------- Network
    ("wan-down", "network", C, 'opnsense_wan_up == 0', "Internet (WAN) is down", "PPPoE link on OPNsense is down.", f"{G}/d/network", ""),
    ("opn-down", "network", C, 'up{job="opnsense"} == 0', "OPNsense metrics unavailable", "Firewall collector can't reach OPNsense.", _NS.url("firewall", "OPN_URL"), ""),
    ("opn-cpu", "network", W, '100 * (1 - rate(opnsense_cpu_ticks_total{mode="idle"}[10m]) / ignoring(mode) sum without(mode) (rate(opnsense_cpu_ticks_total[10m]))) > 80',
     "Firewall CPU at {v}%", "OPNsense is busy (attack, heavy traffic or IDS).", f"{G}/d/network", "%"),
    ("opn-temp", "network", W, 'opnsense_cpu_temperature_celsius > 80', "Firewall CPU temperature {v} °C", "Check cooling/fans of the OPNsense box.", f"{G}/d/network", " °C"),
    ("opn-mem", "network", W, '100 * (1 - opnsense_memory_available_bytes / opnsense_memory_size_bytes) > 90', "Firewall RAM at {v}%", "", f"{G}/d/network", "%"),
    ("ping-net", "network", C, 'probe_success{job="probe_icmp",kind="network"} == 0', "{device} not responding", "Network device ({instance}) stopped answering ping.", f"{G}/d/network", ""),
    ("ping-dev", "network", W, 'max_over_time(probe_success{job="probe_icmp",kind!="network"}[30m]) == 0', "{device} not responding", "{kind} at {instance} has not answered ping for 30 minutes.", f"{G}/d/network", ""),
    ("wan-loss", "network", W, 'min(100 * (1 - avg_over_time(probe_success{job="probe_wan",kind="internet",device!~"ISP.*"}[5m]))) > 5', "Internet packet loss {v}%",
     "The internet line is dropping packets — calls, RDP and cloud sync may stutter.", f"{G}/d/network", "%"),
    ("wan-down", "network", C, 'max(max_over_time(probe_success{job="probe_wan",kind="internet"}[3m])) == 0', "Internet is down",
     "None of 1.1.1.1, 8.8.8.8 or the ISP next hop answered for 3 minutes.", f"{G}/d/network", ""),
    ("wan-slow", "network", W, 'avg_over_time(probe_duration_seconds{job="probe_wan",device="Internet · Google 8.8.8.8"}[5m]) * 1000 > 150', "Internet slow ({v} ms to Google)",
     "Latency to the internet is high for 5 minutes.", f"{G}/d/network", " ms"),
    ("ping-slow", "network", W, 'avg_over_time(probe_duration_seconds{job="probe_icmp"}[10m]) * 1000 > 200 and probe_success == 1', "{device} slow ({v} ms ping)",
     "High latency on the LAN.", f"{G}/d/network", " ms"),
    ("site-down", "network", C, 'probe_success{job="probe_http"} == 0', "Public site {service} is down", "{instance} is not answering from the internet side.", f"{G}/d/services", ""),
    ("site-slow", "network", W, 'avg_over_time(probe_duration_seconds{job="probe_http"}[10m]) * 1000 > 3000', "{service} slow ({v} ms)", "Public site responding slowly.", f"{G}/d/services", " ms"),
    # certificates that renew themselves (public names behind Cloudflare / Caddy): warn late, they fix themselves
    ("cert-crit", "network", C, '(probe_ssl_earliest_cert_expiry{job="probe_http"} - time()) / 86400 < 7', "Certificate for {service} expires in {v} days", "It should have renewed by itself - check Caddy / Cloudflare.", f"{G}/d/services", " d"),
    ("cert-warn", "network", W, '(probe_ssl_earliest_cert_expiry{job="probe_http"} - time()) / 86400 < 14 >= 7', "Certificate for {service} expires in {v} days", "Automatic renewal is late.", f"{G}/d/services", " d"),
    # certificates nobody renews automatically (self-signed or from the internal CA): warn a month and a half ahead so there is time to plan
    ("cert-man-crit", "network", C, '(probe_ssl_earliest_cert_expiry{job=~"probe_internal|probe_tls"} - time()) / 86400 < 14', "Certificate for {service} expires in {v} days", "Replace it now (this one is not renewed automatically).", f"{G}/d/services", " d"),
    ("cert-man-warn", "network", W, '(probe_ssl_earliest_cert_expiry{job=~"probe_internal|probe_tls"} - time()) / 86400 < 45 >= 14', "Certificate for {service} expires in {v} days", "Plan the renewal - this certificate is not renewed automatically.", f"{G}/d/services", " d"),
    # ---------------- Directory
    ("ad-down", "directory", C, 'samba_ad_up == 0 or samba_ad_service_active == 0', "Samba AD DC service down", "Domain sign-ins, DNS and Group Policy are affected.", f"{G}/d/samba-ad", ""),
    ("ad-ports", "directory", C, 'samba_ad_ports_up < 6', "Only {v}/6 DC ports answering", "LDAP/LDAPS/Kerberos/DNS/SMB ports — something is down.", f"{G}/d/samba-ad", ""),
    ("ad-db", "directory", W, 'samba_ad_dbcheck_errors > 0', "AD database check found {v} errors", "Run samba-tool dbcheck on the DC.", f"{G}/d/samba-ad", ""),
    ("ad-skew", "directory", W, 'abs(samba_ad_time_offset_ms) > 1000', "DC clock off by {v} ms", "Kerberos fails above 5 minutes of skew — check NTP.", f"{G}/d/samba-ad", " ms"),
    ("ad-backup", "directory", W, 'samba_ad_backup_age_hours > 30', "AD backup is {v} h old", "Nightly samba-tool backup didn't run.", f"{G}/d/samba-ad", " h"),
    ("ad-cert-c", "directory", C, 'samba_ad_cert_days_left < 7', "DC LDAPS certificate expires in {v} days", "", f"{G}/d/samba-ad", " d"),
    ("ad-cert-w", "directory", W, 'samba_ad_cert_days_left < 30 >= 7', "DC LDAPS certificate expires in {v} days", "", f"{G}/d/samba-ad", " d"),
    ("ad-ldaps", "directory", C, 'probe_success{service="DC LDAPS"} == 0', "DC LDAPS not reachable", "Secure LDAP (636) is down — dashboard sign-in fails too.", f"{G}/d/samba-ad", ""),
    ("ad-locked", "directory", W, 'samba_ad_users{state="locked"} > 0', "{v} AD account(s) locked out", "Users locked after failed passwords — check Account Risk / AD Manager.", "/admin/ad", ""),
    ("ad-expiring", "directory", I, 'samba_ad_users{state="expiring_7d"} > 0', "{v} password(s) expire within 7 days", "", "/admin/ad", ""),
    ("ad-f2b", "directory", I, 'samba_ad_f2b_banned > 0', "{v} IP(s) banned by fail2ban on the DC", "", f"{G}/d/samba-ad", ""),
    # ---------------- Apps & services
    ("svc-down", "apps", C, 'probe_success{job="probe_internal"} == 0', "{service} is down", "{instance} not answering.", f"{G}/d/services", ""),
    ("smb-down", "apps", C, 'probe_success{service="NAS (SMB)"} == 0', "NAS file shares (SMB) down", "The NAS is not answering on port 445.", f"{G}/d/services", ""),
    ("svc-slow", "apps", W, 'avg_over_time(probe_duration_seconds{job="probe_internal"}[10m]) * 1000 > 2000', "{service} slow ({v} ms)", "", f"{G}/d/services", " ms"),
    ("app-collector", "apps", W, 'app_exporter_up == 0 or (time() - app_exporter_last_success_timestamp) > 900', "App statistics collector failing",
     "Numbers for Snipe-IT/MDM/Fleet/Headscale/MeshCentral may be stale.", f"{G}/d/apps", ""),
    ("fleet-pol", "apps", W, 'app_fleet_policies_failing > 0', "{v} Fleet policy failures", "Windows devices failing compliance checks.", "/admin/mdm#policies", ""),
    ("mdm-batt", "apps", I, 'app_mdm_low_battery > 0', "{v} tablet(s) on low battery", "Headwind MDM devices below the battery threshold.", "https://mdm.example.com/", ""),
    ("gps-off", "apps", I, 'app_gps_devices - app_gps_online > 5', "{v} GPS trackers offline", "Traccar devices not reporting.", "https://mdm.example.com/", ""),
    # ---------------- Backups & storage
    ("bk-failed", "backup", C, 'pve_backup_last_failed == 1', "Backup of {name} failed", "Last vzdump of VM/CT {vmid} failed.", f"{G}/d/proxmox", ""),
    ("bk-stale", "backup", W, '(time() - pve_backup_last_success_timestamp) / 3600 > 30 and on(vmid) pve_backup_scheduled == 1', "Backup of {name} is {v} h old",
     "Scheduled guest without a fresh backup.", f"{G}/d/proxmox", " h"),
    ("bk-none", "backup", W, 'count(pve_backup_scheduled == 0 and on(vmid) pve_up == 1) > 0', "{v} running VMs/containers have no backup job",
     "Only scheduled guests are backed up by Proxmox. Add them to a backup job.", f"{G}/d/proxmox", ""),
    ("st-crit", "backup", C, '100 * pve_storage_used_bytes / pve_storage_size_bytes > 90', "Storage {storage} {v}% full", "Proxmox storage pool almost full.", f"{G}/d/proxmox", "%"),
    ("st-warn", "backup", W, '100 * pve_storage_used_bytes / pve_storage_size_bytes > 80 <= 90', "Storage {storage} {v}% full", "Proxmox storage pool filling up.", f"{G}/d/proxmox", "%"),
    # ---------------- ERP SQL backups as they land on the NAS, TrueNAS, OneDrive (apps/extra_metrics.py)
    ("erp-bk-crit", "backup", C, 'app_erp_backup_age_seconds / 3600 > 14', "{site} SQL backup on the NAS is {v} h old",
     "No new backup file reached the NAS for over 14 h — check the SQL Agent job and the Sync_SQL_TrueNAS task on the server.", "/admin/truenas#cloud", " h"),
    ("erp-bk-stale", "backup", W, 'app_erp_backup_age_seconds / 3600 > 8 <= 14', "{site} SQL backup on the NAS is {v} h old",
     "The 6-hourly copy to the NAS seems late.", "/admin/truenas#cloud", " h"),
    ("erp-full-stale", "backup", W, 'app_erp_backup_full_age_seconds / 3600 > 30', "{site} last full SQL backup is {v} h old",
     "The nightly full backup didn't reach the NAS.", "/admin/truenas#cloud", " h"),
    ("nas-pool-bad", "backup", C, 'app_nas_pool_healthy == 0', "TrueNAS pool {pool} is not healthy", "A disk or vdev has a problem — open TrueNAS now.", "/admin/truenas", ""),
    ("nas-pool-full", "backup", W, 'app_nas_pool_used_pct > 80', "TrueNAS pool {pool} {v}% full", "Plan cleanup or more disks.", "/admin/truenas", "%"),
    ("nas-hot", "backup", W, 'app_nas_disk_temp_celsius > 50', "NAS disk {disk} at {v} °C", "Check airflow around the NAS.", "/admin/truenas", " °C"),
    ("nas-scrub", "backup", W, 'app_nas_scrub_errors > 0', "TrueNAS scrub found {v} errors on {pool}", "Data errors were found and (where possible) repaired.", "/admin/truenas", ""),
    ("nas-down", "backup", C, 'app_nas_up == 0', "TrueNAS API not answering", "The workspace can't reach TrueNAS.", "/admin/truenas", ""),
    ("od-failed", "backup", C, 'app_nas_cloudsync_failed == 1', "OneDrive sync failed: {task}", "The off-site copy didn't complete — open Cloud Sync for the error.", "/admin/truenas#cloud", ""),
    ("od-stale", "backup", W, 'app_nas_cloudsync_age_seconds / 3600 > 14', "OneDrive sync last finished {v} h ago: {task}", "Runs every 6 h; two runs were missed.", "/admin/truenas#cloud", " h"),
    ("od-unsynced", "backup", W, '(app_nas_cloudsync_unsynced_files > 0) and on(task) (app_nas_cloudsync_running == 0) and on(task) (app_nas_cloudsync_age_seconds > 25200)', "{v} backup file(s) still not on OneDrive after 7 h: {site}", "A 6-hourly sync was missed or skipped these files — check the Cloud Sync task log.", "/admin/truenas#cloud", ""),
    ("rdp-spray", "security", W, 'sum by (host) (windows:logons_failed:5m) > 40', "{v} failed Windows sign-ins in 5 min on {host}", "Probably internet RDP password spraying from new networks — add them to the OPNsense alias GA_RDP_ATTACKERS (ssh/opnsense-rdp-block.php) or move remote staff to the VPN.", f"{G}/d/samba-ad", ""),
    ("netscan-new", "network", I, 'app_netscan_new_24h > 0', "{v} new device(s) joined the office network in 24 h", "Open the IP scanner, check what they are and give them a name.", "/admin/netscan", ""),
    ("netscan-stale", "network", I, 'app_netscan_last_scan_age_seconds > 86400', "The IP scanner hasn't run for {v}", "The 6-hourly sweep should keep this fresh — check the portal.", "/admin/netscan", " s"),
    # ---------------- SSO
    ("sso-down", "security", C, 'probe_success{service="Authentik SSO"} == 0', "Single sign-on (Authentik) is down", "Apps fall back to their local logins.", "https://sso.example.com/if/admin/", ""),
    ("sso-fail-spike", "security", W, 'app_sso_failed_24h > 50', "{v} failed SSO sign-ins in 24 h", "Possible password guessing — check Authentik → Events.", (_NS.url("sso-admin", "AUTHENTIK_URL") + "/if/admin/#/events/log" if _NS.url("sso-admin", "AUTHENTIK_URL") else ""), ""),
    ("nexus-backup-fail", "backup", C, 'nexus_backup_success == 0', "Dashboard backup failed last night", "See the backup log on the workspace server.", "", ""),
    ("nexus-backup-late", "backup", W, '(time() - nexus_backup_last_success_timestamp_seconds) / 3600 > 36', "No dashboard backup for {v} h", "The nightly backup hasn't succeeded — is the backup disk mounted?", "", ""),
    ("nexus-restore-fail", "backup", C, 'nexus_restore_test_success == 0', "Backup restore test failed", "Last night's backup could not be restored into a scratch database. See the restore-test log on the workspace server.", "", ""),
    ("nexus-restore-late", "backup", W, '(time() - nexus_restore_test_last_success_timestamp_seconds) / 3600 > 36', "Backup restore test is overdue ({v} h)", "The nightly restore test has not passed for over a day.", "", ""),
    ("nexus-backup-disk", "backup", W, 'nexus_backup_disk_free_bytes < 5e9', "Backup disk almost full ({v} bytes free)", "The workspace server's backup disk.", "", ""),
    ("st-overcommit", "backup", W, 'nexus_pve_storage_overcommit_ratio > 1 and on(storage) nexus_pve_storage_used_ratio > 0.8', "Storage {storage} overcommitted {v}× and over 80% full", "VM disks were promised more space than this thin pool has — if it fills, VMs on it freeze. Free space or move a disk.", "/reliability", "×"),
    ("hc-down", "backup", C, 'hc_check_up == 0', "Scheduled job late or failed: {name}", "Healthchecks didn't get its check-in in time (or got a failure). Open Scheduled jobs for the last pings.", "/consoles/jobs", ""),
    ("speed-slow", "network", W, 'avg_over_time(nexus_speedtest_download_mbps[12h]) < 50 and count_over_time(nexus_speedtest_download_mbps[12h]) >= 3', "Internet slower than usual: {v} Mbit/s down (12 h average)", "Speed tests are well below normal — check the line / call your internet provider.", "/speed", " Mbit/s"),
    ("st-off", "backup", C, 'pve_storage_up == 0', "Storage {storage} offline", "Proxmox can't reach this pool (backups/VM disks affected).", f"{G}/d/proxmox", ""),
    # ---------------- Security
    ("brute-crit", "security", C, 'sum by (host) (windows:logons_failed:5m) > 100', "Brute-force attack on {host}: {v} failed logons / 5 min",
     "Close public RDP or restrict it to the VPN.", f"{G}/d/windows-erp", ""),
    ("brute-warn", "security", W, 'sum by (host) (windows:logons_failed:5m) > 15 <= 100', "{v} failed logons on {host} in 5 min", "Possible password guessing.", f"{G}/d/windows-erp", ""),
    ("lockouts", "security", W, 'sum by (host) (windows:lockouts:1h) > 0', "{v} Windows account lockout(s) on {host} (1 h)", "", f"{G}/d/windows-erp", ""),
    ("ad-fails", "security", W, 'sum(ad:logons_failed:5m) > 10', "{v} failed domain sign-ins in 5 min", "Wrong passwords or an attack against AD.", f"{G}/d/samba-ad", ""),
    ("portal-fails", "security", W, 'sum(portal:logins_failed:5m) > 5', "{v} failed dashboard sign-ins in 5 min", "", f"{G}/explore", ""),
    ("crowdsec", "security", I, 'opnsense_crowdsec_decisions > 0', "CrowdSec is blocking {v} IP(s)", "Attackers banned at the firewall.", f"{G}/d/network", ""),
    ("crowdsec-alerts", "security", W, 'opnsense_crowdsec_alerts_24h > 50', "{v} intrusion alerts in 24 h", "Unusually many CrowdSec alerts.", f"{G}/d/network", ""),
    # ---------------- Logs (metric side)
    ("log-errors", "logs", W, 'sum by (host) (logs:errors:5m) > 100', "{v} error log lines in 5 min on {host}", "Error spike — open Logs to see what's failing.", f"{G}/explore", ""),
    # ---------------- Monitoring itself
    ("target-down", "monitoring", W, 'up{job!~"probe_.*|node_ct|windows|opnsense"} == 0', "Collector {job} ({instance}) down", "Some dashboard numbers will be missing.", f"{G}/d/services", ""),
    ("rules-fail", "monitoring", W, 'sum(rate(prometheus_rule_evaluation_failures_total[10m])) > 0', "Recording rules failing", "Log-based numbers may be wrong.", f"{G}/d/services", ""),
    ("grafana-firing", "monitoring", I, 'sum(grafana_alerting_alerts{state="alerting"}) > 0', "{v} Grafana alert rule(s) firing", "Overlap with this list; open Grafana for history.", f"{G}/alerting/list", ""),
]

# Loki rules: (id, category, severity, LogQL metric query 'count_over_time(...)' summed by labels, window, title, detail, link)
L = [
    ("suricata-high", "security", C, 'sum by (host) (count_over_time({job="syslog", host="opnsense", app="suricata"} |= "\\"event_type\\":\\"alert\\"" |= "\\"severity\\":1" [RANGE]))', "1h",
     "{v} high-severity intrusion alert(s) on the firewall (1 h)", "Suricata matched a malware / exploit / command-and-control signature.", '{job="syslog", host="opnsense", app="suricata"} |= "\\"severity\\":1"'),
    ("rdp-autoblock", "security", I, 'sum by (host) (count_over_time({job="journal", host="monitor", unit="rdp-guard.service"} |= "rdp_guard_change" [RANGE]))', "24h",
     "RDP auto-block changed the attacker list ({v}× in 24 h)", "Internet addresses spraying Remote Desktop passwords were blocked on OPNsense.", '{job="journal", host="monitor", unit="rdp-guard.service"} |= "rdp_guard_change"'),
    # NAS antivirus (ClamAV app on TrueNAS + tools/truenas/av-scan.sh): every hit is logged as app="clamav-scan" and the file is moved to quarantine
    ("nas-virus", "security", C, 'sum by (host) (count_over_time({app="clamav-scan"} |= "FOUND" != "Eicar-Test-Signature" [RANGE]))', "24h",
     "{v} infected file(s) found in user folders on the NAS (24 h)", "ClamAV moved them to the AV_Quarantine dataset. The example shows the file and the virus name; check that user's PC too.",
     '{app="clamav-scan"} |= "FOUND" != "Eicar-Test-Signature"'),
    ("nas-av-error", "security", W, 'sum by (host) (count_over_time({app="clamav-scan"} !~ "FOUND" [RANGE]))', "24h",
     "NAS antivirus scan reported {v} error(s) (24 h)", "The ClamAV app may be stopped or its virus database out of date. Check Apps on TrueNAS.",
     '{app="clamav-scan"} !~ "FOUND"'),
    ("nas-ransomware", "security", C, 'sum by (host) (count_over_time({app="clamav-alert"} != "/_antivirus_test/" [RANGE]))', "6h",
     "Possible ransomware activity in NAS user folders ({v}× in 6 h)", "Ransom-note style file names or a mass change of files. Check which user and PC right away; snapshots of Users allow a restore.",
     '{app="clamav-alert"} != "/_antivirus_test/"'),
    ("nas-av-silent", "security", W, 'sum(absent_over_time({app="clamav-status"} [RANGE]))', "3h",
     "NAS antivirus has not reported a scan for 3 h", "The ClamAV app or its scheduled scans on TrueNAS may be stopped.", '{app=~"clamav.*"}'),
    # Windows security events on the servers (each is normally a few per month)
    ("win-log-cleared", "security", C, 'sum by (host) (count_over_time({job="windows_eventlog", event_id=~"1102|104"} [RANGE]))', "24h",
     "Security / event log was CLEARED on {host}", "Attackers clear logs to hide what they did. Confirm with whoever administers that server.", '{job="windows_eventlog", host="HOST", event_id=~"1102|104"}'),
    ("win-new-service", "security", W, 'sum by (host) (count_over_time({job="windows_eventlog", event_id="7045"} != "KslD.sys" [RANGE]))', "24h",
     "New Windows service installed on {host} ({v}× in 24 h)", "Normal after software installs or updates; malware also installs itself as a service. Check the example.", '{job="windows_eventlog", host="HOST", event_id="7045"} != "KslD.sys"'),
    ("win-new-account", "security", W, 'sum by (host) (count_over_time({job="windows_eventlog", event_id=~"4720|4732|4728|4756"} [RANGE]))', "24h",
     "Account created or added to a security group on {host} ({v}× in 24 h)", "Check it was an intended admin change.", '{job="windows_eventlog", host="HOST", event_id=~"4720|4732|4728|4756"}'),
    ("win-software", "windows", I, 'sum by (host) (count_over_time({job="windows_eventlog", event_id="11707"} [RANGE]))', "24h",
     "Software installed on {host} ({v}× in 24 h)", "Windows Installer reported a new program. The example shows which.", '{job="windows_eventlog", host="HOST", event_id="11707"}'),
    ("win-defender", "security", C, 'sum by (host) (count_over_time({job="windows_eventlog"} |~ "\\"event_id\\":(1116|1117|1006|1015)\\b" [RANGE]))', "24h",
     "Windows Defender detected malware on {host} ({v}× in 24 h)", "Defender found (and usually removed) a threat. The example names it.", '{job="windows_eventlog", host="HOST"} |~ "\\"event_id\\":(1116|1117|1006|1015)\\b"'),
    # Weekly NAS disk maintenance (tools/truenas/disk-maint.sh + disk-report.sh as TrueNAS cron jobs): notifies when it starts and when a check fails
    ("nas-maint-start", "backup", W, 'sum by (host, what) (count_over_time({app="disk-maint"} |= "STARTED" | regexp "STARTED (?P<what>[^(,]+)" [RANGE]))', "2h",
     "NAS disk maintenance started: {what}", "Scheduled Sunday check. The NAS stays usable; it may be a little slower until it finishes.", '{app="disk-maint"} |= "STARTED"'),
    ("nas-maint-failed", "backup", C, 'sum by (host) (count_over_time({app="disk-maint"} |= "FAILED" [RANGE]))', "26h",
     "NAS disk check found a problem", "A disk self-test failed, a disk reports bad sectors, or the last scrub found errors. Plan a disk replacement.", '{app="disk-maint"} |= "FAILED"'),
    ("win-critical", "logs", C, 'sum by (host) (count_over_time({job="windows_eventlog", level="Critical"}[RANGE]))', "1h",
     "{v} CRITICAL Windows event(s) on {host}", "e.g. unexpected shutdown, disk or hardware failure.", '{job="windows_eventlog", host="HOST", level="Critical"}'),
    ("sql-backup-fail", "backup", C, 'sum by (host) (count_over_time({job="windows_eventlog"} |~ "\\"event_id\\":(3041|18204|18210)" [RANGE]))', "24h",
     "SQL Server backup failed on {host} ({v}× in 24 h)", "Database backup job errors (event 3041/18204).", '{job="windows_eventlog", host="HOST"} |~ "\\"event_id\\":(3041|18204|18210)"'),
    # A single "Fleet osquery terminated … 1 time(s)" is the Fleet agent restarting itself after an automatic update (seen 19 Nov,
    # fleetd 1.63 → 1.64) — not a crash. Repeated ones (2+ times) still alert.
    ("win-svc-crash", "windows", W, 'sum by (host) (count_over_time({job="windows_eventlog"} |~ "\\"event_id\\":(7031|7034)" !~ `Fleet osquery service terminated unexpectedly.\\s+It has done this 1 time` [RANGE]))', "24h",
     "{v} Windows service crash(es) on {host} (24 h)", "Service Control Manager: a service terminated unexpectedly.", '{job="windows_eventlog", host="HOST"} |~ "\\"event_id\\":(7031|7034)" !~ `Fleet osquery service terminated unexpectedly.\\s+It has done this 1 time`'),
    # ctfmon.exe crashing in TextInputMethodFormatter.dll is a known Windows Server 2025 bug when a remote-desktop session signs off
    # (the session is already closing — nobody is affected); it's left out so it doesn't drown real errors. Fixed by the monthly cumulative update.
    ("win-errors", "logs", W, 'sum by (host) (count_over_time({job="windows_eventlog", level="Error"} != "36874" != "DistributedCOM" != "TextInputMethodFormatter.dll" [RANGE]))', "1h",
     "{v} Windows error event(s) on {host} (1 h)", "", '{job="windows_eventlog", host="HOST", level="Error"} != "36874" != "DistributedCOM" != "TextInputMethodFormatter.dll"'),
    ("oom", "logs", C, 'sum by (host) (count_over_time({job="journal"} |~ "(?i)out of memory|oom-kill|killed process" [RANGE]))', "1h",
     "Out-of-memory kill on {host}", "The kernel killed a process to free memory.", '{job="journal", host="HOST"} |~ "(?i)out of memory|oom-kill|killed process"'),
    ("io-error", "logs", C, 'sum by (host) (count_over_time({job="journal"} |~ "I/O error|EXT4-fs error|Buffer I/O error|read-only file system" [RANGE]))', "1h",
     "Disk / filesystem errors on {host}", "Storage problem — check the disk.", '{job="journal", host="HOST"} |~ "I/O error|EXT4-fs error|Buffer I/O error|read-only file system"'),
    ("unit-failed", "logs", W, 'sum by (host, failed) (count_over_time({job="journal"} |= "Failed with result" !~ "homepage|ipmitool|apt-daily" | regexp "(?P<failed>[A-Za-z0-9@._-]+[.](service|socket|timer|mount)): Failed with result" [RANGE]))', "1h",
     "Service failure on {host}: {failed}", "systemd reported a failed service.", '{job="journal", host="HOST"} |= "Failed with result" !~ "homepage|ipmitool|apt-daily"'),
    ("docker-fatal", "logs", W, 'sum by (host, container) (count_over_time({job="docker"} |~ "(?i)\\"level\\":\\"(fatal|panic)\\"|\\bpanic:|FATAL" [RANGE]))', "1h",
     "Fatal error in {container} ({host})", "", '{job="docker", host="HOST"} |~ "(?i)\\"level\\":\\"(fatal|panic)\\"|\\bpanic:|FATAL"'),
    ("snipe-err", "logs", W, 'sum by (host) (count_over_time({job="snipeit"} |= "production.ERROR" [RANGE]))', "1h",
     "{v} Snipe-IT application error(s) (1 h)", "", '{job="snipeit"} |= "production.ERROR"'),
    # grouped by account + computer so the alert names the culprit (e.g. a PC with an old saved password), not just a count
    ("dc-auth-fail", "security", W, 'sum by (who, ws, src, st) (count_over_time({job="samba_auth"} |= "4625" | regexp "\\"status\\": \\"NT_STATUS_(?P<st>[A-Z_]+)\\"" | regexp "\\"remoteAddress\\": \\"ipv4:(?P<src>[0-9.]+)" | regexp "\\"clientAccount\\": \\"(?P<who>[^\\"]*)\\"" | regexp "\\"workstation\\": \\"[^A-Za-z0-9]*(?P<ws>[^\\"]*)\\"" [RANGE])) > 5', "15m",
     "{v} failed AD sign-ins for {who} from {ws} (15 min)", "{st} — sent via {src}. Usually an old password saved on that computer (Credential Manager, a mapped drive or a service).", '{job="samba_auth"} |= "4625"'),
]

_cache = {"t": 0, "data": None}
_first, _resolved = {}, []
_lock = threading.Lock()


def _get(url, timeout=15):
    with urllib.request.urlopen(url, timeout=timeout) as r:
        return json.loads(r.read())


def _fmt_v(v):
    a = abs(v)
    return f"{v:.0f}" if a >= 100 or float(v).is_integer() else f"{v:.1f}" if a >= 10 else f"{v:.2f}".rstrip("0").rstrip(".")


class _D(dict):
    def __missing__(self, k):
        return "?"


def _prom(rule):
    rid, cat, sev, q, title, detail, link, unit = rule
    try:
        res = _get(PROM + "?" + urllib.parse.urlencode({"query": q}))["data"]["result"]
    except Exception as e:
        return [], f"{rid}: {e}"
    out = []
    for r in res:
        lab = {k: v for k, v in r["metric"].items() if k != "__name__"}
        try:
            v = float(r["value"][1])
        except Exception:
            v = 0.0
        d = _D(lab, v=_fmt_v(v))
        key = rid + "|" + ",".join(f"{k}={lab[k]}" for k in sorted(lab) if k not in ("job",))
        out.append({"key": key, "rule": rid, "cat": cat, "sev": sev, "title": title.format_map(d), "detail": detail.format_map(d),
                    "value": _fmt_v(v) + unit if (unit or "{v}" in title) else "", "link": link, "src": "metrics"})
    return out, None


def _loki(rule):
    rid, cat, sev, q, rng, title, detail, sample = rule
    now = time.time()
    try:
        res = _get(LOKI + "query?" + urllib.parse.urlencode({"query": q.replace("RANGE", rng), "time": str(int(now * 1e9))}), 25)["data"]["result"]
    except Exception as e:
        return [], f"{rid}: {e}"
    out = []
    for r in res:
        v = float(r["value"][1])
        if v <= 0:
            continue
        lab = r["metric"]
        d = _D(lab, v=_fmt_v(v))
        ex = ""
        try:   # newest matching line as an example
            sq = sample.replace("HOST", lab.get("host", ".*")) if "HOST" in sample else sample
            if 'host="?"' in sq or 'host=".*"' in sq:
                sq = sq.replace('host=".*"', 'host=~".+"')
            lr = _get(LOKI + "query_range?" + urllib.parse.urlencode({"query": sq, "limit": 1, "direction": "backward",
                                                                       "start": str(int((now - _secs(rng)) * 1e9)), "end": str(int(now * 1e9))}), 15)["data"]["result"]
            if lr and lr[0]["values"]:
                line = lr[0]["values"][0][1]
                try:
                    j = json.loads(line)
                    line = j.get("message") or j.get("msg") or line
                except Exception:
                    pass
                ex = re.sub(r"\s+", " ", str(line))[:240]
        except Exception:
            pass
        key = rid + "|" + ",".join(f"{k}={lab[k]}" for k in sorted(lab))
        explore = G + "/explore?schemaVersion=1&panes=" + urllib.parse.quote(json.dumps({"a": {"datasource": "loki", "queries": [
            {"refId": "A", "expr": sample.replace("HOST", lab.get("host", ""))}], "range": {"from": f"now-{rng}", "to": "now"}}}))
        out.append({"key": key, "rule": rid, "cat": cat, "sev": sev, "title": title.format_map(d), "detail": detail.format_map(d),
                    "example": ex, "value": f"{_fmt_v(v)} in {rng}", "link": explore, "src": "logs"})
    return out, None


def _secs(r):
    return int(r[:-1]) * {"m": 60, "h": 3600, "d": 86400}[r[-1]]


CCTV_MOTION_ALERTS = False   # switched off 2026-11-21 at the user's request (too noisy); the Home tab still shows the latest movement


def _cctv():
    """After-hours movement on the CCTV cameras (dash-cctv's motion detector), last 2 hours, seen at least twice."""
    try:
        d = _get(f"http://127.0.0.1:8092/cctv/api/events?armed=1&limit=50&since={int(time.time()) - 7200}", timeout=6)
    except Exception as e:
        return [], f"CCTV motion: {type(e).__name__}"
    out = []
    for e in d.get("events", []):
        if e.get("hits", 1) < 2:
            continue
        t = time.strftime("%H:%M", time.localtime(e["start"]))
        out.append({"key": f"cctv|{e['id']}", "cat": "security", "sev": W, "title": f"Movement after hours: {e['name']}",
                    "detail": f"Seen {e['hits']} times from {t}. Open the camera to check — the snapshot is on the Home tab.",
                    "value": t, "link": f"/cctv/?cam={e['ch']}", "src": "CCTV motion"})
    return out, ""


def evaluate():
    now = time.time()
    with _lock:
        if _cache["data"] and now - _cache["t"] < 30:
            return _cache["data"]
    items, errors = [], []
    with ThreadPoolExecutor(12) as ex:
        for res, err in list(ex.map(_prom, P)) + list(ex.map(_loki, L)) + ([_cctv()] if CCTV_MOTION_ALERTS else []):
            items += res
            if err:
                errors.append(err[:160])
    # one notification per key; for the same thing keep the most severe rule
    rank = {C: 0, W: 1, I: 2}
    items.sort(key=lambda x: rank[x["sev"]])
    with _lock:
        keys = {i["key"] for i in items}
        for i in items:
            i["since"] = _first.setdefault(i["key"], now)
        for k in [k for k in _first if k not in keys]:
            _resolved.insert(0, {"key": k, "title": _last_title.get(k, k.split("|")[0]), "cat": _last_cat.get(k, ""), "at": now, "since": _first.pop(k)})
        del _resolved[50:]
        for i in items:
            _last_title[i["key"]], _last_cat[i["key"]] = i["title"], i["cat"]
        data = {"generated": now, "cats": CATS, "items": items, "errors": errors,
                "resolved": [r for r in _resolved if now - r["at"] < 86400],
                "counts": {s: sum(1 for i in items if i["sev"] == s) for s in (C, W, I)}}
        _cache.update(t=now, data=data)
    return data


_last_title, _last_cat = {}, {}


# ---------------------------------------------------------------- long-format details (the full-screen notification view)
HINTS = {
    "unit-failed": "On the host run `systemctl status <unit>` and `journalctl -u <unit> -n 50` to see why it stopped, then `systemctl restart <unit>`. If it only happened once (for example during an update or restart) it clears by itself after the time window.",
    "oom": "Find what ate the memory: `journalctl -k | grep -i -E 'killed process|out of memory'` on the host. Raise the container's memory in Proxmox (Resources) or fix the process that grows.",
    "io-error": "Check the disk: `dmesg | grep -i error`, `smartctl -a /dev/<disk>` on the Proxmox host, and the storage page (/reliability). Back up before anything else.",
    "suricata-high": "Open the firewall's intrusion log. Block the source address if it is outside; check whether an internal PC contacted it (possible infection).",
    "sql-backup-fail": "Open the ERP server, SQL Server Agent → Job History for the failing job and read the error (disk full, permission, share not reachable). See Reliability → backups.",
    "win-critical": "Open Event Viewer on that server (System and Application, level Critical) around the time shown and look for unexpected shutdown, disk or hardware errors.",
    "win-svc-crash": "Event Viewer → System → events 7031/7034 name the service. If it repeats, check the service's recovery settings and its own log.",
    "win-errors": "Event Viewer on that server, filter Error in the last hour. Many are harmless; repeated ones with the same source are worth a look.",
    "docker-fatal": "On the host run `docker logs --tail 100 <container>`; restart with `docker compose restart` in its folder (/opt/nexus-grid/services/<app>).",
}


def _parse_key(key):
    rid, _, rest = key.partition("|")
    lab = {}
    for part in rest.split(","):
        if "=" in part:
            k, v = part.split("=", 1)
            lab[k] = v
    return rid, lab


def _detail_one(it, rules):
    rid, lab = _parse_key(it["key"])
    kind, r = rules.get(rid, (None, None))
    now = time.time()
    d = {"rule": rid, "cat": it.get("cat"), "cat_name": CATS.get(it.get("cat"), it.get("cat")), "labels": lab, "kind": kind, "hint": HINTS.get(rid, ""), "lines": [], "series": [], "query": "", "window": ""}
    try:
        if kind == "loki":
            _, cat, sev, q, rng, title, detail, sample = r
            d["window"] = rng; d["query"] = q.replace("RANGE", rng)
            sq = sample.replace("HOST", lab.get("host", ".*")) if "HOST" in sample else sample
            if 'host="?"' in sq or 'host=".*"' in sq:
                sq = sq.replace('host=".*"', 'host=~".+"')
            res = _get(LOKI + "query_range?" + urllib.parse.urlencode({"query": sq, "limit": 30, "direction": "backward", "start": str(int((now - _secs(rng)) * 1e9)), "end": str(int(now * 1e9))}), 20)["data"]["result"]
            rows = []
            for s in res:
                for ts, line in s["values"]:
                    try:
                        j = json.loads(line); line = j.get("message") or j.get("msg") or line
                    except Exception:
                        pass
                    rows.append((int(ts), str(line)[:1500], s.get("stream", {}).get("unit") or s.get("stream", {}).get("host") or ""))
            rows.sort(reverse=True)
            d["lines"] = [{"t": ts / 1e9, "text": re.sub(r"[ \t]+", " ", line).strip(), "src": src} for ts, line, src in rows[:30]]
        elif kind == "prom":
            _, cat, sev, q, title, detail, link, unit = r
            d["query"] = q
            res = _get(PROM.replace("/query", "/query_range") + "?" + urllib.parse.urlencode({"query": q.split(" >")[0].split(" <")[0], "start": str(int(now - 21600)), "end": str(int(now)), "step": "300"}), 20)["data"]["result"]
            best = None
            for s in res:
                m = {k: v for k, v in s["metric"].items() if k != "__name__"}
                if all(m.get(k) == v for k, v in lab.items()):
                    best = s; break
            if best:
                d["series"] = [[float(t), float(v)] for t, v in best["values"] if v not in ("NaN", "+Inf", "-Inf")][-72:]
    except Exception as e:
        d["error"] = str(e)[:160]
    return d


_dcache = {"t": 0, "data": None}


def detail_all():
    now = time.time()
    with _lock:
        if _dcache["data"] and now - _dcache["t"] < 60:
            return _dcache["data"]
    data = evaluate()
    rules = {r[0]: ("prom", r) for r in P}
    rules.update({r[0]: ("loki", r) for r in L})
    with ThreadPoolExecutor(8) as ex:
        out = dict(zip([i["key"] for i in data["items"]], ex.map(lambda i: _detail_one(i, rules), data["items"])))
    res = {"generated": now, "details": out}
    with _lock:
        _dcache.update(t=now, data=res)
    return res
