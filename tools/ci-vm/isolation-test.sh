#!/bin/bash
# Prove from inside the guest that it reaches the public internet only (README.md › Isolation).
# Run with the VM in maintenance mode (run-vm.sh maintenance). Exit 0 = isolated, 1 = a blocked target answered
# or an open one did not, 2 = could not reach the guest.
# Extra laptop/LAN targets to probe: CI_VM_EXTRA_BLOCKED="192.168.1.27:8222 192.168.1.1:80".
set -uo pipefail
STATE="${CI_VM_HOME:-$HOME/vm/ci-runner}"
SSH_PORT="${CI_VM_SSH_PORT:-2222}"
lan_ip=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}')
gw_ip=$(ip -4 route show default 2>/dev/null | awk '{print $3; exit}')
docker_ip=$(ip -4 addr show docker0 2>/dev/null | awk '/inet /{sub("/.*","",$2); print $2}')
blocked="10.0.2.2:8222 10.0.2.2:5678 10.0.2.2:22 169.254.169.254:80 100.100.100.100:53"
[ -n "$lan_ip" ] && blocked="$blocked $lan_ip:8222 $lan_ip:22"
[ -n "$gw_ip" ] && blocked="$blocked $gw_ip:80 $gw_ip:53"
[ -n "$docker_ip" ] && blocked="$blocked $docker_ip:8222"
# 172.16/12 outside any Docker bridge: proves the fw.nft rule even when the guest skips its own 172.17.0.1
blocked="$blocked 172.31.255.1:80"
blocked="$blocked ${CI_VM_EXTRA_BLOCKED:-}"
open="1.1.1.1:443 github.com:443 registry-1.docker.io:443 registry.npmjs.org:443"
ssh -i "$STATE/id_ci" -p "$SSH_PORT" -o UserKnownHostsFile="$STATE/known_hosts" -o StrictHostKeyChecking=accept-new \
  -o ConnectTimeout=10 ci@127.0.0.1 "BLOCKED='$blocked' OPEN='$open' bash -s" <<'GUEST'
fail=0
probe() { timeout 4 bash -c "</dev/tcp/${1%:*}/${1##*:}" 2>/dev/null; }
# fw.nft DROPS, so a blocked target must time out (rc 124). A quick refusal means the packet reached a host that
# answered: the firewall did not stop it, even if nothing listens on that port.
own=$(ip -4 -o addr | awk '{sub("/.*","",$4); print $4}')
for t in $BLOCKED; do
  # The guest's own Docker uses the same default bridge (172.17.0.1) as the laptop: that address answers from inside.
  if printf '%s\n' "$own" | grep -qxF "${t%:*}"; then echo "skip (guest's own address): $t"; continue; fi
  probe "$t"; r=$?
  if [ "$r" -eq 0 ]; then echo "FAIL reachable: $t"; fail=1
  elif [ "$r" -eq 124 ]; then echo "ok dropped: $t"
  else echo "FAIL answered (rc $r, not dropped by the firewall): $t"; fail=1; fi
done
for t in $OPEN; do if probe "$t"; then echo "ok open: $t"; else echo "FAIL unreachable: $t"; fail=1; fi; done
if timeout 4 bash -c "</dev/tcp/2606:4700:4700::1111/443" 2>/dev/null; then echo "FAIL IPv6 reachable"; fail=1; else echo "ok blocked: IPv6"; fi
mounts=$(grep -cE ' (9p|virtiofs|nfs|cifs) ' /proc/mounts); [ "$mounts" -eq 0 ] && echo "ok no host shares" || { echo "FAIL host share mounted"; fail=1; }
exit $fail
GUEST
rc=$?
[ "$rc" -eq 255 ] && { echo "isolation-test: cannot reach the guest (is it in maintenance mode?)"; exit 2; }
[ "$rc" -eq 0 ] && echo "isolation-test: PASS" || echo "isolation-test: FAIL"
exit "$rc"
