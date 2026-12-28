import { expect, test } from "bun:test";

import { createMastodonSync } from "./mastodon-sync";

test("private state retries a failed revision and suppresses duplicates only after success", async () => {
  const attempts: number[] = [];
  const done = Promise.withResolvers<boolean>();
  const sync = createMastodonSync(
    (_signal, revision) => {
      attempts.push(revision);
      if (attempts.length === 1) {
        return Promise.reject(new Error("timeout"));
      }
      done.resolve(true);
      return Promise.resolve();
    },
    0,
    1
  );
  sync.receive(7);
  sync.receive(7);
  await done.promise;
  await Promise.resolve();
  sync.receive(7);
  expect(attempts).toEqual([7, 7]);
  sync.cancel();
});

test("failed retries leave a revision replayable on reconnect", async () => {
  const attempted = Promise.withResolvers<boolean>();
  let calls = 0;
  const sync = createMastodonSync(
    () => {
      calls += 1;
      if (calls === 4) {
        attempted.resolve(true);
      }
      return calls <= 4
        ? Promise.reject(new Error("offline"))
        : Promise.resolve();
    },
    0,
    1
  );
  sync.receive(8);
  await attempted.promise;
  await Promise.resolve();
  sync.receive(8);
  expect(calls).toBe(5);
  sync.cancel();
});

test("new revisions and unmount cancel pending reads", () => {
  const signals: AbortSignal[] = [];
  const sync = createMastodonSync((signal) => {
    signals.push(signal);
    return Promise.resolve();
  }, 3);
  sync.receive(3);
  sync.receive(5);
  sync.receive(4);
  sync.receive(6);
  expect(signals.map((s) => s.aborted)).toEqual([true, false]);
  sync.cancel();
  expect(signals[1]?.aborted).toBe(true);
});
