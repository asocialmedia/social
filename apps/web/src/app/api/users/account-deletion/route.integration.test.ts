import { expect, mock, test, spyOn } from "bun:test";
import { createHash, randomUUID } from "node:crypto";

import {
  unreadMessageCache,
  prisma,
  toPrismaDateTime,
  accountDeletionClaimIsHeld,
} from "@asm/db";

const userId = randomUUID();
const sessionId = randomUUID();
const createdAt = new Date();
let viewer = true;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () =>
    viewer
      ? { session: { id: sessionId, createdAt }, user: { id: userId } }
      : null,
}));
const { POST: lookup } = await import("./status/route");
const { GET, POST } = await import("./route");

test("deletion requires a fresh, session-bound confirmation, rejects cross-origin requests and supports a lost response", async () => {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error("Disposable integration database required");
  }
  const peerId = randomUUID();
  const conversationId = randomUUID();
  const tables = prisma.orm.public;
  const email = `${userId}@example.org`;
  const submit = (proof: string, origin?: string) =>
    POST(
      new Request("http://localhost/api/users/account-deletion", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(origin ? { origin } : {}),
        },
        body: JSON.stringify({
          proof,
          username: userId,
          phrase: "DELETE MY ACCOUNT",
          acknowledged: true,
        }),
      })
    );
  try {
    await tables.Users.create({
      id: userId,
      username: userId,
      email,
      displayName: "Deletion",
    });
    await tables.Accounts.create({
      userId,
      providerId: "reddit",
      accountId: userId,
    });
    await tables.Sessions.create({
      id: sessionId,
      userId,
      token: randomUUID(),
      createdAt: toPrismaDateTime(createdAt),
      expiresAt: toPrismaDateTime(new Date(Date.now() + 600_000)),
    });
    await tables.Users.create({
      id: peerId,
      username: peerId,
      displayName: "Peer",
    });
    await tables.MessageConversations.create({ id: conversationId });
    await tables.MessageConversationMembers.createAll(
      [peerId, userId].map((id) => ({ userId: id, conversationId }))
    );
    await unreadMessageCache.increment(peerId, 5);
    const preflight = await GET();
    expect(preflight.status).toBe(200);
    const {
      proof,
      receipt: unusedCode,
      userId: reviewedActor,
    } = await preflight.json();
    expect(reviewedActor).toBe(userId);
    const crossOrigin = await submit(proof, "https://example.org");
    expect(crossOrigin.status).toBe(403);
    const forged = await submit(proof.slice(0, -64) + "0".repeat(64));
    expect(forged.status).toBe(403);
    await tables.Users.where({ id: userId }).updateFirst({
      emailVerified: true,
    });
    const changed = await submit(proof);
    expect(changed.status).toBe(403);
    const retry = await GET();
    const confirmation = await retry.json();
    const result = await submit(confirmation.proof);
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toContain("no-store");
    const { receipt, acceptedAt, purgeAt } = await result.json();
    expect(receipt).toMatch(/^[0-9a-f]{64}$/u);
    expect(receipt).toBe(confirmation.receipt);
    expect(confirmation.proof).not.toContain(receipt);
    const check = (code: string, origin?: string) =>
      lookup(
        new Request("http://localhost/api/users/account-deletion/status", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(origin ? { origin } : {}),
          },
          body: JSON.stringify({ receipt: code }),
        })
      );
    const statusOf = async (code: string, origin?: string) => {
      const response = await check(code, origin);
      return response.status;
    };
    expect(await statusOf(receipt, "https://example.org")).toBe(403);
    expect(await statusOf(confirmation.proof)).toBe(400);
    expect(await statusOf(unusedCode)).toBe(404);
    expect(await statusOf("a".repeat(512))).toBe(400);
    expect(await statusOf("0".repeat(64))).toBe(404);
    const hash = createHash("sha256").update(receipt).digest("hex");
    expect(await statusOf(hash)).toBe(404);
    expect(await unreadMessageCache.get(peerId)).toBeNull();
    viewer = false;
    const replay = await submit(confirmation.proof);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ status: "accepted", receipt });
    const progress = await check(receipt);
    expect(progress.headers.get("cache-control")).toContain("no-store");
    expect(await progress.json()).toEqual({
      acceptedAt,
      purgeAt,
      status: "scheduled",
      pending: false,
    });
    const now = Date.now();
    const clock = spyOn(Date, "now");
    try {
      clock.mockReturnValue(now + 600_000);
      const delayed = await submit(confirmation.proof);
      expect(delayed.status).toBe(200);
      const unused = await submit(proof);
      expect(unused.status).toBe(403);
      clock.mockReturnValue(now + 2 * 86_400_000);
      const expired = await submit(confirmation.proof);
      expect(expired.status).toBe(403);
      expect(await statusOf(receipt)).toBe(200);
    } finally {
      clock.mockRestore();
    }
    await tables.AccountDeletionRequests.where({ userId }).updateFirst({
      receiptDigest: createHash("sha256")
        .update(confirmation.proof)
        .digest("hex"),
    });
    const priorVersion = await submit(confirmation.proof);
    expect(await priorVersion.json()).toEqual({
      status: "accepted",
    });
    expect(await statusOf(receipt)).toBe(404);
    expect(
      await prisma.transaction((tx) =>
        accountDeletionClaimIsHeld(tx, [
          { kind: "email", value: email.toUpperCase() },
        ])
      )
    ).toBeTrue();
    expect(
      await prisma.transaction((tx) =>
        accountDeletionClaimIsHeld(tx, [
          { kind: "provider", value: userId, provider: "reddit", issuer: "" },
        ])
      )
    ).toBeTrue();
  } finally {
    await unreadMessageCache.reset(peerId);
    await tables.MessageConversations.where({
      id: conversationId,
    }).deleteAndCount();
    await tables.Users.where({ id: peerId }).deleteAndCount();
    await tables.AccountDeletionRequests.where({ userId }).deleteAndCount();
    await tables.Users.where({ id: userId }).deleteAndCount();
  }
});
