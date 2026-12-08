import { afterAll, expect, test } from "bun:test";

import { redis } from "../../redis";
import {
  rememberRankingImpression,
  resolveLastRankingContext,
  resolveRankingContext,
} from "./attribution";

afterAll(() => {
  redis.disconnect();
});

test("ranking context comes only from the viewer's served page and qualified impression", async () => {
  const requestId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const exposure = `rec:exposure:v1:${userId}:${requestId}`;
  const context = {
    experiment: "balanced-v1",
    position: 4,
    rankerVersion: "v3",
    requestId,
    sources: ["semantic"],
    variant: "control",
  };
  try {
    await redis.hset(exposure, "post", JSON.stringify(context));
    expect(await resolveRankingContext(userId, "post", requestId)).toEqual(
      context
    );
    expect(await resolveRankingContext("other", "post", requestId)).toBeNull();
    expect(
      await resolveRankingContext(userId, "not-served", requestId)
    ).toBeNull();
    expect(await resolveLastRankingContext(userId, "post")).toBeNull();
    await rememberRankingImpression(userId, "post", context);
    expect(await resolveLastRankingContext(userId, "post")).toEqual(context);
    await redis.hset(exposure, "post", "invalid JSON");
    expect(await resolveRankingContext(userId, "post", requestId)).toBeNull();
  } finally {
    await redis.del(exposure, `rec:last-impression:v1:${userId}:post`);
  }
});
