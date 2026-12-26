import { z } from "zod";

// Diversity-enforced ranking for the For-You feed. Candidates arrive with
// scores from scoreCandidate; this orders them deterministically (score desc,
// id asc tiebreak) and then enforces author diversity while filling the page:
// at most a couple of consecutive slots per author, and a hard cap on the
// share of the page any single author may occupy.

export interface ScoredCandidate<T> {
  post: T;
  score: number;
}

export interface FeedDiversityConfig {
  // No more than this many posts by the same author back to back.
  maxConsecutivePerAuthor?: number;
  // No single author may fill more than this fraction of the page.
  maxSingleAuthorShare?: number;
  maxSingleTopicShare?: number;
  pageSize: number;
}

const DEFAULT_MAX_CONSECUTIVE_PER_AUTHOR = 2;
const DEFAULT_MAX_SINGLE_AUTHOR_SHARE = 0.3;

// Deterministic ordering: score descending, then id ascending so equal-score
// candidates always rank identically across requests and processes.
function compareCandidates<T extends { id: string }>(
  a: ScoredCandidate<T>,
  b: ScoredCandidate<T>
): number {
  if (b.score !== a.score) {
    return b.score - a.score;
  }
  if (a.post.id === b.post.id) {
    return 0;
  }
  return a.post.id < b.post.id ? -1 : 1;
}

// Greedy diversity fill: walk candidates in score order, skipping ones that
// would violate either constraint, and keep them for later passes where the
// sliding constraints may have relaxed. Guarantees min(pageSize,
// candidates.length) results: if strict diversity cannot fill the page, a
// final pass appends the leftovers in score order.
export interface RankablePost {
  authorId: string;
  id: string;
  semanticTags?: readonly string[];
  mediaKeys?: readonly string[];
}

function ordered<T extends RankablePost>(candidates: ScoredCandidate<T>[]) {
  const seen = new Set<string>();
  return candidates.toSorted(compareCandidates).filter(({ post }) => {
    if (seen.has(post.id)) {
      return false;
    }
    seen.add(post.id);
    return true;
  });
}

export function rankFeed<T extends RankablePost>(
  candidates: ScoredCandidate<T>[],
  config: FeedDiversityConfig
): T[] {
  return fillPage(ordered(candidates), config);
}

function fillPage<T extends RankablePost>(
  sorted: ScoredCandidate<T>[],
  config: FeedDiversityConfig
): T[] {
  const { maxSingleAuthorShare = DEFAULT_MAX_SINGLE_AUTHOR_SHARE, pageSize } =
    config;
  const maxConsecutivePerAuthor =
    config.maxConsecutivePerAuthor ?? DEFAULT_MAX_CONSECUTIVE_PER_AUTHOR;

  const authorCap = Math.max(1, Math.floor(pageSize * maxSingleAuthorShare));

  const selected: T[] = [];
  const perAuthorCount = new Map<string, number>();
  const topicCounts = new Map<string, number>();
  const mediaKeys = new Set<string>();
  const topicCap = Math.max(
    2,
    Math.floor(pageSize * (config.maxSingleTopicShare ?? 0.6))
  );
  let consecutiveRun = 0;
  let lastAuthor: string | null = null;

  const canPlace = (post: T): boolean => {
    const { authorId } = post;
    if (post.mediaKeys?.some((key) => mediaKeys.has(key))) {
      return false;
    }
    if (
      post.semanticTags
        ?.slice(0, 2)
        .some((tag) => (topicCounts.get(tag) ?? 0) >= topicCap)
    ) {
      return false;
    }
    const placed = perAuthorCount.get(authorId) ?? 0;
    if (placed >= authorCap) {
      return false;
    }
    if (authorId === lastAuthor && consecutiveRun >= maxConsecutivePerAuthor) {
      return false;
    }
    return true;
  };

  const place = (post: T): void => {
    selected.push(post);
    for (const key of post.mediaKeys ?? []) {
      mediaKeys.add(key);
    }
    for (const tag of post.semanticTags?.slice(0, 2) ?? []) {
      topicCounts.set(tag, (topicCounts.get(tag) ?? 0) + 1);
    }
    perAuthorCount.set(
      post.authorId,
      (perAuthorCount.get(post.authorId) ?? 0) + 1
    );
    consecutiveRun = post.authorId === lastAuthor ? consecutiveRun + 1 : 1;
    lastAuthor = post.authorId;
  };

  let deferred = sorted;
  // Main passes: keep re-scanning deferred candidates until no progress, so
  // blocked candidates get another chance once other authors filled slots.
  let progress = true;
  while (selected.length < pageSize && progress) {
    progress = false;
    const stillDeferred: ScoredCandidate<T>[] = [];
    for (const candidate of deferred) {
      if (selected.length >= pageSize) {
        stillDeferred.push(candidate);
        continue;
      }
      if (canPlace(candidate.post)) {
        place(candidate.post);
        progress = true;
      } else {
        stillDeferred.push(candidate);
      }
    }
    deferred = stillDeferred;
  }

  const hasDuplicateMedia = (post: T) =>
    post.mediaKeys?.some((key) => mediaKeys.has(key)) ?? false;
  const pickLeftover = (
    leftovers: ScoredCandidate<T>[],
    previousAuthor: string | null
  ): number => {
    let fallbackUnique = -1;
    let fallbackAuthor = -1;
    for (let index = 0; index < leftovers.length; index += 1) {
      const candidate = leftovers[index];
      if (!candidate) {
        continue;
      }
      const uniqueMedia = !hasDuplicateMedia(candidate.post);
      const differentAuthor = candidate.post.authorId !== previousAuthor;
      if (uniqueMedia && differentAuthor) {
        return index;
      }
      if (uniqueMedia && fallbackUnique < 0) {
        fallbackUnique = index;
      }
      if (differentAuthor && fallbackAuthor < 0) {
        fallbackAuthor = index;
      }
    }
    if (fallbackUnique >= 0) {
      return fallbackUnique;
    }
    return Math.max(fallbackAuthor, 0);
  };
  // Completeness fallback: a page must never come back short just because the
  // pool is dominated by one author or duplicate media, but unique media and
  // alternating authors still win over repeats whenever alternatives exist.
  const leftovers = [...deferred];
  while (selected.length < pageSize && leftovers.length > 0) {
    const chosen = pickLeftover(leftovers, lastAuthor);
    const [next] = leftovers.splice(chosen, 1);
    if (!next) {
      break;
    }
    selected.push(next.post);
    for (const key of next.post.mediaKeys ?? []) {
      mediaKeys.add(key);
    }
    lastAuthor = next.post.authorId;
  }

  return selected;
}

// Keep the score order across pages and do the expensive sort only once.
function fillSnapshot<T extends RankablePost>(
  sorted: ScoredCandidate<T>[],
  config: FeedDiversityConfig
) {
  let remaining = sorted;
  const ranked: T[] = [];
  while (remaining.length) {
    const page = fillPage(remaining, config);
    if (!page.length) {
      break;
    }
    ranked.push(...page);
    const chosen = new Set(page.map((post) => post.id));
    remaining = remaining.filter(({ post }) => !chosen.has(post.id));
  }
  return ranked;
}

export function rankSnapshot<T extends RankablePost>(
  candidates: ScoredCandidate<T>[],
  config: FeedDiversityConfig
) {
  return fillSnapshot(ordered(candidates), config);
}

const label = z.number().int().nonnegative().max(65_535);
export const rankTaskSchema = z.object({
  config: z.object({
    pageSize: z.number().int().min(1).max(1200),
    maxConsecutivePerAuthor: z.number().int().min(1).max(1200).optional(),
    maxSingleAuthorShare: z.number().min(0).max(1).optional(),
    maxSingleTopicShare: z.number().min(0).max(1).optional(),
  }),
  rows: z
    .array(z.tuple([label, z.array(label).max(2), z.array(label).max(32)]))
    .min(1)
    .max(1200),
});

const labels = () => {
  const values = new Map<string, number>();
  return (value: string) => {
    const existing = values.get(value);
    if (existing !== undefined) {
      return existing;
    }
    const index = values.size;
    values.set(value, index);
    return index;
  };
};

// Workers see only order and per-request equality groups. No identifiers, scores or content leave the caller.
export function encodeRankTask<T extends RankablePost>(
  candidates: ScoredCandidate<T>[],
  config: FeedDiversityConfig
) {
  const author = labels();
  const topic = labels();
  const media = labels();
  const sorted = ordered(candidates);
  const rows = sorted.map(({ post }) => [
    author(post.authorId),
    post.semanticTags?.slice(0, 2).map(topic) ?? [],
    post.mediaKeys?.map(media) ?? [],
  ]);
  return { sorted, payload: JSON.stringify({ config, rows }) };
}

export function runRankTask(input: unknown) {
  const { rows, config } = rankTaskSchema.parse(input);
  const orderedRows = rows.map(([author, tags, media], index) => ({
    post: {
      id: String(index),
      authorId: String(author),
      semanticTags: tags.map(String),
      mediaKeys: media.map(String),
    },
    score: -index,
  }));
  return fillSnapshot(orderedRows, config).map((post) => Number(post.id));
}

export const rankingKeys = {
  ready: "asm:{ranking:v1}:ready",
  waiting: "asm:{ranking:v1}:waiting",
  prefix: "asm:{ranking:v1}:task:",
};
