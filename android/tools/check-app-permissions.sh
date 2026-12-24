#!/bin/bash
# check-app-permissions.sh nexus-app.apk : the normal staff app must ask for these permissions only, and must not be a launcher or device admin.
set -euo pipefail
A=$(ls -d "${ANDROID_HOME:-/opt/android-sdk}"/build-tools/*/aapt2 | sort -V | tail -1); bad=0
got=$("$A" dump permissions "$1" | sed -n "s/^uses-permission: name='\([^']*\)'.*/\1/p" | sort -u)
want=$(printf '%s\n' android.permission.{ACCESS_COARSE_LOCATION,ACCESS_FINE_LOCATION,ACCESS_NETWORK_STATE,INTERNET,VIBRATE,REQUEST_INSTALL_PACKAGES,UPDATE_PACKAGES_WITHOUT_USER_ACTION,FOREGROUND_SERVICE,FOREGROUND_SERVICE_SPECIAL_USE,USE_FULL_SCREEN_INTENT,POST_NOTIFICATIONS,RECEIVE_BOOT_COMPLETED,WAKE_LOCK,REQUEST_IGNORE_BATTERY_OPTIMIZATIONS} com.nexusgrid.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION | sort)
[ "$got" = "$want" ] || { echo "Permissions differ (< allowed, > found):"; diff <(echo "$want") <(echo "$got") || true; bad=1; }
x=$("$A" dump xmltree --file AndroidManifest.xml "$1")
for w in category.HOME BIND_DEVICE_ADMIN BIND_ACCESSIBILITY_SERVICE BIND_NOTIFICATION_LISTENER_SERVICE ScreenShareService LinkService LocationTracker BootReceiver PROVISION; do
  if grep -q "$w" <<<"$x"; then echo "Found $w in the manifest"; bad=1; fi
done
[ $bad = 0 ] && echo "OK: only the permissions the staff app needs"; exit $bad
