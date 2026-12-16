#!/bin/sh
# NEXUS-GRID WORKSPACE · NAS antivirus scan (TrueNAS cron job, root). Usage: av-scan.sh hourly|full
# Property of NEXUS-GRIDS · Author Ritesh Vyas.
# hourly = files that ARRIVED in the last 70 min (ctime: roaming profiles keep a file's old modification time); full = every file.
# The file list is built on the NAS (GNU find) and passed to the ClamAV app's container. Infected files are moved to quarantine.
# Syslog tags (-> the workspace's log server -> dashboard alerts and the TrueNAS > Antivirus page):
#   clamav-scan "<path>: <virus> FOUND" + scanner errors · clamav-alert ransomware-like names / mass change · clamav-status one line per run
MODE=${1:-hourly}
# ---- settings --------------------------------------------------------------------------------------
C=ix-clamav-clamav-1           # the ClamAV app's container
P=/mnt/tank                    # your pool
USERS=$P/Users                 # mounted in the container at /scandir
EXTRA=$P/ServiceHomes          # mounted at /scan/ServiceHomes ("" for none)
LOG=$P/AV_Quarantine/scan.log  # the quarantine dataset, mounted at /quarantine
MASS=1500                      # files arriving within 70 min that count as "possible ransomware"
# -----------------------------------------------------------------------------------------------------
if [ "$MODE" = full ]; then AGE=""; else AGE="-cmin -70"; fi
LIST=$(find $USERS $EXTRA -type f $AGE 2>/dev/null | sed -e "s#^$USERS#/scandir#" ${EXTRA:+-e "s#^$EXTRA#/scan/$(basename "$EXTRA")#"})
N=$(printf "%s" "$LIST" | grep -c .)
OUT=""
if [ "$N" -gt 0 ]; then
  OUT=$(printf "%s\n" "$LIST" | docker exec -i $C sh -c 'cat > /tmp/av.lst && clamdscan --fdpass --infected --no-summary --move=/quarantine --file-list=/tmp/av.lst' 2>&1)
  [ $? -ge 2 ] && OUT="$OUT
ERROR antivirus scan failed (container $C)"
fi
SUS=$(printf "%s\n" "$LIST" | grep -iE "(readme|how[_-]?to|restore|recover|decrypt)[^/]*(files|decrypt|restore|data)[^/]*\.(txt|html?|hta|url)$|\.(locked|encrypted|crypted|crypt|enc|lockbit|wncry|wnry|cerber|locky|zepto|onion|ryk|conti|akira|blackcat|phobos|djvu|stop)$" | head -20 | sed "s/^/SUSPICIOUS ransomware-like file: /")
[ "$MODE" != full ] && [ "$N" -gt "$MASS" ] && SUS="$SUS
MASS-CHANGE $N files arrived in the last 70 min (possible ransomware encrypting files)"
ENGINE=$(docker exec $C clamdscan --version 2>&1 | head -1)
printf "%s\n%s\n" "$OUT" "$SUS" | while IFS= read -r l; do
  case "$l" in
    "") ;;
    SUSPICIOUS*|MASS-CHANGE*) logger -t clamav-alert "$l"; echo "$(date -Is) $l" >> "$LOG" ;;
    *FOUND*|*ERROR*|*WARNING*|*"Could not"*|*"failed"*) logger -t clamav-scan "$l"; echo "$(date -Is) $l" >> "$LOG" ;;
  esac
done
logger -t clamav-status "STATUS mode=$MODE files=$N engine=$ENGINE"
[ "$MODE" = full ] && echo "$(date -Is) full scan finished, $N files" >> "$LOG"
exit 0
