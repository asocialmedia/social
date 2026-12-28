import { prisma } from "@asm/db";
import { blueskyThread } from "@asm/protocols/contracts";
import type { BlueskyDelivery } from "@asm/protocols/contracts";

import { consumeProtocolBudget } from "./budget";
import { blueskyConnectionPermissions } from "./oauth";
import { blueskySource } from "./source-adapters";

export async function crosspostToBluesky(
  userId: string,
  did: string,
  postId: string,
  text: string
): Promise<BlueskyDelivery> {
  const parts = blueskyThread(text);
  if (!parts.length) {
    return "incomplete";
  }
  const account = await prisma.orm.public.Accounts.where({
    accountId: did,
    providerId: "bluesky",
    userId,
  }).first();
  if (!account || !blueskyConnectionPermissions(account.idToken).canReply) {
    return "incomplete";
  }
  await consumeProtocolBudget(userId, "feedback", true);
  await blueskySource.write(
    userId,
    { did, postId, parts },
    AbortSignal.timeout(15_000)
  );
  return "published";
}
