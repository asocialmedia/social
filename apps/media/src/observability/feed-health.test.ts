import { describe, expect, test } from "bun:test";

import { readClassifierFeedHealth } from "./feed-health";

describe("readClassifierFeedHealth", () => {
  test("polls /v1/model beneath a path-prefixed classifier URL", async () => {
    const requestedUrls: string[] = [];
    const requestedAuth: (string | null)[] = [];
    const result = await readClassifierFeedHealth(
      "https://protoalt.asocialmedia.cc/classifier",
      "classifier_test_token",
      (input, init) => {
        requestedUrls.push(String(input));
        requestedAuth.push(new Headers(init?.headers).get("authorization"));
        return Promise.resolve(
          Response.json({ queue: { active: 1, limit: 8, waiting: 2 } })
        );
      }
    );

    expect(requestedUrls).toEqual([
      "https://protoalt.asocialmedia.cc/classifier/v1/model",
    ]);
    expect(requestedAuth).toEqual(["Bearer classifier_test_token"]);
    expect(result).toEqual({ classifier: "ready", classifierQueued: 2 });
  });

  test("reports busy when active inference has reached the waiting queue limit", async () => {
    const result = await readClassifierFeedHealth(
      "https://protoalt.asocialmedia.cc/classifier/",
      "classifier_test_token",
      () =>
        Promise.resolve(
          Response.json({ queue: { active: 1, limit: 8, waiting: 8 } })
        )
    );

    expect(result).toEqual({ classifier: "busy", classifierQueued: 8 });
  });

  test("returns unconfigured when URL or token is missing, and unavailable on HTTP errors", async () => {
    expect(await readClassifierFeedHealth(undefined, "token")).toEqual({
      classifier: "unconfigured",
      classifierQueued: null,
    });
    expect(
      await readClassifierFeedHealth(
        "https://protoalt.asocialmedia.cc/classifier",
        "token",
        () => Promise.resolve(new Response(null, { status: 404 }))
      )
    ).toEqual({
      classifier: "unavailable",
      classifierQueued: null,
    });
  });
});

test("reads live backend capacity from the authenticated classifier gateway", async () => {
  const health = await readClassifierFeedHealth(
    "https://classifier.example",
    "token",
    () =>
      Promise.resolve(
        Response.json(
          { queue: { active: 0, waiting: 0, limit: 6 } },
          { headers: { "x-asm-classifier-capacity": "3" } }
        )
      )
  );
  expect(health.capacity).toBe(3);
});
