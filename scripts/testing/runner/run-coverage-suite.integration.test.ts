import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dir, "../../..");
const coverageConfig = "scripts/bunfig.coverage.toml";
// The subprocess starts five containers and migrates PostgreSQL. ClamAV alone
// can take four minutes to start.

test("coverage starts fresh containers after the unit run and merges real Bun reports", async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error(
      "Run coverage verification with bun run test --integration."
    );
  }
  const sandbox = await mkdtemp(path.join(tmpdir(), "asm-container-coverage-"));
  try {
    await Promise.all(
      [
        ".github",
        "packages",
        "scripts/testing/containers",
        "services/security",
      ].map((directory) =>
        mkdir(path.join(sandbox, directory), { recursive: true })
      )
    );
    await Promise.all([
      symlink(
        path.join(root, ".github/sql"),
        path.join(sandbox, ".github/sql"),
        "junction"
      ),
      symlink(
        path.join(root, "packages/db"),
        path.join(sandbox, "packages/db"),
        "junction"
      ),
      ...[
        "services/security/roles.sql",
        "scripts/testing/containers/service-roles.sql",
      ].map((file) =>
        Bun.write(path.join(sandbox, file), Bun.file(path.join(root, file)))
      ),
      Bun.write(
        path.join(sandbox, coverageConfig),
        Bun.file(path.join(root, coverageConfig))
      ),
      Bun.write(path.join(sandbox, ".env.test"), "COVERAGE_FIXTURE=1\n"),
      Bun.write(
        path.join(sandbox, "unit-subject.ts"),
        'export const unitValue = () => "unit ran";\n'
      ),
      Bun.write(
        path.join(sandbox, "unit.test.ts"),
        `
        import { expect, test } from "bun:test";
        import { unitValue } from "./unit-subject";
        test("unit coverage runs before the container group", async () => {
          expect(process.env.COVERAGE_FIXTURE).toBe("1");
          expect(process.env.REDIS_URL).toBe(process.env.COVERAGE_PARENT_REDIS_URL);
          await Bun.write("unit-finished", unitValue());
        });
      `
      ),
      Bun.write(
        path.join(sandbox, "integration-subject.ts"),
        `
        import { RedisClient, SQL } from "bun";
        export async function connectToServices() {
          const redis = new RedisClient(process.env.REDIS_URL);
          await using postgres = new SQL(process.env.DATABASE_URL);
          try {
            await postgres.connect();
            return await redis.ping();
          } finally {
            redis.close();
          }
        }
      `
      ),
      Bun.write(
        path.join(sandbox, "services.integration.test.ts"),
        `
        import { expect, test } from "bun:test";
        import { connectToServices } from "./integration-subject";
        test("integration coverage connects to dedicated services", async () => {
          expect(await Bun.file("unit-finished").text()).toBe("unit ran");
          expect(process.env.REDIS_URL).not.toBe(process.env.COVERAGE_PARENT_REDIS_URL);
          expect(process.env.DATABASE_URL).not.toBe(process.env.COVERAGE_PARENT_DATABASE_URL);
          expect(await connectToServices()).toBe("PONG");
          const storage = await fetch(new URL("/health/ready", process.env.ASMOB_ENDPOINT));
          expect(storage.ok).toBe(true);
        });
      `
      ),
    ]);

    const processResult = Bun.spawn(
      [
        process.execPath,
        path.join(root, "scripts/testing/run-coverage-suite.ts"),
        "all",
      ],
      {
        cwd: sandbox,
        env: {
          ...process.env,
          COVERAGE_PARENT_DATABASE_URL: process.env.DATABASE_URL,
          COVERAGE_PARENT_REDIS_URL: process.env.REDIS_URL,
        },
        stderr: "pipe",
        stdout: "pipe",
      }
    );
    const [exitCode, stdout, stderr] = await Promise.all([
      processResult.exited,
      new Response(processResult.stdout).text(),
      new Response(processResult.stderr).text(),
    ]);
    if (exitCode !== 0) {
      throw new Error(
        `Coverage subprocess exited with ${exitCode}\n${stdout}\n${stderr}`
      );
    }

    const report = await Bun.file(
      path.join(sandbox, "coverage/all/lcov.info")
    ).text();
    const records = report.split("end_of_record");
    for (const filename of ["unit-subject.ts", "integration-subject.ts"]) {
      const record = records.find((entry) => entry.includes(filename));
      expect(record).toMatch(/^LH:[1-9]\d*$/mu);
    }
  } finally {
    await rm(sandbox, { force: true, recursive: true });
  }
}, 600_000);
