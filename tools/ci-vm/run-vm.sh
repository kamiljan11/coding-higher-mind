#!/bin/bash
# Laptop CI VM for GitHub Actions PR jobs (README.md next to this file). QEMU/KVM inside an unprivileged network
# namespace made by pasta, nftables (fw.nft) outside the guest: the guest reaches the public internet only.
# No host folder is shared with the guest. Host 127.0.0.1:$CI_VM_SSH_PORT -> guest SSH (key in the state folder).
#
#   run-vm.sh               loop: wait for a queued PR job (repos.conf), get a single-use runner config for that repo,
#                           boot the image with -snapshot (all guest writes are dropped when qemu exits), the guest
#                           runs exactly one job and powers off. Nothing a job does reaches the next job.
#   run-vm.sh maintenance   boot the image read-write, no runner (updates over SSH, then poweroff in the guest)
#   run-vm.sh build DISK SEED.iso   first boot of a new image with its cloud-init seed (build-image.sh)
#
# State (image, SSH key, overlays, console log) lives in $CI_VM_HOME, scripts live here (PG, ~/.claude/tools/ci-vm).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
STATE="${CI_VM_HOME:-$HOME/vm/ci-runner}"
SSH_PORT="${CI_VM_SSH_PORT:-2222}"
mkdir -p "$STATE/tmp" && chmod 700 "$STATE/tmp"
export TMPDIR="$STATE/tmp"   # qemu -snapshot overlay goes here (disk, not RAM)
JIT="$STATE/tmp/jit.img"
DISK="$STATE/disk.qcow2"

vm() {  # $1 = disk, rest = extra qemu args
  local disk="$1"; shift
  /usr/bin/pasta -4 --config-net --no-map-gw --host-lo-to-ns-lo -t "127.0.0.1/$SSH_PORT" -u none -T none -U none -- \
    bash -c 'nft -f "$0" && exec "$@"' "$HERE/fw.nft" \
    qemu-system-x86_64 -enable-kvm -cpu host -smp "${CI_VM_CPUS:-12}" -m "${CI_VM_MEM:-24G}" \
      -drive file="$disk",if=none,id=d0,discard=unmap -device virtio-blk-pci,drive=d0,bootindex=0 \
      -netdev user,id=n0,ipv6=off,hostfwd="tcp:127.0.0.1:$SSH_PORT-:22" -device virtio-net-pci,netdev=n0 \
      -display none -serial file:"$STATE/console.log" -monitor unix:"$STATE/monitor.sock",server,nowait "$@"
}

bridge() {  # run a python tool with the GitHub token from Infisical (never in the guest)
  (cd "$HOME/infisical" && python3 infisical run --env=dev -- python3 "$@") 2>&1 | grep -v '^\['
  return "${PIPESTATUS[0]}"
}

case "${1:-}" in
  _vm) shift; vm "$@"; exit $? ;;   # internal: lets `timeout` run the vm function
  maintenance)
    if pgrep -x qemu-system-x86 >/dev/null; then echo "ci-vm: a VM is running; systemctl --user stop ci-vm.service first"; exit 2; fi
    # one backup, never overwritten: a second maintenance must not replace the last good image with a broken one
    if [ -e "$STATE/disk.pre-maint.qcow2" ]; then echo "ci-vm: $STATE/disk.pre-maint.qcow2 exists (last good image); restore it or delete it first"; exit 2; fi
    cp --reflink=auto --sparse=always "$DISK" "$STATE/disk.pre-maint.qcow2.tmp" \
      && mv "$STATE/disk.pre-maint.qcow2.tmp" "$STATE/disk.pre-maint.qcow2" \
      || { rm -f "$STATE/disk.pre-maint.qcow2.tmp"; echo "ci-vm: could not copy the image, not booting"; exit 2; }
    echo "ci-vm: maintenance boot (read-write, no runner); way back: mv disk.pre-maint.qcow2 disk.qcow2"
    vm "$DISK"; exit $? ;;
  build) [ $# -eq 3 ] || { echo "usage: run-vm.sh build DISK SEED.iso"; exit 2; }
         vm "$2" -drive file="$3",if=virtio,media=cdrom,readonly=on; exit $? ;;
  "") ;;
  *) echo "usage: run-vm.sh [maintenance | build DISK SEED.iso]"; exit 2 ;;
esac

# Every 15 min: re-run PR jobs lost while the laptop was off, asleep or shut down mid-job.
# resume_jobs.py prints only `resume:` lines; a bridge failure (Infisical down) gets its own line instead of silence.
( while true; do
    out=$(bridge "$HERE/resume_jobs.py"); rc=$?
    printf '%s\n' "$out" | grep '^resume' || true
    [ "$rc" -eq 0 ] || echo "resume: run failed rc=$rc ($(printf '%s' "$out" | grep -v '^resume' | tail -1))"
    sleep 900
  done ) &

while true; do
  rm -f "$JIT"
  bridge "$HERE/gen_jit.py" "$JIT"; rc=$?
  if [ "$rc" -eq 3 ]; then sleep "${CI_VM_POLL:-20}"; continue; fi   # no job waiting
  if [ "$rc" -ne 0 ]; then echo "ci-vm: could not get a runner config (rc=$rc, Infisical or GitHub down?), retry in 60 s"; sleep 60; continue; fi
  echo "ci-vm: booting a fresh VM for one job"
  # Guest root can write to the serial port without limit: keep only this job's and the previous job's console.
  [ -f "$STATE/console.log" ] && mv -f "$STATE/console.log" "$STATE/console.prev.log"
  started=$(date +%s)
  timeout --signal=TERM --kill-after=60 "${CI_VM_JOB_TIMEOUT:-3h}" \
    "$0" _vm "$DISK" -snapshot -drive file="$JIT",if=none,id=jit,format=raw,readonly=on -device virtio-blk-pci,drive=jit,serial=cijit &
  vmpid=$!
  # Guest root can flood the serial port: stop the VM (the job fails) when this job's console passes the cap.
  while kill -0 "$vmpid" 2>/dev/null; do
    if [ "$(stat -c %s "$STATE/console.log" 2>/dev/null || echo 0)" -gt "${CI_VM_CONSOLE_MAX:-209715200}" ]; then
      echo "ci-vm: console.log over ${CI_VM_CONSOLE_MAX:-209715200} bytes, stopping the VM"; pkill -TERM -x qemu-system-x86
    fi
    sleep 10
  done
  wait "$vmpid"; rc=$?
  took=$(( $(date +%s) - started ))
  echo "ci-vm: VM exited rc=$rc after $took s"
  rm -f "$JIT"
  # A VM that dies within a minute without finishing a job = broken image: back off so it cannot spam GitHub with
  # runners. A quick job that finished (gitleaks ~10 s) is not a failure: no back-off (cost 5 min per job, 2026-12-05).
  if [ "$took" -lt 60 ] && ! grep -aq "completed with result" "$STATE/console.log" 2>/dev/null; then
    echo "ci-vm: VM exited too fast without finishing a job, waiting 5 min"; sleep 300
  else sleep 3; fi
done
