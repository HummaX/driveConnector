#!/usr/bin/env bash
# Mount a 12 GB tmpfs RAM disk at /mnt/hls-ram for live HLS segments (5-sec chunks).
set -euo pipefail

RAMDISK_DIR="${HLS_RAM_DIR:-/mnt/hls-ram}"
RAMDISK_SIZE="${HLS_RAM_SIZE:-12G}"
FSTAB_LINE="tmpfs ${RAMDISK_DIR} tmpfs defaults,noatime,size=${RAMDISK_SIZE},mode=0775 0 0"

if [ "$(id -u)" -ne 0 ]; then
    SUDO="sudo"
else
    SUDO=""
fi

$SUDO mkdir -p "${RAMDISK_DIR}"

if mountpoint -q "${RAMDISK_DIR}"; then
    echo "tmpfs is already mounted at ${RAMDISK_DIR}"
else
    $SUDO mount -t tmpfs -o "size=${RAMDISK_SIZE},mode=0775,noatime" tmpfs "${RAMDISK_DIR}"
    echo "Mounted ${RAMDISK_SIZE} tmpfs at ${RAMDISK_DIR}"
fi

echo ""
echo "Persistent /etc/fstab entry (add if not already present):"
echo "  ${FSTAB_LINE}"
echo ""
df -h "${RAMDISK_DIR}"
