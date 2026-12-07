import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";

import { getSubscriberGauges, redis, subscribeToChannel } from "./redis";

const activeSubscriptions: (() => Promise<void>)[] = [];
let channel: string;

afterAll(() => redis.disconnect());

beforeEach(() => {
  channel = `test:hub:${crypto.randomUUID()}`;
});

afterEach(async () => {
  await Promise.all(activeSubscriptions.splice(0).map((release) => release()));
});

async function subscribe(listener: (channel: string, message: string) => void) {
  const subscription = await subscribeToChannel(channel, listener);
  activeSubscriptions.push(subscription.unsubscribe);
  return subscription;
}

async function subscriberCount() {
  const [, count] = await redis.pubsub("NUMSUB", channel);
  return Number(count);
}

describe("shared Redis pub/sub hub", () => {
  test("subscribes to a channel once for multiple listeners", async () => {
    await subscribe(() => {});
    await subscribe(() => {});

    expect(await subscriberCount()).toBe(1);
    expect(getSubscriberGauges()).toEqual({
      activeChannels: 1,
      activeListeners: 2,
      openStreams: 2,
    });
  });

  test("delivers published messages only to listeners on the channel", async () => {
    const receivedA: string[] = [];
    const receivedB: string[] = [];
    const first = Promise.withResolvers<boolean>();
    const second = Promise.withResolvers<boolean>();
    await subscribe((_channel, message) => {
      receivedA.push(message);
      if (message === "world") {
        first.resolve(true);
      }
    });
    await subscribe((_channel, message) => {
      receivedB.push(message);
      if (message === "world") {
        second.resolve(true);
      }
    });

    expect(await redis.publish(channel, "hello")).toBe(1);
    expect(await redis.publish(`${channel}:other`, "ignored")).toBe(0);
    expect(await redis.publish(channel, "world")).toBe(1);

    await Promise.all([first.promise, second.promise]);
    expect(receivedA).toEqual(["hello", "world"]);
    expect(receivedB).toEqual(["hello", "world"]);
  });

  test("unsubscribes only when the last listener leaves", async () => {
    const first = await subscribe(() => {});
    const second = await subscribe(() => {});

    await first.unsubscribe();
    expect(await subscriberCount()).toBe(1);
    await second.unsubscribe();
    expect(await subscriberCount()).toBe(0);
    expect(getSubscriberGauges().activeChannels).toBe(0);
    expect(getSubscriberGauges().openStreams).toBe(0);
  });

  test("unsubscribe is idempotent", async () => {
    const subscription = await subscribe(() => {});
    await subscription.unsubscribe();
    await subscription.unsubscribe();
    expect(await subscriberCount()).toBe(0);
    expect(getSubscriberGauges().openStreams).toBe(0);
  });
});
