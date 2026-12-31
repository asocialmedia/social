import { expect, test } from "bun:test";

import { createObservationQueue } from "./observation-queue";
import type { ObservationSender } from "./observation-queue";

function harness(send: ObservationSender) {
  let now = 10_000_000;
  let next: { run: () => void; ms: number } | undefined;
  const queue = createObservationQueue(send, {
    now: () => now,
    schedule: (run, ms) => {
      next = { run, ms };
      return () => {
        next = undefined;
      };
    },
  });
  queue.setViewer("reader");
  return {
    queue,
    delay: () => next?.ms,
    advance(ms: number) {
      now += ms;
    },
    fire() {
      const timer = next;
      next = undefined;
      timer?.run();
    },
  };
}
const post = { networkRecommendationToken: "signed" };
test("short network outages retry without another scroll and stop after confirmation", async () => {
  let requests = 0;
  const { queue, delay, fire, advance } = harness(() => {
    requests += 1;
    if (requests === 1) {
      return Promise.reject(new Error("offline"));
    }
    return Promise.resolve({ accepted: 0 });
  });
  queue.track("reader", post, "IMPRESSION");
  expect(delay()).toBe(2000);
  await queue.flush();
  expect(delay()).toBe(4000);
  advance(4000);
  fire();
  await Promise.resolve();
  await Promise.resolve();
  expect(requests).toBe(2);
  expect(delay()).toBeUndefined();
});
test("only transient signed rows return to the queue, in order", async () => {
  const records: Parameters<ObservationSender>[0][] = [];
  const { queue, delay, advance } = harness((body) => {
    records.push(body);
    return Promise.resolve(
      records.length === 1
        ? {
            accepted: 1,
            outcomes: ["ignored", "retry", "accepted", "retry", "unchanged"],
          }
        : { accepted: 0 }
    );
  });
  for (const kind of [
    "IMPRESSION",
    "DOWNVOTE",
    "VOTE",
    "REMOVE_DOWNVOTE",
    "COMMENT",
  ]) {
    queue.track("reader", post, kind);
  }
  await queue.flush();
  expect(delay()).toBe(4000);
  advance(4000);
  await queue.flush();
  expect(records[0].viewerId).toBe("reader");
  expect(records[0].receiptVersion).toBe(1);
  expect(records[1].events.map((item) => item.eventType)).toEqual([
    "DOWNVOTE",
    "REMOVE_DOWNVOTE",
  ]);
  expect(delay()).toBeUndefined();
});
test("switching away and back fences late completion and never prevents a fresh flush", async () => {
  const pending = Promise.withResolvers<unknown>();
  let sent = 0;
  const { queue, delay } = harness(() => {
    sent += 1;
    return sent === 1 ? pending.promise : Promise.resolve({ accepted: 1 });
  });
  queue.track("reader", post, "VOTE");
  const first = queue.flush();
  queue.setViewer("guest");
  queue.track("reader", post, "IMPRESSION");
  queue.setViewer("reader");
  queue.track("reader", post, "DWELL", 6000);
  await queue.flush();
  pending.reject(new Error("offline"));
  await first;
  expect(sent).toBe(2);
  expect(delay()).toBeUndefined();
});
test("reject malformed successes, expire retries, cap memory and treat 409 as terminal", async () => {
  const sizes: number[] = [];
  const { queue, delay, advance } = harness((body) => {
    sizes.push(body.events.length);
    if (sizes.length === 1) {
      return Promise.resolve({ accepted: 1, outcomes: ["ignored"] });
    }
    throw Object.assign(new Error("viewer changed"), { status: 409 });
  });
  queue.track("guest", post, "VOTE");
  queue.track("reader", {}, "DWELL", 6000);
  for (let i = 0; i < 80; i += 1) {
    queue.track("reader", post, "IMPRESSION");
  }
  await queue.flush();
  expect(delay()).toBe(4000);
  advance(900_000);
  await queue.flush();
  expect(delay()).toBeUndefined();
  queue.track("reader", post, "VOTE");
  await queue.flush();
  expect(sizes).toEqual([50, 1]);
  expect(delay()).toBeUndefined();
});
test("a throttled response respects Retry-After and the observation lifetime", async () => {
  const { queue, delay } = harness(() =>
    Promise.reject(
      Object.assign(new Error("busy"), { status: 429, retryAfter: 60 })
    )
  );
  queue.track("reader", post, "IMPRESSION");
  await queue.flush();
  expect(delay()).toBe(60_000);
});
