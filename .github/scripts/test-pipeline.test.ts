import { expect, test } from "bun:test";
import path from "node:path";

interface Step {
  name?: string;
  run?: string;
  uses?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
}

interface Job {
  name?: string;
  needs?: string | string[];
  env?: Record<string, string>;
  services?: Record<string, { image: string; ports?: string[] }>;
  steps: Step[];
  strategy?: { "max-parallel": number; matrix: { shard: number[] } };
}

const root = path.resolve(import.meta.dir, "../..");
const workflow = Bun.YAML.parse(
  await Bun.file(path.join(root, ".github/workflows/ci.yml")).text()
) as { jobs: Record<string, Job> };
const { jobs } = workflow;

test("web images build natively and publish only after both architectures and Prisma", () => {
  const web = jobs["build-web"];
  const publish = jobs["publish-web"];
  expect(web.strategy?.matrix).toEqual({
    include: [
      { arch: "amd64", runner: "ubuntu-26.04" },
      { arch: "arm64", runner: "ubuntu-24.04-arm" },
    ],
  });
  expect(web.needs).not.toContain("prisma-sync");
  expect(web.steps.some((step) => step.uses?.includes("setup-qemu"))).toBe(
    false
  );
  const build = web.steps.find((step) =>
    step.uses?.startsWith("docker/build-push-action@")
  );
  expect(build?.with?.platforms).toBe(`linux/\${{ matrix.arch }}`);
  expect(build?.with?.outputs).toContain("push-by-digest=true");
  expect(publish.needs).toContain("build-web");
  expect(publish.needs).toContain("prisma-sync");
  expect(jobs["create-release"].needs).toContain("publish-web");
  expect(jobs["cleanup-old-images"].needs).toContain("publish-web");
});

test("the existing required check waits for lint, both unit shards and integration tests", () => {
  expect(jobs.quality.name).toBe("Lint and Typecheck");
  expect(jobs.quality.needs).toEqual([
    "detect-pr-merge",
    "lint-types",
    "rust-checks",
    "unit-tests",
    "integration-tests",
  ]);
});

test.each(["success", "failure", "cancelled", "skipped"])(
  "the quality gate handles an integration result of %s",
  async (result) => {
    const gate = jobs.quality.steps[0].run;
    if (!gate) {
      throw new Error("Quality gate command is missing");
    }
    const gitExecutable = Bun.which("git");
    const gitBash = gitExecutable
      ? path.resolve(path.dirname(gitExecutable), "../bin/bash.exe")
      : null;
    const shell =
      process.platform === "win32" &&
      gitBash &&
      (await Bun.file(gitBash).exists())
        ? gitBash
        : "bash";
    const resultProcess = Bun.spawn([shell, "-e", "-c", gate], {
      env: {
        ...Bun.env,
        INTEGRATION_RESULT: result,
        RUST_RESULT: "success",
        LINT_RESULT: "success",
        UNIT_RESULT: "success",
      },
      stderr: "pipe",
      stdout: "pipe",
    });
    expect(await resultProcess.exited).toBe(result === "success" ? 0 : 1);
  }
);

test("type checks and Rust smoke tests run independently and both gate publication", () => {
  const types = jobs["lint-types"];
  const rust = jobs["rust-checks"];
  expect(types.needs).toBe("detect-pr-merge");
  expect(rust.needs).toBe(types.needs);
  expect(types.steps.at(-1)?.run).toContain(
    "turbo run check-types check-types:scripts"
  );
  const commands = rust.steps.map((step) => step.run);
  expect(commands).toContain("bun run check");
  expect(commands).toContain("cargo check --locked --workspace --all-targets");
  expect(commands).toContain("bun --no-env-file services/bench/otel-smoke.ts");
  expect(jobs.quality.steps[0].env?.RUST_RESULT).toBe(
    `\${{ needs.rust-checks.result }}`
  );
  expect(jobs.quality.steps[0].run).toContain('test "$RUST_RESULT" = success');
});

test("timing snapshots are independent of repository checkout", () => {
  expect(
    jobs["prepare-timings"].steps.some((step) =>
      step.uses?.startsWith("actions/checkout@")
    )
  ).toBe(false);
});

test("unit shards use the same immutable timings snapshot and separate timing outputs", () => {
  const unit = jobs["unit-tests"];
  expect(unit.strategy?.matrix.shard).toEqual([1, 2]);
  expect(unit.strategy?.["max-parallel"]).toBe(2);
  expect(unit.needs).toBe("prepare-timings");
  const snapshot = unit.steps.find((step) =>
    step.uses?.startsWith("actions/download-artifact@")
  );
  expect(snapshot?.with?.name).toBe("test-timings-baseline");
  expect(
    jobs["prepare-timings"].steps.some(
      (step) => step.with?.name === snapshot?.with?.name
    )
  ).toBe(true);
  const command = unit.steps.find(
    (step) => step.name === "Run unit test shard"
  )?.run;
  expect(command).toContain(
    `--unit --parallel=2 --shard=\${{ matrix.shard }}/2`
  );
  expect(command).toContain(
    `--timings=unit-test-timings-\${{ matrix.shard }}.json --timings=test-timings.json`
  );
  expect(jobs["save-test-timings"].needs).toBe("unit-tests");
});

test("each integration shard delegates infrastructure provisioning to the serial runner", () => {
  const integration = jobs["integration-tests"];
  expect(integration.needs).toBe("detect-pr-merge");
  expect(integration.strategy?.matrix.shard).toEqual([1, 2, 3]);
  expect(integration.strategy?.["max-parallel"]).toBe(3);
  expect(integration.services).toBeUndefined();
  expect(integration.env?.DATABASE_URL).toBeUndefined();
  expect(integration.env?.REDIS_URL).toBeUndefined();
  const command = integration.steps.at(-1)?.run;
  expect(command).toContain(
    `--integration --parallel=1 --shard=\${{ matrix.shard }}/\${{ strategy.job-total }}`
  );
  expect(command).not.toContain("--unit");
});

test("type checks use the available CPU count inside Turbo", async () => {
  const manifest = await Bun.file(path.join(root, "package.json")).json();
  expect(manifest.scripts["check-types"]).toBe(
    "turbo run check-types check-types:scripts --concurrency=100% && cargo check --locked --workspace --all-targets"
  );
});

test("native service builds overlap Prisma and deployment waits for both", () => {
  const build = jobs["build-services"];
  const publish = jobs["build-and-push"];
  expect(build.needs).toContain("quality");
  expect(build.needs).not.toContain("prisma-sync");
  const image = build.steps.find((step) =>
    step.uses?.startsWith("docker/build-push-action@")
  );
  expect(image?.with?.platforms).toBe(`linux/\${{ matrix.arch }}`);
  expect(image?.with?.outputs).toContain("push-by-digest=true");
  expect(image?.with?.tags).toBeUndefined();
  expect(publish.needs).toContain("build-services");
  expect(publish.needs).toContain("prisma-sync");
  expect(
    publish.steps.find((step) => step.name === "Publish service image index")
      ?.run
  ).toBe("bash scripts/ci/publish-image.sh");
});

test("Rust compilation is shared per native architecture before image publication", () => {
  const compile = jobs["compile-rust"];
  expect(compile.strategy?.matrix).toEqual(jobs["build-web"].strategy?.matrix);
  expect(
    compile.steps.filter((step) => step.run?.includes("compile-rust.sh"))
  ).toHaveLength(1);
  expect(jobs["build-services"].needs).toContain("compile-rust");
  expect(jobs["publish-workers"]).toBeUndefined();
  const deploy = jobs["build-and-push"].steps.filter((step) =>
    step.name?.startsWith("Deploy pinned worker")
  );
  expect(deploy).toHaveLength(4);
  for (const step of deploy) {
    expect(step.env?.DOKPLOY_DOCKER_IMAGE).toContain(
      `@\${{ steps.build_image.outputs.digest }}`
    );
  }
});

test("Google Play closed testing deploy runs only after mobile build for [RELEASE] PRs", () => {
  const play = jobs["publish-play-store"] as Job & { if?: string };
  expect(play).toBeDefined();
  expect(play.needs).toEqual([
    "quality",
    "detect-pr-merge",
    "determine-build-matrix",
    "build-mobile-apk",
  ]);
  expect(play.if).toContain(
    "needs.detect-pr-merge.outputs.play-release == 'true'"
  );
  expect(play.if).toContain(
    "needs.determine-build-matrix.outputs.has-mobile-changes == 'true'"
  );
  expect(play.if).toContain("needs.build-mobile-apk.result == 'success'");
  const upload = play.steps.find((step) =>
    step.run?.includes("publish-play-store.ts")
  );
  expect(upload?.env?.PLAY_TRACK).toBe("alpha");
  expect(upload?.env?.PLAY_PACKAGE_NAME).toBe("cc.asocialmedia.mobile");
  expect(upload?.env?.PLAY_SERVICE_ACCOUNT_JSON).toBe(
    `\${{ secrets.PLAY_SERVICE_ACCOUNT_JSON }}`
  );
  expect(upload?.env?.PLAY_RELEASE_NOTES_SOURCE).toBe(
    `\${{ needs.detect-pr-merge.outputs.pr-title }}`
  );
});
