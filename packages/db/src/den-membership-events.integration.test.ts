import { afterAll, describe, expect, test } from "bun:test";

import {
  DEN_MEMBERSHIP_ACTIONS,
  messageActivityChannel,
  messageChannel,
  parseMessageActivityEvent,
  parseMessageEvent,
  publishDenMembershipChanged,
  serializeMessageEvent,
  redis,
} from "@asm/db";

import {
  captureRedisMessages,
  withoutRedis,
} from "./redis-integration-fixtures";

afterAll(() => redis.disconnect());

function payloadOf(
  published: [string, string][],
  index: number
): Record<string, unknown> {
  return JSON.parse(published[index]?.[1] ?? "") as Record<string, unknown>;
}

function channelsOf(published: [string, string][]): string[] {
  return published.map(([channel]) => channel);
}

describe("publishDenMembershipChanged", () => {
  test("announces on the conversation channel and every member's activity channel", async () => {
    const published = await captureRedisMessages(
      ["messages:*", "message-activity:*"],
      () =>
        publishDenMembershipChanged({
          action: "member_removed",
          actorId: "admin-1",
          conversationId: "den-1",
          memberIds: ["owner-1", "admin-1", "member-2"],
        })
    );

    // The conversation channel first (open threads), then one per member whose
    // conversation list has to re-read itself.
    expect(channelsOf(published)).toEqual([
      "messages:den-1",
      "message-activity:owner-1",
      "message-activity:admin-1",
      "message-activity:member-2",
    ]);
    expect(published).toHaveLength(4);
  });

  test("carries the conversation, the actor, the action and the roster counter", async () => {
    const published = await captureRedisMessages(
      ["messages:*", "message-activity:*"],
      () =>
        publishDenMembershipChanged({
          action: "role_changed",
          actorId: "owner-1",
          conversationId: "den-1",
          memberIds: ["owner-1", "member-2"],
          membershipSeq: 4,
        })
    );

    expect(payloadOf(published, 0)).toEqual({
      conversationId: "den-1",
      kind: "den.membership.changed",
      membershipAction: "role_changed",
      membershipSeq: 4,
      userId: "owner-1",
    });
    // The activity frame stays as small as the message one is: a conversation id
    // and the reason to refetch, because the list is a signal consumer. No counter
    // here either - see the note on the publisher. Nothing reads a sequence on
    // this channel, and every idle tab pays for every byte of it.
    expect(payloadOf(published, 1)).toEqual({
      conversationId: "den-1",
      kind: "den.membership.changed",
    });
  });

  test("omits the counter entirely when the mutation had none to report", async () => {
    // A dissolve: the row the counter lived on is gone by the time this publishes,
    // and a receiver treats a dissolve as terminal, so there is nothing to count
    // and nothing a sequence could add. `undefined` rather than a sentinel, so an
    // old receiver that has never heard of the field reads the frame it always did.
    const published = await captureRedisMessages(
      ["messages:*", "message-activity:*"],
      () =>
        publishDenMembershipChanged({
          action: "dissolved",
          actorId: "owner-1",
          conversationId: "den-1",
          memberIds: [],
          membershipSeq: undefined,
        })
    );

    expect(payloadOf(published, 0)).not.toHaveProperty("membershipSeq");
    // And with the member list empty too, the only frame is the conversation one.
    expect(channelsOf(published)).toEqual(["messages:den-1"]);
  });

  test("carries the counter and nothing that could name anybody", async () => {
    // The value is the load-bearing part of the frame, so it is worth asserting its
    // shape directly: a small whole number. A payload that could carry a roster, a
    // body or a key would turn "how many changes might I have missed" into "who
    // is in this room", and the whole reason the counter rides on the wire is that
    // a client needs to notice a gap it cannot otherwise see.
    const published = await captureRedisMessages(
      ["messages:*", "message-activity:*"],
      () =>
        publishDenMembershipChanged({
          action: "member_added",
          actorId: "owner-1",
          conversationId: "den-1",
          memberIds: ["owner-1", "member-2"],
          membershipSeq: 12,
        })
    );

    const seq = payloadOf(published, 0).membershipSeq;
    expect(Number.isInteger(seq)).toBe(true);
    expect(seq as number).toBe(12);
    expect(JSON.stringify(payloadOf(published, 0))).not.toContain("member-2");
  });

  test("never puts key, ciphertext or invite-code material on the wire", async () => {
    const published = await captureRedisMessages(
      ["messages:*", "message-activity:*"],
      () =>
        publishDenMembershipChanged({
          action: "created",
          actorId: "owner-1",
          conversationId: "den-1",
          memberIds: ["owner-1", "member-2"],
        })
    );

    const wire = published.map(([, payload]) => payload).join("");
    // The columns whose values would be a real disclosure if they leaked:
    // a wrap blob, a body, and the ability to add strangers.
    expect(wire).not.toContain("ciphertext");
    expect(wire).not.toContain("encryptedKey");
    expect(wire).not.toContain("inviteCode");
    expect(wire).not.toContain("message");
    // The counter is the one field this test has to make room for, and the reason
    // it is allowed is that it is a count of mutations: it names nobody, holds no
    // key, and the worst a holder can learn from it is how many roster changes
    // they may have missed.
    expect(wire).not.toContain("memberIds");
    expect(wire).not.toContain("updatedAt");
    expect(wire).not.toContain("ownerId");
  });

  test("names no target, so the roster cannot be read off the event", async () => {
    const published = await captureRedisMessages(
      ["messages:*", "message-activity:*"],
      () =>
        publishDenMembershipChanged({
          action: "member_removed",
          actorId: "owner-1",
          conversationId: "den-1",
          memberIds: ["owner-1", "member-2"],
        })
    );

    // `member-2` is the removed member and rides only in the CHANNEL names,
    // which a client never sees. The payload cannot tell a receiver who left.
    expect(payloadOf(published, 0)).not.toHaveProperty("memberIds");
    expect(payloadOf(published, 0)).not.toHaveProperty("targetUserId");
    expect(JSON.stringify(payloadOf(published, 0))).not.toContain("member-2");
  });

  test("publishes to the conversation channel when nobody is left to notify", async () => {
    // A den that was just dissolved: the conversation-channel fan-out still
    // reaches whoever is still connected, and there is no list to refresh.
    const published = await captureRedisMessages(
      ["messages:*", "message-activity:*"],
      () =>
        publishDenMembershipChanged({
          action: "dissolved",
          actorId: "owner-1",
          conversationId: "den-1",
          memberIds: [],
        })
    );

    expect(channelsOf(published)).toEqual(["messages:den-1"]);
    expect(published).toHaveLength(1);
    expect(payloadOf(published, 0)).toEqual({
      conversationId: "den-1",
      kind: "den.membership.changed",
      membershipAction: "dissolved",
      userId: "owner-1",
    });
  });

  test("a redis outage on either fan-out resolves instead of throwing", async () => {
    // The membership write has already committed. A publish failure may cost a
    // peer one stale refetch; it must never turn a committed change into an
    // error the caller would retry.
    await expect(
      withoutRedis(() =>
        publishDenMembershipChanged({
          action: "joined",
          actorId: "owner-1",
          conversationId: "den-1",
          memberIds: ["owner-1"],
        })
      )
    ).resolves.toBeUndefined();
  });
});

describe("den.membership.changed parsing", () => {
  test("round-trips every discriminator the service can emit", () => {
    for (const action of DEN_MEMBERSHIP_ACTIONS) {
      const raw = serializeMessageEvent({
        conversationId: "den-1",
        kind: "den.membership.changed",
        membershipAction: action,
        userId: "owner-1",
      });
      const parsed = parseMessageEvent(raw);
      expect(parsed?.kind).toBe("den.membership.changed");
      expect(parsed?.membershipAction).toBe(action);
      expect(parsed?.userId).toBe("owner-1");
    }
  });

  test("carries a roster counter through, and drops one it cannot read", () => {
    // The lenient half of the gate. An unreadable counter must not refuse the
    // event: a receiver's fallback for an absent counter is the behaviour it had
    // before this field existed, which is a refetch - the safe direction. Refusing
    // the whole announcement instead would hand a member with the thread open a
    // stale roster because a publisher sent a bad number.
    const good = parseMessageEvent(
      serializeMessageEvent({
        conversationId: "den-1",
        kind: "den.membership.changed",
        membershipAction: "member_removed",
        membershipSeq: 9,
        userId: "owner-1",
      })
    );
    expect(good?.membershipSeq).toBe(9);

    // Written as raw frames rather than through `serializeMessageEvent`, because
    // these are values the publisher's own type forbids: what is under test is the
    // gate on what actually arrives, not what this module is willing to send.
    for (const membershipSeq of [
      '"9"',
      "9.5",
      "-1",
      "null",
      '{"value":9}',
      "null",
      "1e400",
    ]) {
      const parsed = parseMessageEvent(
        `{"conversationId":"den-1","kind":"den.membership.changed","membershipAction":"member_removed","userId":"owner-1","membershipSeq":${membershipSeq}}`
      );
      // Still delivered, and reported as having no counter at all.
      expect(parsed?.kind).toBe("den.membership.changed");
      expect(parsed?.membershipSeq).toBeUndefined();
    }
  });

  test("refuses a membership announcement with no actor or an unknown action", () => {
    // A receiver branches on the action, so an unrecognised value would have
    // to be guessed at. Refusing the whole event is the safe reading.
    expect(
      parseMessageEvent(
        '{"kind":"den.membership.changed","conversationId":"c","membershipAction":"x"}'
      )
    ).toBeNull();
    expect(
      parseMessageEvent(
        '{"kind":"den.membership.changed","conversationId":"c","userId":"u","membershipAction":"everyone_vanished"}'
      )
    ).toBeNull();
  });

  test("accepts the membership kind on the activity channel", () => {
    const raw = JSON.stringify({
      conversationId: "den-1",
      kind: "den.membership.changed",
    });
    expect(parseMessageActivityEvent(raw)).toEqual({
      conversationId: "den-1",
      kind: "den.membership.changed",
    });
  });

  test("still rejects unknown activity kinds", () => {
    expect(
      parseMessageActivityEvent('{"conversationId":"c","kind":"bogus"}')
    ).toBeNull();
  });
});

describe("channel naming", () => {
  test("the publisher targets the existing message channels", () => {
    // Guards against a den-only channel sneaking in: this reuses the pipeline
    // the open thread and the conversation list already subscribe to.
    expect(messageChannel("den-1")).toBe("messages:den-1");
    expect(messageActivityChannel("owner-1")).toBe("message-activity:owner-1");
  });
});
