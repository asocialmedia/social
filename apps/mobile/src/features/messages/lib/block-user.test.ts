import { expect, test } from "bun:test";

import { blockMessageUser } from "./client";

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
