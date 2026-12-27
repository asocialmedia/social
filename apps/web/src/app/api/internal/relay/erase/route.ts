import { createHash, timingSafeEqual } from "node:crypto";

import { fromPrismaDateTime, prisma } from "@asm/db";
import { readJsonBounded } from "@asm/protocols/discovery";
import { z } from "zod";

import { privateRequest } from "@/lib/messages/secure/transport";

const payload = z.strictObject({
  proof: z.string().regex(/^[0-9]{10}\.[a-f0-9]{32}\.[a-f0-9]{64}$/u),
  actor: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/u),
});

export async function POST(request: Request) {
  const digest = process.env.ASM_ERASURE_GATEWAY_SHA256;
  const authorization = request.headers.get("authorization");
  if (
    process.env.ASM_PRIVATE_TRANSPORT !== "unix" ||
    !digest ||
    !/^[a-f0-9]{64}$/u.test(digest) ||
    !authorization ||
    !/^Bearer [a-zA-Z0-9_-]{32,128}$/u.test(authorization) ||
    !timingSafeEqual(
      createHash("sha256").update(authorization.slice(7)).digest(),
      Buffer.from(digest, "hex")
    )
  ) {
    return new Response(null, { status: 401 });
  }
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(3500)]);
    const { actor, proof } = payload.parse(
      await readJsonBounded(request, 512, signal)
    );
    const pending = await prisma.orm.public.AccountDeletionRequests.where({
      userId: actor,
    }).first();
    if (
      !pending ||
      fromPrismaDateTime(pending.purgeAt).getTime() > Date.now()
    ) {
      return new Response(null, { status: 409 });
    }
    const result = await privateRequest("erase", 9781, {
      body: JSON.stringify({ actor }),
      headers: {
        authorization: `Erase ${proof}`,
        "content-type": "application/json",
      },
      signal,
    });
    await result.body?.cancel();
    const receipt = result.headers.get("x-asm-erased");
    if (result.status !== 204 || !receipt || !/^[a-f0-9]{64}$/u.test(receipt)) {
      return new Response(null, { status: 503 });
    }
    return new Response(null, {
      status: 204,
      headers: { "x-asm-erased": receipt, "cache-control": "no-store" },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
