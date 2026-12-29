import "server-only";
import { redis } from "@asm/db";
import {
  defineSourceAdapter,
  externalCard,
  externalMediaProxy,
} from "@asm/protocols/contracts";
import type {
  BlueskyPart,
  ExternalPost,
  SourceAdapter,
} from "@asm/protocols/contracts";
import type { DiscoveryMode, DiscoveryContent } from "@asm/protocols/discovery";

import type { BlueskyWrite } from "./bluesky-write";
import { readMastodonCandidates } from "./mastodon-candidates";
import { readMastodonResource } from "./mastodon-service";
import {
  readBlueskyDiscovery,
  readBlueskyPosts,
  readBlueskyThread,
} from "./service";

interface BlueskyDiscovery {
  mode: DiscoveryMode;
  cursor?: string;
  locale?: string;
  topics?: string[];
  includeExplicit?: boolean;
  content?: DiscoveryContent;
  inventoryOnly?: boolean;
  expanded?: boolean;
  advisory?: boolean;
}

type BlueskyAdapter = SourceAdapter<
  ExternalPost,
  BlueskyDiscovery,
  ExternalPost,
  { handle: string; nonce: string },
  | { did: string; input: BlueskyWrite; post?: ExternalPost }
  | { did: string; postId: string; parts: readonly BlueskyPart[] }
>;

export const blueskySource = defineSourceAdapter({
  source: "bluesky",
  discover: (query, { signal, requestId }) =>
    readBlueskyDiscovery(
      query.mode,
      query.cursor,
      signal,
      requestId,
      query.locale,
      query.topics,
      query.includeExplicit,
      query.content,
      query.inventoryOnly,
      query.advisory,
      query.expanded
    ),
  async lookup(id, { signal, requestId }) {
    const posts = await readBlueskyPosts([id], signal, requestId);
    return posts.find((post) => post.id === id) ?? null;
  },
  thread: (id, { signal, requestId }, depth = 3) =>
    readBlueskyThread(id, depth, signal, requestId),
  card: (post) => externalCard("bluesky", post),
  mediaProxy: externalMediaProxy,
  async oauth(userId, { handle, nonce }, signal) {
    const { createBlueskyOAuthClient } = await import("./oauth");
    const client = createBlueskyOAuthClient(userId, true);
    const url = await client.authorize(handle.replace(/^@/, "").toLowerCase(), {
      signal,
      state: JSON.stringify({ nonce, userId }),
    });
    return { url: url.href };
  },
  async write(userId, target, signal) {
    signal.throwIfAborted();
    if ("parts" in target) {
      const { blueskyOAuthLexClient } = await import("./oauth");
      const { writeBlueskyThread } = await import("./bluesky-write");
      const client = await blueskyOAuthLexClient(userId, target.did);
      await writeBlueskyThread(
        client,
        target.did,
        target.postId,
        target.parts,
        signal
      );
      return;
    }
    const { did, input, post } = target;
    const { publishBlueskyInteraction } = await import("./oauth-publish");
    await publishBlueskyInteraction(userId, did, input, post);
  },
} satisfies Omit<BlueskyAdapter, "capabilities">);

type MastodonWriter = typeof import("./mastodon-write").writeMastodon;
type MastodonAdapter = SourceAdapter<
  ExternalPost,
  undefined,
  ExternalPost,
  { instance: string; native?: { challenge: string; state: string } },
  Parameters<MastodonWriter>[1],
  Awaited<ReturnType<MastodonWriter>>
>;

export const mastodonSource = defineSourceAdapter({
  source: "mastodon",
  async discover(_query, { signal }) {
    const items =
      process.env.ASM_MASTODON_READS === "0"
        ? []
        : await readMastodonCandidates(redis, signal);
    return { items, cursor: null };
  },
  async lookup(uri, { signal }) {
    const result = await readMastodonResource({ kind: "status", uri }, signal);
    return result.post ?? null;
  },
  async thread(uri, { signal }) {
    const result = await readMastodonResource({ kind: "thread", uri }, signal);
    return {
      post: result.post ?? null,
      replies: result.items,
      partial: result.partial,
    };
  },
  card: (post) => externalCard("mastodon", post),
  mediaProxy: externalMediaProxy,
  async oauth(userId, { instance, native }, signal) {
    const { startMastodonOAuth } = await import("./mastodon-oauth");
    return startMastodonOAuth(userId, instance, signal, native);
  },
  async write(userId, input, signal) {
    const { writeMastodon } = await import("./mastodon-write");
    return writeMastodon(userId, input, signal);
  },
} satisfies Omit<MastodonAdapter, "capabilities">);

export const socialSources = {
  bluesky: blueskySource,
  mastodon: mastodonSource,
};
