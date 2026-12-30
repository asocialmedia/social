import { availableParallelism } from "node:os";
import path from "node:path";

import { withIntegrationContainers } from "./containers/test-containers";
import {
  collectTestFiles,
  isIntegrationTestFile,
} from "./runner/test-file-discovery";

const ENV_FILE_NAME = ".env.test";
const TIMINGS_FILE_NAME = ".cache/testing/test-timings.json";

export function defaultTestFileWorkers(
  cpuCount = availableParallelism()
): number {
  return Math.max(1, Math.min(8, Math.floor(cpuCount / 2)));
}

interface RunTestSuiteDeps {
  collectFiles?: typeof collectTestFiles;
  env?: Record<string, string | undefined>;
  logger?: Pick<typeof console, "error">;
  recordTimings?: boolean;
  workerCount?: number;
  rootDir?: string;
  withIntegrationContainers?: typeof withIntegrationContainers<number>;
  runProcess?: (options: {
    cmd: string[];
    cwd: string;
    env: Record<string, string | undefined>;
  }) => Promise<number>;
}

function defaultRunProcess(options: {
  cmd: string[];
  cwd: string;
  env: Record<string, string | undefined>;
}): Promise<number> {
  const proc = Bun.spawn({
    cmd: options.cmd,
    cwd: options.cwd,
    env: options.env,
    stderr: "inherit",
    stdin: "inherit",
    stdout: "inherit",
  });

  return proc.exited;
}

export async function runTestSuite(
  extraArgs = Bun.argv.slice(2),
  deps: RunTestSuiteDeps = {}
): Promise<number> {
  const rootDir = deps.rootDir ?? path.resolve(import.meta.dir, "../..");
  const logger = deps.logger ?? console;
  const collectFiles = deps.collectFiles ?? collectTestFiles;
  const runProcess = deps.runProcess ?? defaultRunProcess;
  const provision = deps.withIntegrationContainers ?? withIntegrationContainers;
  const processEnv = deps.env ?? process.env;

  const unitOnly = extraArgs.includes("--unit");
  const integrationOnly = extraArgs.includes("--integration");
  if (unitOnly && integrationOnly) {
    logger.error("Choose either --unit or --integration, not both.");
    return 1;
  }
  const workspaceFlag = extraArgs.find((argument) =>
    argument.startsWith("--workspace=")
  );
  const workspace = workspaceFlag?.slice("--workspace=".length);
  if (workspaceFlag && !/^(apps|packages)\/[\w-]+$/.test(workspace ?? "")) {
    logger.error("Choose a workspace path under apps/ or packages/.");
    return 1;
  }
  const testArgs = extraArgs.filter(
    (argument) =>
      argument !== "--unit" &&
      argument !== "--integration" &&
      argument !== workspaceFlag
  );
  const scope = integrationOnly ? "integration" : unitOnly ? "unit" : "all";
  const allTests = (await collectFiles(scope, rootDir)).filter(
    (file) => !workspace || file.startsWith(`${workspace}/`)
  );

  if (allTests.length === 0) {
    logger.error("No test files found.");
    return 1;
  }

  const isParallelFlag = (argument: string) =>
    argument === "--parallel" || argument.startsWith("--parallel=");
  const hasParallelOverride = testArgs.some(isParallelFlag);
  const hasTimingsOverride = testArgs.some(
    (argument) => argument === "--timings" || argument.startsWith("--timings=")
  );

  const command = [
    "bun",
    "test",
    `--env-file=${ENV_FILE_NAME}`,
    ...(hasTimingsOverride ? [] : [`--timings=${TIMINGS_FILE_NAME}`]),
    ...(deps.recordTimings === false || testArgs.includes("--update-timings")
      ? []
      : ["--update-timings"]),
    ...testArgs,
  ];
  const unitTests = !integrationOnly
    ? allTests.filter((file) => !isIntegrationTestFile(file))
    : [];
  const integrationTests = unitOnly
    ? []
    : allTests.filter(isIntegrationTestFile);

  async function runGroup(
    files: string[],
    workers: number,
    infrastructureEnv: Record<string, string> = {},
    isolate = false
  ): Promise<number> {
    const groupArgs = command.slice(2);
    const groupCommand = [
      ...command.slice(0, 2),
      ...(isolate || !hasParallelOverride ? [`--parallel=${workers}`] : []),
      ...(isolate ? ["--isolate"] : []),
      ...(isolate
        ? groupArgs.filter(
            (argument) =>
              !isParallelFlag(argument) && argument !== "--no-isolate"
          )
        : groupArgs),
    ];
    for (const cmd of batchTestCommands(groupCommand, files)) {
      const result = await runProcess({
        cmd,
        cwd: rootDir,
        env: { ...processEnv, ...infrastructureEnv, NODE_ENV: "test" },
      });
      if (result !== 0) return result;
    }
    return 0;
  }

  const unitResult = await runGroup(
    unitTests,
    deps.workerCount ?? defaultTestFileWorkers()
  );
  if (unitResult !== 0 || integrationTests.length === 0) return unitResult;

  return provision(rootDir, (env) => runGroup(integrationTests, 1, env, true));
}

export function batchTestCommands(
  command: string[],
  files: string[]
): string[][] {
  const batches: string[][] = [];
  let batch = [...command];
  const baseLength = command.reduce(
    (length, argument) => length + argument.length + 3,
    0
  );
  let length = baseLength;
  for (const file of files) {
    const argument = `./${file}`;
    if (
      length + argument.length + 3 > 24_000 &&
      batch.length > command.length
    ) {
      batches.push(batch);
      batch = [...command];
      length = baseLength;
    }
    batch.push(argument);
    length += argument.length + 3;
  }
  if (batch.length > command.length) batches.push(batch);
  return batches;
}

if (import.meta.main) {
  (async () => {
    try {
      const exitCode = await runTestSuite();
      process.exit(exitCode);
    } catch (error: unknown) {
      console.error("Failed to execute test suite:", error);
      process.exit(1);
    }
  })();
}
