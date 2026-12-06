#!/bin/bash
# NEXUS-GRID WORKSPACE — build the showcase APK (demo edition: works offline, fictional data built in).
#   demo/build/build-apk.sh        -> demo/NEXUS-GRID-Workspace-Demo.apk
# Needs: Node.js (web app), the Android SDK (ANDROID_HOME) and Gradle. Signed with Android's standard debug key unless
# android/keystore.properties exists (a NEXUS-GRIDS release key) — install by allowing "unknown sources" on the phone.
# Property of NEXUS-GRIDS · Author: Ritesh Vyas
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export PATH=/opt/node/bin:$PATH
export ANDROID_HOME=${ANDROID_HOME:-/opt/android-sdk}
GRADLE=${GRADLE:-$(ls -d /opt/gradle-*/bin/gradle 2>/dev/null | sort -V | tail -1)}
[ -x "${GRADLE:-}" ] || GRADLE=$(command -v gradle)      # needs Gradle 8 or newer (Kotlin DSL build files)
A="$ROOT/android/app/src/demo/assets"

echo "== web app"
find "$ROOT/frontend/dist" "$ROOT/frontend/dist-gw" -mindepth 1 -delete 2>/dev/null || true
( cd "$ROOT/frontend" && { [ -d node_modules ] || npm ci --include=dev --no-audit --no-fund; } && npm run build >/tmp/nexus-demo-vite.txt 2>&1 ) || { tail -30 /tmp/nexus-demo-vite.txt; exit 1; }

echo "== demo assets (web app + fictional data + camera scenes)"
find "$A" -mindepth 1 -delete 2>/dev/null || true
mkdir -p "$A/web" "$A/demo"
( cd "$ROOT/frontend/dist" && find . -type f ! -name "*.gz" ! -name "*.br" | tar -cf - -T - ) | tar -xf - -C "$A/web/"   # no precompressed copies (Android would see duplicates)
cp "$ROOT/demo/data/api.json" "$ROOT"/demo/data/cam*.png "$A/demo/"
du -sh "$A" | cut -f1 | xargs echo "assets:"

echo "== APK"
( cd "$ROOT/android" && "$GRADLE" :app:assembleDemoDebug --no-daemon -q )
APK=$(ls -t "$ROOT"/android/app/build/outputs/apk/demo/debug/*.apk | head -1)
cp "$APK" "$ROOT/demo/NEXUS-GRID-Workspace-Demo.apk"
( cd "$ROOT/demo" && sha256sum NEXUS-GRID-Workspace-Demo.apk > NEXUS-GRID-Workspace-Demo.apk.sha256 )
ls -la "$ROOT/demo/NEXUS-GRID-Workspace-Demo.apk"
