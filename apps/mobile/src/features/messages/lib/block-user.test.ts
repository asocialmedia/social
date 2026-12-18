import { expect, test } from "bun:test";

import {
  blockMessageUser,
  unblockMessageUser,
  readBlockedAccounts,
} from "./client";

test("block sends only the target account and requires positive confirmation", async () => {
  const options = {
    apiBase: "https://api.test",
    cookie: "session=test",
    baseFetch: ((url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe("https://api.test/api/messages/blocks");
      expect(init?.method).toBe("POST");
      expect(new Headers(init?.headers).get("cookie")).toBe("session=test");
      expect(JSON.parse(String(init?.body))).toEqual({ userId: "target" });
      return Promise.resolve(Response.json({ ok: false }));
    }) as typeof fetch,
  };
  await expect(blockMessageUser("target", options)).rejects.toThrow(
    "Could not confirm block"
  );
});

test("unblock targets the selected account without treating its ID as a path", async () => {
  const calls: string[] = [];
  const options = {
    apiBase: "https://api.test",
    baseFetch: ((url: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(url)}`);
      return Promise.resolve(
        Response.json({
          ok: true,
          blockedUsers: [{ id: "a/b", username: "account" }],
        })
      );
    }) as typeof fetch,
  };
  const users = await readBlockedAccounts(options);
  await unblockMessageUser(users[0].id, options);
  expect(calls).toEqual([
    "GET https://api.test/api/messages/blocks",
    "DELETE https://api.test/api/messages/blocks/a%2Fb",
  ]);
});
