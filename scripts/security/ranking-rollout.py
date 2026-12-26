import fcntl
import http.client
import json
import os
import signal
import socket
import sys
import time
from pathlib import Path

control = os.environ["ROLLOUT_SOCKET"]
stable, candidate = (int(os.environ[key]) for key in ("STABLE_PORT", "CANDIDATE_PORT"))
interval = float(os.getenv("ROLLOUT_INTERVAL_SECONDS", "5"))
samples = int(os.getenv("ROLLOUT_SAMPLES", "12"))


def command(line):
    with socket.socket(socket.AF_UNIX) as client:
        client.settimeout(3)
        client.connect(control)
        client.sendall((line + "\n").encode())
        client.shutdown(socket.SHUT_WR)
        if client.makefile("rb").read().strip():
            raise RuntimeError("Proxy rejected weight update")


def shift(percent):
    if percent == 0:
        command("set weight ranking/stable 100")
    command(f"set weight ranking/candidate {percent}")
    if percent:
        command(f"set weight ranking/stable {100 - percent}")
    print(f"Candidate weight {percent}%", flush=True)


def probe(port):
    token = Path(os.environ["ROLLOUT_TOKEN_FILE"]).read_text().strip()
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
    task = {"config": {"pageSize": 2}, "rows": [[1, [], []], [2, [], []]]}
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=1)
    try:
        connection.request("POST", "/v1/rank", json.dumps(task), headers)
        response = connection.getresponse()
        if response.status != 200 or json.loads(response.read(256)) not in (
            [0, 1],
            [1, 0],
        ):
            raise RuntimeError("Ranking probe failed")
    finally:
        connection.close()


def stop(*_):
    raise SystemExit(1)


def run():
    if stable == candidate or not 0.05 <= interval <= 300 or not 1 <= samples <= 600:
        raise ValueError("Invalid rollout configuration")
    signal.signal(signal.SIGTERM, stop)
    if sys.argv[1:] == ["--rollback"]:
        shift(0)
        return
    if sys.argv[1:]:
        raise ValueError("Only --rollback is supported")
    probe(stable)
    committed = False
    try:
        probe(candidate)
        for percent in (5, 25, 50, 100):
            shift(percent)
            for _ in range(samples):
                time.sleep(interval)
                probe(candidate)
                probe(stable)
                probe(int(os.environ["ROLLOUT_PORT"]))
        committed = True
    finally:
        if not committed:
            shift(0)


with open(control + ".lock", "a", encoding="utf-8") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    run()
