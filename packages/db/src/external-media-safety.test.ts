import { beforeEach, expect, mock, test } from "bun:test";

import { mediaSafetyPost } from "./external-media-safety-fixture";

const values = new Map<string, string>();
const jobs: unknown[] = [];
let claimGate: Promise<undefined> | undefined;
let addGate: Promise<undefined> | undefined;
let addFails = false;
let claimFailsAfterSet = false;
mock.module("./redis", () => ({
  redis: {
    del: (key: string) => Promise.resolve(Number(values.delete(key))),
    eval: async (
      script: string,
      _count: number,
      key: string,
      ...args: string[]
    ) => {
      const [bucket, owner] = args;
      if (script.includes("DECR")) {
        if (values.get(key) !== owner) {
          return 0;
        }
        values.delete(key);
        values.set(
          bucket,
          String(Math.max(0, Number(values.get(bucket) ?? 0) - 1))
        );
        return 1;
      }
      await claimGate;
      if (values.has(key) || Number(values.get(bucket) ?? 0) >= 500) {
        return 0;
      }
      values.set(key, owner);
      values.set(bucket, String(Number(values.get(bucket) ?? 0) + 1));
      if (claimFailsAfterSet) {
        throw new Error("claim acknowledgement lost");
      }
      return 1;
    },
    mget: (...keys: string[]) =>
      Promise.resolve(keys.map((key) => values.get(key) ?? null)),
  },
}));
mock.module("../queue", () => ({
  getQueue: () => ({
    add: async (_name: string, input: unknown) => {
      await addGate;
      if (addFails) {
        throw new Error("queue offline");
      }
      jobs.push(input);
    },
    getWaitingCount: () => Promise.resolve(0),
  }),
}));
const { externalMediaSafetyInput, filterExternalMediaSafety } =
  await import("./external-media-safety");

beforeEach(() => {
  values.clear();
  jobs.length = 0;
  claimGate = undefined;
  addGate = undefined;
  addFails = false;
  claimFailsAfterSet = false;
});

test("a late claim after admission timeout is released without queuing stale work", async () => {
  const image = mediaSafetyPost("late-claim");
  const claim = Promise.withResolvers<undefined>();
  claimGate = claim.promise;
  expect(await filterExternalMediaSafety([image])).toEqual([]);
  claim.resolve();
  await Bun.sleep(0);
  expect(values.has(`${externalMediaSafetyInput(image).key}:queued`)).toBe(
    false
  );
  expect(jobs).toHaveLength(0);
  claimGate = undefined;
  await filterExternalMediaSafety([image]);
  expect(jobs).toHaveLength(1);
});

test("an in-flight queue addition keeps its successful claim and failed additions release it", async () => {
  const image = mediaSafetyPost("late-add");
  const addition = Promise.withResolvers<undefined>();
  addGate = addition.promise;
  await filterExternalMediaSafety([image]);
  addition.resolve();
  await Bun.sleep(0);
  expect(values.has(`${externalMediaSafetyInput(image).key}:queued`)).toBe(
    true
  );
  expect(jobs).toHaveLength(1);
  addGate = undefined;
  addFails = true;
  const failed = mediaSafetyPost("failed-add");
  await filterExternalMediaSafety([failed]);
  expect(values.has(`${externalMediaSafetyInput(failed).key}:queued`)).toBe(
    false
  );
});

test("a claim acknowledgement failure releases only this admission's claim", async () => {
  const image = mediaSafetyPost("lost-acknowledgement");
  claimFailsAfterSet = true;
  await filterExternalMediaSafety([image]);
  expect(values.has(`${externalMediaSafetyInput(image).key}:queued`)).toBe(
    false
  );
  expect(jobs).toHaveLength(0);
});
