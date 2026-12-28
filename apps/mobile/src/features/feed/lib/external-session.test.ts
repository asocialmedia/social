import { expect, mock, test } from "bun:test";

mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie: () => "better-auth.session_token=fixture" },
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "http://localhost:3000",
}));
const { readExternalDetail, mutateExternal } =
  await import("./external-interactions");

test("external reads and writes keep native authorization when Android replaces the cookie with a guest cookie", async () => {
  const uri = "https://mastodon.social/users/fixture/statuses/42";
  const calls: Headers[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = Object.assign(
    (_url: unknown, init?: RequestInit) => {
      calls.push(new Headers(init?.headers));
      return Promise.resolve(
        Response.json(
          init?.method === "POST"
            ? {
                amplifications: 0,
                amplified: false,
                comments: 0,
                bookmarked: true,
              }
            : { post: null }
        )
      );
    },
    { preconnect: original.preconnect }
  );
  try {
    await readExternalDetail(uri);
    await mutateExternal({ uri, action: "bookmark", active: true });
    expect(calls).toHaveLength(2);
    for (const headers of calls) {
      expect(headers.get("authorization")).toBe("Bearer fixture");
      expect(headers.get("x-asm-client")).toBe("mobile");
    }
  } finally {
    globalThis.fetch = original;
  }
});
