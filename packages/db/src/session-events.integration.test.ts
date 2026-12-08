import { afterAll, describe, expect, test } from "bun:test";

import {
  parseSessionRevocationEvent,
  publishSessionRevocation,
  sessionEventChannel,
  redis,
} from "@asm/db";

import { captureRedisMessages } from "./redis-integration-fixtures";

afterAll(() => redis.disconnect());

describe("session revocation events", () => {
  test("publishes an account-scoped event without session tokens", async () => {
    const published = await captureRedisMessages(["session-events:*"], () =>
      publishSessionRevocation("user-1", { revokedSessionId: "session-2" })
    );

    expect(published).toEqual([
      [
        "session-events:user-1",
        '{"kind":"session.revoked","revokedSessionId":"session-2"}',
      ],
    ]);
    expect(sessionEventChannel("user-1")).toBe("session-events:user-1");
  });

  test("rejects ambiguous or malformed events", () => {
    expect(parseSessionRevocationEvent("invalid")).toBeNull();
    expect(
      parseSessionRevocationEvent(
        '{"kind":"session.revoked","retainedSessionId":"s1","revokedSessionId":"s2"}'
      )
    ).toBeNull();
  });
});
