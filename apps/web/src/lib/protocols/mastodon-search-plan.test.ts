import { expect, test } from "bun:test";

import { mastodonSearchPlan } from "./mastodon-search-plan";

test("search sends terms only to the selected public directory or an explicitly addressed instance", () => {
  expect(mastodonSearchPlan("private name", "all", false)).toBeUndefined();
  expect(mastodonSearchPlan("alice@work.org", "all", false)).toBeUndefined();
  expect(
    mastodonSearchPlan("@alice@new-server.social", "all", false)
  ).toMatchObject({
    scope: "account",
    instance: "new-server.social",
    term: "alice",
  });
  expect(
    mastodonSearchPlan("#rust@new-server.social", "all", true)
  ).toMatchObject({
    scope: "tag",
    instance: "new-server.social",
    term: "rust",
  });
  expect(mastodonSearchPlan("rust", "tag", false)).toMatchObject({
    scope: "tag",
    term: "rust",
  });
  expect(mastodonSearchPlan("Alice Smith", "user", true)).toMatchObject({
    scope: "profile",
    term: "Alice Smith",
  });
  expect(mastodonSearchPlan("new-server.social", "all", true)).toMatchObject({
    scope: "instance",
  });
  for (const query of [
    "@alice@127.0.0.1",
    "@team@foo.test",
    "@alice@localhost",
    "#rust@10.0.0.1",
    "alice@abc.com@evil.org",
  ]) {
    expect(mastodonSearchPlan(query, "all", true)).toBeUndefined();
  }
});
