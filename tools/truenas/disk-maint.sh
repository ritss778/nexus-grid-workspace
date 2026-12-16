#!/bin/sh
# Property of NEXUS-GRIDS · Author Ritesh Vyas.
# NEXUS-GRID WORKSPACE · weekly NAS disk maintenance (TrueNAS cron job, root, Sundays 06:00). ZFS needs no defragmentation; this is the ZFS equivalent.
#   1st Sunday of the month : SMART extended self-test on both pool disks (~7.5 h, runs inside the disk, pool stays usable)
#   3rd Sunday of the month : ZFS scrub of the pool (reads and verifies every block, repairs from the mirror)
#   other Sundays           : SMART short self-test (~2 min)
# Each start and result is logged as disk-maint -> Loki -> dashboard bell + phone push (rules nas-maint-*).
POOL=tank   # your pool; DOM=$(date +%d | sed 's/^0//')
DISKS=$(zpool status -P $POOL | awk '/\/dev\//{print $1}' | sed -E 's#/dev/disk/by-partuuid/##' | while read p; do lsblk -no PKNAME /dev/disk/by-partuuid/$p 2>/dev/null; done | sort -u)
[ -z "$DISKS" ] && DISKS=$(lsblk -dno NAME,TYPE | awk '$2=="disk"{print $1}')
say() { logger -t disk-maint "$*"; }
if zpool status $POOL | grep -q "scrub in progress\|resilver in progress"; then say "SKIPPED: a scrub or resilver is already running on $POOL"; exit 0; fi
if [ "$DOM" -le 7 ]; then
  for d in $DISKS; do smartctl -t long /dev/$d >/dev/null 2>&1 && say "STARTED SMART extended self-test on $d ($(smartctl -i /dev/$d | awk -F: '/Serial/{gsub(/ /,"",$2);print $2}')), about 7.5 hours"; done
elif [ "$DOM" -ge 15 ] && [ "$DOM" -le 21 ]; then
  zpool scrub $POOL && say "STARTED ZFS scrub of $POOL ($(zfs list -Ho used $POOL) used), about 4 hours"
else
  for d in $DISKS; do smartctl -t short /dev/$d >/dev/null 2>&1 && say "STARTED SMART short self-test on $d (2 minutes)"; done
fi
exit 0
