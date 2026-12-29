import { expect, test } from "bun:test";

import { readMastodonPeers } from "@asm/protocols/contracts";
import { mastodonDiscoveryInstances } from "@asm/protocols/discovery";

import { mastodonFixture } from "./mastodon-fixture";
import { mastodonCandidates } from "./mastodon-inventory";
import { nominations, selectPeers } from "./mastodon-peers";

const [first, second] = mastodonDiscoveryInstances;
const origin = "peer.example.net";
const remote = (user: string) => {
  const url = `https://${origin}/@${user}`;
  const uri = `https://${origin}/users/${user}`;
  return {
    ...mastodonFixture,
    account: {
      ...mastodonFixture.account,
      username: user,
      acct: `${user}@${origin}`,
      url,
      uri,
    },
    url: `${url}/123`,
    uri: `${uri}/statuses/123`,
  };
};
test("only independent seeds and distinct eligible authors can nominate an extra origin", () => {
  const row = remote("creator");
  const votes = nominations(first, [
    row,
    row,
    { ...remote("other"), sensitive: true },
  ]);
  expect(votes).toEqual([[origin, 1]]);
  expect(nominations(origin, [remote("other")])).toEqual([]);
  const reports = new Map<string, string>([
    [first, JSON.stringify(votes)],
    [second, JSON.stringify(votes)],
  ]);
  expect(selectPeers(reports)).toEqual([]);
  reports.set(
    first,
    JSON.stringify(nominations(first, [row, remote("other")]))
  );
  expect(selectPeers(reports)).toEqual([origin]);
  reports.delete(second);
  reports.set(origin, JSON.stringify(votes));
  expect(selectPeers(reports)).toEqual([]);
});
test("bad hosts, duplicates, corrupt and oversized rosters never expand the bounded read set", () => {
  for (const raw of [
    "[",
    null,
    JSON.stringify(["127.0.0.1"]),
    JSON.stringify(["evil.example.com/redirect"]),
    JSON.stringify(Array.from({ length: 4 }, () => origin)),
  ]) {
    expect(readMastodonPeers(raw)).toEqual([]);
  }
  expect(readMastodonPeers(JSON.stringify([origin, origin, first]))).toEqual([
    origin,
  ]);
});
test("additional servers have a small local sampling budget and cannot recruit another origin", async () => {
  const reads: string[] = [];
  let nominated = false;
  const row = remote("creator");
  const local = { ...row, account: { ...row.account, acct: "creator" } };
  const response = await mastodonCandidates(
    new AbortController().signal,
    (url) => {
      reads.push(url);
      return Promise.resolve(
        Response.json(
          url.includes("/statuses?") && !url.includes("/trends/") ? [] : [local]
        )
      );
    },
    origin,
    undefined,
    true,
    [],
    undefined,
    {
      peerPosition: 5,
      global: ["fresh", "other"],
      account: "42",
      nominate: () => {
        nominated = true;
      },
    }
  );
  expect(reads).toHaveLength(3);
  expect(reads.filter((url) => url.includes("/timelines/tag/"))).toHaveLength(
    1
  );
  expect(nominated).toBe(false);
  expect(response.items).toEqual([]);
});
