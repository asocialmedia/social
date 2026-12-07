import { afterAll, beforeEach, expect, mock, test } from "bun:test";

import { consumeRateLimit, redis } from "@asm/db";

import type { LinkEmbed } from "@/lib/link-embeds/shared";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Run this test through bun run test --integration.");
}
let viewer: string;
const limit = 60;
const bucket = "link-preview-user";

afterAll(() => redis.disconnect());

async function spendBudget() {
  const options = { bucket, identifier: viewer, limit, windowSeconds: 60 };
  const claims = await Promise.all(
    Array.from({ length: limit }, () => consumeRateLimit(options))
  );
  expect(claims.every(({ allowed }) => allowed)).toBe(true);
}
let embed: LinkEmbed | null = null;
const resolve = mock(() => Promise.resolve(embed));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => Promise.resolve({ user: { id: viewer } }),
}));
mock.module("@/lib/link-embeds/server", () => ({ resolveLinkEmbed: resolve }));
const { GET } = await import("./route");
beforeEach(() => {
  viewer = crypto.randomUUID();
  embed = null;
  resolve.mockClear();
});

test("a valid URL without usable metadata returns a cacheable successful miss", async () => {
  const response = await GET(
    new Request(
      "https://asocialmedia.cc/api/link-preview?url=https://example.com"
    )
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ embed: null });
  expect(response.headers.get("cache-control")).toBe("private, max-age=600");
});

test("invalid input is still rejected before resolving", async () => {
  const response = await GET(
    new Request(
      "https://asocialmedia.cc/api/link-preview?url=javascript:alert(1)"
    )
  );
  expect(response.status).toBe(422);
  expect(resolve).not.toHaveBeenCalled();
});

test("rate limits still reject requests", async () => {
  await spendBudget();
  const response = await GET(
    new Request(
      "https://asocialmedia.cc/api/link-preview?url=https://example.com"
    )
  );
  expect(response.status).toBe(429);
  expect(resolve).not.toHaveBeenCalled();
});
