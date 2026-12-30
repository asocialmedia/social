import { expect, test } from "bun:test";

import { inventoryExamples } from "./inventory-examples";
import { auditInventory } from "./inventory-reconciliation";

function fixture() {
  const data = inventoryExamples();
  function get<T extends { source: string }>(rows: T[], source: string) {
    const row = rows.find((item) => item.source === source);
    if (!row) throw new Error("Missing example");
    return row;
  }
  return {
    data,
    audit: () => auditInventory(data),
    event: (source: string) => get(data.events, source),
    review: (source: string) => get(data.reviews, source),
    entry: (source: string) => get(data.inventory, source),
  };
}

test("all surfaces agree at a single cutoff without exposing source values", () => {
  const { audit, data } = fixture();
  data.events.push(...data.events);
  data.reviews.push(...data.reviews);
  const report = audit();
  expect(report).toMatchObject({
    consistent: true,
    eligible: 7,
    authoritative: 7,
    distinctActors: 5,
    distinctStories: 7,
    ageAtReadinessMs: { p50: 30000, p95: 40000 },
  });
  expect(JSON.stringify(report)).not.toMatch(
    /example|post-asm|Field notes|https|writer|did:plc/
  );
});

test("withdrawals win ties even across native surfaces and future revisions stay invisible", () => {
  const { event, data, audit } = fixture();
  const post = event("community");
  data.events.push(
    { ...post, source: "asm", scope: "withdrawn", payload: undefined },
    { ...post, sequence: 2, observed: data.at + 1 }
  );
  const report = audit();
  expect(report.bySource.community.unexpected).toBe(1);
  expect(report.losses).toEqual({ withdrawn: 1 });
  data.events.reverse();
  expect(audit()).toEqual(report);
});

test("malformed or restricted current revisions never fall back to older public versions", () => {
  const { event, data, audit } = fixture();
  data.events.push(
    { ...event("asm"), sequence: 2, payload: {} },
    { ...event("community"), scope: "restricted", sequence: 2 },
    { ...event("video"), scope: "restricted" }
  );
  expect(audit().losses).toEqual({ malformed: 1, restricted: 1, conflict: 1 });
});

test("duplicate, stale, missing and orphan index entries are counted separately", () => {
  const { entry, data, audit } = fixture();
  data.inventory.push({ ...entry("asm") }, { ...entry("rss"), id: "unknown" });
  entry("video").sequence++;
  entry("mastodon").revision = "old";
  data.inventory = data.inventory.filter((row) => row.source !== "community");
  const { bySource, consistent } = audit();
  expect(consistent).toBeFalse();
  expect(bySource.asm.duplicates).toBe(1);
  expect(bySource.video).toMatchObject({ stale: 1, missing: 1 });
  expect(bySource.mastodon.stale).toBe(1);
  expect(bySource.community.missing).toBe(1);
  expect(bySource.rss.unexpected).toBe(1);
});

test("late, expired, stale and absent evidence never authorize media", () => {
  const { review, event, data, audit } = fixture();
  review("video").assessed = event("video").observed;
  review("mastodon").targets = ["unrelated"];
  review("lemmy").expires = data.at;
  review("rss").assessed = data.at + 1;
  const report = audit();
  expect(report.reviewLosses).toEqual({
    "review-mismatch": 2,
    "review-expired": 1,
    unreviewed: 1,
  });
  expect(report.eligible).toBe(5);
  expect(report.bySource.rss.unsafeMedia).toBe(1);
  expect(report.bySource.lemmy.withheldPreviews).toBe(1);
  expect(report.bySource.video.unexpected).toBe(1);
});

test("reviews are bound to the exact source version and policy", () => {
  const { review, audit } = fixture();
  review("video").sequence++;
  review("mastodon").revision = "old";
  review("lemmy").policy = "old";
  review("rss").source = "asm";
  expect(audit().reviewLosses).toEqual({ unreviewed: 4 });
});

test("new decisions supersede old approvals and simultaneous disagreements fail closed", () => {
  const { review, data, audit, entry } = fixture();
  data.reviews.push(
    { ...review("mastodon"), state: "explicit" },
    { ...review("video"), assessed: data.at, state: "pending" }
  );
  review("rss").state = "failed";
  review("lemmy").state = "uncertain";
  data.inventory = data.inventory.filter(
    (row) => row.source !== "video" && row.source !== "mastodon"
  );
  entry("rss").media = entry("lemmy").media = false;
  const report = audit();
  expect(report.reviewLosses).toEqual({
    "review-conflict": 1,
    pending: 1,
    failed: 1,
    uncertain: 1,
  });
  expect(report.consistent).toBeTrue();
  data.reviews.reverse();
  expect(audit()).toEqual(report);
});

test("expired verification and policy changes remove entries at the cutoff", () => {
  const { event, audit, data } = fixture();
  event("bluesky").verified = data.at - 600000;
  event("rss").verified = data.at - 86400000;
  event("video").verified = null;
  event("asm").expires = data.at;
  event("community").policy = "old";
  expect(audit().losses).toEqual({ expired: 3, unverified: 1, policy: 1 });
});

test("source adapters enforce content, author, privacy, video and preview identity", () => {
  const { event, audit } = fixture();
  function patch(source: string, fields: object) {
    const row = event(source);
    if (!row.payload || typeof row.payload !== "object")
      throw new Error("Bad fixture");
    row.payload = { ...row.payload, ...fields };
  }
  patch("bluesky", { labels: ["!hide"] });
  patch("mastodon", { visibility: "private" });
  patch("video", {
    attachments: [{ id: "clip", type: "VIDEO", ready: false }],
  });
  patch("community", {
    community: { id: "group", public: false, removed: false },
  });
  patch("asm", { explicitContent: true });
  patch("lemmy", { post_view: {} });
  patch("rss", { xml: "<rss/>" });
  expect(audit().eligible).toBe(0);
});

test("reject unsupported envelopes without disclosing supplied values", () => {
  for (const fields of [
    { version: 2 },
    { viewer: "private" },
    { events: Array(4097).fill({}) },
  ]) {
    expect(() => auditInventory({ ...inventoryExamples(), ...fields })).toThrow(
      "Invalid or oversized inventory comparison"
    );
  }
});

test("a Bluesky record from another actor and verification before publication both fail closed", () => {
  const { event, audit, data } = fixture();
  const row = event("bluesky");
  const payload = row.payload;
  if (!payload || typeof payload !== "object")
    throw new Error("Missing example");
  row.id = "at://did:plc:zyxwvutsrqponmlkjihgfedc/app.bsky.feed.post/123";
  row.payload = { ...payload, id: row.id };
  event("asm").verified = data.at - 60_000;
  expect(audit().losses).toEqual({ "source-policy": 1, clock: 1 });
});

test("media, resized previews and link cards must all be covered by the same review", () => {
  const { event, entry, audit, data } = fixture();
  const { payload, id, revision, policy, sequence } = event("bluesky");
  if (!payload || typeof payload !== "object")
    throw new Error("Missing example");
  const url = "https://example.org/original.jpg";
  const thumbnailUrl = "https://example.org/preview.jpg";
  const card = "https://example.org/card.jpg";
  event("bluesky").payload = {
    ...payload,
    media: [{ type: "image", alt: "Field notes", url, thumbnailUrl }],
    externalLink: {
      url: "https://example.org/story",
      title: "Field notes",
      description: "",
      thumbnailUrl: card,
    },
  };
  entry("bluesky").media = true;
  const targets = [url, thumbnailUrl];
  data.reviews.push({
    source: "bluesky",
    id,
    revision,
    policy,
    sequence,
    targets,
    state: "safe",
    assessed: data.at,
    expires: data.at + 1000,
  });
  expect(audit().reviewLosses).toEqual({ "review-mismatch": 1 });
  targets.push(card);
  expect(audit().consistent).toBeTrue();
  targets.splice(1, 1);
  expect(audit().reviewLosses).toEqual({ "review-mismatch": 1 });
});
