#!/bin/sh
# Property of NEXUS-GRIDS · Author Ritesh Vyas.
# NEXUS-GRID WORKSPACE · daily 05:30: reports the last self-test of each pool disk and the last scrub result (disk-maint tag).
POOL=tank   # your pool
DISKS=$(zpool status -P $POOL | awk '/\/dev\//{print $1}' | while read p; do lsblk -no PKNAME "$p" 2>/dev/null; done | sort -u)
for d in $DISKS; do
  r=$(smartctl -l selftest /dev/$d | awk '/^# 1/{$1="";$2="";print}' | tr -s ' ')
  a=$(smartctl -A /dev/$d | awk '/Reallocated_Sector_Ct|Current_Pending_Sector|Offline_Uncorrectable/{printf "%s=%s ",$2,$10}')
  t=$(smartctl -A /dev/$d | awk '/Temperature_Celsius/{print $10}')
  case "$r" in *"Completed without error"*|*"in progress"*|"") lvl=RESULT ;; *) lvl=FAILED ;; esac
  case "$a" in *"=0 "*"=0 "*"=0 "*) ;; *) lvl=FAILED ;; esac
  logger -t disk-maint "$lvl disk $d last self-test:${r:- none} | $a temp=${t}C"
done
s=$(zpool status $POOL | awk '/scan:/{$1="";print}' | tr -s ' ')
case "$s" in *"with 0 errors"*|*"in progress"*) logger -t disk-maint "RESULT pool $POOL $(zpool list -Ho health $POOL) last scrub:$s" ;; *) logger -t disk-maint "FAILED pool $POOL $(zpool list -Ho health $POOL) last scrub:$s" ;; esac
