import { expect, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";
import { groupFeedUpdates, toggleUpdateGroup } from "@asm/protocols/discovery";

import {
  feedDrawDistance,
  feedRowType,
  lastMountedRow,
  outrunningFeed,
} from "./feed-render-window";
import type { FeedRow } from "./feed-rows";
import {
  mixedFeedRows,
  freshestOpening,
  resumeReadingWindow,
  visibleLeadTime,
  needsTimelineCommit,
  latestWindow,
  orderedTimelineRows,
  areTimelineRowsIdentical,
  nativePostForRow,
  stableTimelineRows,
} from "./mixed-feed-rows";

const external: ExternalPost = {
  author: {
    displayName: "External",
    handle: "example.test",
    id: "did:web:example.test",
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/example.test",
  },
  createdAt: "2026-10-15T00:00:00Z",
  id: "at://did:web:example.test/app.bsky.feed.post/one",
  indexedAt: "2026-10-15T00:00:00Z",
  labels: [],
  languages: [],
  media: [],
  revision: "cid",
  segments: [],
  source: "bluesky",
  text: "Example",
  upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
  url: "https://bsky.app/profile/example.test/post/one",
};

test("outside posts never split native reply rails", () => {
  const rows: FeedRow[] = [
    {
      hasThreadChild: true,
      hasThreadParent: false,
      post: {
        createdAt: "2026-10-14T00:00:00Z",
        id: "parent",
        userId: "author",
      },
    },
    {
      hasThreadChild: false,
      hasThreadParent: true,
      post: {
        createdAt: "2026-10-16T00:00:00Z",
        id: "reply",
        userId: "author",
      },
    },
  ];
  const mixed = mixedFeedRows(rows, [external], "all", true);
  expect(mixed.map((row) => row.id)).toEqual([
    "asm:parent",
    "asm:reply",
    `bluesky:${external.id}`,
  ]);
  expect(nativePostForRow(mixed[0])?.id).toBe("parent");
  expect(nativePostForRow(mixed[2])).toBeUndefined();
});

test("stableTimelineRows reuses row objects when posts are untouched", () => {
  const rows: FeedRow[] = [
    {
      hasThreadChild: false,
      hasThreadParent: false,
      post: {
        createdAt: "2026-10-14T00:00:00Z",
        id: "parent",
        userId: "author",
      },
    },
  ];
  const first = mixedFeedRows(rows, [external], "all", true);
  // A reconcile rebuilds every wrapper around the same post references.
  const rebuilt = mixedFeedRows(rows, [external], "all", true);
  const stable = stableTimelineRows(first, rebuilt);
  expect(stable.map((row) => row.id)).toEqual(first.map((row) => row.id));
  for (const [index, row] of stable.entries()) {
    expect(row).toBe(first[index]);
  }
});

test("stableTimelineRows replaces rows whose post moved", () => {
  const post = {
    createdAt: "2026-10-14T00:00:00Z",
    id: "parent",
    userId: "author",
  };
  const rows: FeedRow[] = [
    { hasThreadChild: false, hasThreadParent: false, post },
  ];
  const first = mixedFeedRows(rows, [external], "all", true);
  const changed: FeedRow = {
    hasThreadChild: false,
    hasThreadParent: false,
    post: { ...post, viewCount: 42 },
  };
  const rebuilt = mixedFeedRows([changed], [external], "all", true);
  const stable = stableTimelineRows(first, rebuilt);
  const stableAsm = stable.find((row) => row.id === "asm:parent");
  const firstAsm = first.find((row) => row.id === "asm:parent");
  expect(stableAsm).not.toBe(firstAsm);
  expect(stableAsm?.id).toBe(firstAsm?.id);
  for (const row of stable) {
    if (row.id === "asm:parent") {
      continue;
    }
    const prior = first.find((candidate) => candidate.id === row.id);
    expect(prior).toBeDefined();
    expect(row).toBe(prior as (typeof stable)[number]);
  }
});

test("areTimelineRowsIdentical compares order and identity", () => {
  const rows: FeedRow[] = [
    {
      hasThreadChild: false,
      hasThreadParent: false,
      post: {
        createdAt: "2026-10-14T00:00:00Z",
        id: "parent",
        userId: "author",
      },
    },
  ];
  const first = mixedFeedRows(rows, [external], "all", true);
  expect(areTimelineRowsIdentical(first, first)).toBe(true);
  expect(areTimelineRowsIdentical(first, [])).toBe(false);
  const rebuilt = mixedFeedRows(rows, [external], "all", true);
  expect(areTimelineRowsIdentical(first, rebuilt)).toBe(false);
  expect(
    areTimelineRowsIdentical(first, stableTimelineRows(first, rebuilt))
  ).toBe(true);
});

test("ranked first batches interleave networks while latest merges by date", () => {
  const native: FeedRow[] = ["16", "14"].map((day) => ({
    hasThreadChild: false,
    hasThreadParent: false,
    post: {
      createdAt: `2026-10-${day}T00:00:00Z`,
      id: day,
      userId: "author",
    },
  }));
  const remote = [
    external,
    { ...external, createdAt: "2026-10-13T00:00:00Z", id: "second" },
  ];
  expect(
    mixedFeedRows(native, remote, "all", false).map((row) => row.kind)
  ).toEqual(["asm", "bluesky", "asm", "bluesky"]);
  expect(
    mixedFeedRows(native, remote, "all", true).map((row) => row.id)
  ).toEqual(["asm:16", `bluesky:${external.id}`, "asm:14", "bluesky:second"]);
});

test("a late Bluesky page leads Latest at the top and keeps the reader anchored below it", () => {
  const local = [
    {
      hasThreadChild: false,
      hasThreadParent: false,
      post: { id: "older", userId: "asm", createdAt: "2026-10-14T00:00:00Z" },
    },
  ];
  const first = mixedFeedRows(local, [], "all", true);
  const both = mixedFeedRows(local, [external], "all", true);
  const orders = [["asm:older"], [`bluesky:${external.id}`]];
  expect(
    orderedTimelineRows(true, first, both, orders, false).map((row) => row.kind)
  ).toEqual(["bluesky", "asm"]);
  expect(
    orderedTimelineRows(false, first, both, orders, false).map(
      (row) => row.kind
    )
  ).toEqual(["asm", "bluesky"]);
});

function bulletin(id: number): ExternalPost {
  return {
    ...external,
    id: `at://publisher/${id}`,
    text: `🚨 EUVD-2026-${id}\n📊 7.1/10\n🏢 product ${id}\n📝 Description ${id}`,
    externalLink: {
      url: `https://example.org/reports/${id}`,
      title: "Reports",
      description: "Public updates",
    },
  };
}

test("distinct bulletins collapse only as a burst, then expand in place with unrelated posts intact", () => {
  const batch = [
    bulletin(160_649),
    external,
    bulletin(160_650),
    bulletin(160_651),
  ];
  const rows = mixedFeedRows([], batch, "all", true);
  const collapsed = groupFeedUpdates(rows, (row) => row.post, new Set());
  expect(collapsed.rows.map((row) => row.id)).toEqual(
    rows.slice(0, 2).map((row) => row.id)
  );
  const [group] = collapsed.toggles.values();
  if (!group) {
    throw new Error("No group");
  }
  expect(group.count).toBe(2);
  const open = toggleUpdateGroup(new Set(), group);
  expect(groupFeedUpdates(rows, (row) => row.post, open).rows).toEqual(rows);
  const extended = mixedFeedRows(
    [],
    [bulletin(160_648), ...batch],
    "all",
    true
  );
  const grown = groupFeedUpdates(extended, (row) => row.post, open);
  expect(grown.rows).toEqual(extended);
  const [updated] = grown.toggles.values();
  if (!updated) {
    throw new Error("No extended group");
  }
  const closed = toggleUpdateGroup(open, updated);
  expect(
    groupFeedUpdates(extended, (row) => row.post, closed).rows
  ).toHaveLength(2);
});

test("two updates, unrelated authors, replies, images, quotes, prose and old alerts are not folded", () => {
  const first = [bulletin(101), bulletin(102)];
  const third = bulletin(103);
  for (const other of [
    { ...third, author: { ...external.author, id: "another" } },
    { ...third, replyTo: external.id },
    { ...third, quote: external },
    { ...third, createdAt: "2025-01-01T00:00:00Z" },
    {
      ...third,
      externalLink: {
        title: "Other",
        description: "Other",
        url: "https://other.example/path",
      },
    },
    { ...third, text: "Here is my review of 2026" },
    {
      ...third,
      media: [
        {
          type: "image" as const,
          alt: "Image",
          url: "https://example.org/img.jpg",
        },
      ],
    },
  ]) {
    const rows = mixedFeedRows([], [...first, other], "all", true);
    expect(groupFeedUpdates(rows, (row) => row.post, new Set()).rows).toEqual(
      rows
    );
  }
});

test("ASM update groups preserve community and thread boundaries", () => {
  const rows = [101, 102, 103].map((id) => ({
    hasThreadParent: false,
    hasThreadChild: false,
    post: {
      id: String(id),
      userId: "u",
      createdAt: external.createdAt,
      content: `${bulletin(id).text}\nhttps://example.org/reports/${id}`,
    },
  }));
  const mixed = mixedFeedRows(rows, [], "asm", true);
  expect(
    groupFeedUpdates(mixed, (row) => row.post, new Set()).rows
  ).toHaveLength(1);
  const thread = mixedFeedRows(rows, [], "asm", true);
  expect(
    groupFeedUpdates(
      thread,
      (row) => (row.post.id === "103" ? undefined : row.post),
      new Set()
    ).rows
  ).toHaveLength(3);
  expect(
    groupFeedUpdates(
      mixed,
      (row) => ({ ...row.post, community: { id: row.post.id } }),
      new Set()
    ).rows
  ).toHaveLength(3);
});

test("Latest orders a long interleaved feed without reparsing dates per comparison", () => {
  const rows = Array.from({ length: 1200 }, (_, i) => ({
    ...external,
    id: String(i),
    createdAt: new Date(1_700_000_000_000 + (i % 600) * 1000).toISOString(),
  }));
  const mixed = mixedFeedRows([], rows, "bluesky", true);
  expect(mixed.slice(0, 4).map((row) => row.id)).toEqual([
    "bluesky:599",
    "bluesky:1199",
    "bluesky:598",
    "bluesky:1198",
  ]);
  expect(mixed).toHaveLength(1200);
});

test("Latest advances the limiting cursor and releases buffered posts in time order", () => {
  const local = ["10", "01"].map((day) => ({
    hasThreadChild: false,
    hasThreadParent: false,
    post: { id: day, userId: "asm", createdAt: `2026-10-${day}T00:00:00Z` },
  }));
  const remote = [
    external,
    { ...external, id: "second", createdAt: "2026-10-05T00:00:00Z" },
  ];
  const first = latestWindow(
    mixedFeedRows(local, [external], "all", true),
    true,
    true
  );
  expect(first.rows.map((row) => row.id)).toEqual([`bluesky:${external.id}`]);
  expect(first.pageNative).toBe(false);
  expect(first.pageExternal).toBe(true);
  const mixed = mixedFeedRows(local, remote, "all", true);
  expect(latestWindow(mixed, true, true).rows.map((row) => row.id)).toEqual([
    `bluesky:${external.id}`,
    "asm:10",
    "bluesky:second",
  ]);
  const restored = latestWindow(mixed, true, true, ["asm:01"]);
  expect(restored.rows).toBe(mixed);
  expect(restored.pageExternal).toBe(true);
  expect(restored.pageNative).toBe(false);
  expect(latestWindow(mixed, true, false).rows).toBe(mixed);
  expect(latestWindow(mixed, false, false).rows.at(-1)?.id).toBe("asm:01");
  const reverse = latestWindow(
    mixedFeedRows(local.slice(0, 1), remote, "all", true),
    true,
    true
  );
  expect(reverse.pageNative).toBe(true);
  expect(reverse.pageExternal).toBe(false);
  expect(latestWindow([], true, true)).toEqual({
    rows: [],
    pageNative: true,
    pageExternal: true,
  });
});

test("a cached Latest thread stays together while another source loads", () => {
  const thread = mixedFeedRows(
    [
      {
        hasThreadChild: true,
        hasThreadParent: false,
        post: { id: "old", userId: "asm", createdAt: external.createdAt },
      },
      {
        hasThreadChild: false,
        hasThreadParent: true,
        post: { id: "new", userId: "asm", createdAt: "2026-10-16T00:00:00Z" },
      },
    ],
    [],
    "all",
    true
  );
  expect(latestWindow(thread, true, true).rows).toEqual(thread);
  expect(latestWindow(thread, true, false).rows).toEqual(thread);
});

const cold = () => mixedFeedRows([], [], "all", true);
test("repeated cold cache misses settle without scheduling another render", () => {
  expect(needsTimelineCommit(cold(), cold(), false)).toBe(false);
  expect(needsTimelineCommit(cold(), cold(), true)).toBe(true);
  const loaded = mixedFeedRows([], [external], "all", true);
  expect(needsTimelineCommit(cold(), loaded, false)).toBe(true);
  expect(
    needsTimelineCommit(
      loaded,
      stableTimelineRows(loaded, mixedFeedRows([], [external], "all", true)),
      false
    )
  ).toBe(false);
});

test("the active feed prepares both fling directions and bounds the cost of hidden tabs and tablets", () => {
  for (const height of [640, 812, 960, 1024]) {
    expect(feedDrawDistance(height, true, false)).toBe(0);
    const distance = feedDrawDistance(height, true, true);
    const opening = feedDrawDistance(height, true, true, true);
    expect(opening).toBeLessThan(distance);
    expect(opening).toBeGreaterThanOrEqual(height);
    expect(feedDrawDistance(height, false, true, true)).toBe(
      feedDrawDistance(height, false, true)
    );
    expect(distance * 2 * 0.3).toBeGreaterThanOrEqual(height);
    expect(distance * 2 * 0.7).toBeGreaterThanOrEqual(3 * height);
    expect(feedDrawDistance(height, false, true)).toBeLessThan(height);
  }
  expect(feedDrawDistance(2400, true, true)).toBeLessThanOrEqual(2400);
});

test("recycled feed cells separate text, images, videos, albums and native cards", () => {
  const image = {
    type: "image" as const,
    url: "https://example.com/photo",
    alt: "",
  };
  const video = { ...image, type: "video" as const };
  const variants = [[], [image], [video], [image, image]].map(
    (media, index) => ({ ...external, id: String(index), media })
  );
  const native = {
    hasThreadChild: false,
    hasThreadParent: false,
    post: { id: "native", userId: "me", createdAt: external.createdAt },
  };
  const rows = mixedFeedRows(
    [
      native,
      {
        ...native,
        post: { ...native.post, id: "photo", attachments: [{ id: "img" }] },
      },
    ],
    variants,
    "all",
    true
  );
  expect(new Set(rows.map(feedRowType)).size).toBe(6);
  expect(feedRowType({ kind: "world" })).toBe("world");
});

test("a provisional A/B opening converges on the atomic 2+18 mix in either order", () => {
  const now = Date.now();
  const ago = (minutes: number) =>
    new Date(now - minutes * 60_000).toISOString();
  const local = ["A", "B"].map((id, index) => ({
    hasThreadChild: false,
    hasThreadParent: false,
    post: { id, userId: "reader", createdAt: ago((index ? 7 : 62) * 1440) },
  }));
  const remote = Array.from({ length: 18 }, (_, i) => ({
    ...external,
    id: `R${i}`,
    createdAt: ago(i + 1),
  }));
  const mixed = mixedFeedRows(local, remote, "all", false);
  const nativeFirst = mixedFeedRows(local, [], "all", false);
  const remoteFirst = mixedFeedRows([], remote, "all", false);
  const orders = [nativeFirst, remoteFirst].map((rows) =>
    rows.map((row) => row.id)
  );
  expect(mixed[0].id).toBe("bluesky:R0");
  for (const previous of [nativeFirst, remoteFirst]) {
    expect(
      orderedTimelineRows(false, previous, mixed, orders, true, true)
    ).toEqual(mixed);
    expect(
      orderedTimelineRows(false, previous, mixed, orders, true, false)[0].id
    ).toBe(previous[0].id);
  }
});

test("a retained cell after a hole never extends the committed window", () => {
  const rows = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
  const cells = new Set(["a", "b", "c", "e"]);
  expect(lastMountedRow(rows, cells, 1)).toBe(2);
  expect(lastMountedRow(rows, cells, 3)).toBe(-1);
  expect(lastMountedRow(rows, cells, -1)).toBe(-1);
  cells.add("d");
  expect(lastMountedRow(rows, cells, 2)).toBe(4);
});

test("the momentum brake ignores reversals, a full buffer and an unlimited tail", () => {
  expect(outrunningFeed(2400, 2300, 800, 3300)).toBe(true);
  expect(outrunningFeed(2400, 2500, 800, 3300)).toBe(false);
  expect(outrunningFeed(2400, 2400, 800, 3300)).toBe(false);
  expect(outrunningFeed(2400, 2300, 800, 4900)).toBe(false);
  expect(outrunningFeed(2400, 2300, 800, 0)).toBe(false);
});

test("the opening lead moves as a whole thread, ignores future dates and keeps ties stable", () => {
  const rows = mixedFeedRows(
    [
      {
        hasThreadChild: true,
        hasThreadParent: false,
        post: { id: "root", userId: "a", createdAt: "2026-10-17T00:00:00Z" },
      },
      {
        hasThreadChild: false,
        hasThreadParent: true,
        post: { id: "reply", userId: "a", createdAt: "2026-10-18T00:00:00Z" },
      },
    ],
    [],
    "all",
    false
  );
  const remote = mixedFeedRows(
    [],
    [
      external,
      { ...external, id: "future", createdAt: "2099-01-01T00:00:00Z" },
    ],
    "all",
    false
  );
  const shuffled = [...rows, ...remote];
  expect(
    resumeReadingWindow(shuffled, remote[0].id, [
      "asm:reply",
      "asm:root",
      "removed",
    ])
  ).toEqual([remote[0], ...rows, remote[1]]);
  expect(
    resumeReadingWindow(
      shuffled,
      remote[0].id,
      [],
      [remote[1].id, "removed", remote[0].id, "asm:reply", "asm:root"]
    )
  ).toEqual([remote[1], remote[0], ...rows]);
  expect(resumeReadingWindow(shuffled, "missing", ["asm:reply"])).toBe(
    shuffled
  );
  const now = Date.parse("2026-10-19T00:00:00Z");
  const sorted = freshestOpening([...remote, ...rows], now);
  expect(sorted).toEqual([...rows, ...remote]);
  expect(freshestOpening(sorted, now)).toBe(sorted);
  expect(freshestOpening(remote, now)).toBe(remote);
});

test("an old quoted original or unresolved parent cannot appear ahead of a recent standalone card", () => {
  const recent = {
    ...external,
    id: "plain",
    createdAt: "2026-10-18T08:30:00Z",
  };
  const quoted = {
    ...external,
    id: "comment",
    createdAt: "2026-10-18T08:59:00Z",
    quote: external,
  };
  const unknown = {
    ...external,
    id: "pending",
    quotedUri: external.id,
    createdAt: "2026-10-18T08:58:00Z",
  };
  const rows = mixedFeedRows([], [quoted, unknown, recent], "all", false);
  expect(visibleLeadTime(rows[0])).toBe(Date.parse(external.createdAt));
  expect(visibleLeadTime(rows[1])).toBeNaN();
  const ordered = freshestOpening(rows, Date.parse("2026-10-18T09:00:00Z"));
  expect(ordered.map((item) => item.id)).toEqual([
    "bluesky:plain",
    "bluesky:comment",
    "bluesky:pending",
  ]);
  expect(visibleLeadTime(ordered[0])).toBe(Date.parse(recent.createdAt));
  const response = mixedFeedRows(
    [
      {
        hasThreadChild: false,
        hasThreadParent: false,
        post: {
          id: "response",
          userId: "a",
          createdAt: quoted.createdAt,
          parentPostId: "source",
          parentPost: {
            id: "source",
            userId: "b",
            createdAt: external.createdAt,
          },
        },
      },
    ],
    [],
    "all",
    false
  );
  expect(visibleLeadTime(response[0])).toBe(Date.parse(external.createdAt));
});
