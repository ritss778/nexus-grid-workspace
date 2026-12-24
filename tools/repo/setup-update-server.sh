#!/bin/bash
# Prepares a small Debian/Ubuntu server as the update server. Run there as root, in this folder:
#   ./setup-update-server.sh DASHBOARD_IP DASHBOARD_PUBLIC_KEY_FILE ANDROID_BUILD_TOOLS_DIR SIGNED_APP.apk
# SIGNED_APP.apk is any build signed with your own key: only apps with that certificate are accepted afterwards.
set -euo pipefail; cd "$(dirname "$0")"
[ $# = 4 ] || { sed -n 2,4p "$0"; exit 1; }
FROM=$1; PUB=$2; BT=$3; REF=$4
command -v nginx java python3 >/dev/null || { echo "Install nginx, a Java runtime and python3 first."; exit 1; }
id nexus-repo >/dev/null 2>&1 || useradd -r -m -d /var/lib/nexus-repo -s /bin/sh nexus-repo
install -d -o nexus-repo -g nexus-repo -m 755 /srv/nexus-repo /srv/nexus-repo/android /srv/nexus-repo/windows /srv/nexus-repo/store
install -m 755 nexus-repo-recv /usr/local/bin/nexus-repo-recv
V=$(basename "$BT"); mkdir -p /opt/nexus-repo-tools; cp -rT "$BT" "/opt/nexus-repo-tools/$V"; chmod -R a+rX /opt/nexus-repo-tools
CERT=$("/opt/nexus-repo-tools/$V/apksigner" verify --print-certs "$REF" | grep -oP 'certificate SHA-256 digest: \K[0-9a-f]{64}' | sort -u)
[ ${#CERT} = 64 ] || { echo "The reference APK must be signed with exactly one key."; exit 1; }
cat > /etc/nexus-repo.json <<J
{"build_tools": "/opt/nexus-repo-tools", "apk_cert": "$CERT", "apps": {
 "nexus-shell": {"channel": "windows", "title": "KILO-Shell for Windows", "file": "KILO-Shell"},
 "nexus-app": {"channel": "android", "title": "KILO-Workspace", "package": "com.nexusgrid.app", "file": "KILO-Workspace"},
 "nexus-mdm": {"channel": "android", "title": "KILO-Workspace for company phones", "package": "com.nexusgrid.workspace", "file": "KILO-Workspace-MDM"},
 "nexus-mdm-full": {"channel": "android", "title": "KILO-Workspace for company phones, full", "package": "com.nexusgrid.workspace", "file": "KILO-Workspace-MDM-Full"}}}
J
install -d -o root -g root -m 755 /etc/ssh/nexus-keys
printf 'restrict,from="%s",command="/usr/local/bin/nexus-repo-recv" %s\n' "$FROM" "$(cat "$PUB")" > /etc/ssh/nexus-keys/nexus-repo; chmod 644 /etc/ssh/nexus-keys/nexus-repo
printf 'Match User nexus-repo\n  AuthorizedKeysFile /etc/ssh/nexus-keys/nexus-repo\n  PasswordAuthentication no\n  AllowTcpForwarding no\n' > /etc/ssh/sshd_config.d/60-nexus-repo.conf
sshd -t; systemctl reload ssh
sed "s/192\.168\.1\.20/$FROM/" nginx-update-server.conf > /etc/nginx/sites-available/nexus-repo
ln -sf ../sites-available/nexus-repo /etc/nginx/sites-enabled/nexus-repo
nginx -t; echo "Set your office network in /etc/nginx/sites-available/nexus-repo, then: systemctl reload nginx"
