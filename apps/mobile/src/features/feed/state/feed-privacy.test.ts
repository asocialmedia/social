import { test, expect } from "bun:test";

import { afterBlockCutoff, privacyKey } from "./feed-privacy";

test("a restart before the feed write rejects pre-block previews and scheduled heads only for that viewer", async () => {
  const disk = new Map([[privacyKey("alice"), "101"]]);
  const quote = {
    fetchedAt: 100,
    pages: [
      [{ externalParent: { uri: "at://did:plc:a/app.bsky.feed.post/1" } }],
    ],
  };
  const entries = {
    "latest:alice:all": quote,
    "following:alice:all": { fetchedAt: 101 },
    "latest:bob:all": quote,
    "latest:guest:all": quote,
    "ranked:alice:all": { fetchedAt: 102 },
  };
  expect(
    await afterBlockCutoff(entries, (key) =>
      Promise.resolve(disk.get(key) ?? null)
    )
  ).toEqual({
    "latest:bob:all": quote,
    "latest:guest:all": quote,
    "ranked:alice:all": { fetchedAt: 102 },
  });
});
