set -euo pipefail
umask 077
bin=${CARGO_TARGET_DIR:-.cache/cargo}/release
test -x "$bin/recsys" && test -x "$bin/scheduler"
unshare --user --map-root-user --net env -i PATH="$PATH" bash -eu -c '
ip link set lo up
exec python3 -I - "$1"
' ranking-restart "$bin" <<'PY'
import concurrent.futures
import http.client
import json
import os
import pathlib
import secrets
import signal
import subprocess
import sys
import tempfile
import time

binaries = pathlib.Path(sys.argv[1]).resolve()
worker, primary, standby = 3015, 3016, 3017
processes = []
worker_token, scheduler_token = secrets.token_hex(32), secrets.token_hex(32)


def spawn(*args, **environment):
    process = subprocess.Popen(args, env=dict(PATH=os.environ["PATH"], **environment),
                               cwd=directory, stdout=subprocess.DEVNULL)
    processes.append(process)
    return process


def stop(process):
    if process.poll() is None:
        process.kill()
    process.wait(timeout=3)


def redis(*args):
    return subprocess.check_output(["redis-cli", "--raw", *args],
                                   stderr=subprocess.DEVNULL).decode().strip()


def wait_for(check, timeout=5):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            if check():
                return
        except (OSError, subprocess.CalledProcessError, http.client.HTTPException):
            pass
        time.sleep(0.01)
    raise RuntimeError("Readiness or recovery deadline missed")


def request(port, path="ready", seed=0):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
    try:
        if path == "ready":
            connection.request("GET", "/ready")
        else:
            data = {"config": {"pageSize": 4, "maxSingleAuthorShare": 1},
                    "rows": [[seed + i, [], []] for i in range(4)]}
            token = worker_token if port == worker else scheduler_token
            connection.request("POST", "/v1/" + path, json.dumps(data),
                               {"Content-Type": "application/json", "Authorization": "Bearer " + token})
        response = connection.getresponse()
        body = response.read()
        return response.status, json.loads(body) if response.status == 200 else None
    finally:
        connection.close()


def start(port):
    env = dict(PORT=str(port), RECSYS_API_TOKEN=worker_token)
    if port == worker:
        process = spawn(binaries / "recsys", **env)
    else:
        process = spawn(binaries / "scheduler", **env, SCHEDULER_API_TOKEN=scheduler_token,
                        RECSYS_WORKERS="http://127.0.0.1:3015", REDIS_URL="redis://127.0.0.1:6379")
    wait_for(lambda: request(port)[0] == 200)
    assert process.poll() is None
    return process


def drill():
    spawn("redis-server", "--save", "", "--appendonly", "no", "--bind", "127.0.0.1")
    wait_for(lambda: redis("ping") == "PONG")
    ranker = start(worker)
    scheduler = start(primary)
    start(standby)
    order = request(worker, "rank")
    assert order[0] == 200 and sorted(order[1]) == list(range(4))
    assert request(primary, "rank") == request(standby, "rank") == order
    stop(ranker)
    assert request(primary, "rank", 10) == order
    assert request(primary, "prepare", 10)[0] == 503
    print("Live fallback matched control. Unavailable background work returned 503.")
    began = time.monotonic()
    ranker = start(worker)
    wait_for(lambda: request(primary, "prepare", 10) == order, 12)
    print("Ranker recovery in ms", round((time.monotonic() - began) * 1000))
    ranker.send_signal(signal.SIGSTOP)
    with concurrent.futures.ThreadPoolExecutor(1) as executor:
        held = executor.submit(request, primary, "prepare", 20)

        def pending():
            keys = redis("keys", "asm:rank:v2:prepare:*").splitlines()
            values = [redis("get", key) for key in keys]
            return any(value and not value.startswith("[") for value in values)

        wait_for(pending, 0.4)
        stop(scheduler)
        ranker.send_signal(signal.SIGCONT)
        try:
            held.result()
        except (OSError, http.client.HTTPException):
            pass
        else:
            raise AssertionError("Expected an interrupted scheduler request")
    began = time.monotonic()
    assert request(standby, "prepare", 20)[0] == 503
    assert request(standby, "rank", 30) == order
    start(primary)
    assert request(primary, "rank", 40) == order
    wait_for(lambda: request(standby, "prepare", 20) == order, 4)
    assert request(primary, "prepare", 20) == order
    print("Orphaned preparation recovered in ms", round((time.monotonic() - began) * 1000))
    with concurrent.futures.ThreadPoolExecutor(6) as executor:
        results = list(executor.map(lambda i: request(primary if i % 2 else standby, "rank", 50), range(24)))
    assert all(result == order for result in results)
    assert not pending()
    assert all(child.poll() is None for child in processes[-2:])
    print("Both schedulers returned the control permutation for 24 concurrent requests.")


with tempfile.TemporaryDirectory() as directory:
    try:
        drill()
    finally:
        for child in reversed(processes):
            stop(child)
PY
