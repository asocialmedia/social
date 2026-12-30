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
