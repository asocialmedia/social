import type { ExternalPost } from "@asm/protocols/contracts";
import type { MastodonInstance } from "@asm/protocols/discovery";
import {
  mastodonResourceQuery,
  mastodonPostId,
  mastodonInstance,
  mastodonInventoryFor,
  mastodonLocalId,
  readJsonBounded,
  mastodonCircuit,
  consumeSourceBudget,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { mastodonUrl } from "../reader/mastodon-read";
import type { MastodonRead } from "../reader/mastodon-read";
import {
  currentMastodonPosts,
  restrictMastodonTarget,
} from "./mastodon-fences";
import { resolveMastodonProfiles } from "./mastodon-profiles";
import { createMastodonReads } from "./mastodon-reads";
import {
  normalizeMastodonAccount,
  mastodonWarningText,
  mastodonBoostReference,
  mastodonAttachmentSources,
  normalizeMastodonStatus,
  normalizeMastodonReply,
  remoteReplyReference,
} from "./mastodon-status";

const contextSchema = z.object({ descendants: z.array(z.unknown()).max(1000) });
type Reply = NonNullable<ReturnType<typeof normalizeMastodonReply>>;
export function publicDescendants(
  raw: unknown,
  root: ExternalPost,
  instance: MastodonInstance,
  remote = new Map<string, Reply>()
) {
  const rows = contextSchema.parse(raw).descendants;
  const pending = rows.slice(0, 160).flatMap((row) => {
    const local = normalizeMastodonReply(row, instance);
    if (local) {
      return [local];
    }
    const ref = remoteReplyReference(row, instance);
    const verified = ref && remote.get(ref.uri);
    return verified && verified.post.reading?.statusId === ref?.reading.statusId
      ? [verified]
      : [];
  });
  const seen = new Set([root.id]);
  const parents = new Map([[root.reading?.statusId, root]]);
  const items: ExternalPost[] = [];
  for (let depth = 0; depth < 12 && items.length < 80; depth += 1) {
    const level = pending.filter(({ parent }) => parents.has(parent));
    const before = items.length;
    for (const { parent, parentAccount, post } of level) {
      const original = parents.get(parent);
      if (
        !original ||
        original.reading?.accountId !== parentAccount ||
        seen.has(post.id) ||
        parents.has(post.reading?.statusId)
      ) {
        continue;
      }
      seen.add(post.id);
      parents.set(post.reading?.statusId, post);
      items.push({ ...post, replyTo: original.id });
      if (items.length === 80) {
        break;
      }
    }
    if (items.length === before) {
      break;
    }
  }
  return items;
}

export function createMastodonResource(
  redis: {
    eval: (
      script: string,
      keys: number,
      ...values: (string | number)[]
    ) => Promise<unknown>;
  },
  request: (url: string, init: RequestInit) => Promise<Response>
) {
  const originRead = createMastodonReads(
    async (op, origin, deadline, media) => {
      const budget = mastodonInventoryFor(origin);
      deadline.throwIfAborted();
      const allowed = await redis.eval(
        `
if redis.call('EXISTS',KEYS[1])==1 then return 0 end
if tonumber(redis.call('GET',KEYS[2]) or '0')>=tonumber(ARGV[1]) then return 0 end
local n=redis.call('INCR',KEYS[2])
if n==1 then redis.call('EXPIRE',KEYS[2],60) end
return 1`,
        2,
        `${budget}:pause`,
        `${budget}:budget`,
        // Reserve eight of the existing 36 reads for interactive and reconciliation work.
        media ? 28 : 36
      );
      if (allowed !== 1) {
        throw new Error("Origin paused");
      }
      const response = await mastodonCircuit(redis, budget, deadline, () =>
        request(mastodonUrl(origin, op), {
          headers: { accept: "application/json" },
          redirect: "error",
          signal: deadline,
        })
      );
      if (response.ok) {
        return readJsonBounded(response, 2 * 1024 * 1024, deadline);
      }
      await response.body?.cancel();
      if (response.status === 404 || response.status === 410) {
        return null;
      }
      if (
        [401, 403].includes(response.status) &&
        !["webfinger", "profiles", "public", "tag"].includes(op.kind)
      ) {
        await redis.eval(
          "if redis.call('PTTL',KEYS[1])<tonumber(ARGV[1]) then redis.call('SET',KEYS[1],'1','PX',ARGV[1]) end",
          1,
          `${budget}:pause`,
          900_000
        );
      }
      throw new Error("Origin unavailable");
    }
  );
  return async (req: Request) => {
    const input = mastodonResourceQuery.safeParse(
      Object.fromEntries(new URL(req.url).searchParams)
    );
    if (!input.success) {
      return new Response(null, { status: 400 });
    }
    const query = input.data;
    const instance =
      query.kind === "batch" || query.kind === "search"
        ? query.instance
        : mastodonInstance.parse(
            new URL("uri" in query ? query.uri : query.actor).hostname
          );
    const inventory = mastodonInventoryFor(instance);
    // Keep only verified, revision-bound attachment sources for the worker.
    const sources = new Map<string, string>();
    function rememberMedia(post: ExternalPost, raw: unknown) {
      if (!post.media.length) {
        return;
      }
      const attachments = mastodonAttachmentSources(raw);
      if (attachments.length === post.media.length) {
        for (const [index, asset] of post.media.entries()) {
          const source = attachments[index];
          if (source) {
            sources.set(asset.url, source);
          }
        }
      }
    }
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(8000)]);
    function read(op: MastodonRead, origin = instance, deadline = signal) {
      return originRead(
        op,
        origin,
        deadline,
        "media" in query && query.media === "1"
      );
    }
    try {
      if (query.kind === "search") {
        if (
          await consumeSourceBudget(redis, `${inventory}:search`, {
            limit: 12,
            burst: 4,
          })
        ) {
          return new Response(null, { status: 429 });
        }
        const { scope, term } = query;
        if (scope === "account" || scope === "profile") {
          const authors = await resolveMastodonProfiles(
            read,
            instance,
            term,
            scope === "account"
          );
          const results = await Promise.all(
            authors.map(async (author) => {
              const denied = await redis.eval(
                "return redis.call('EXISTS',KEYS[1])",
                1,
                `${mastodonInventoryFor(new URL(author.id).hostname)}:restricted:${author.id}`
              );
              return denied ? [] : [author];
            })
          );
          return { items: [], profiles: results.flat() };
        }
        const rows = z
          .array(z.unknown())
          .max(40)
          .parse(
            await read(
              scope === "tag"
                ? { kind: "tag", tag: term }
                : { kind: "trends", offset: 0 }
            )
          );
        const normalized = rows.flatMap((row) => {
          const post = normalizeMastodonStatus(row, Date.now(), instance);
          if (!post) {
            return [];
          }
          rememberMedia(post, row);
          return [post];
        });
        const items = await currentMastodonPosts(redis, normalized, sources);
        return { items };
      }
      if (query.kind === "batch") {
        const ids = query.ids.split(",");
        const rows = z
          .array(z.unknown())
          .max(ids.length)
          .parse(await read({ kind: "batch", ids }));
        const accepted = new Map<string, ExternalPost>();
        for (const row of rows) {
          const post =
            normalizeMastodonStatus(row, Date.now(), instance, "detail") ??
            normalizeMastodonReply(row, instance)?.post;
          const id = post?.reading?.statusId;
          if (post && id && ids.includes(id) && !accepted.has(id)) {
            rememberMedia(post, row);
            accepted.set(id, post);
          }
        }
        // A batch can omit deleted, limited or temporarily inaccessible objects.
        // Quarantine known references immediately, then confirm one miss per read.
        const recent = await redis.eval(
          "return redis.call('ZRANGE',KEYS[1],0,239)",
          1,
          `${inventory}:recent`
        );
        const missing = Array.isArray(recent)
          ? recent.flatMap((value) => {
              const uri = mastodonPostId.safeParse(value).data;
              const id = uri?.split("/").at(-1);
              return uri &&
                id &&
                new URL(uri).hostname === instance &&
                ids.includes(id) &&
                !accepted.has(id)
                ? [{ uri, id }]
                : [];
            })
          : [];
        await Promise.all(
          missing.map(({ uri }) =>
            restrictMastodonTarget(redis, inventory, uri, false, true)
          )
        );
        // Advance independently of wall-clock cadence and the number of registry pages.
        const index =
          missing.length > 1
            ? Number(
                await redis.eval(
                  "local n=redis.call('INCR',KEYS[1]) redis.call('EXPIRE',KEYS[1],86400) return n-1",
                  1,
                  `${inventory}:confirm:${missing[0]?.id}`
                )
              )
            : 0;
        const first = missing[index % missing.length];
        if (first && !signal.aborted) {
          try {
            const direct = await read({ kind: "status", id: first.id });
            if (direct === null) {
              await restrictMastodonTarget(redis, inventory, first.uri);
            }
          } catch {
            // Keep a temporary denial on an ambiguous outage or rate limit.
          }
        }
        const items = await currentMastodonPosts(
          redis,
          [...accepted.values()],
          sources
        );
        return { items, partial: items.length !== ids.length };
      }
      if ("actor" in query) {
        const name = query.actor.split("/").at(-1) ?? "";
        const account = normalizeMastodonAccount(
          await read(
            query.actor.includes("/ap/users/")
              ? { kind: "accountById", id: name }
              : { kind: "account", name }
          ),
          instance
        );
        if (!account || account.author.id !== query.actor) {
          await restrictMastodonTarget(redis, inventory, query.actor, true);
          return { items: [], cursor: null };
        }
        if (
          await redis.eval(
            "return redis.call('EXISTS',KEYS[1])",
            1,
            `${inventory}:restricted:${query.actor}`
          )
        ) {
          return { items: [], cursor: null };
        }
        if (query.kind === "profile") {
          return { author: account.author, items: [], images: account.images };
        }
        const rows = z
          .array(z.unknown())
          .max(20)
          .parse(
            await read({
              kind: "posts",
              id: account.localId,
              before: query.cursor,
              boosts: query.tab === "posts" && query.boosts ? true : undefined,
              onlyMedia: query.tab === "media" ? true : undefined,
            })
          );
        const boosts = new Map<unknown, ExternalPost>();
        if (query.tab === "posts" && query.boosts) {
          const refs = new Map<
            string,
            {
              row: unknown;
              ref: NonNullable<ReturnType<typeof mastodonBoostReference>>;
            }
          >();
          for (const row of rows) {
            const ref = mastodonBoostReference(
              row,
              instance,
              query.actor,
              account.localId
            );
            if (ref && !refs.has(ref.uri)) {
              refs.set(ref.uri, { row, ref });
            }
            if (refs.size === 4) {
              break;
            }
          }
          const deadline = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
          await Promise.allSettled(
            [...refs.values()].map(async ({ row, ref }) => {
              const raw = await read(
                { kind: "status", id: ref.id },
                ref.origin,
                deadline
              );
              if (raw === null) {
                await restrictMastodonTarget(
                  redis,
                  mastodonInventoryFor(ref.origin),
                  ref.uri
                );
                return;
              }
              const original = normalizeMastodonStatus(
                raw,
                Date.now(),
                ref.origin,
                "detail"
              );
              if (
                original?.id === ref.uri &&
                original.author.id === ref.actor &&
                !original.warning
              ) {
                rememberMedia(original, raw);
                boosts.set(row, { ...original, boostedBy: ref.boostedBy });
              }
            })
          );
        }
        const seen = new Set<string>();
        const items = rows.flatMap((row) => {
          const boosted = boosts.get(row);
          if (boosted) {
            return [boosted];
          }
          const post =
            query.tab === "replies"
              ? normalizeMastodonReply(row, instance)?.post
              : normalizeMastodonStatus(row, Date.now(), instance, "detail");
          if (post) {
            rememberMedia(post, row);
          }
          return post?.author.id === query.actor &&
            post.reading?.accountId === account.localId &&
            (query.tab !== "media" || post.media.length)
            ? [post]
            : [];
        });
        const last = z.object({ id: mastodonLocalId }).safeParse(rows.at(-1))
          .data?.id;
        return {
          author: account.author,
          items: await currentMastodonPosts(
            redis,
            items.filter((post) => {
              if (seen.has(post.id)) {
                return false;
              }
              seen.add(post.id);
              return true;
            }),
            sources
          ),
          cursor:
            last && (!query.cursor || BigInt(last) < BigInt(query.cursor))
              ? last
              : null,
        };
      }
      const id = mastodonLocalId.parse(query.uri.split("/").at(-1));
      const raw = await read({ kind: "status", id });
      const post =
        normalizeMastodonStatus(raw, Date.now(), instance, "detail") ??
        normalizeMastodonReply(raw, instance)?.post;
      if (post && post.id !== query.uri) {
        return { post: null, items: [] };
      }
      if (!post) {
        if (
          raw === null ||
          z
            .object({ uri: z.literal(query.uri), id: z.literal(id) })
            .safeParse(raw).success
        ) {
          await restrictMastodonTarget(
            redis,
            inventory,
            query.uri,
            false,
            raw !== null
          );
        }
        return { post: null, items: [] };
      }
      if (!("media" in query)) {
        rememberMedia(post, raw);
      }
      const eligible = await currentMastodonPosts(redis, [post], sources);
      if (!eligible.length) {
        return { post: null, items: [] };
      }
      if (query.kind === "reveal") {
        return {
          post,
          items: [],
          revealedText: post.warning?.hasText
            ? mastodonWarningText(raw, instance)
            : undefined,
        };
      }
      if (query.kind === "status") {
        return { post, items: [], attachments: mastodonAttachmentSources(raw) };
      }
      try {
        const context = await read({ kind: "context", id });
        const remote = await verifyRemoteReplies(
          context,
          post,
          instance,
          read,
          signal,
          (origin, uri) =>
            restrictMastodonTarget(redis, mastodonInventoryFor(origin), uri)
        );
        const descendants = publicDescendants(
          context,
          post,
          instance,
          remote.verified
        );
        const current = await currentMastodonPosts(redis, [
          post,
          ...descendants,
        ]);
        if (current[0]?.id !== post.id) {
          return { post: null, items: [] };
        }
        const parents = new Set([post.id]);
        const items = current.slice(1).filter((reply) => {
          if (!reply.replyTo || !parents.has(reply.replyTo)) {
            return false;
          }
          parents.add(reply.id);
          return true;
        });
        return {
          post,
          items,
          partial: remote.partial || items.length < descendants.length,
        };
      } catch {
        const current = await currentMastodonPosts(redis, [post]);
        return current.length
          ? { post, items: [], partial: true }
          : { post: null, items: [] };
      }
    } catch {
      return new Response(null, { status: 503 });
    }
  };
}

const parentIdentity = z.object({
  id: mastodonLocalId,
  uri: z.string(),
  account: z.object({ id: mastodonLocalId, uri: z.string() }),
  visibility: z.literal("public"),
  reblog: z.null(),
  local_only: z.literal(false).optional(),
});
async function verifyRemoteReplies(
  raw: unknown,
  root: ExternalPost,
  instance: MastodonInstance,
  read: (
    op: MastodonRead,
    origin: MastodonInstance,
    deadline: AbortSignal
  ) => Promise<unknown>,
  signal: AbortSignal,
  withdraw: (origin: MastodonInstance, uri: string) => Promise<void>
) {
  const rows = contextSchema.parse(raw).descendants.slice(0, 160);
  const parents = new Map([
    [
      root.reading?.statusId,
      {
        uri: root.id,
        actor: root.author.id,
        accountId: root.reading?.accountId,
      },
    ],
  ]);
  const refs = new Map<
    string,
    NonNullable<ReturnType<typeof remoteReplyReference>>
  >();
  for (const row of rows) {
    const ref = remoteReplyReference(row, instance);
    if (ref) {
      refs.set(ref.uri, ref);
      parents.set(ref.reading.statusId, {
        uri: ref.uri,
        actor: ref.actor,
        accountId: ref.reading.accountId,
      });
    } else {
      const reply = normalizeMastodonReply(row, instance)?.post;
      if (reply) {
        parents.set(reply.reading?.statusId, {
          uri: reply.id,
          actor: reply.author.id,
          accountId: reply.reading?.accountId,
        });
      }
    }
  }
  const verified = new Map<string, Reply>();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
  const reads = await Promise.allSettled(
    [...refs.values()]
      .filter((ref) => parents.get(ref.parent)?.accountId === ref.parentAccount)
      .slice(0, 4)
      .map(async (ref) => {
        const expected = parents.get(ref.parent);
        if (!expected) {
          return;
        }
        const rawStatus = await read(
          { kind: "status", id: ref.id },
          ref.origin,
          deadline
        );
        if (rawStatus === null) {
          await withdraw(ref.origin, ref.uri);
          return;
        }
        const original = normalizeMastodonReply(rawStatus, ref.origin);
        if (
          !original ||
          original.post.id !== ref.uri ||
          original.post.author.id !== ref.actor
        ) {
          return;
        }
        const parent = parentIdentity.safeParse(
          await read(
            { kind: "status", id: original.parent },
            ref.origin,
            deadline
          )
        ).data;
        if (
          !parent ||
          parent.id !== original.parent ||
          parent.account.id !== original.parentAccount ||
          parent.uri !== expected.uri ||
          parent.account.uri !== expected.actor
        ) {
          return;
        }
        verified.set(ref.uri, {
          post: { ...original.post, reading: ref.reading },
          parent: ref.parent,
          parentAccount: ref.parentAccount,
        });
      })
  );
  return { verified, partial: reads.some((r) => r.status === "rejected") };
}

// A bounded sweep shares the reader's budgets, eligibility checks and cooldowns.
// Rotate only reference IDs. No post content survives discovery expiry.
export function mastodonReconciliation(
  store: Parameters<typeof createMastodonResource>[0],
  request: Parameters<typeof createMastodonResource>[1],
  instance: MastodonInstance
) {
  const resource = createMastodonResource(store, request);
  const inventory = mastodonInventoryFor(instance);
  return async (signal: AbortSignal, owner: string) => {
    const due = await store.eval(
      `
 if redis.call('GET',KEYS[1])~=ARGV[1] then return {} end
 local refs=redis.call('ZRANGEBYSCORE',KEYS[2],'-inf',ARGV[2],'LIMIT',0,12)
 for _,uri in ipairs(refs) do redis.call('ZADD',KEYS[2],ARGV[3],uri) end
 return refs`,
      2,
      `${inventory}:lease`,
      `${inventory}:recent`,
      owner,
      Date.now() - 55_000,
      Date.now()
    );
    if (!Array.isArray(due) || !due.length) {
      return;
    }
    const ids = due.flatMap((value) => {
      const uri = mastodonPostId.safeParse(value).data;
      const id = uri?.split("/").at(-1);
      return uri && id && new URL(uri).hostname === instance ? [id] : [];
    });
    if (!ids.length) {
      return;
    }
    const params = new URLSearchParams({
      kind: "batch",
      instance,
      ids: ids.join(","),
    });
    await resource(
      new Request(`http://localhost/v1/mastodon?${params}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
      })
    );
  };
}
