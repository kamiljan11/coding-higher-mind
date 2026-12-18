#!/bin/bash
# Tests for the res-broker drain check in run-vm.sh (the drained() function only; systemctl is stubbed).
# Run: bash ~/.claude/tools/ci-vm/test_drain.sh
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fail=0
check() { local name=$1; shift; if "$@"; then echo "ok   $name"; else echo "FAIL $name"; fail=1; fi; }
not() { ! "$@"; }

# shellcheck disable=SC1090  # the function is cut out of run-vm.sh on purpose: the test runs the real code
source <(sed -n '/^drain_valid() {/,/^}/p; /^last_save() {/,/^}/p; /^drained() {/,/^}/p' "$HERE/run-vm.sh")
declare -F drained >/dev/null || { echo "FAIL drained() not found in run-vm.sh"; exit 1; }

ACTIVE=2
systemctl() { for ((i = 0; i < ACTIVE; i++)); do echo "ci-vm-$i.service loaded active running x"; done; }
export RESBROKER_STATE=$T
export STATE=/srv/ci/ci-runner
mkdir -p "$T/drain"
f=$T/drain/ci-runner

check "no file -> not drained" not drained
echo "$(( $(date +%s) + 600 )) abc123" > "$f"
check "valid drain with another runner active -> drained" drained
check "obeyed drain is acknowledged for the broker" test "$(cat "$f.ack")" = abc123
ACTIVE=1
check "last active runner ignores the drain (client-app keeps one)" not drained
check "refused drain has no ack (broker keeps counting this runner)" test ! -e "$f.ack"
echo "$(( $(date +%s) + 1800 )) abc123 last" > "$f"
check "last-runner drain (<= 1 h) obeyed with no other runner" drained
check "last-runner drain is acknowledged" test "$(cat "$f.ack")" = abc123
echo "$(( $(date +%s) + 7200 )) abc123 last" > "$f"
last_since=""; last_end=0
check "last-runner drain over 1 h ahead -> refused" not drained
check "refused last-runner drain has no ack" test ! -e "$f.ack"
# the runner bounds the window itself: a file renewed forever (broker bug, any process) stops after 1 h
last_since=$(( $(date +%s) - 3601 )); last_end=0
echo "$(( $(date +%s) + 1800 )) abc123 last" > "$f"
check "renewed last-runner drain stops after 1 h from the first obeyed pass" not drained
check "then 30 min of jobs: a new last-runner drain is refused" not drained
last_end=$(( $(date +%s) - 1801 ))
check "after 30 min of jobs a new last-runner drain is obeyed" drained
export last_since=""; export last_end=0   # read by drained() in the checks below
# the window survives a restart of the service: state in $STATE/.last-drain
SAVED=$STATE; STATE=$T/runner; mkdir -p "$STATE"; f=$T/drain/runner
echo "$(( $(date +%s) + 1800 )) abc123 last" > "$f"
check "last-runner drain obeyed (window state saved)" drained
last_since=$(( $(date +%s) - 3601 )); last_save; unset last_since last_end   # restart: process variables gone
check "after a restart the saved window still ends the drain at 1 h" not drained
unset last_since last_end   # restart again, now inside the 30-min gap the previous pass saved
echo "$(( $(date +%s) + 1800 )) other last" > "$f"
check "after a restart inside the 30-min gap a new last-runner drain is refused" not drained
check "the gap is read back as an end, not as an open window" test "$(cat "$STATE/.last-drain" | cut -d' ' -f1)" = "-"
rm -f "$T/drain/runner" "$T/drain/runner.ack"; STATE=$SAVED; f=$T/drain/ci-runner; export last_since=""; export last_end=0
ACTIVE=2
echo "$(( $(date +%s) - 1 )) abc123" > "$f"
check "expired drain -> not drained" not drained
echo "$(( $(date +%s) + 5 * 3600 )) abc123" > "$f"
check "drain over 4 h ahead is ignored" not drained
echo "garbage" > "$f"
check "garbage file -> not drained" not drained
echo "0$(( $(date +%s) + 600 )) abc123" > "$f"
check "expiry with a leading zero (octal in bash) -> refused, no crash" not drained
echo "0$(( $(date +%s) + 600 )) abc123 last" > "$f"
check "same for a last-runner drain" not drained
export STATE=/srv/ci/ci-runner-2
echo "$(( $(date +%s) + 600 )) abc123" > "$f"
check "drain of the other runner does not stop this one" not drained
echo "$(( $(date +%s) + 600 )) abc123" > "$T/drain/ci-runner-2"
export STATE=/srv/ci/ci-runner
echo "$(( $(date +%s) + 600 )) abc123" > "$f"
check "both runners drained (broker wrong): neither obeys, client-app keeps CI" not drained
export STATE=/srv/ci/ci-runner-2
check "same from the other runner" not drained
ACTIVE=3
check "third runner active and undrained -> drain obeyed" drained
exit $fail
