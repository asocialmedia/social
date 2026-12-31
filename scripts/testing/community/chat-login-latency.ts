import { runTestSuite } from "../run-tests";

const fixtures = [
  "apps/auth/src/auth/middleware.integration.test.ts",
  "packages/db/src/communities/chat.integration.test.ts",
  "apps/web/src/app/api/messages/conversations/[id]/messages/route.integration.test.ts",
];

process.exitCode = await runTestSuite(
  ["--integration", "--timeout=30000", "-t", "local latency"],
  {
    collectFiles: () => Promise.resolve(fixtures),
    env: {
      ...process.env,
      ASM_BENCH_CHAT: "1",
      ASM_BENCH_CLIENTS: Bun.argv.includes("--clients") ? "1" : "0",
    },
    recordTimings: false,
  }
);
