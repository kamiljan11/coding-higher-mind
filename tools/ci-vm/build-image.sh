#!/bin/bash
# Build the CI VM image from scratch (README.md › Rebuild). Use after a suspected compromise, for a new laptop,
# or when the image drifts. Nothing from the old image is reused; the old image is kept as disk.prev.qcow2.
#
#   1. Ubuntu 24.04 cloud image, checked against SHA256SUMS signed with the Ubuntu cloud image key (keyring from the
#      Ubuntu package ubuntu-cloudimage-keyring).
#   2. GitHub Actions runner tarball: its sha256 is read from the official release notes and checked in the guest.
#   3. cloud-init seed (guest/user-data.tmpl): user ci, Docker, CI tools, ci-jit.service, cloud-init disabled after.
#   4. First boot with the seed; the guest powers itself off when done; then disk.new.qcow2 -> disk.qcow2.
#
# Usage: build-image.sh [RUNNER_VERSION]   (default: latest runner release). Stop ci-vm.service first.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
STATE="${CI_VM_HOME:-$HOME/vm/ci-runner}"
IMG_URL="https://cloud-images.ubuntu.com/noble/current"
IMG="noble-server-cloudimg-amd64.img"
KEYRING=/usr/share/keyrings/ubuntu-cloudimage-keyring.gpg
mkdir -p "$STATE/dl" "$STATE/build"
cd "$STATE"

for unit in ci-vm.service ci-vm-2.service; do  # a unit idle between jobs has no qemu: check the units too
  if systemctl --user is-active --quiet "$unit"; then echo "build-image: $unit is running; systemctl --user stop ci-vm.service ci-vm-2.service first"; exit 2; fi
done
if pgrep -x qemu-system-x86 >/dev/null; then echo "build-image: a VM is running; systemctl --user stop ci-vm.service ci-vm-2.service first"; exit 2; fi

echo "build-image: 1/4 Ubuntu cloud image"
curl -fsSL --connect-timeout 20 --max-time 120 -o dl/SHA256SUMS "$IMG_URL/SHA256SUMS"
curl -fsSL --connect-timeout 20 --max-time 120 -o dl/SHA256SUMS.gpg "$IMG_URL/SHA256SUMS.gpg"
gpgv --keyring "$KEYRING" dl/SHA256SUMS.gpg dl/SHA256SUMS
want=$(awk -v f="*$IMG" '$2==f {print $1}' dl/SHA256SUMS)
[ -n "$want" ] || { echo "build-image: $IMG not in SHA256SUMS"; exit 2; }
if [ ! -f "dl/$IMG" ] || [ "$(sha256sum "dl/$IMG" | cut -d' ' -f1)" != "$want" ]; then
  curl -fL --connect-timeout 20 --max-time 1800 -o "dl/$IMG" "$IMG_URL/$IMG"
fi
[ "$(sha256sum "dl/$IMG" | cut -d' ' -f1)" = "$want" ] || { echo "build-image: image checksum mismatch"; exit 2; }

echo "build-image: 2/4 runner release"
ver="${1:-}"
if [ -z "$ver" ]; then
  ver=$(curl -fsSL --connect-timeout 20 --max-time 60 https://api.github.com/repos/actions/runner/releases/latest | python3 -c 'import json,sys; print(json.load(sys.stdin)["tag_name"].lstrip("v"))')
fi
notes=$(curl -fsSL --connect-timeout 20 --max-time 60 "https://api.github.com/repos/actions/runner/releases/tags/v$ver" | python3 -c 'import json,sys; print(json.load(sys.stdin)["body"])')
runner_sha=$(printf '%s\n' "$notes" | grep -A0 "actions-runner-linux-x64-$ver.tar.gz" | grep -oE '[0-9a-f]{64}' | head -1 || true)
if [ -z "$runner_sha" ]; then  # notes list the hash on a <!-- BEGIN SHA linux-x64 --> line
  runner_sha=$(printf '%s\n' "$notes" | grep -oE 'BEGIN SHA linux-x64 -->[0-9a-f]{64}' | grep -oE '[0-9a-f]{64}' | head -1 || true)
fi
[ -n "$runner_sha" ] || { echo "build-image: no sha256 for runner $ver in the release notes"; exit 2; }
echo "build-image: runner $ver sha256 $runner_sha"

echo "build-image: 3/4 seed"
[ -f id_ci ] || ssh-keygen -q -t ed25519 -N '' -C ci-vm -f id_ci
pub=$(cat id_ci.pub)
python3 - "$HERE/guest/user-data.tmpl" build/user-data "$pub" "$ver" "$runner_sha" "$HERE/guest/ci-jit.sh" "$HERE/guest/ci-jit.service" <<'PY'
import sys
tmpl, out, pub, ver, sha, jit_sh, jit_unit = sys.argv[1:8]
def indent(path):
    return "".join("      " + line for line in open(path).read().splitlines(True))
text = open(tmpl).read()
for key, val in {"@SSH_PUBKEY@": pub, "@RUNNER_VERSION@": ver, "@RUNNER_SHA256@": sha,
                 "@CI_JIT_SH@": indent(jit_sh), "@CI_JIT_SERVICE@": indent(jit_unit)}.items():
    text = text.replace(key, val)
left = [k for k in ("@SSH_PUBKEY@", "@RUNNER_VERSION@", "@RUNNER_SHA256@", "@CI_JIT_SH@", "@CI_JIT_SERVICE@") if k in text]
if left:
    sys.exit(f"build-image: unfilled placeholders {left}")
open(out, "w").write(text)
PY
cp "$HERE/guest/network-config" build/network-config
printf 'instance-id: ci-vm-%s\nlocal-hostname: ci-vm\n' "$(date +%s)" > build/meta-data
rm -f build/seed.iso
xorriso -as mkisofs -quiet -output build/seed.iso -volid cidata -joliet -rock build/user-data build/meta-data build/network-config

echo "build-image: 4/4 first boot (takes a few minutes, the guest powers off when done)"
rm -f disk.new.qcow2
qemu-img convert -O qcow2 "dl/$IMG" disk.new.qcow2
qemu-img resize -q disk.new.qcow2 30G
: > console.log
timeout 30m "$HERE/run-vm.sh" build "$STATE/disk.new.qcow2" "$STATE/build/seed.iso" || echo "build-image: first boot ended rc=$? (checked below)"
if grep -aq "ci-image-failed" console.log; then echo "build-image: a step failed in the guest (runner sha, apt, tar), see $STATE/console.log; old image untouched"; exit 1; fi
grep -aq "ci-image-ready" console.log || { echo "build-image: guest did not report ci-image-ready, see $STATE/console.log; old image untouched"; exit 1; }
[ -f disk.qcow2 ] && mv disk.qcow2 disk.prev.qcow2
mv disk.new.qcow2 disk.qcow2
rm -f known_hosts
echo "build-image: done. New image $STATE/disk.qcow2 (previous: disk.prev.qcow2). Next: isolation-test.sh, then systemctl --user start ci-vm.service"
