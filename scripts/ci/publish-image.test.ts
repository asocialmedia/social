import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const repository = "ghcr.io/asocialmedia/asm-web";
const amd64 = `sha256:${"a".repeat(64)}`;
const arm64 = `sha256:${"b".repeat(64)}`;
const index = `sha256:${"c".repeat(64)}`;

async function publish(availableArchitectures: string[], armDigest = arm64) {
  const workdir = await mkdtemp(path.join(tmpdir(), "asm-web-publish-"));
  try {
    const digestDir = path.join(workdir, "platform-digests");
    const mockDocker = path.join(workdir, "docker");
    const outputFile = path.join(workdir, "output");
    const commandLog = path.join(workdir, "commands");
    await mkdir(digestDir);
    await Promise.all([
      Bun.write(path.join(digestDir, "web-amd64.digest"), amd64 + "\n"),
      Bun.write(path.join(digestDir, "web-arm64.digest"), armDigest + "\n"),
      Bun.write(outputFile, ""),
      Bun.write(commandLog, ""),
      Bun.write(
        mockDocker,
        `#!/usr/bin/env bash
set -euo pipefail
printf '%s ' "$@" >> "$COMMAND_LOG"
printf '\\n' >> "$COMMAND_LOG"
if [[ $3 == create ]]; then
  [[ $4 == --metadata-file ]]
  printf '%s\\n' '{"containerimage.descriptor":{"digest":"${index}"}}' > "$5"
else
  [[ $3 == inspect && $4 == --raw ]]
  printf '%s\\n' '${JSON.stringify({
    manifests: [
      ...availableArchitectures.map((architecture) => ({
        platform: { architecture, os: "linux" },
      })),
      { platform: { architecture: "unknown", os: "unknown" } },
    ],
  })}'
fi
`
      ),
    ]);
    await chmod(mockDocker, 0o755);
    const process = Bun.spawn(
      ["bash", path.join(import.meta.dir, "publish-image.sh")],
      {
        cwd: workdir,
        env: {
          ...Bun.env,
          COMMAND_LOG: commandLog,
          GITHUB_OUTPUT: outputFile,
          IMAGE_TAGS: `${repository}:latest\n${repository}:web-v1.0.0`,
          PATH: `${workdir}:${Bun.env.PATH}`,
          IMAGE_APP: "web",
          IMAGE_REPOSITORY: repository,
        },
        stderr: "ignore",
        stdout: "ignore",
      }
    );
    const exitCode = await process.exited;
    return {
      commands: await Bun.file(commandLog).text(),
      exitCode,
      output: await Bun.file(outputFile).text(),
    };
  } finally {
    await rm(workdir, { force: true, recursive: true });
  }
}

test("publishes both native image digests and hands off the index digest", async () => {
  const result = await publish(["arm64", "amd64"]);
  expect(result.exitCode).toBe(0);
  expect(result.commands).toContain(
    `--tag ${repository}:latest --tag ${repository}:web-v1.0.0 ${repository}@${amd64} ${repository}@${arm64}`
  );
  expect(result.commands).toContain(`inspect --raw ${repository}@${index}`);
  expect(result.output).toBe(`digest=${index}\n`);
});

test("does not hand off an index missing a target architecture", async () => {
  const result = await publish(["amd64"]);
  expect(result.exitCode).toBe(1);
  expect(result.output).toBe("");
});

test("rejects invalid artifacts before publishing", async () => {
  const result = await publish(["amd64", "arm64"], "invalid");
  expect(result.exitCode).toBe(1);
  expect(result.commands).toBe("");
});
