import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";

import { bashCommand } from "../testing/bash-command";

const shell = await bashCommand();

function check(changes: Record<string, string | undefined>) {
  const digest = `sha256:${"a".repeat(64)}`;
  return spawnSync(
    shell,
    ["scripts/ci/deploy-private-delivery.sh", "--check"],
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
        "BASH_FUNC_curl%%": "() { exit 95; }",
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
