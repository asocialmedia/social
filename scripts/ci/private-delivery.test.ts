import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bashCommand } from "../testing/runner/bash-command";

const shell = await bashCommand();

function check(changes: Record<string, string | undefined>, deploy = false) {
  const digest = `sha256:${"a".repeat(64)}`;
  return spawnSync(
    shell,
    ["scripts/ci/deploy-private-delivery.sh", ...(deploy ? [] : ["--check"])],
    {
      env: {
        PATH: process.env.PATH,
        DOKPLOY_API_URL: "https://linode.przknv.cc",
        DOKPLOY_API_TOKEN: "test-only",
        RELAY_APP_ID: "one",
        DIRECTORY_APP_ID: "two",
        RELAY_DIGEST: digest,
        DIRECTORY_DIGEST: digest,
        ...changes,
        "BASH_FUNC_curl%%": deploy ? undefined : "() { exit 95; }",
      },
      encoding: "utf8",
    }
  );
}

test("wrong hosts, reused app IDs and mutable relay tags fail before Dokploy access", () => {
  for (const changes of [
    { DOKPLOY_API_URL: "https://tdash.przknv.cc" },
    { DOKPLOY_API_URL: "https://linode.przknv.cc.example.org" },
    { DIRECTORY_APP_ID: "one" },
    { RELAY_DIGEST: "latest" },
  ]) {
    const result = check(changes);
    expect(result.status).toBe(1);
    expect(result.stderr).not.toContain("curl exit");
  }
});

test("both destinations pass before a write and a failed relay blocks directory deployment", () => {
  for (const scenario of ["invalid", "failed", "done"]) {
    const folder = mkdtempSync(join(tmpdir(), "delivery-"));
    try {
      writeFileSync(join(folder, "sleep"), "#!/bin/sh\nexit 0\n", {
        mode: 0o755,
      });
      writeFileSync(
        join(folder, "curl"),
        `#!/bin/bash
set -eu
cd "$FIXTURE"
while (($#)); do
  case "$1" in
    --output) shift; out=$1 ;;
    applicationId=*) id=\${1#*=} ;;
    -d) shift; data=$1 ;;
  esac
  shift
done
if [[ -n \${data:-} ]]; then
  id=$(jq -r .applicationId <<<"$data")
  echo "$id" >> writes
  if jq -e .dockerImage <<<"$data" > /dev/null; then
    jq '.dockerImage' <<<"$data" > "$id.image"
  else
    touch "$id.done"
  fi
  echo '{}' > "$out"
else
  jq --arg id "$id" --arg status "$SCENARIO" '
    if $id == "directory" and $status == "invalid" then .ports = [80] else . end
  ' "$id.json" > "$out"
  if [[ -f "$id.done" ]]; then
    jq --arg status "$SCENARIO" --slurpfile image "$id.image" '.dockerImage=$image[0] | .deployments=[{deploymentId:"new",status:$status}]' "$out" > tmp
    mv tmp "$out"
  fi
fi
printf 200
`,
        { mode: 0o755 }
      );
      for (const id of ["relay", "directory"]) {
        const mounts = [
          ["/data", id + "-data"],
          ["/run/asm-relay", "relay-ipc"],
          ["/run/asm-directory", "directory-ipc"],
        ].map(([mountPath, name]) => ({
          mountPath,
          type: "volume",
          volumeName: `asm-private-${name}-v1`,
        }));
        writeFileSync(
          join(folder, id + ".json"),
          JSON.stringify({
            applicationId: id,
            deployments: [],
            dockerImage: `ghcr.io/asocialmedia/asm-${id}:pending`,
            domains: [],
            env: "ASM_PRIVATE_TRANSPORT=unix",
            mounts,
            name: id === "relay" ? "ASM Relay" : "ASM Directory",
            ports: [],
            replicas: 1,
            sourceType: "docker",
          })
        );
      }
      const writes = join(folder, "writes");
      writeFileSync(writes, "");
      const result = check(
        {
          FIXTURE: folder,
          SCENARIO: scenario,
          PATH: folder + ":" + process.env.PATH,
          RELAY_APP_ID: "relay",
          DIRECTORY_APP_ID: "directory",
        },
        true
      );
      expect(result.status).toBe(scenario === "done" ? 0 : 1);
      expect(readFileSync(writes, "utf8")).toBe(
        {
          invalid: "",
          failed: "relay\nrelay\n",
          done: "relay\nrelay\ndirectory\ndirectory\n",
        }[scenario] ?? ""
      );
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
});
