import { createHash } from "node:crypto";

import type { BlueskyClient } from "@asm/protocols/bluesky";
import { ProtocolError } from "@asm/protocols/contracts";
import {
  BoundedReadQueue,
  SharedReadCache,
  externalAuthorSchema,
  externalPostSchema,
  hasHashtag,
  normalizeHashtag,
} from "@asm/protocols/discovery";
import type { SharedReadStore } from "@asm/protocols/discovery";
import { z } from "zod";

type SearchClient = Partial<
  Pick<BlueskyClient, "searchActors" | "searchActorsPage" | "searchPosts">
>;
export type SearchKind = "all" | "user" | "post";

export function createBlueskySearch(options: {
  client: SearchClient;
  explicitClient?: SearchClient;
  advisoryClient?: (explicit: boolean) => SearchClient;
  store?: SharedReadStore;
  concurrency?: number;
  maxQueued?: number;
  maxWaitMs?: number;
}) {
  const searchClient = (explicit: boolean, advisory: boolean) => {
    if (advisory && options.advisoryClient) {
      return options.advisoryClient(explicit);
    }
    return explicit
      ? (options.explicitClient ?? options.client)
      : options.client;
  };
  const queue = new BoundedReadQueue({
    concurrency: options.concurrency ?? 48,
    maxQueued: options.maxQueued ?? 512,
    maxWaitMs: options.maxWaitMs ?? 5000,
  });
  const profiles = new SharedReadCache({
    deadlineMs: 8500,
    parse: (value) =>
      z
        .object({
          items: z.array(externalAuthorSchema).max(10),
          cursor: z.string().nullable(),
        })
        .parse(value),
    queue,
    store: options.store,
    ttlMs: 30_000,
  });
  const posts = new SharedReadCache({
    deadlineMs: 8500,
    parse: (value) => z.array(externalPostSchema).max(10).parse(value),
    queue,
    store: options.store,
    ttlMs: 15_000,
  });
  const hashtags = new SharedReadCache({
    deadlineMs: 8500,
    parse: (value) =>
      z
        .object({
          cursor: z.string().nullable(),
          items: z.array(externalPostSchema).max(50),
        })
        .parse(value),
    queue,
    store: options.store,
    ttlMs: 15_000,
  });
  return {
    close: () => {
      profiles.close();
      posts.close();
      hashtags.close();
      queue.close();
    },
    read: async (
      query: string,
      limit: number,
      kind: SearchKind,
      explicit: boolean,
      signal: AbortSignal,
      cursor?: string,
      advisory = false
    ) => {
      const client = searchClient(explicit, advisory);
      const key = (operation: string) =>
        `asm:search:bluesky:v1:{${createHash("sha256")
          .update(
            JSON.stringify([query.trim(), limit, operation, explicit, advisory])
          )
          .digest("hex")}}`;
      const [authors, results] = await Promise.allSettled([
        kind === "post"
          ? Promise.resolve({ items: [], cursor: null })
          : profiles.read(
              key(`profiles-page:${cursor ?? ""}`),
              async () => {
                if (client.searchActorsPage) {
                  return client.searchActorsPage(query, limit, cursor);
                }
                if (!client.searchActors) {
                  throw new ProtocolError(
                    "unavailable",
                    "Profile search unavailable"
                  );
                }
                return {
                  items: await client.searchActors(query, limit),
                  cursor: null,
                };
              },
              signal
            ),
        kind === "user"
          ? Promise.resolve([])
          : posts.read(
              key("posts"),
              async () => {
                if (!client.searchPosts) {
                  throw new ProtocolError(
                    "unavailable",
                    "Post search unavailable"
                  );
                }
                const page = await client.searchPosts(query, "top", { limit });
                return page.items;
              },
              signal
            ),
      ]);
      const failures = [authors, results].flatMap((result) =>
        result.status === "rejected" ? [result.reason] : []
      );
      if (failures.length === (kind === "all" ? 2 : 1)) {
        const retryable = failures.find(
          (error) =>
            error instanceof ProtocolError &&
            ["capacity", "rate_limited", "cancelled"].includes(error.code)
        );
        throw (
          retryable ?? new ProtocolError("unavailable", "Search unavailable")
        );
      }
      return {
        posts: results.status === "fulfilled" ? results.value : [],
        profiles: authors.status === "fulfilled" ? authors.value.items : [],
        ...(authors.status === "fulfilled" && authors.value.cursor
          ? { cursor: authors.value.cursor }
          : {}),
        unavailable: [
          ...(authors.status === "rejected" ? ["profiles"] : []),
          ...(results.status === "rejected" ? ["posts"] : []),
        ],
      };
    },
    readHashtag: async (
      rawTag: string,
      cursor: string | undefined,
      explicit: boolean,
      signal: AbortSignal,
      advisory = false
    ) => {
      const tag = normalizeHashtag(rawTag);
      if (!tag) {
        throw new ProtocolError("invalid_input", "Invalid hashtag");
      }
      const client = searchClient(explicit, advisory);
      const key = `asm:hashtag:bluesky:v1:{${createHash("sha256")
        .update(JSON.stringify([tag, cursor ?? null, explicit, advisory]))
        .digest("hex")}}`;
      return await hashtags.read(
        key,
        async () => {
          if (!client.searchPosts) {
            throw new ProtocolError(
              "unavailable",
              "Hashtag search unavailable"
            );
          }
          const page = await client.searchPosts(`#${tag}`, "latest", {
            cursor,
            limit: 50,
            tag,
          });
          return {
            cursor: page.cursor === cursor ? null : page.cursor,
            items: page.items.filter((post) => hasHashtag(post, tag)),
          };
        },
        signal
      );
    },
    stats: () => ({
      ...queue.stats,
      posts: posts.stats,
      profiles: profiles.stats,
    }),
  };
}
