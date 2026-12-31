import { runTestSuite } from "./run-tests";
const fixture =
  "apps/web/src/app/api/communities/[slug]/chat/rooms/[roomId]/messages/community-latency.integration.test.ts";
process.exitCode = await runTestSuite(
  ["--integration", "--timeout=60000", "-t", "local latency community"],
  {
    collectFiles: () =>
      Promise.resolve([
        fixture,
        "packages/db/src/communities/chat.integration.test.ts",
      ]),
    env: {
      ...process.env,
      ASM_BENCH_CHAT: "1",
      ASM_BENCH_COMMUNITY: "1",
      COMMUNITY_CHAT_ENABLED: "true",
      COMMUNITY_CHAT_WRITES_ENABLED: "true",
    },
    recordTimings: false,
  }
);
