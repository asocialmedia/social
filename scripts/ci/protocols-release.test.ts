import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { bashCommand } from "../testing/runner/bash-command";

const repositoryRoot = path.resolve(import.meta.dir, "../..");

async function runMetadataScript(
  script: string,
  env: Record<string, string>,
  args = ["protocols"]
) {
  const directory = await mkdtemp(path.join(tmpdir(), "asm-protocols-ci-"));
  const output = path.join(directory, "outputs");
  try {
    const child = Bun.spawn([await bashCommand(), script, ...args], {
      cwd: repositoryRoot,
      env: { ...process.env, ...env, GITHUB_OUTPUT: output },
      stderr: "pipe",
      stdout: "pipe",
    });
    expect(await child.exited).toBe(0);
    return Object.fromEntries(
      (await readFile(output, "utf8"))
        .trim()
        .split("\n")
        .map((line) => {
          const separator = line.indexOf("=");
          return [line.slice(0, separator), line.slice(separator + 1)];
        })
    );
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

test.each([
  ["protocols", "apps"],
  ["classifier", "services"],
])(
  "%s image tags follow the workspace manifest version",
  async (app, directory) => {
    const manifest: { version: string } = await Bun.file(
      path.join(repositoryRoot, directory, app, "package.json")
    ).json();
    const outputs = await runMetadataScript("scripts/ci/app-version.sh", {}, [
      app,
    ]);
    expect(outputs.app_version).toBe(manifest.version);
    expect(outputs.tag_name).toBe(`${app}-v${manifest.version}`);
  }
);

test("configured protocols deployments use their own Dokploy target", async () => {
  const outputs = await runMetadataScript(
    "scripts/ci/resolve-deploy-targets.sh",
    {
      DOKPLOY_API_TOKEN: "test-token",
      DOKPLOY_API_URL: "https://dokploy.example.test",
      DOKPLOY_AUTH_APP_ID: "auth-app",
      DOKPLOY_PROTOCOLS_APP_ID: "protocols-app",
      PROTOCOLS_HEALTH_URL: "https://protocols.example.test/health",
    }
  );
  expect(outputs.app_id).toBe("protocols-app");
  expect(outputs.deploy_enabled).toBe("true");
  expect(outputs.health_url).toBe("https://protocols.example.test/health");
});

test("image publishing does not require a configured protocols deployment", async () => {
  const outputs = await runMetadataScript(
    "scripts/ci/resolve-deploy-targets.sh",
    {
      DOKPLOY_API_TOKEN: "",
      DOKPLOY_API_URL: "",
      DOKPLOY_PROTOCOLS_APP_ID: "",
      PROTOCOLS_HEALTH_URL: "",
    }
  );
  expect(outputs.deploy_enabled).toBe("false");
  expect(outputs.health_enabled).toBe("false");
});

test.each([
  ["web", "primary", "", "DOKPLOY"],
  ["web", "primary", "true", "DOKPLOY_LINODE"],
  ["protocols", "primary", "false", "DOKPLOY"],
  ["protocols", "primary", "true", "DOKPLOY_LINODE"],
  ["protocols", "us-east", "false", "DOKPLOY_US_EAST"],
  ["protocols", "us-east", "true", "DOKPLOY_US_EAST"],
  ["auth", "primary", "true", "DOKPLOY"],
  ["media", "primary", "true", "DOKPLOY"],
])(
  "routes %s (%s) with Linode set to %s",
  async (app, region, enabled, site) => {
    const outputs = await runMetadataScript(
      "scripts/ci/resolve-deploy-targets.sh",
      { DOKPLOY_LINODE_ENABLED: enabled },
      ["--site", app, region]
    );
    expect(outputs.prefix).toBe(site);
    expect(outputs.app_prefix).toBe(site);
  }
);

test("old-primary uses the original Dokploy instance with its worker app ID", async () => {
  const outputs = await runMetadataScript(
    "scripts/ci/resolve-deploy-targets.sh",
    { DOKPLOY_LINODE_ENABLED: "true" },
    ["--site", "protocols", "old-primary"]
  );
  expect(outputs.prefix).toBe("DOKPLOY");
  expect(outputs.app_prefix).toBe("DOKPLOY_OLD_PRIMARY");
});
