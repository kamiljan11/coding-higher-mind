#!/bin/bash
# Guest (root): run exactly one GitHub Actions job with the single-use config from the "cijit" disk, then power off.
# No disk = maintenance or build boot: do nothing. No job within CI_JIT_IDLE seconds (job cancelled before the VM
# came up) = power off, the host loop starts the next round.
set -u
DEV=/dev/disk/by-id/virtio-cijit
IDLE=${CI_JIT_IDLE:-600}
for _ in $(seq 20); do [ -e "$DEV" ] && break; sleep 1; done
if [ ! -e "$DEV" ]; then echo "ci-jit: no config disk, maintenance boot"; exit 0; fi
CFG=$(tr -d '\0\n' < "$DEV")
if [ -z "$CFG" ]; then echo "ci-jit: empty config, powering off"; systemctl poweroff; exit 0; fi
cd /home/ci/runner-1 || { echo "ci-jit: runner folder missing"; systemctl poweroff; exit 1; }
LOG=/run/ci-jit-runner.log
runuser -u ci -- env HOME=/home/ci ./run.sh --jitconfig "$CFG" > "$LOG" 2>&1 &
PID=$!
tail -n +1 -f "$LOG" --pid=$PID &
waited=0
until grep -q "Running job" "$LOG" || ! kill -0 $PID 2>/dev/null; do
  sleep 5; waited=$((waited + 5))
  if [ "$waited" -ge "$IDLE" ]; then echo "ci-jit: no job in ${IDLE} s, powering off"; kill $PID; break; fi
done
wait $PID
echo "ci-jit: runner exited rc=$?, powering off"
systemctl poweroff
