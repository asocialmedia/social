import { expect, test } from "bun:test";

import {
  readMastodonSubjectPeers,
  mastodonSubjectLimit,
} from "@asm/protocols/contracts";
import {
  mastodonAttachmentAllowed,
  mastodonDiscoveryInstances,
} from "@asm/protocols/discovery";

import {
  fetchFederatedSubject,
  mastodonOperation,
} from "../reader/mastodon-read";
import { mastodonFixture } from "./mastodon-fixture";
import { mastodonCandidates } from "./mastodon-inventory";
import { normalizeMastodonStatus } from "./mastodon-status";
import {
  federatedPlan,
  observeSubjectProof,
  statusProof,
  subjectDirectory,
  subjectNominations,
  targetOrigins,
} from "./mastodon-subject-directory";

const [first, second] = mastodonDiscoveryInstances;
const origin = "peer.example.net";
const row = {
  ...mastodonFixture,
  account: {
    ...mastodonFixture.account,
    acct: `team@${origin}`,
    url: `https://${origin}/@team`,
    uri: `https://${origin}/users/team`,
  },
  url: `https://${origin}/@team/123`,
  uri: `https://${origin}/users/team/statuses/123`,
};
const local = { ...row, account: { ...row.account, acct: "team" } };
const report = (issuer: string, value: unknown = row) => ({
  issuer,
  term: "software",
  rows: [value],
});
const now = Date.now();
const targets = subjectNominations([report(first), report(second)], now);

test("cohorts rotate agreed subjects, cover the long tail and require public evidence", () => {
  const unique = crypto.randomUUID().replaceAll("-", "");
  expect(federatedPlan([], [], now)).toEqual([]);
  const schedule = federatedPlan([unique, "other"], [unique, "third"], now);
  expect(schedule).toHaveLength(mastodonDiscoveryInstances.length);
  expect(
    schedule.filter(({ term }) => term === unique).length
  ).toBeGreaterThanOrEqual(2);
  expect(new Set(schedule.map(({ issuer }) => issuer)).size).toEqual(
    schedule.length
  );
  expect(
    federatedPlan([unique, "other"], [unique, "third"], now + 60_000)
  ).not.toEqual(schedule);
  expect(federatedPlan(["bad/path"], [], now)).toEqual([]);
});

test("an exact canonical status requires independent corroboration of a public opt-in original", () => {
  expect(targets).toHaveLength(1);
  expect(targets[0]).toMatchObject({ origin, id: row.id, votes: 2 });
  expect(JSON.stringify(targets)).not.toContain(row.account.username);
  expect(JSON.stringify(targets)).not.toContain("software");
  for (const bad of [
    report(first),
    report(origin),
    report(second, { ...row, visibility: "unlisted" }),
    report(second, { ...row, in_reply_to_id: "1" }),
    report(second, { ...row, sensitive: true }),
    report(second, { ...row, tags: [] }),
    report(second, {
      ...row,
      tags: Array.from({ length: 9 }, () => ({ name: "software" })),
    }),
    report(second, { ...row, media_attachments: [{ type: "audio" }] }),
    report(second, { ...row, account: { ...row.account, indexable: false } }),
    report(second, {
      ...row,
      created_at: new Date(now - 8 * 86_400_000).toISOString(),
    }),
    report(second, { ...row, url: `${row.url}?` }),
  ]) {
    expect(subjectNominations([report(first), bad], now)).toEqual([]);
  }
});

test("targets expire independently and cannot expand the roster or nominate seeds twice", () => {
  const raw = JSON.stringify(targets);
  expect(subjectDirectory(raw, now)).toEqual(targets);
  expect(subjectDirectory(raw, now + 24 * 60_000)).toEqual([]);
  expect(subjectDirectory("{}", now, targets)).toEqual(targets);
  const [target] = targets;
  if (!target) {
    throw new Error("Expected a corroborated target");
  }
  const many = Array.from({ length: 500 }, (_, index) => ({
    ...target,
    origin: `node${index}.example.net`,
  }));
  const eligible = subjectDirectory(null, now, [...many, ...targets]);
  expect(eligible.length).toBeLessThan(many.length);
  const hosts = targetOrigins(eligible, ["node0.example.net"]);
  expect(hosts).toHaveLength(mastodonSubjectLimit);
  expect(hosts).not.toContain("node0.example.net");
  expect(readMastodonSubjectPeers(JSON.stringify(hosts))).toEqual(hosts);
  expect(readMastodonSubjectPeers(JSON.stringify([...hosts, origin]))).toEqual(
    []
  );
  expect(
    readMastodonSubjectPeers(JSON.stringify([first, "127.0.0.1"]))
  ).toEqual([]);
});

test("federated selection cannot be requested through the interactive read API", async () => {
  expect(
    mastodonOperation(
      new URL(`https://${first}/api/v1/timelines/tag/software?limit=40`)
    )
  ).toBeUndefined();
  const { signal } = new AbortController();
  await expect(
    fetchFederatedSubject(origin, "software", signal)
  ).rejects.toThrow();
  await expect(
    fetchFederatedSubject(first, "path?test", signal)
  ).rejects.toThrow();
});

test("exact hosts receive only a single batch and can supply only the latest verified original", async () => {
  const reads: string[] = [];
  const outcomes: unknown[] = [];
  const read = async (values: unknown[]) => {
    reads.length = 0;
    const result = await mastodonCandidates(
      AbortSignal.timeout(5000),
      (url) => {
        reads.push(url);
        return Promise.resolve(Response.json(values));
      },
      origin,
      "5",
      true,
      [],
      (stats) => outcomes.push(stats),
      {
        peerPosition: 8,
        exactOnly: true,
        targets,
        account: "456",
        global: ["other"],
      }
    );
    expect(reads).toEqual([`https://${origin}/api/v1/statuses?id%5B%5D=123`]);
    return result.items;
  };
  const changed = { ...local, content: "<p>Original was corrected</p>" };
  const corrected = await read([changed]);
  expect(corrected[0]?.text).toBe("Original was corrected");
  const another = {
    ...local,
    account: {
      ...local.account,
      username: "other",
      acct: "other",
      uri: local.account.uri.replace("team", "other"),
      url: local.account.url.replace("team", "other"),
    },
    url: local.url.replace("team", "other"),
    uri: local.uri.replace("team", "other"),
  };
  for (const values of [
    [],
    [another],
    [row],
    [local, local],
    [{ ...local, sensitive: true }],
    [{ ...local, account: { ...local.account, discoverable: false } }],
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- each case asserts its own fixed request budget
    expect(await read(values)).toEqual([]);
  }
  expect(outcomes[0]).toMatchObject({ confirmed: 1, nominationRejected: 0 });
  expect(outcomes[1]).toMatchObject({ confirmed: 0, nominationMissing: 1 });
  expect(outcomes[2]).toMatchObject({ confirmed: 0, nominationRejected: 1 });
  expect(outcomes[4]).toMatchObject({ confirmed: 0, nominationUnanswered: 1 });
});

test("peer media requires origin control, a canonical ID and matching preview while keeping existing pins", () => {
  const host = `bucket-${crypto.randomUUID()}.${origin}`;
  const path = `https://${host}/media_attachments/files/111/222/333`;
  const image = {
    id: "111222333",
    type: "image",
    url: `${path}/original/sample.jpg`,
    preview_url: `${path}/small/preview.jpg`,
    meta: { original: { width: 800, height: 600 } },
    description: "Illustration",
  };
  const read = (change: Partial<typeof image>) =>
    normalizeMastodonStatus(
      { ...local, media_attachments: [{ ...image, ...change }] },
      now,
      origin
    );
  const post = read({});
  expect(post?.media[0]?.url).toStartWith(
    "/api/protocols/mastodon/attachment?"
  );
  expect(JSON.stringify(post)).not.toContain(host);
  for (const invalid of [
    `${host}.elsewhere.net`,
    `other.${host}`,
    `fake${origin}`,
    "localhost",
    "127.0.0.1",
    `${host}:443`,
    `a@${host}`,
  ]) {
    const url = image.url.replace(host, invalid);
    expect(mastodonAttachmentAllowed(origin, url)).toBe(false);
    expect(
      read({ url, preview_url: image.preview_url.replace(host, invalid) })
    ).toBeNull();
  }
  expect(
    mastodonAttachmentAllowed(first, image.url.replace(origin, first))
  ).toBe(false);
  for (const preview_url of [
    "",
    image.preview_url.replace("333", "334"),
    image.preview_url.replace(host, origin),
    `${image.preview_url}?x`,
  ]) {
    expect(read({ preview_url })).toBeNull();
  }
  expect(read({ id: "111222334" })).toBeNull();
});

test("editorial coverage does not require a matching stream burst and both cohorts keep quorum", () => {
  const shared = crypto.randomUUID().replaceAll("-", "");
  const edition = [
    shared,
    ...Array.from({ length: 24 }, (_, i) => `topic${i}`),
  ];
  const tail = "extra";
  const coverage = new Map<string, number>();
  for (let tick = 0; tick < 90; tick += 1) {
    const rows = federatedPlan([shared, tail], edition, now + tick * 60_000);
    const groups = new Set(rows.map(({ term }) => term));
    expect(groups.has(shared)).toBe(true);
    for (const name of groups) {
      expect(rows.filter((entry) => entry.term === name)).toHaveLength(
        name === shared ? 3 : 2
      );
      coverage.set(name, (coverage.get(name) ?? 0) + 1);
    }
  }
  expect(coverage.size).toBe(edition.length + 1);
  expect(coverage.get("topic0")).toBeGreaterThan(coverage.get(tail) ?? 0);
  expect(
    federatedPlan(["bad+path"], ["#term", "@someone", "nsfw"], now)
  ).toEqual([]);
});

test("repeatedly unverified proofs yield a full roster slot but new originals, recovery and expiry restore priority", () => {
  const [target] = targets;
  if (!target) {
    throw new Error("Expected a corroborated target");
  }
  const roster = Array.from(
    { length: mastodonSubjectLimit + 1 },
    (_, index) => ({
      ...target,
      origin: `candidate${index}.example.org`,
      proof: statusProof(`fixture-${index}`),
    })
  );
  const [lead] = roster;
  if (!lead) {
    throw new Error("Expected a full roster");
  }
  const select = (at: number) => targetOrigins(roster, [], at);
  observeSubjectProof(lead.proof, false, now);
  expect(select(now)[0]).toBe(lead.origin);
  observeSubjectProof(lead.proof, false, now + 60_000);
  expect(select(now + 61_000)).not.toContain(lead.origin);
  expect(targetOrigins([lead], [], now + 61_000)).toEqual([lead.origin]);
  expect(
    targetOrigins(
      [{ ...lead, proof: statusProof("new") }, ...roster],
      [],
      now + 61_000
    )[0]
  ).toBe(lead.origin);
  expect(select(now + 361_000)[0]).toBe(lead.origin);
  observeSubjectProof(lead.proof, true, now + 62_000);
  expect(select(now + 63_000)[0]).toBe(lead.origin);
});
