import argparse
import base64
import ipaddress
import json
import os
import subprocess
from pathlib import Path

addresses = {
    "alpha": "10.77.42.1",
    "beta": "10.77.42.2",
    "delta": "10.77.42.3",
    "temporary": "10.77.42.4",
}
flows = {
    ("alpha", "beta"): (6379, 3016),
    ("beta", "alpha"): (3001, 5432),
    ("beta", "delta"): (13015,),
    ("beta", "temporary"): (13015,),
}


def render(host, private, peers):
    public = subprocess.run(
        ["wg", "pubkey"], input=private, text=True, check=True, capture_output=True
    ).stdout.strip()
    seen = {public}
    links = {other for pair in flows if host in pair for other in pair if other != host}
    if not peers or not set(peers) <= links:
        raise ValueError("Unexpected or empty peer list")
    config = [
        "[Interface]",
        f"Address = {addresses[host]}/32",
        "ListenPort = 51820",
        f"PrivateKey = {private}",
        "PreUp = nft -f /etc/wireguard/asm.nft",
        "PostDown = nft delete table inet asm_private",
    ]
    for name, peer in peers.items():
        key = peer["public"]
        raw = base64.b64decode(key, validate=True)
        if (
            len(raw) != 32
            or not any(raw)
            or key in seen
            or base64.b64encode(raw).decode() != key
        ):
            raise ValueError("Invalid or duplicate peer key")
        seen.add(key)
        config.extend(
            ["", "[Peer]", f"PublicKey = {key}", f"AllowedIPs = {addresses[name]}/32"]
        )
        if "endpoint" in peer:
            endpoint = ipaddress.IPv4Address(peer["endpoint"])
            config.extend([f"Endpoint = {endpoint}:51820", "PersistentKeepalive = 25"])
        elif name == "beta":
            raise ValueError("Spokes require a Beta endpoint")
    rules = ["table inet asm_private {"]
    for inbound in (True, False):
        hook, interface, field = (
            ("input", "iifname", "saddr") if inbound else ("output", "oifname", "daddr")
        )
        rules.append(
            f" chain {hook} {{ type filter hook {hook} priority -10; policy accept;"
        )
        rules.append(f'  {interface} != "asm" return')
        rules.append("  ct state established,related accept")
        for peer in peers:
            ports = flows.get((peer, host) if inbound else (host, peer))
            if ports:
                allowed = ", ".join(map(str, ports))
                rules.append(
                    f"  ip {field} {addresses[peer]} tcp dport {{ {allowed} }} accept"
                )
        rules.extend(["  drop", " }"])
    rules.extend(
        [
            " chain forward { type filter hook forward priority -10; policy accept;",
            '  iifname "asm" drop',
            '  oifname "asm" drop',
            " }",
            "}",
        ]
    )
    return "\n".join(config) + "\n", "\n".join(rules) + "\n"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("host", choices=addresses)
    parser.add_argument("key", type=Path)
    parser.add_argument("peers", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.key.stat().st_mode & 0o077:
        raise ValueError("Private key must only be accessible to its owner")
    key = args.key.read_text().strip()
    if len(base64.b64decode(key, validate=True)) != 32:
        raise ValueError("Invalid private key")
    config, rules = render(args.host, key, json.loads(args.peers.read_text()))
    os.umask(0o077)
    args.output.mkdir(mode=0o700)
    (args.output / "asm.nft").write_text(rules)
    (args.output / "asm.conf").write_text(config)


if __name__ == "__main__":
    main()
