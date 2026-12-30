import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  batchTestCommands,
  defaultTestFileWorkers,
  runTestSuite,
} from "../run-tests";

test("default workers scale with CPUs while bounding memory pressure", () => {
  expect(defaultTestFileWorkers(1)).toBe(1);
  expect(defaultTestFileWorkers(4)).toBe(2);
  expect(defaultTestFileWorkers(12)).toBe(6);
  expect(defaultTestFileWorkers(20)).toBe(8);
});

test("large test selections stay below Windows command-line limits without losing files", () => {
  const command = ["bun", "test", "--parallel=2"];
  const files = Array.from(
    { length: 800 },
    (_, index) => `packages/messages/long-path-${index}/example.test.ts`
  );
  const batches = batchTestCommands(command, files);
  expect(batches.length).toBeGreaterThan(1);
  expect(batches.flatMap((batch) => batch.slice(command.length))).toEqual(
    files.map((file) => `./${file}`)
  );
  for (const batch of batches) {
    expect(batch.slice(0, command.length)).toEqual(command);
    expect(
      batch.reduce((length, argument) => length + argument.length + 3, 0)
    ).toBeLessThanOrEqual(24_000);
  }
});

describe("runTestSuite", () => {
  let sandbox = "";

  beforeEach(async () => {
    sandbox = await mkdtemp(path.join(tmpdir(), "asm-run-tests-"));
  });

  afterEach(async () => {
    if (sandbox) {
      await rm(sandbox, { force: true, recursive: true });
      sandbox = "";
    }
  });

  function makeDeps(overrides: { allFiles: string[] }) {
    const invocations: {
      cmd: string[];
      cwd: string;
      env: Record<string, string | undefined>;
    }[] = [];
    const logger = { error: mock(() => {}) };
    const provision = mock(
      (_root: string, run: (env: Record<string, string>) => Promise<number>) =>
        run({
          DATABASE_URL:
            "postgresql://postgres:postgres@localhost:32101/asocialmedia",
          REDIS_URL: "redis://localhost:32102",
          PROTOCOLS_TEST_REDIS_URL: "redis://localhost:32102",
        })
    );

    return {
      deps: {
        collectFiles: () => Promise.resolve(overrides.allFiles),
        env: {},
        logger,
        rootDir: sandbox,
        workerCount: 2,
        withIntegrationContainers: provision,
        runProcess: (options: {
          cmd: string[];
          cwd: string;
          env: Record<string, string | undefined>;
        }) => {
          invocations.push(options);
          return Promise.resolve(0);
        },
      } satisfies Parameters<typeof runTestSuite>[1],
      invocations,
      logger,
      provision,
    };
  }

  test("fails when no test files exist", async () => {
    const { deps, logger } = makeDeps({ allFiles: [] });

    const exitCode = await runTestSuite([], deps);

    expect(exitCode).toBe(1);
    expect(logger.error).toHaveBeenCalledWith("No test files found.");
  });

  test("runs unit files in parallel and integration files in a separate serial invocation", async () => {
    const { deps, invocations } = makeDeps({
      allFiles: [
        "apps/auth/a.integration.test.ts",
        "apps/web/b.test.ts",
        "scripts/c.test.ts",
      ],
    });

    const exitCode = await runTestSuite(["--bail=1"], deps);

    expect(exitCode).toBe(0);
    expect(invocations.length).toBe(2);
    expect(invocations[0]?.cmd).toEqual([
      "bun",
      "test",
      "--parallel=2",
      "--env-file=.env.test",
      "--timings=.cache/testing/test-timings.json",
      "--update-timings",
      "--bail=1",
      "./apps/web/b.test.ts",
      "./scripts/c.test.ts",
    ]);
    expect(invocations[1]?.cmd).toEqual([
      "bun",
      "test",
      "--parallel=1",
      "--isolate",
      "--env-file=.env.test",
      "--timings=.cache/testing/test-timings.json",
      "--update-timings",
      "--bail=1",
      "./apps/auth/a.integration.test.ts",
    ]);
    expect(invocations[0]?.cwd).toBe(sandbox);
    expect(invocations[0]?.env.NODE_ENV).toBe("test");
  });

  test("stops before integration tests when a unit batch fails", async () => {
    const { deps } = makeDeps({
      allFiles: ["apps/web/a.test.ts", "packages/db/b.integration.test.ts"],
    });
    const runProcess = mock(
      (options: Parameters<typeof deps.runProcess>[0]) => {
        expect(options.cmd).toContain("./apps/web/a.test.ts");
        return Promise.resolve(7);
      }
    );
    expect(await runTestSuite([], { ...deps, runProcess })).toBe(7);
    expect(runProcess).toHaveBeenCalledTimes(1);
    expect(runProcess.mock.calls[0]?.[0].cmd).not.toContain(
      "./packages/db/b.integration.test.ts"
    );
  });

  test("uses disposable service endpoints only for the integration subprocess", async () => {
    const { deps, invocations, provision } = makeDeps({
      allFiles: ["apps/web/a.test.ts", "packages/db/b.integration.test.ts"],
    });
    await runTestSuite([], {
      ...deps,
      env: {
        DATABASE_URL: "postgresql://external.example/live",
        REDIS_URL: "redis://external.example",
        PROTOCOLS_TEST_REDIS_URL: "redis://external.example",
      },
    });
    expect(provision).toHaveBeenCalledTimes(1);
    expect(invocations[0]?.env.DATABASE_URL).toBe(
      "postgresql://external.example/live"
    );
    expect(invocations[1]?.env.DATABASE_URL).toContain("localhost:32101");
    expect(invocations[1]?.env.REDIS_URL).toBe("redis://localhost:32102");
    expect(invocations[1]?.env.PROTOCOLS_TEST_REDIS_URL).toBe(
      "redis://localhost:32102"
    );
  });

  test("workspace mode runs only its own files through both runner groups", async () => {
    const unitFile = "apps/protocols/roster.test.ts";
    const integrationFile = "apps/protocols/roster.integration.test.ts";
    const outsideFile = "apps/protocols-other/roster.integration.test.ts";
    const { deps, invocations, provision } = makeDeps({
      allFiles: [unitFile, integrationFile, outsideFile],
    });

    expect(await runTestSuite(["--workspace=apps/protocols"], deps)).toBe(0);
    expect(provision).toHaveBeenCalledTimes(1);
    expect(invocations.map(({ cmd }) => cmd.at(-1))).toEqual([
      `./${unitFile}`,
      `./${integrationFile}`,
    ]);
    for (const { cmd } of invocations) {
      expect(cmd).not.toContain(`./${outsideFile}`);
      expect(cmd).not.toContain("--workspace=apps/protocols");
    }
  });

  test("honors an explicit parallel worker override", async () => {
    const { deps, invocations } = makeDeps({
      allFiles: ["apps/web/b.test.ts"],
    });

    await runTestSuite(["--parallel=3"], deps);

    expect(invocations[0]?.cmd).toContain("--parallel=3");
    expect(invocations[0]?.cmd).not.toContain("--parallel=2");
  });

  test("unit mode selects unit scope without starting integration services or forwarding the wrapper flag", async () => {
    const { deps, invocations } = makeDeps({
      allFiles: ["apps/web/b.test.ts"],
    });
    const collectFiles = mock(() => Promise.resolve(["apps/web/b.test.ts"]));
    const provision = mock(deps.withIntegrationContainers);

    await runTestSuite(["--unit", "--parallel=2"], {
      ...deps,
      collectFiles,
      withIntegrationContainers: provision,
      env: { CUSTOM_TEST_ENV: "preserved" },
    });

    expect(collectFiles).toHaveBeenCalledWith("unit", sandbox);
    expect(provision).not.toHaveBeenCalled();
    expect(invocations[0]?.cmd).not.toContain("--unit");
    expect(invocations[0]?.cmd).toContain("--parallel=2");
    expect(invocations[0]?.env.CUSTOM_TEST_ENV).toBe("preserved");
  });

  test("push checks can avoid rewriting the timing artifact", async () => {
    const { deps, invocations } = makeDeps({
      allFiles: ["apps/web/b.test.ts"],
    });
    await runTestSuite(["--unit"], { ...deps, recordTimings: false });
    expect(invocations[0]?.cmd).not.toContain("--update-timings");
    expect(invocations[0]?.cmd).toContain(
      "--timings=.cache/testing/test-timings.json"
    );
  });

  test("honors explicit timing inputs and writes only to the requested output", async () => {
    const { deps, invocations } = makeDeps({
      allFiles: ["apps/web/b.test.ts"],
    });
    await runTestSuite(
      [
        "--unit",
        "--shard=1/2",
        "--timings=shard-1.json",
        "--timings=.cache/testing/test-timings.json",
        "--update-timings",
      ],
      deps
    );
    expect(
      invocations[0]?.cmd.filter((argument) =>
        argument.startsWith("--timings=")
      )
    ).toEqual([
      "--timings=shard-1.json",
      "--timings=.cache/testing/test-timings.json",
    ]);
    expect(
      invocations[0]?.cmd.filter((argument) => argument === "--update-timings")
    ).toHaveLength(1);
    expect(invocations[0]?.cmd).toContain("--shard=1/2");
  });

  test("integration mode selects only integration files and runs them serially with isolation", async () => {
    const file = "packages/db/a.integration.test.ts";
    const { deps, invocations } = makeDeps({ allFiles: [file] });
    const collectFiles = mock(() => Promise.resolve([file]));
    expect(
      await runTestSuite(["--integration"], { ...deps, collectFiles })
    ).toBe(0);
    expect(collectFiles).toHaveBeenCalledWith("integration", sandbox);
    expect(invocations[0]?.cmd).toContain("--parallel=1");
    expect(invocations[0]?.cmd).toContain("--isolate");
    expect(invocations[0]?.cmd).not.toContain("--integration");
    expect(invocations[0]?.cmd).toContain(`./${file}`);
  });

  test("keeps integration files isolated when unit worker overrides are supplied", async () => {
    const { deps, invocations } = makeDeps({
      allFiles: ["apps/web/a.test.ts", "packages/db/b.integration.test.ts"],
    });
    await runTestSuite(["--parallel=4", "--no-isolate"], deps);
    expect(invocations[0]?.cmd).toContain("--parallel=4");
    expect(invocations[0]?.cmd).toContain("--no-isolate");
    expect(invocations[1]?.cmd).toContain("--parallel=1");
    expect(invocations[1]?.cmd).toContain("--isolate");
    expect(invocations[1]?.cmd).not.toContain("--parallel=4");
    expect(invocations[1]?.cmd).not.toContain("--no-isolate");
  });

  test("surfaces container startup failure before running any integration test", async () => {
    const { deps, invocations } = makeDeps({
      allFiles: ["packages/db/a.integration.test.ts"],
    });
    const error = new Error("Docker socket unavailable");
    const run = runTestSuite(["--integration"], {
      ...deps,
      withIntegrationContainers: () => Promise.reject(error),
    });
    await expect(run).rejects.toBe(error);
    expect(invocations).toHaveLength(0);
  });

  test("rejects conflicting scopes before discovering or running tests", async () => {
    const { deps, invocations } = makeDeps({
      allFiles: ["apps/web/b.test.ts"],
    });
    const collectFiles = mock(() => Promise.resolve([]));
    expect(
      await runTestSuite(["--unit", "--integration"], { ...deps, collectFiles })
    ).toBe(1);
    expect(collectFiles).not.toHaveBeenCalled();
    expect(invocations).toHaveLength(0);
  });
});
