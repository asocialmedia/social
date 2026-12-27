import assert from "node:assert/strict";

import { encodeRankTask, rankSnapshot } from "@asm/protocols/discovery";

import { buildUserProfile } from "../src/recommendation/persona/profile";
import {
  prepareCandidate,
  scoreCandidate,
} from "../src/recommendation/ranking/score-candidate";

const base = `http://127.0.0.1:${Number(process.env.PORT ?? 3016)}`;
const token = process.env.TOKEN;
if (!token) {
  throw new Error("Set TOKEN for the local smoke test");
}
const auth = { authorization: `Bearer ${token}` };
const config = {
  pageSize: 20,
  maxSingleTopicShare: 0.45,
  maxConsecutivePerAuthor: 1,
};
const now = new Date("2026-12-01T00:00:00Z");
const profile = buildUserProfile([]);
const candidates = Array.from({ length: 500 }, (_, index) => {
  const post = {
    id: `private:${index}`,
    authorId: `private:author${index % 43}`,
    aura: index % 19,
    bookmarkCount: index % 9,
    commentCount: index % 5,
    createdAt: new Date(now.getTime() - index * 60_000),
    tags: [],
    semanticTags: [`private:topic${index % 4}`],
    mediaKeys: [`private:media${index % 101}`],
    isVisited: index % 7 === 0,
  };
  const options = {
    now,
    collaborativeAffinity: (index % 5) / 5,
    explorationAffinity: (index % 8) / 8,
  };
  const entry = prepareCandidate(post, profile, options);
  assert.equal(entry.score, scoreCandidate(post, profile, options));
  return {
    ...entry,
    sourceMask: index % 11 === 0 ? 3 : 2 ** (index % 7),
  };
});
const { payload, sorted } = encodeRankTask(candidates, config);
assert.ok(!payload.includes("private:"));
const expected = rankSnapshot(candidates, config).map((item) => item.id);
const rank = async (operation: "rank" | "prepare") => {
  const response = await fetch(`${base}/v1/${operation}`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: payload,
  });
  assert.equal(response.status, 200);
  const result: unknown = await response.json();
  assert.ok(Array.isArray(result));
  assert.deepEqual(
    result.map((index: number) => sorted[index]?.post.id),
    expected
  );
};
await Promise.all(Array.from({ length: 6 }, () => rank("rank")));
await rank("prepare");
const missingAuth = await fetch(`${base}/v1/rank`, { method: "POST" });
assert.equal(missingAuth.status, 401);
const promotions = `${base}/v1/promotion/batch`;
const denied = await fetch(promotions, { method: "POST" });
assert.equal(denied.status, 401);
const offer = {
  text: "We provide tailored consulting services. Contact us today!",
  card: "Example consultancy",
  commentary: false,
};
const batch = await fetch(promotions, {
  method: "POST",
  headers: { ...auth, "content-type": "application/json" },
  body: JSON.stringify({
    version: 1,
    items: [
      { ...offer, key: 0 },
      { ...offer, key: 1, commentary: true },
      { ...offer, key: 2, card: "" },
    ],
  }),
});
assert.equal(batch.status, 200);
assert.deepEqual(await batch.json(), {
  version: 1,
  items: [
    { key: 0, evidence: "service_offer" },
    { key: 1, evidence: "commentary" },
    { key: 2, evidence: "insufficient" },
  ],
});
const submit = (body: Uint8Array, mime = "image/png") =>
  fetch(`${base}/v1/classify`, {
    headers: { ...auth, "content-type": mime },
    body: new Blob([Uint8Array.from(body)]),
    method: "POST",
  });
const invalid = await submit(new Uint8Array([1, 2]));
assert.equal(invalid.status, 422);
const unsupported = await submit(new Uint8Array(8), "text/html");
assert.equal(unsupported.status, 415);
const oversized = await submit(new Uint8Array(4_194_305));
assert.equal(oversized.status, 413);
const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC",
  "base64"
);
const verdict = await submit(image);
assert.equal(verdict.status, 200);
const output = await verdict.json();
assert.equal(output.label, "SFW");
const duplicateResponse = await submit(image);
const duplicate = await duplicateResponse.json();
assert.equal(duplicate.timing.cached, true);
assert.deepEqual(duplicate.probabilities, output.probabilities);
assert.ok(Math.abs(output.probabilities.SFW - 0.89321) < 0.001);
console.info(
  "Verified 500-candidate scoring, ordering, access control, size limits and SwiftFormer inference"
);

if (process.env.READER_WORKERS === "http://127.0.0.1:19117") {
  const reader = Bun.serve({
    hostname: "127.0.0.1",
    port: 19_117,
    fetch(request) {
      const url = new URL(request.url);
      if (
        request.headers.get("authorization") !== `Bearer reader-${token}` ||
        request.headers.has("cookie")
      ) {
        return new Response(null, { status: 401 });
      }
      const headers = { "x-asm-read-worker": "1" };
      if (url.pathname === "/ready") {
        return Response.json(
          { id: "optional", mode: "read-worker", version: "local" },
          { headers }
        );
      }
      return Response.json(
        { path: url.pathname, url: url.searchParams.get("url") },
        { headers }
      );
    },
  });
  try {
    const headers = {
      authorization: `Bearer gateway-${token}`,
      cookie: "session=never-forward",
    };
    const probe = await fetch(`${base}/reader/ready`, { headers });
    assert.equal(probe.headers.get("x-asm-read-worker"), "1");
    const targets = [
      "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=did:plc:local",
      "https://mastodon.social/api/v1/statuses/42/context",
      "https://mastodon.online/api/v1/statuses/42/context",
      "https://fosstodon.org/api/v1/trends/tags?limit=10",
    ];
    await Promise.all(
      targets.map(async (target) => {
        const reply = await fetch(
          `${base}/reader/v1/worker/read?${new URLSearchParams({ url: target })}`,
          { headers }
        );
        assert.equal(reply.status, 200);
        assert.deepEqual(await reply.json(), {
          path: "/v1/worker/read",
          url: target,
        });
      })
    );
    console.info(
      "Verified concurrent Bluesky and Mastodon scheduler routing with isolated reader credentials"
    );
  } finally {
    await reader.stop(true);
  }
}

const adjusted = candidates.map((item, index) => {
  const native = [
    index % 2 ? 0.35 : 1,
    (index % 9) / 10,
    index % 6,
    index % 3 ? 0.65 : 0,
    index % 7 ? 0 : 15,
  ] as const;
  const [scale, fit, boost, seen, demote] = native;
  const baseScore = item.score * scale + fit * 20 + boost;
  return {
    ...item,
    native,
    score: baseScore - Math.abs(baseScore) * seen - demote,
  };
});
const task = encodeRankTask(adjusted, config);
assert.ok(!task.payload.includes("private:"));
const nativeResponse = await fetch(`${base}/v1/prepare`, {
  method: "POST",
  headers: { ...auth, "content-type": "application/json" },
  body: task.payload,
});
assert.equal(nativeResponse.status, 200);
const nativeOrder: unknown = await nativeResponse.json();
assert.ok(Array.isArray(nativeOrder));
assert.deepEqual(
  nativeOrder.map((i: number) => task.sorted[i]?.post.id),
  rankSnapshot(adjusted, config).map((item) => item.id)
);
console.log(
  "Verified native scoring, exposure penalties and policy demotions on 500 candidates"
);
