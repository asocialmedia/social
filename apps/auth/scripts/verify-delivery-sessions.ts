import "reflect-metadata";
import assert from "node:assert/strict";

import { hybridSessionStore } from "@asm/auth/core";
import { closePrisma, stateRedis, redis } from "@asm/db";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";

import { createHttpHandler } from "../src/http";
import { createSecurity } from "../src/security";
import { readSecurityConfig } from "../src/security/config";

assert.equal(process.env.NODE_ENV, "test");
assert.equal(process.env.ASM_TEST_CONTAINERS, "1");
assert.equal(process.env.ASM_TEST_PILOT, "1");
assert.ok(
  ["localhost", "127.0.0.1"].includes(
    new URL(process.env.DATABASE_URL ?? "").hostname
  )
);
delete process.env.RESEND_API_KEY;
process.env.AUTH_ARGON2ID_WRITES = "true";
const [{ auth }, { appRouter }, { createContext }] = await Promise.all([
  import("../src/auth/config"),
  import("../src/server/app"),
  import("../src/server/trpc"),
]);
const config = readSecurityConfig();
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: createHttpHandler({
    appRouter,
    authInstance: auth,
    createContext,
    getClientIp: () => "127.0.0.1",
    security: createSecurity(config),
    trpcFetchHandler: fetchRequestHandler,
  }),
});
async function verify(scope: string[]) {
  const child = Bun.spawn(
    [process.execPath, "apps/web/scripts/verify-delivery-pilot.ts", ...scope],
    {
      stdout: "inherit",
      stderr: "inherit",
      env: { ...process.env, ASM_TEST_AUTH_ORIGIN: server.url.origin },
    }
  );
  assert.equal(await child.exited, 0);
}
try {
  await verify([]);
  // Both suites use the same loopback IP. Give the next suite its own burst window.
  await Bun.sleep(config.burstRateLimitWindowMs);
  await verify(["--dm-and-den"]);
} finally {
  await server.stop(true);
  hybridSessionStore.destroy();
  stateRedis.disconnect();
  redis.disconnect();
  await closePrisma();
}
