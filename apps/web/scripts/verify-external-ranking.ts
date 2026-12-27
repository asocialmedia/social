import assert from "node:assert/strict";

import type { ExternalPost } from "@asm/protocols/contracts";
import { encodeRankTask, rankSnapshot } from "@asm/protocols/discovery";
import { sources } from "@asm/ui/lib/world-stories";

import {
  rankExternalForViewer,
  scheduleExternalForViewer,
} from "@/lib/protocols/recommendations";
import { scoreArticles, articleDiversity } from "@/lib/world/ranking";

const token = process.env.TOKEN;
assert.ok(token);
const instant = "2026-12-01T00:00:00Z";
const profile = { authorWeights: {}, tagWeights: {} };
const posts = Array.from({ length: 200 }, (_, i): ExternalPost => ({
  author: {
    displayName: "Fixture",
    handle: "fixture.test",
    id: `did:plc:private:${i % 17}`,
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/fixture.test",
  },
  createdAt: new Date(Date.parse(instant) - (i % 24) * 900_000).toISOString(),
  indexedAt: instant,
  id: `private:post:${i}`,
  labels: [],
  languages: [],
  media: [],
  replyRoot: `private:thread:${i % 9}`,
  revision: "fixture",
  segments: [],
  source: "bluesky",
  tags: i % 5 === 0 ? [] : [`private:tag:${i % 7}`, "private:common"],
  text: `private:fixture:${i}`,
  upstreamCounts: {
    likes: 20 + (i % 33),
    replies: i % 8,
    quotes: i % 4,
    reposts: i % 9,
  },
  url: `https://bsky.app/profile/fixture.test/post/${i}`,
}));

async function verify(mode: "personalized" | "trending") {
  const options = { mode, now: Date.parse(instant) };
  const expected = rankExternalForViewer(posts, profile, options);
  let dispatched = false;
  const result = await scheduleExternalForViewer(
    posts,
    profile,
    options,
    async (body, size) => {
      assert.equal(size, posts.length);
      assert.ok(!body.includes("private:"));
      const envelope = JSON.parse(body);
      assert.equal(
        envelope.external.evidence?.length,
        mode === "trending" ? size : undefined
      );
      const response = await fetch("http://127.0.0.1:19116/v1/prepare", {
        method: "POST",
        body,
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        signal: AbortSignal.timeout(3000),
      });
      assert.equal(response.status, 200);
      const order: unknown = await response.json();
      assert.ok(Array.isArray(order));
      assert.equal(order.length, size);
      dispatched = true;
      return order;
    }
  );
  assert.ok(dispatched);
  assert.deepEqual(result, expected);
}

await verify("personalized");
await verify("trending");
console.log(
  "Verified Rust and web order for personalized and Trending Bluesky pools"
);

const articles = Array.from({ length: 300 }, (_, index) => ({
  key: `private:${index}`,
  source: sources[index % sources.length],
  published: Date.parse(instant) - index * 1000,
  tags: [`private:topic:${index % 11}`],
  author: "private:author",
  title: `private:story:${index}`,
  url: `https://example.org/private:${index}`,
  summary: "private:summary",
  image: `https://example.org/private:${index % 31}`,
}));
const candidates = scoreArticles(
  articles,
  undefined,
  {},
  new Map(),
  Date.parse(instant),
  false
);
assert.equal(candidates.length, articles.length);
const config = articleDiversity(false);
const { payload, sorted } = encodeRankTask(candidates, config);
assert.ok(!payload.includes("private:"));
const response = await fetch("http://127.0.0.1:19116/v1/rank", {
  method: "POST",
  body: payload,
  headers: {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  },
  signal: AbortSignal.timeout(3000),
});
assert.equal(response.status, 200);
const order: unknown = await response.json();
assert.ok(Array.isArray(order));
assert.deepEqual(
  order.map((index) => sorted[index].post.id),
  rankSnapshot(candidates, config).map((item) => item.id)
);
console.log("Verified Rust and web order for anonymized World stories");
