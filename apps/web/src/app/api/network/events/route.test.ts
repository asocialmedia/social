import { afterAll, expect, mock, setSystemTime, test } from "bun:test";

import { signNetworkObservation } from "@/lib/recommendations/network-observation";

const served = mock(() => Promise.resolve());
const signal = mock(() => Promise.resolve(true));
mock.module("@asm/db", () => ({
  consumeRateLimit: () => Promise.resolve({ allowed: true }),
  readNetworkPreferences: () =>
    Promise.resolve({
      revision: 4,
      preferences: { profiles: [{ id: "default" }] },
    }),
  removeNetworkSignal: signal,
  recordNetworkSignal: signal,
}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => Promise.resolve({ user: { id: "reader" } }),
}));
mock.module("@/lib/security/request-origin", () => ({
  isTrustedMutationOrigin: () => true,
}));
mock.module("@/lib/recommendations/served-set", () => ({
  recordServedIds: served,
}));
mock.module("@asm/logger", () => ({ createLogger: () => ({ info: mock() }) }));
const { POST } = await import("./route");
afterAll(() => mock.restore());

const impression = (networkToken: string) => ({
  eventType: "IMPRESSION",
  networkToken,
});

test("older visible rail and page receipts confirm served IDs once without admitting stale signals", async () => {
  const observation = {
    source: "asm",
    profileId: "default",
    revision: 4,
    postId: "tile",
    authorId: "creator",
    publicContent: true,
    hasImage: false,
    hasVideo: true,
    topics: [],
    historySurface: "home:gust:trending",
  };
  const now = Date.now();
  const tile = await signNetworkObservation("reader", observation);
  const page = await signNetworkObservation("reader", {
    ...observation,
    postId: "story",
    historySurface: "explore:post:personalized",
  });
  const stale = await signNetworkObservation("reader", {
    ...observation,
    revision: 3,
    postId: "old",
  });
  const other = await signNetworkObservation("other", {
    ...observation,
    postId: "foreign",
  });
  try {
    setSystemTime(new Date(now + 20 * 60_000));
    const response = await POST(
      new Request("https://app.test/api/network/events", {
        method: "POST",
        body: JSON.stringify({
          viewerId: "reader",
          receiptVersion: 1,
          events: [
            impression(tile),
            impression(tile),
            impression(page),
            impression(stale),
            impression(other),
            { eventType: "BOOKMARK", networkToken: tile },
          ],
        }),
      })
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      outcomes: [
        "accepted",
        "accepted",
        "accepted",
        "ignored",
        "ignored",
        "ignored",
      ],
    });
    expect(served).toHaveBeenCalledTimes(2);
    expect(served).toHaveBeenCalledWith("reader", "home:gust:trending", [
      "tile",
    ]);
    expect(served).toHaveBeenCalledWith("reader", "explore:post:personalized", [
      "story",
    ]);
    expect(signal).not.toHaveBeenCalled();
  } finally {
    setSystemTime();
  }
});
