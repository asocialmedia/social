import { prisma } from "@asm/db";
import { blueskyThread } from "@asm/protocols/contracts";
import type { BlueskyDelivery } from "@asm/protocols/contracts";

import { writeBlueskyThread } from "./bluesky-write";
import { consumeProtocolBudget } from "./budget";
import { blueskyConnectionPermissions, blueskyOAuthLexClient } from "./oauth";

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
  const client = await blueskyOAuthLexClient(userId, did);
  if (client.did !== did) {
    return "incomplete";
  }
  await writeBlueskyThread(client, postId, parts);
  return "published";
}
