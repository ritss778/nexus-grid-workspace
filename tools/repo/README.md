# Update server and KILO Store

Optional. A second small server that keeps your signed builds and store apps. Devices never need a password for it and never reach it
directly from outside: everything goes through the dashboard. Without it the apps and the shell work, they just do not update themselves
and KILO Store stays empty.

**What protects it:** publishing works only with one SSH key that can run one command, from one address. An APK must carry your package name,
your signing certificate and a higher version code. PCs check the checksum and the signature of an installer again before they install it.

## Set up

1. On the dashboard server, make a key: `ssh-keygen -t ed25519 -f /root/.ssh/nexus-repo -N ""`.
2. On the update server, copy this folder, the public key, Android's build-tools folder and one signed APK, then run
   `./setup-update-server.sh DASHBOARD_IP key.pub BUILD_TOOLS_DIR app.apk`.
3. On the dashboard server, copy `nginx-dashboard.conf` to `/etc/nexus-grid/nginx.d/repo.conf` and put in the update server's address.
4. Tell the dashboard where it is: `systemctl edit nexus-app` → `[Service]` / `Environment=NEXUS_REPO_URL=http://192.168.1.30:8090`.
5. Installed before 0.13? Add `include /etc/nexus-grid/nginx.d/*.conf;` above `location ^~ /app/ {` in `/etc/nginx/sites-available/nexus-grid`.
6. Publish: `NEXUS_REPO_SSH=nexus-repo@192.168.1.30 ./nexus-repo publish nexus-shell KILO-Shell-1.4.7.msi 1.4.7 "What is new"`.
   `nexus-repo list` shows what is offered; `hold` and `release` stop and resume an update.

## KILO Store

Put `.apk`, `.msi` and `.exe` files in one folder; `nexus-store-sync` reads their name, version, publisher and icon and offers them in the web
app, on phones and on PCs. Taking a file out withdraws the app; copies already installed stay.

1. Install `msitools`, `p7zip-full` and Android's build tools on the dashboard server, and `Pillow` in the application's environment
   (`/opt/nexus-grid/venv/bin/pip install Pillow`).
2. Create the folder (or mount a file share) and let the user `nexus` read it. Only people you trust to install software everywhere may write to it.
3. `/etc/nexus-grid/repo.env`:

   ```
   NEXUS_STORE_FOLDER=/srv/nexus-store
   NEXUS_REPO_SSH=nexus-repo@192.168.1.30
   NEXUS_BUILD_TOOLS=/opt/android-sdk/build-tools/36.0.0
   # NEXUS_STORE_MOUNTED=1      when the folder is a mounted share: a share that is away then withdraws nothing
   ```
4. Copy `nexus-store-sync.service` to `/etc/systemd/system`. Put a copy of the SSH key at `/var/lib/nexus-store/id_ed25519` (owner `nexus`, mode 600)
   and the update server's host key at `/var/lib/nexus-store/known_hosts`, then `systemctl enable --now nexus-store-sync`.
5. In `settings.json`: `"store": {"folder": "\\\\files\\KILO Store", "owners": ["jdoe"]}`. The folder is the address shown to owners; superadmins are always owners.

An `.exe` whose installer type is not recognised waits until an owner enters its silent switches under **KILO Store → Manage**.
