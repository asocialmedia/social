set -euo pipefail
umask 077
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT
for host in alpha beta delta temporary; do
  wg genkey >"$dir/$host.key"
  wg pubkey <"$dir/$host.key" >"$dir/$host.pub"
done
python3 - "$dir" <<'PY'
import json,sys
from pathlib import Path
root=Path(sys.argv[1])
peers={}
for name in ("alpha","delta","temporary"):
    peers[name]={"public":(root/f"{name}.pub").read_text().strip()}
    (root/f"{name}.json").write_text(json.dumps({"beta":{"public":(root/"beta.pub").read_text().strip(),"endpoint":"127.0.0.1"}}))
(root/"beta.json").write_text(json.dumps(peers))
PY
for host in alpha beta delta temporary; do
  python3 scripts/security/private-network.py "$host" "$dir/$host.key" "$dir/$host.json" "$dir/$host"
  sed -E "/^(Address|PreUp|PostDown) = /d" "$dir/$host/asm.conf" >"$dir/$host.stripped"
  [[ $(stat -c %a "$dir/$host/asm.conf") == 600 ]]
done
if python3 scripts/security/private-network.py temporary "$dir/temporary.key" "$dir/beta.json" "$dir/bad" 2>/dev/null; then exit 1; fi
if [[ ${1:-} == --render-only ]]; then exit 0; fi
unshare --user --map-root-user --net --mount-proc --pid --fork --kill-child bash -seu -- "$dir" <<'NET'
dir=$1
ip link set lo up
for host in beta temporary; do
  unshare --net sleep 30 &
  pid=$!
  if [[ $host == beta ]]; then beta=$pid; address=10.77.42.2; else temporary=$pid; address=10.77.42.4; fi
  for ((i=0;i<50;i++)); do
    if [[ $(readlink "/proc/$pid/ns/net") != "$(readlink /proc/self/ns/net)" ]]; then break; fi
    sleep .02
  done
  ip link add asm type wireguard
  if [[ $host == temporary ]]; then sed -i 's/ListenPort = 51820/ListenPort = 51821/' "$dir/$host.stripped"; fi
  wg setconf asm "$dir/$host.stripped"
  ip link set asm netns "$pid"
  nsenter -t "$pid" -n nft -f "$dir/$host/asm.nft"
  nsenter -t "$pid" -n ip addr add "$address/32" dev asm
  nsenter -t "$pid" -n ip link set asm up
  nsenter -t "$pid" -n ip route add 10.77.42.0/24 dev asm
done
nsenter -t "$temporary" -n python3 -m http.server 13015 --bind 10.77.42.4 --directory "$dir/empty" >/dev/null 2>&1 &
nsenter -t "$beta" -n python3 -m http.server 5432 --bind 10.77.42.2 --directory "$dir/empty" >/dev/null 2>&1 &
mkdir "$dir/empty"
sleep .3
nsenter -t "$beta" -n curl --noproxy '*' --max-time 3 -fsS http://10.77.42.4:13015/ >/dev/null
if nsenter -t "$temporary" -n curl --noproxy '*' --max-time 1 -fs http://10.77.42.2:5432/ >/dev/null; then exit 1; fi
echo "WireGuard ranking connection succeeded and reverse database connection was denied"
NET
