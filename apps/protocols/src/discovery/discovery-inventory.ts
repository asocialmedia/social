import { createHash } from "node:crypto";

import type { ExternalPost } from "@asm/protocols/contracts";
import { createExternalTopicMatcher } from "@asm/protocols/contracts";
import {
  abortable,
  blueskyMediaIsExplicit,
  hasRestrictedDiscoveryLabels,
  discoveryContextGap,
  isAuthenticationNotice,
  isFeedPromotion,
  isExternalTrendingPost,
  hasEstablishedEngagement,
} from "@asm/protocols/discovery";
import type {
  DiscoveryContent,
  DiscoveryMode,
  DiscoveryPage,
} from "@asm/protocols/discovery";
import { z } from "zod";

import type { InventoryStore } from "./discovery-inventory-store";
import {
  discoveryRelevance,
  matchesDiscoveryLanguage,
  isFreshDiscoveryPost,
} from "./discovery-relevance";
import type { DiscoveryStore } from "./discovery-store";

export { RedisInventoryStore } from "./discovery-inventory-store";
export type { InventoryStore } from "./discovery-inventory-store";

const historySize = 2000;
const continuationSchema = z.object({
  scope: z.string(),
  seen: z.array(z.string().max(2300)).max(historySize),
  sourceChain: z.string().optional(),
  sourceCursor: z.string().optional(),
  sourceStarted: z.boolean().default(false),
});

type ReadSource = (
  mode: DiscoveryMode,
  cursor: string | undefined,
  locale: string,
  topics: string[],
  content: DiscoveryContent
) => Promise<DiscoveryPage>;

interface InventoryWatch {
  mode: DiscoveryMode;
  locale: string;
  topics: string[];
  content: DiscoveryContent;
  explicit: boolean;
}

function timely(post: ExternalPost, mode: DiscoveryMode, now: number) {
  return (
    isFreshDiscoveryPost(post, now) &&
    (mode !== "trending" || isExternalTrendingPost(post))
  );
}

export function matchesInventoryWatch(
  post: ExternalPost,
  watch: InventoryWatch,
  now: number
) {
  return timely(post, watch.mode, now) && matchesContent(post, watch);
}

function matchesContent(
  post: ExternalPost,
  { locale, topics, content, explicit }: InventoryWatch
) {
  if (
    (!explicit && blueskyMediaIsExplicit(post)) ||
    hasRestrictedDiscoveryLabels(post)
  ) {
    return false;
  }
  if (
    content === "video" &&
    !post.media.some((media) => media.type === "video")
  ) {
    return false;
  }
  // The unscoped pool also supplies guest previews, which require proven engagement.
  if (!topics.length && !hasEstablishedEngagement(post)) {
    return false;
  }
  if (topics.length) {
    const match = createExternalTopicMatcher({
      ...post,
      text: post.text.replaceAll(/https?:\/\/\S+|@\S+/giu, " "),
    });
    if (!topics.some((topic) => match(topic) > 0)) {
      return false;
    }
  }
  return (
    !discoveryContextGap(post) &&
    matchesDiscoveryLanguage(post, locale) &&
    !isAuthenticationNotice(post.text) &&
    !isFeedPromotion(post)
  );
}

export class DiscoveryInventory {
  private readonly store: InventoryStore;
  private readonly continuations: DiscoveryStore;
  private readonly readSource?: ReadSource;
  private readonly allowExplicit: boolean;
  private readonly sourceTimeoutMs: number;
  // Cache only the static watch gates on validated objects. Replacements have new identities.
  private readonly matches = new Map<string, WeakMap<ExternalPost, boolean>>();
  private readonly replenishing = new Map<string, Promise<DiscoveryPage>>();
  constructor(
    store: InventoryStore,
    continuations: DiscoveryStore,
    readSource?: ReadSource,
    allowExplicit = false,
    sourceTimeoutMs = 1000
  ) {
    this.store = store;
    this.continuations = continuations;
    this.readSource = readSource;
    this.allowExplicit = allowExplicit;
    this.sourceTimeoutMs = sourceTimeoutMs;
  }

  async read(
    mode: DiscoveryMode,
    cursor: string | undefined,
    locale: string,
    topics: string[],
    content: DiscoveryContent,
    replenish = true,
    expanded = false
  ): Promise<DiscoveryPage | null> {
    // Rank with the current weights but keep the cursor when the same terms merely change order.
    const scopeFor = (terms: string[]) =>
      createHash("sha256")
        .update(
          JSON.stringify([mode, locale, terms, content, this.allowExplicit])
        )
        .digest("hex");
    const canonical = topics.toSorted();
    let scope = scopeFor(canonical);
    let seen: string[] = [];
    let sourceCursor: string | undefined;
    let sourceStarted = false;
    let sourceChain = `head:${Math.floor(Date.now() / 20_000)}`;
    if (cursor) {
      const raw = await this.continuations.get(`inventory:${cursor}`);
      if (!raw) {
        return null;
      }
      const saved = continuationSchema.parse(JSON.parse(raw));
      if (saved.scope !== scope) {
        if (saved.scope !== scopeFor(topics)) {
          return null;
        }
        ({ scope } = saved);
      }
      ({ seen, sourceCursor, sourceStarted } = saved);
      sourceChain = saved.sourceChain ?? cursor;
    }
    const refillKey = (position: string | undefined) =>
      `inventory-refill:${scope}:${sourceChain}:${position ?? "head"}`;
    const progressKey = `inventory-source:${scope}:${sourceChain}`;
    if (!sourceStarted || sourceCursor) {
      const completed =
        (await this.continuations.get(progressKey)) ??
        (await this.continuations.get(refillKey(sourceCursor)));
      if (completed) {
        const saved = continuationSchema.parse(JSON.parse(completed));
        if (saved.scope === scope) {
          ({ sourceCursor, sourceStarted } = saved);
        }
      }
    }
    const now = Date.now();
    const known = new Set(seen);
    const posts = await this.store.read();
    const watch = {
      mode,
      locale,
      topics,
      content,
      explicit: this.allowExplicit,
    };
    const matches =
      this.matches.get(scope) ?? new WeakMap<ExternalPost, boolean>();
    if (!this.matches.has(scope)) {
      if (this.matches.size >= 32) {
        const oldest = this.matches.keys().next().value;
        if (oldest) {
          this.matches.delete(oldest);
        }
      }
      this.matches.set(scope, matches);
    }
    const eligible = (post: ExternalPost) => {
      if (known.has(post.id) || !timely(post, mode, now)) {
        return false;
      }
      const cached = matches.get(post);
      if (cached !== undefined) {
        return cached;
      }
      const allowed = matchesContent(post, watch);
      matches.set(post, allowed);
      return allowed;
    };
    let candidates = posts.filter(eligible);
    let partial = false;
    const refill = () => {
      if (!this.readSource) {
        return;
      }
      const key = refillKey(sourceCursor);
      const existing = this.replenishing.get(key);
      if (existing) {
        return existing;
      }
      if (this.replenishing.size >= 8) {
        return;
      }
      const startedAt = Date.now();
      const position = sourceCursor;
      const owner = crypto.randomUUID();
      const chainKey = `inventory-refill-active:${scope}:${sourceChain}`;
      const { readSource } = this;
      const pending = (async () => {
        let claimed = false;
        let chainClaimed = false;
        try {
          claimed = await this.continuations.acquire(key, owner);
          if (!claimed) {
            throw new Error("Inventory refill is already running");
          }
          const completed = await this.continuations.get(key);
          if (completed) {
            const saved = continuationSchema.parse(JSON.parse(completed));
            if (saved.scope === scope) {
              const arrivals = await this.store.read();
              return {
                cursor: saved.sourceCursor ?? null,
                items: arrivals.filter(eligible).slice(0, 20),
                partial: false,
              };
            }
          }
          chainClaimed = await this.continuations.acquire(chainKey, owner);
          if (!chainClaimed) {
            throw new Error("Inventory source chain is already running");
          }
          const signal = AbortSignal.timeout(8000);
          let nextPosition = position;
          const arrivals = new Map<string, ExternalPost>();
          // A top-search page can be identical to the local Latest inventory.
          // Keep refreshed counters, but only new eligible IDs satisfy the refill target.
          const localIds = new Set(candidates.map((post) => post.id));
          const latest = await this.continuations.get(progressKey);
          if (latest) {
            const progress = continuationSchema.parse(JSON.parse(latest));
            if (progress.scope === scope && progress.sourceStarted) {
              if (!progress.sourceCursor) {
                const currentArrivals = await this.store.read();
                return {
                  cursor: null,
                  items: currentArrivals.filter(eligible),
                  partial: false,
                };
              }
              nextPosition = progress.sourceCursor;
              if (nextPosition !== position) {
                const currentInventory = await this.store.read();
                for (const post of currentInventory.filter(eligible)) {
                  arrivals.set(post.id, post);
                }
              }
            }
          }
          for (let attempt = 0; attempt < 3; attempt += 1) {
            // oxlint-disable-next-line no-await-in-loop -- only the previous source page can supply the next cursor.
            const page = await abortable(
              readSource(
                mode,
                nextPosition,
                locale,
                scope === scopeFor(canonical) ? canonical : topics,
                content
              ),
              signal
            );
            // oxlint-disable-next-line no-await-in-loop -- persist validated arrivals before advancing the shared checkpoint.
            await this.store.put(page.items, startedAt);
            for (const post of page.items.filter(eligible)) {
              arrivals.set(post.id, post);
            }
            if (!page.partial || page.cursor) {
              const progress = JSON.stringify({
                scope,
                seen: [],
                sourceCursor: page.cursor ?? undefined,
                sourceStarted: true,
              });
              // oxlint-disable-next-line no-await-in-loop -- readers at other positions need the chain's most recent checkpoint.
              const chainSaved = await this.continuations.set(
                progressKey,
                progress,
                900_000,
                { key: chainKey, owner }
              );
              // oxlint-disable-next-line no-await-in-loop -- a later failure must preserve the last completed source page.
              const saved = await this.continuations.set(
                key,
                progress,
                900_000,
                { key, owner }
              );
              if (!saved || !chainSaved) {
                throw new Error("Inventory refill lost progress ownership");
              }
            }
            if (
              (arrivals.size >= 20 &&
                [...arrivals.keys()].filter((id) => !localIds.has(id)).length >=
                  20) ||
              !page.cursor ||
              page.cursor === nextPosition ||
              attempt === 2
            ) {
              return { ...page, items: [...arrivals.values()] };
            }
            nextPosition = page.cursor;
          }
          throw new Error("Inventory refill did not advance");
        } finally {
          try {
            if (claimed) {
              await this.continuations.release(key, owner);
            }
          } finally {
            try {
              if (chainClaimed) {
                await this.continuations.release(chainKey, owner);
              }
            } finally {
              this.replenishing.delete(key);
            }
          }
        }
      })();
      this.replenishing.set(key, pending);
      return pending;
    };
    // A sparse Trending head can use a fast shared refill. Slow reads keep
    // warming in the background without holding up the validated local page.
    const sparseTrendingPage =
      mode === "trending" && candidates.length > 0 && candidates.length < 20;
    // Historical results remain eligible, but must not conceal a shortage of recent evidence.
    const staleTrendingHead =
      replenish &&
      mode === "trending" &&
      !cursor &&
      candidates.length > 40 &&
      new Set(
        candidates
          .filter((post) => Date.parse(post.createdAt) >= now - 6 * 3_600_000)
          .map((post) => post.author.id)
      ).size < 20;
    if (
      replenish &&
      !sparseTrendingPage &&
      candidates.length > 0 &&
      (candidates.length <= 40 ||
        staleTrendingHead ||
        (mode === "trending" && cursor && candidates.length <= 80)) &&
      this.readSource &&
      (!sourceStarted || sourceCursor)
    ) {
      partial = candidates.length < 20;
      // oxlint-disable-next-line promise/prefer-await-to-then -- sparse arrivals return while refill completion persists independently.
      void refill()?.catch(() => {
        // Keep the previous source position retryable after a failed refill.
      });
    }
    // A sparse local page must not hide deeper source pages from the reader.
    if (
      replenish &&
      (sparseTrendingPage || (cursor && candidates.length === 0)) &&
      this.readSource &&
      (!sourceStarted || sourceCursor)
    ) {
      const ids = new Set(candidates.map((post) => post.id));
      try {
        const pending = refill();
        if (!pending) {
          throw new Error("Inventory refill capacity unavailable");
        }
        const page = await abortable(
          pending,
          AbortSignal.timeout(
            sparseTrendingPage
              ? Math.min(cursor ? 450 : 150, this.sourceTimeoutMs)
              : this.sourceTimeoutMs
          )
        );
        for (const post of page.items) {
          ids.add(post.id);
        }
        if (!page.partial || page.cursor) {
          sourceStarted = true;
          sourceCursor = page.cursor ?? undefined;
        }
        ({ partial } = page);
      } catch {
        // Keep the last source position retryable.
        partial = true;
      }
      // A deletion or a newer revision can supersede both seeds and incoming
      // posts while we wait. Only serve the versions accepted by the store.
      const committed = ids.size ? await this.store.read([...ids]) : [];
      candidates = committed.filter(eligible);
    }
    if (!candidates.length && !cursor) {
      return null;
    }
    // New arrivals replenish a continuation without recycling its previously consumed IDs.
    const ranked = candidates
      .map((post) => ({
        post,
        score:
          mode === "latest"
            ? Date.parse(post.createdAt)
            : discoveryRelevance(post, topics, locale, mode),
      }))
      .toSorted((a, b) => b.score - a.score);
    // A busy head can freeze even as new posts clear the engagement gate.
    // Give up to three distinct rising authors a chance when their momentum
    // is competitive with the last ordinary slot. Keep the highest ranks intact.
    if (!cursor && mode === "trending" && ranked.length > 20) {
      const cutoff = (ranked[19]?.score ?? Infinity) * 0.5;
      const head = ranked.slice(0, 17);
      const authors = new Set(head.map(({ post }) => post.author.id));
      const rising = ranked
        .slice(17)
        .filter(
          ({ post, score }) =>
            score > 0 &&
            score >= cutoff &&
            Date.parse(post.createdAt) >= now - 60 * 60_000 &&
            (post.upstreamCounts.likes ?? 0) +
              (post.upstreamCounts.reposts ?? 0) >=
              2
        )
        .toSorted(
          (a, b) => Date.parse(b.post.createdAt) - Date.parse(a.post.createdAt)
        );
      for (const entry of rising) {
        if (authors.has(entry.post.author.id)) {
          continue;
        }
        authors.add(entry.post.author.id);
        head.push(entry);
        if (head.length === 20) {
          break;
        }
      }
      const selected = new Set(head);
      ranked.sort((a, b) => Number(selected.has(b)) - Number(selected.has(a)));
    }
    if (!cursor && mode === "personalized" && ranked.length > 20) {
      const recent = ranked
        .filter(({ post }) => Date.parse(post.createdAt) >= now - 30 * 60_000)
        .toSorted(
          (a, b) => Date.parse(b.post.createdAt) - Date.parse(a.post.createdAt)
        );
      const reserved = new Set<string>();
      const authors = new Set<string>();
      for (const { post } of recent) {
        if (authors.has(post.author.id)) {
          continue;
        }
        authors.add(post.author.id);
        reserved.add(post.id);
        if (reserved.size === 5) {
          break;
        }
      }
      ranked.sort(
        (a, b) =>
          Number(reserved.has(b.post.id)) - Number(reserved.has(a.post.id))
      );
    }
    // Earlier pages are part of the same session. Charge recent authors a
    // soft cost, retaining every candidate when a niche has few contributors.
    if (cursor && mode !== "latest") {
      const recent = new Map<string, number>();
      for (const id of seen.slice(-40)) {
        const did = id.split("/", 3).at(2);
        if (did) {
          recent.set(did, (recent.get(did) ?? 0) + 1);
        }
      }
      for (const entry of ranked) {
        entry.score /= 1 + (recent.get(entry.post.author.id) ?? 0);
      }
      ranked.sort((a, b) => b.score - a.score);
    }
    // Only a signed ranked head asks for a wider local shortlist. Scope,
    // refill limits and cursor history stay identical for the next read.
    const pageSize = expanded && !cursor && mode !== "latest" ? 40 : 20;
    const selected: ExternalPost[] = [];
    const authors = new Map<string, number>();
    while (ranked.length && selected.length < pageSize) {
      const index =
        mode === "latest"
          ? 0
          : ranked.findIndex(
              ({ post }) => (authors.get(post.author.id) ?? 0) < 2
            );
      const [item] = ranked.splice(Math.max(0, index), 1);
      if (!item) {
        break;
      }
      selected.push(item.post);
      authors.set(
        item.post.author.id,
        (authors.get(item.post.author.id) ?? 0) + 1
      );
    }
    let next: string | null = null;
    // Scoped and public stores together can exceed one cursor's history.
    // End a full session before dropping IDs would replay the first page.
    if (
      seen.length + selected.length < historySize &&
      (ranked.length ||
        selected.length >= 20 ||
        (this.readSource && (!sourceStarted || sourceCursor)))
    ) {
      next = crypto.randomUUID();
      const saved = await this.continuations.set(
        `inventory:${next}`,
        JSON.stringify({
          scope,
          seen: [...seen, ...selected.map((post) => post.id)],
          sourceChain,
          sourceCursor,
          sourceStarted,
        }),
        900_000
      );
      if (!saved) {
        next = null;
      }
    }
    return { cursor: next, items: selected, partial };
  }
}
