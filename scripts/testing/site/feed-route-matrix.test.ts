import { expect, test } from "bun:test";

import { routeMatrix } from "./feed-route-matrix";

const sample = {
  platform: "web",
  route: "/world",
  scenario: "direct",
  phase: "after",
  viewer: "guest",
  cache: "unknown",
  network: "normal",
  probe: "document",
  result: "html",
  ttfbMs: 160,
  decodedBytes: 7300,
};

test("separates transport, render and failure observations without imputing timings", async () => {
  const rows = await routeMatrix([
    sample,
    { ...sample, ttfbMs: 290 },
    {
      ...sample,
      result: "failure",
      ttfbMs: undefined,
      decodedBytes: undefined,
    },
    { ...sample, probe: "browser", result: "content", usefulMs: 1240 },
    { ...sample, viewer: "signed-in" },
    { ...sample, cache: "warm" },
    { ...sample, network: "constrained" },
    { ...sample, phase: "before", ttfbMs: 130 },
  ]);
  const world = rows.find(
    (row) => row.platform === "web" && row.route === "/world"
  );
  expect(world?.status).toBe("sampled");
  expect(world?.after).toHaveLength(5);
  expect(world?.after?.[0]).toMatchObject({
    attempts: 3,
    outcomes: { html: 2, failure: 1 },
    metrics: { ttfbMs: { n: 2, p50: 160, p95: 290 } },
  });
  expect(world?.after?.[0]?.metrics.usefulMs).toBeUndefined();
  expect(world?.before?.[0]?.metrics.ttfbMs?.p50).toBe(130);
  expect(
    rows.find((row) => row.platform === "mobile" && row.route === "/world")
  ).toMatchObject({
    status: "unmeasured",
    before: null,
    after: null,
  });
});

test("query-bound external posts have missing-input cases even without path parameters", async () => {
  const rows = await routeMatrix([
    {
      ...sample,
      route: "/network/mastodon",
      scenario: "missing-input",
      result: "not-found",
    },
  ]);
  for (const route of ["/network/bluesky", "/network/mastodon"]) {
    expect(
      rows.find((row) => row.platform === "web" && row.route === route)?.cases
    ).toContain("missing-input");
  }
});

test("rejects private paths, extra fields, inconsistent platforms and unsupported cases", async () => {
  for (const invalid of [
    { route: "/posts/real-id" },
    { route: "/world?token=private" },
    { body: "content" },
    { platform: "mobile" },
    { scenario: "expired" },
    { result: "html", usefulMs: 52 },
    { ttfbMs: -1 },
  ]) {
    await expect(routeMatrix([{ ...sample, ...invalid }])).rejects.toThrow();
  }
});

test("counts scenarios once per phase and keeps document-only, failed and unmeasured cases distinct", async () => {
  const before = { ...sample, phase: "before" };
  const rows = await routeMatrix([
    before,
    before,
    { ...before, scenario: "return", probe: "browser", result: "failure" },
    sample,
    { ...sample, probe: "browser", result: "content" },
    { ...sample, probe: "browser", result: "failure" },
  ]);
  const world = rows.find(
    (row) => row.platform === "web" && row.route === "/world"
  );
  expect(world?.evidence).toEqual({
    before: {
      attempted: ["direct", "return"],
      documentOnly: ["direct"],
      fallbackOnly: [],
      content: [],
      other: ["return"],
      unmeasured: ["deep-link"],
    },
    after: {
      attempted: ["direct"],
      documentOnly: [],
      fallbackOnly: [],
      content: ["direct"],
      other: [],
      unmeasured: ["deep-link", "return"],
    },
  });
  const mobile = rows.find(
    (row) => row.platform === "mobile" && row.route === "/world"
  );
  expect(mobile?.evidence.after.unmeasured).toEqual(mobile?.cases);
  expect(mobile?.evidence.after.attempted).toEqual([]);
});

test("a mobile link guard can return Home without measuring the intended post", async () => {
  const guard = {
    ...sample,
    platform: "mobile",
    route: "/external-post",
    scenario: "deep-link",
    probe: "device",
    result: "fallback",
  };
  const rows = await routeMatrix([guard, guard]);
  const post = rows.find(
    (row) => row.platform === "mobile" && row.route === guard.route
  );
  expect(post?.evidence.after).toMatchObject({
    attempted: ["deep-link"],
    fallbackOnly: ["deep-link"],
    content: [],
    unmeasured: ["direct", "return"],
  });
  expect(post?.after?.[0]?.outcomes).toEqual({ fallback: 2 });
  for (const invalid of [
    { ...sample, result: "fallback" },
    { ...guard, usefulMs: 1 },
    { ...guard, interactiveMs: 1 },
  ]) {
    await expect(routeMatrix([invalid])).rejects.toThrow();
  }
});

test("content rendered for a negative fixture cannot establish successful destination coverage", async () => {
  const rows = await routeMatrix([
    {
      ...sample,
      route: "/network/bluesky",
      scenario: "missing-input",
      probe: "browser",
      result: "content",
    },
  ]);
  const post = rows.find(
    (row) => row.platform === "web" && row.route === "/network/bluesky"
  );
  expect(post?.evidence.after).toMatchObject({
    attempted: ["missing-input"],
    content: [],
    other: ["missing-input"],
  });
});
