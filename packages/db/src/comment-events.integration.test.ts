import { afterAll, describe, expect, test } from "bun:test";

import {
  commentChannel,
  parseCommentEvent,
  publishCommentEvent,
  serializeCommentEvent,
  redis,
} from "@asm/db";

import {
  captureRedisMessages,
  withoutRedis,
} from "./redis-integration-fixtures";

afterAll(() => redis.disconnect());

describe("comment channel naming", () => {
  test("namespaces the channel per post", () => {
    expect(commentChannel("post-1")).toBe("comments:post-1");
  });
});

describe("publishCommentEvent", () => {
  test("publishes a serialized event to the post channel", async () => {
    const published = await captureRedisMessages(["comments:*"], () =>
      publishCommentEvent({
        comment: { content: "hello", id: "c1" },
        kind: "comment.created",
        postId: "post-1",
      })
    );

    expect(published).toHaveLength(1);
    const [channel, payload] = published[0] ?? [];
    expect(channel).toBe("comments:post-1");
    const parsed = JSON.parse(payload ?? "") as {
      comment: { id: string; content: string };
      kind: string;
      postId: string;
    };
    expect(parsed.kind).toBe("comment.created");
    expect(parsed.postId).toBe("post-1");
    expect(parsed.comment.content).toBe("hello");
  });

  test("survives redis failures without throwing", async () => {
    await expect(
      withoutRedis(() =>
        publishCommentEvent({
          comment: { id: "c1" },
          kind: "comment.deleted",
          postId: "post-1",
        })
      )
    ).resolves.toBeUndefined();
  });
});

describe("event (de)serialization", () => {
  test("serialize -> parse round-trips", () => {
    const raw = serializeCommentEvent({
      comment: { aura: 3, id: "c1" },
      kind: "comment.created",
      postId: "p1",
    });
    const parsed = parseCommentEvent(raw);
    expect(parsed).toEqual({
      comment: { aura: 3, id: "c1" },
      kind: "comment.created",
      postId: "p1",
    });
  });

  test("rejects malformed payloads", () => {
    expect(parseCommentEvent("not json")).toBeNull();
    expect(parseCommentEvent('{"kind":"comment.created"}')).toBeNull();
    expect(
      parseCommentEvent('{"kind":"bogus","postId":"p","comment":{}}')
    ).toBeNull();
  });
});
