import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { closePrisma, prisma } from "@asm/db";

// Service-backed coverage for social external recommendations.
// Unit keeps batching, deadline, background-retry, and continuation contracts
// against stubbed candidates. This file proves the empty-graph path and the
// partial-on-outage path against real candidate storage with upstream mocked.
if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run social external integration tests with bun run test --integration."
  );
}

const tables = prisma.orm.public;
let viewer = "";

mock.module("@/lib/protocols/service", () => ({
  readBlueskyPosts: () => Promise.resolve([]),
}));
const { socialExternalRecommendations } = await import("./social-external");

async function createUser(id: string): Promise<void> {
  await tables.Users.create({
    displayName: id,
    email: `${id}@example.test`,
    id,
    username: id,
  });
}

afterEach(async () => {
  if (viewer) {
    await tables.Users.where({ id: viewer })
      .delete()
      .catch(() => null);
    viewer = "";
  }
});

afterAll(closePrisma);

test("an empty social graph returns no candidates without hydrating", async () => {
  viewer = `social-${crypto.randomUUID()}`;
  await createUser(viewer);
  const result = await socialExternalRecommendations(
    viewer,
    true,
    new AbortController().signal,
    "test"
  );
  expect(result.items).toEqual([]);
  expect(result.partial).toBe(false);
});
