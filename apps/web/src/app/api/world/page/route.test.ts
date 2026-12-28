import { expect, mock, test } from "bun:test";

let restoring = true;
const reads: unknown[] = [];
const pages: (string | null)[] = [];
mock.module("@asm/db", () => ({
  getClientIpFromRequest: () => "127.0.0.1",
  hashViewerId: () => "guest",
}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => null,
}));
mock.module("@/lib/recommendations/network-context", () => ({
  networkFeedContext: () => null,
}));
mock.module("@/lib/world/rate-limit", () => ({
  worldLimit: () => null,
}));
mock.module("@/lib/world/feed", () => ({
  worldFeed: (_schedule: unknown, mode: unknown) => {
    reads.push(mode);
    return { stories: [{ source: "bbc" }], restoring };
  },
}));
mock.module("@/lib/world/pages", () => ({
  worldPage: (_rows: unknown[], _opts: unknown, cursor: string | null) => {
    pages.push(cursor);
    return { stories: [] };
  },
}));
const { GET } = await import("./route");

test("a partial replica serves the head but never consumes a saved order until restoration", async () => {
  const url = "http://localhost/api/world/page";
  const cursor = `${"a".repeat(64)}.18`;
  const head = await GET(new Request(url));
  expect(head.status).toBe(200);
  const pending = await GET(new Request(`${url}?cursor=${cursor}`));
  expect(pending.status).toBe(503);
  expect(pending.headers.get("retry-after")).toBe("1");
  expect(pending.headers.get("cache-control")).toBe("no-store");
  expect(pages).toEqual([null]);
  restoring = false;
  const next = await GET(new Request(`${url}?cursor=${cursor}`));
  expect(next.status).toBe(200);
  expect(pages).toEqual([null, cursor]);
  expect(reads).toEqual([false, "restore", "restore"]);
});
