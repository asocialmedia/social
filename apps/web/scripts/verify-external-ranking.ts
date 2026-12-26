import assert from "node:assert/strict";

import type { ExternalPost } from "@asm/protocols/contracts";

import {
  rankExternalForViewer,
  scheduleExternalForViewer,
} from "@/lib/protocols/recommendations";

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
  createdAt: instant,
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
  upstreamCounts: { likes: 20 + (i % 3), replies: 0, quotes: 0, reposts: 0 },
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
