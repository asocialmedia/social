import { createHash } from "node:crypto";
import path from "node:path";

import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { RedisContainer } from "@testcontainers/redis";
import { GenericContainer, Wait } from "testcontainers";

const POSTGRES_IMAGE = "docker.io/library/postgres:19.0";
const REDIS_IMAGE = "docker.io/library/redis:8.12.2";
const STORAGE_IMAGE = "docker.io/rustfs/rustfs:1.0.7";
const CLAMAV_IMAGE = "docker.io/clamav/clamav:1.5.5";
// Production roster key from packages/protocols/src/feed-authority.ts.
// The ACL below mirrors apps/protocols/README.md: reader gets only +get,
// operator gets +get/+set/+del, default user is disabled.
const WORKER_ROSTER_KEY = "asm:{feed-authority}:worker-ids:v2";

export async function withIntegrationContainers<T>(
  rootDir: string,
  run: (env: Record<string, string>) => Promise<T>
): Promise<T> {
  await using postgres = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase("asocialmedia")
    .withUsername("postgres")
    .withPassword("postgres")
    .withCommand([
      "postgres",
      "-c",
      "shared_preload_libraries=pg_stat_statements",
    ])
    .start();

  const sql = await Bun.file(
    path.join(rootDir, ".github/sql/test-database.sql")
  ).text();
  const initialized = await postgres.exec([
    "psql",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    postgres.getUsername(),
    "-d",
    postgres.getDatabase(),
    "-c",
    sql,
  ]);
  if (initialized.exitCode !== 0) {
    throw new Error(
      `Test PostgreSQL extension setup failed: ${initialized.output}`
    );
  }

  const databaseUrl = postgres.getConnectionUri();
  const migrate = Bun.spawn(
    ["bun", "run", "prisma", "db", "migrate", "--db", databaseUrl],
    {
      cwd: path.join(rootDir, "packages/db"),
      env: { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: "test" },
      stderr: "inherit",
      stdout: "inherit",
    }
  );
  if ((await migrate.exited) !== 0) {
    throw new Error(
      "Prisma could not migrate the disposable PostgreSQL database."
    );
  }

  // Verify the optional role grants on the disposable migrated schema only.
  const permissions = await Promise.all(
    ["services/security/roles.sql", "scripts/testing/service-roles.sql"].map(
      (file) => Bun.file(path.join(rootDir, file)).text()
    )
  );
  const roleCheck = await postgres.exec([
    "psql",
    "-X",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    postgres.getUsername(),
    "-d",
    postgres.getDatabase(),
    "-c",
    permissions.join("\n"),
  ]);
  if (roleCheck.exitCode !== 0) {
    throw new Error(`Service permission check failed: ${roleCheck.output}`);
  }

  await using redis = await new RedisContainer(REDIS_IMAGE).start();
  const redisUrl = redis.getConnectionUrl();

  // Load the production ACL shape at startup so the roster port is never open.
  const rosterReaderPassword = crypto.randomUUID();
  const rosterOperatorPassword = crypto.randomUUID();
  const readerHash = createHash("sha256")
    .update(rosterReaderPassword)
    .digest("hex");
  const operatorHash = createHash("sha256")
    .update(rosterOperatorPassword)
    .digest("hex");
  const aclPath = "/tmp/asm-roster.acl";
  await using rosterRedis = await new RedisContainer(REDIS_IMAGE)
    .withCopyContentToContainer([
      {
        content: [
          "user default off",
          `user asm_roster_reader on #${readerHash} ~${WORKER_ROSTER_KEY} +get`,
          `user asm_roster_operator on #${operatorHash} ~${WORKER_ROSTER_KEY} +get +set +del`,
          "",
        ].join("\n"),
        target: aclPath,
      },
    ])
    .withCommand(["redis-server", "--aclfile", aclPath])
    .start();
  const rosterReaderUrl = new URL(rosterRedis.getConnectionUrl());
  rosterReaderUrl.username = "asm_roster_reader";
  rosterReaderUrl.password = rosterReaderPassword;
  rosterReaderUrl.pathname = "/0";
  const rosterOperatorUrl = new URL(rosterReaderUrl);
  rosterOperatorUrl.username = "asm_roster_operator";
  rosterOperatorUrl.password = rosterOperatorPassword;

  // Disposable ClamAV for media scan tests. The image boots clamd quickly and
  // reloads signatures in the background, so wait for the socket-ready log
  // rather than a full DB sync. Tests that need AV set CLAMAV_HOST/PORT from
  // the returned env.
  await using clamav = await new GenericContainer(CLAMAV_IMAGE)
    .withCopyContentToContainer([
      {
        content: `AsmIntegrationFixture:0:*:${Buffer.from("asm-clamav-integration-marker").toString("hex")}\n`,
        target: "/var/lib/clamav/asm-integration.ndb",
      },
    ])
    .withEnvironment({
      CLAMD_CONF_MaxFileSize: "300M",
      CLAMD_CONF_StreamMaxLength: "300M",
    })
    .withExposedPorts(3310)
    .withWaitStrategy(Wait.forLogMessage("socket found, clamd started", 1))
    .withStartupTimeout(240_000)
    .start();
  const clamavHost = clamav.getHost();
  const clamavPort = String(clamav.getMappedPort(3310));
  const accessKeyId = "asm-integration";
  const secretAccessKey = crypto.randomUUID();
  await using storage = await new GenericContainer(STORAGE_IMAGE)
    .withEnvironment({
      RUSTFS_ACCESS_KEY: accessKeyId,
      RUSTFS_CONSOLE_ENABLE: "false",
      RUSTFS_REGION: "ap-south-1",
      RUSTFS_SECRET_KEY: secretAccessKey,
    })
    .withExposedPorts(9000)
    .withWaitStrategy(Wait.forHttp("/health/ready", 9000))
    .start();
  const endpoint = new URL("http://localhost");
  endpoint.hostname = storage.getHost();
  endpoint.port = String(storage.getMappedPort(9000));
  const bucket = "uploads";
  const client = new S3Client({
    credentials: { accessKeyId, secretAccessKey },
    endpoint: endpoint.origin,
    forcePathStyle: true,
    region: "ap-south-1",
  });
  try {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  } finally {
    client.destroy();
  }
  return await run({
    ASMOB_BUCKET_NAME: bucket,
    ASMOB_ENDPOINT: endpoint.origin,
    ASMOB_ROOT_PASSWORD: secretAccessKey,
    ASMOB_ROOT_USER: accessKeyId,
    ASM_TEST_CONTAINERS: "1",
    CLAMAV_HOST: clamavHost,
    CLAMAV_PORT: clamavPort,
    DATABASE_URL: databaseUrl,
    PROTOCOLS_TEST_REDIS_URL: redisUrl,
    REDIS_URL: redisUrl,
    TEST_WORKER_ROSTER_OPERATOR_URL: rosterOperatorUrl.href,
    TEST_WORKER_ROSTER_READER_URL: rosterReaderUrl.href,
    TZ: "UTC",
  });
}
