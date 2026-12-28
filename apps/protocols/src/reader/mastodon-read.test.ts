import { expect, test, spyOn } from "bun:test";

import { mastodonInstance } from "@asm/protocols/discovery";

import { fetchMastodon, mastodonUrl } from "./mastodon-read";
import { publicReadTarget } from "./read-worker-policy";

test("public WebFinger and directory URLs round-trip only their canonical, bounded inputs", () => {
  for (const op of [
    { kind: "webfinger", name: "alice" },
    { kind: "profiles", term: "Alice Smith" },
  ] as const) {
    const url = mastodonUrl("m-1.social", op);
    expect(publicReadTarget(url)?.href).toBe(url);
    expect(publicReadTarget(`${url}&access_token=forbidden`)).toBeUndefined();
    expect(
      publicReadTarget(url.replace("m-1.social", "127.0.0.1"))
    ).toBeUndefined();
  }
  for (const host of [
    "a.test",
    "a.invalid",
    "a.local",
    "127.1",
    "2130706433",
    "[::1]",
    "a.internal",
    "localhost",
    "foo.org:443",
    "foo.org.",
    "foo.org/path",
    "user@foo.org",
  ]) {
    expect(mastodonInstance.safeParse(host).success).toBe(false);
  }
});
test("readers reject mixed private answers and pin public IPv4 and IPv6 without redirects", async () => {
  const url = mastodonUrl("social-1.world", {
    kind: "webfinger",
    name: "alice",
  });
  const dispatch = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(() => Promise.resolve(Response.json({})), {
      preconnect: fetch.preconnect,
    })
  );
  try {
    for (const address of [
      "fd00::1",
      "ff02::1",
      "fec0::1",
      "3fff::99",
      "::1",
      "::ffff:127.0.0.1",
      "fe80::1",
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- Check each answer before inspecting the shared transport.
      await expect(
        fetchMastodon(url, {}, () =>
          Promise.resolve([
            { address: "8.8.8.8", family: 4 },
            { address, family: 6 },
          ])
        )
      ).rejects.toThrow("destination");
    }
    expect(dispatch).not.toHaveBeenCalled();
    for (const record of [
      { address: "8.8.8.8", family: 4 },
      { address: "2606:4700:4700::1111", family: 6 },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- Inspect the last dispatched address after each lookup.
      await fetchMastodon(
        url,
        { headers: { authorization: "must-not-forward" } },
        () => Promise.resolve([record])
      );
      const [target, init] = dispatch.mock.calls.at(-1) ?? [];
      expect(String(target)).toContain(record.address);
      expect(init).toMatchObject({
        redirect: "error",
        tls: { serverName: "social-1.world" },
        proxy: false,
      });
      expect(new Headers(init?.headers).get("host")).toBe("social-1.world");
      expect(new Headers(init?.headers).has("authorization")).toBe(false);
    }
  } finally {
    dispatch.mockRestore();
  }
});
