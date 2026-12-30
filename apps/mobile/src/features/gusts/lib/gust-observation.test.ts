import { expect, mock, test } from "bun:test";

import { EngagementSession } from "@asm/media";
import type { EngagementEvent } from "@asm/media";

import { reportGustObservation, bindGustEngagement } from "./gust-observation";
import type { GustEngagement } from "./gust-observation";

function queues() {
  return {
    native: mock<Parameters<typeof reportGustObservation>[3]>(() => {}),
    signed: mock<Parameters<typeof reportGustObservation>[4]>(() => {}),
  };
}

const gust = { id: "gust", networkRecommendationToken: "signed" };

test("one qualified native impression reaches both queues without mirroring learning actions", () => {
  const { native, signed } = queues();
  const session = new EngagementSession((event) =>
    reportGustObservation("viewer", gust, event, native, signed)
  );
  const sample = {
    visible: true,
    foreground: true,
    video: true,
    playing: true,
    duration: 6,
  };
  session.sample({ ...sample, position: 0 }, 0);
  session.sample({ ...sample, position: 0.5 }, 500);
  expect(signed).not.toHaveBeenCalled();
  for (let position = 1; position <= 6; position += 1) {
    session.sample({ ...sample, position }, position * 1000);
  }
  session.stop();
  expect(native.mock.calls.map(([, eventType]) => eventType)).toEqual([
    "PLAYBACK_STARTUP",
    "IMPRESSION",
    "VIEW_START",
    "VIEW_COMPLETE",
    "DWELL",
  ]);
  expect(signed.mock.calls).toEqual([
    ["viewer", gust, "IMPRESSION", undefined],
  ]);
});

test("legacy requests preserve their own attribution without a signed receipt", () => {
  const { native, signed } = queues();
  reportGustObservation(
    "viewer",
    { id: gust.id, recommendation: { requestId: "request" } },
    { eventType: "IMPRESSION" },
    native,
    signed
  );
  expect(native.mock.calls).toEqual([
    ["viewer", "IMPRESSION", gust.id, undefined, undefined, "request"],
  ]);
  expect(signed).not.toHaveBeenCalled();
});

test("external engagement stays on the signed queue", () => {
  const { native, signed } = queues();
  const post = {
    ...gust,
    external: {
      author: {
        displayName: "Author",
        handle: "author.example",
        id: "did:plc:author",
        labels: [],
        source: "bluesky" as const,
        upstreamCounts: {},
        url: "https://example.org/author",
      },
      createdAt: "2026-10-16T10:00:00.000Z",
      indexedAt: "2026-10-16T10:00:01.000Z",
      id: "at://did:plc:author/app.bsky.feed.post/example",
      labels: [],
      languages: [],
      media: [],
      revision: "revision",
      segments: [],
      source: "bluesky" as const,
      text: "",
      upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
      url: "https://example.org/post",
    },
  };
  reportGustObservation(
    "viewer",
    post,
    { eventType: "IMPRESSION" },
    native,
    signed
  );
  reportGustObservation(
    "viewer",
    post,
    { eventType: "DWELL", durationMs: 6000 },
    native,
    signed
  );
  expect(signed.mock.calls).toEqual([
    ["viewer", post, "IMPRESSION", undefined],
    ["viewer", post, "DWELL", 6000],
  ]);
  expect(native).not.toHaveBeenCalled();
});

test("guests cannot enqueue either observation", () => {
  const { native, signed } = queues();
  for (const viewer of [null, "guest"]) {
    reportGustObservation(
      viewer,
      gust,
      { eventType: "IMPRESSION" },
      native,
      signed
    );
  }
  expect(native).not.toHaveBeenCalled();
  expect(signed).not.toHaveBeenCalled();
});

function sampleGust(binding: GustEngagement, ms: number) {
  binding.session.sample(
    {
      video: true,
      visible: true,
      foreground: true,
      playing: true,
      position: ms / 1000,
      duration: 10,
    },
    ms
  );
}

test("a refreshed Gust receipt cannot inherit visibility or dwell from the same post", () => {
  const { native, signed } = queues();
  const bind = (token: string, prior?: GustEngagement) => {
    const post = { ...gust, networkRecommendationToken: token };
    return bindGustEngagement(prior, "viewer", post, (event) =>
      reportGustObservation("viewer", post, event, native, signed)
    );
  };
  const initial = bind("first");
  sampleGust(initial, 0);
  sampleGust(initial, 750);
  const second = bind("second", initial);
  sampleGust(second, 750);
  sampleGust(second, 1000);
  expect(signed).not.toHaveBeenCalled();
  const stable = bind("second", second);
  expect(stable.session).toBe(second.session);
  sampleGust(stable, 1750);
  const third = bind("third", stable);
  expect(native.mock.calls.filter(([, kind]) => kind === "SKIP")).toHaveLength(
    0
  );
  sampleGust(third, 1750);
  sampleGust(third, 2750);
  sampleGust(third, 3750);
  third.session.stop();
  expect(
    signed.mock.calls.map(([, post]) => post.networkRecommendationToken)
  ).toEqual(["second", "third"]);
  expect(
    native.mock.calls
      .filter(([, kind]) => kind === "DWELL")
      .map((call) => call[3])
  ).toEqual([1000, 2000]);
});

test("a request rotation flushes elapsed watch time to the original reader and request", () => {
  const { native, signed } = queues();
  const bind = (viewer: string, requestId: string, prior?: GustEngagement) => {
    const post = { ...gust, recommendation: { requestId } };
    return bindGustEngagement(prior, viewer, post, (event) =>
      reportGustObservation(viewer, post, event, native, signed)
    );
  };
  const first = bind("reader-one", "first");
  sampleGust(first, 0);
  sampleGust(first, 1500);
  const next = bind("reader-one", "second", first);
  sampleGust(next, 1500);
  sampleGust(next, 2250);
  const other = bind("reader-two", "second", next);
  sampleGust(other, 2250);
  sampleGust(other, 2500);
  other.session.stop();
  expect(native.mock.calls.filter(([, kind]) => kind === "DWELL")).toEqual([
    ["reader-one", "DWELL", gust.id, 1500, undefined, "first"],
  ]);
  expect(signed).toHaveBeenCalledTimes(1);
});

test("changing readers on a short watch never signals a skip", () => {
  const emit = mock<(event: EngagementEvent) => void>(() => {});
  const first = bindGustEngagement(undefined, "first", gust, emit);
  sampleGust(first, 0);
  sampleGust(first, 1100);
  bindGustEngagement(first, "other", gust, emit);
  expect(emit).not.toHaveBeenCalledWith({
    eventType: "SKIP",
    durationMs: 1100,
  });
});
