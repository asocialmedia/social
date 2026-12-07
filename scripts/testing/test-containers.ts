import path from "node:path";

import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { RedisContainer } from "@testcontainers/redis";
import { GenericContainer, Wait } from "testcontainers";

const POSTGRES_IMAGE = "docker.io/library/postgres:18.3";
const REDIS_IMAGE = "docker.io/library/redis:8.6.2";
const STORAGE_IMAGE = "docker.io/rustfs/rustfs:1.0.7";

export async function withIntegrationContainers<T>(
  rootDir: string,
  run: (env: Record<string, string>) => Promise<T>
): Promise<T> {
  await using postgres = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase("asocialmedia")
    .withUsername("postgres")
    .withPassword("postgres")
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

  await using redis = await new RedisContainer(REDIS_IMAGE).start();
  const redisUrl = redis.getConnectionUrl();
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
    DATABASE_URL: databaseUrl,
    PROTOCOLS_TEST_REDIS_URL: redisUrl,
    REDIS_URL: redisUrl,
    TZ: "UTC",
  });
}
