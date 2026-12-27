import { expect, mock, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";

const token = randomBytes(32).toString("hex");
const proof = `1700000000.${"a".repeat(32)}.${"b".repeat(64)}`;
const receipt = "c".repeat(64);
const dispatch = mock(
  () =>
    new Response(null, { status: 204, headers: { "x-asm-erased": receipt } })
);
const lookup = mock(() => ({ purgeAt: new Date(Date.now() + 60_000) }));
mock.module("@asm/db", () => ({
  prisma: {
    orm: {
      public: { AccountDeletionRequests: { where: () => ({ first: lookup }) } },
    },
  },
  fromPrismaDateTime: (date: Date) => date,
}));
mock.module("@/lib/messages/secure/transport", () => ({
  privateRequest: dispatch,
}));
const { POST } = await import("./route");

test("only authenticated, due erasures reach the relay", async () => {
  const before = { ...process.env };
  try {
    process.env.ASM_PRIVATE_TRANSPORT = "unix";
    process.env.ASM_ERASURE_GATEWAY_SHA256 = createHash("sha256")
      .update(token)
      .digest("hex");
    const send = (value: string) =>
      POST(
        new Request("https://asocialmedia.cc/api/internal/relay/erase", {
          method: "POST",
          headers: {
            authorization: `Bearer ${value}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ actor: "fixture", proof }),
        })
      );
    const denied = await send(token.slice(1));
    expect(denied.status).toBe(401);
    expect(lookup).not.toHaveBeenCalled();
    const early = await send(token);
    expect(early.status).toBe(409);
    expect(dispatch).not.toHaveBeenCalled();
    lookup.mockResolvedValue({ purgeAt: new Date(0) });
    const done = await send(token);
    expect(done.status).toBe(204);
    expect(done.headers.get("x-asm-erased")).toBe(receipt);
    expect(JSON.stringify(dispatch.mock.calls).includes(token)).toBe(false);
    expect(JSON.stringify(dispatch.mock.calls).includes(`Erase ${proof}`)).toBe(
      true
    );
    expect(dispatch).toHaveBeenCalledTimes(1);
    const old = randomBytes(32).toString("hex");
    const now = Math.floor(Date.now() / 1000);
    process.env.ASM_ERASURE_GATEWAY_SHA256_PREVIOUS = createHash("sha256")
      .update(old)
      .digest("hex");
    process.env.ASM_ERASURE_GATEWAY_SHA256_PREVIOUS_UNTIL = String(now + 600);
    const overlap = await send(old);
    expect(overlap.status).toBe(204);
    process.env.ASM_ERASURE_GATEWAY_SHA256_PREVIOUS_UNTIL = String(now);
    const expired = await send(old);
    expect(expired.status).toBe(401);
    process.env.ASM_ERASURE_GATEWAY_SHA256_PREVIOUS_UNTIL = String(
      now + 172_800
    );
    const tooLong = await send(old);
    expect(tooLong.status).toBe(401);
    const active = await send(token);
    expect(active.status).toBe(204);
    dispatch.mockImplementationOnce(() => new Response(null, { status: 503 }));
    const outage = await send(token);
    expect(outage.status).toBe(503);
  } finally {
    for (const key of [
      "ASM_PRIVATE_TRANSPORT",
      "ASM_ERASURE_GATEWAY_SHA256",
      "ASM_ERASURE_GATEWAY_SHA256_PREVIOUS",
      "ASM_ERASURE_GATEWAY_SHA256_PREVIOUS_UNTIL",
    ]) {
      if (before[key] === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = before[key];
      }
    }
    mock.restore();
  }
});
