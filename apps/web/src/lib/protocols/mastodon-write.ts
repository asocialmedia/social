import {
  externalBlockIds,
  hasSafetyRestriction,
  hiddenExternalTargets,
} from "@asm/db";
import {
  mastodonActorForPost,
  mastodonLocalId,
} from "@asm/protocols/discovery";
import type { MastodonWrite } from "@asm/protocols/discovery";
import { z } from "zod";

import { ProtocolGatewayError } from "./gateway";
import { mastodonRequest } from "./mastodon-http";
import { mastodonSession } from "./mastodon-oauth";
import { readMastodonResource } from "./mastodon-service";

const account = z.object({ id: mastodonLocalId, uri: z.string() });
const status = z.object({
  id: mastodonLocalId,
  uri: z.string(),
  account,
  visibility: z.literal("public"),
  favourited: z.boolean(),
  reblogged: z.boolean(),
  reblog: z.null(),
});

export async function writeMastodon(
  userId: string,
  input: MastodonWrite,
  signal: AbortSignal
) {
  const session = await mastodonSession(userId);
  if (!session) {
    throw new ProtocolGatewayError(409, "connect_mastodon");
  }
  const actor =
    input.action === "follow" ? input.actor : mastodonActorForPost(input.uri);
  if (!actor) {
    throw new ProtocolGatewayError(400, "invalid_target");
  }
  const relevant = input.action === "follow" ? [actor] : [actor, input.uri];
  const [blocked, hidden] = await Promise.all([
    externalBlockIds(userId),
    hiddenExternalTargets(relevant),
  ]);
  if (blocked.has(actor) || hidden.size) {
    throw new ProtocolGatewayError(403, "author_blocked");
  }
  if (
    input.action === "reply" &&
    (await hasSafetyRestriction(userId, ["restrictComments"]))
  ) {
    throw new ProtocolGatewayError(403, "comments_restricted");
  }
  const request = (
    path: string,
    form?: Record<string, string>,
    idempotencyKey?: string
  ) =>
    mastodonRequest(session.instance, path, signal, {
      form,
      token: session.token,
      idempotencyKey,
    });
  const resolve = (url: string, type: string) =>
    request(
      `/api/v2/search?${new URLSearchParams({
        q: url,
        type,
        resolve: "true",
        limit: "1",
      })}`
    );
  if (input.action === "follow") {
    const profile = await readMastodonResource(
      { kind: "profile", actor },
      signal
    );
    if (!profile.author) {
      throw new ProtocolGatewayError(410, "author_unavailable");
    }
    const [home] = z
      .object({ accounts: z.array(account).max(1) })
      .parse(await resolve(profile.author.url, "accounts")).accounts;
    if (home?.uri !== actor) {
      throw new ProtocolGatewayError(410, "author_mismatch");
    }
    const result = z
      .object({
        id: z.literal(home.id),
        following: z.boolean(),
        requested: z.boolean(),
      })
      .parse(
        await request(
          `/api/v1/accounts/${
            home.id
          }${input.active ? "/follow" : "/unfollow"}`,
          {}
        )
      );
    return { following: result.following || result.requested };
  }
  const { post } = await readMastodonResource(
    { kind: "status", uri: input.uri },
    signal
  );
  if (!post) {
    throw new ProtocolGatewayError(410, "status_unavailable");
  }
  const [home] = z
    .object({ statuses: z.array(status).max(1) })
    .parse(await resolve(post.url, "statuses")).statuses;
  if (home?.uri !== post.id || home.account.uri !== actor) {
    throw new ProtocolGatewayError(410, "status_mismatch");
  }
  if (input.action === "inspect") {
    const relationships = z
      .array(
        z.object({
          id: z.literal(home.account.id),
          following: z.boolean(),
          requested: z.boolean(),
        })
      )
      .length(1)
      .parse(
        await request(
          `/api/v1/accounts/relationships?id%5B%5D=${home.account.id}`
        )
      );
    return {
      favourited: home.favourited,
      boosted: home.reblogged,
      following: Boolean(
        relationships[0]?.following || relationships[0]?.requested
      ),
    };
  }
  if (input.action === "reply") {
    const reply = z
      .object({ id: mastodonLocalId, in_reply_to_id: z.literal(home.id) })
      .parse(
        await request(
          "/api/v1/statuses",
          {
            in_reply_to_id: home.id,
            status: input.text,
            visibility: "public",
          },
          input.requestId
        )
      );
    return { replied: Boolean(reply.id) };
  }
  const operation = input.action === "boost" ? "reblog" : "favourite";
  const path = `/api/v1/statuses/${home.id}/${
    input.active ? "" : "un"
  }${operation}`;
  const result = await request(path, {});
  const original =
    input.action === "boost" && input.active
      ? z.object({ reblog: status }).parse(result).reblog
      : status.parse(result);
  if (original.uri !== post.id) {
    throw new ProtocolGatewayError(502, "unexpected_result");
  }
  return { favourited: original.favourited, boosted: original.reblogged };
}
