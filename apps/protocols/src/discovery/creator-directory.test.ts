import { expect, test } from "bun:test";

import {
  directoryState,
  learnCreators,
  selectCreator,
} from "./creator-directory";
import { mastodonFixture } from "./mastodon-fixture";
import { mastodonCandidates } from "./mastodon-inventory";
import { normalizeMastodonStatus } from "./mastodon-status";

test("creator scheduling persists metadata, expires and backs off on quiet origins", () => {
  const now = Date.now();
  const post = normalizeMastodonStatus(mastodonFixture, now);
  if (!post?.reading) {
    throw new Error("missing post");
  }
  const rows = learnCreators([], [post], now);
  const serialized = JSON.stringify(rows);
  expect(serialized).not.toContain(post.id);
  expect(serialized).not.toContain(post.author.id);
  expect(selectCreator(directoryState(serialized, now), now)?.id).toBe(
    post.reading.accountId
  );
  const next = learnCreators(rows, [post], now, post.reading.accountId);
  expect(next[0]?.publications).toBe(1);
  expect(next[0]?.misses).toBe(1);
  expect(selectCreator(next, now + 40 * 60_000)).toBeUndefined();
  expect(selectCreator(next, now + 61 * 60_000)).toBeDefined();
  expect(directoryState(serialized, now + 86_400_000)).toEqual([]);
  expect(directoryState("bad", now)).toEqual([]);
});

test("directory reads accept only the expected public author and require current batch approval", async () => {
  const row = { ...mastodonFixture, created_at: new Date().toISOString() };
  const sample = (account: string, approve: boolean) =>
    mastodonCandidates(
      new AbortController().signal,
      (raw) => {
        const url = new URL(raw);
        const accountPage = url.pathname.includes("/accounts/");
        const approved = approve && url.pathname === "/api/v1/statuses";
        return Promise.resolve(
          Response.json(accountPage || approved ? [row] : [])
        );
      },
      "mastodon.social",
      undefined,
      false,
      [],
      undefined,
      { account }
    );
  const approved = await sample(row.account.id, true);
  const different = await sample("1234567", true);
  const missing = await sample(row.account.id, false);
  expect(approved.items).toHaveLength(1);
  expect(different.items).toHaveLength(0);
  expect(missing.items).toHaveLength(0);
});
