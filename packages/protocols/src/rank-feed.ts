// Diversity-enforced ranking for the For-You feed. Candidates arrive with
// scores from scoreCandidate; this orders them deterministically (score desc,
// id asc tiebreak) and then enforces author diversity while filling the page:
// at most a couple of consecutive slots per author, and a hard cap on the
// share of the page any single author may occupy.

export type NativeMomentum = readonly [
  hours: number,
  votes: number,
  saves: number,
  comments: number,
  responses: number,
  relevance: number,
  seen: number,
  demotion: number,
];

// Same formula as crates/ranking/src/lib.rs. No views or frozen aggregate score.
export function nativeMomentumScore([
  age,
  votes,
  saves,
  comments,
  responses,
  relevance,
  seen,
  demotion,
]: NativeMomentum) {
  const endorsements = votes + 2.5 * saves;
  const activity =
    endorsements + Math.min(comments + 1.5 * responses, 2 + endorsements);
  const confidence = activity / (activity + 3);
  const pace = (activity * confidence) / (1 + age / 6) ** 1.2;
  return Math.log1p(pace) * (1 + relevance) * (1 - seen) - demotion;
}

export interface ScoredCandidate<T> {
  momentum?: NativeMomentum;
  post: T;
  features?: readonly number[];
  native?: readonly [number, number, number, number, number];
  sourceMask?: number;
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

// Mirror crates/ranking. Charge the winning pool only once for overlapping rows.
function mixSources<T>(rows: ScoredCandidate<T>[]) {
  if (!rows.some((row) => row.sourceMask)) {
    return rows;
  }
  const pools = sourceWeights().map((weight, index) => ({
    weight,
    deficit: 0,
    cursor: 0,
    rows: rows.filter(
      (row) => Math.floor((row.sourceMask ?? 0) / 2 ** index) % 2 === 1
    ),
  }));
  const used = new Set<ScoredCandidate<T>>();
  for (;;) {
    let best: (typeof pools)[number] | undefined;
    let total = 0;
    for (const pool of pools) {
      let row = pool.rows[pool.cursor];
      while (row && used.has(row)) {
        pool.cursor += 1;
        row = pool.rows[pool.cursor];
      }
      if (!pool.weight || pool.cursor === pool.rows.length) {
        continue;
      }
      pool.deficit += pool.weight;
      total += pool.weight;
      if (!best || pool.deficit > best.deficit) {
        best = pool;
      }
    }
    if (!best) {
      break;
    }
    best.deficit -= total;
    const selected = best.rows[best.cursor];
    if (selected) {
      used.add(selected);
    }
    best.cursor += 1;
  }
  return [...used, ...rows.filter((row) => !used.has(row))];
}

export function rankSnapshot<T extends RankablePost>(
  candidates: ScoredCandidate<T>[],
  config: FeedDiversityConfig
) {
  return fillSnapshot(mixSources(ordered(candidates)), config);
}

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

// Only equality groups and optional numeric signals leave the caller. Keep raw identities and text local.
export function encodeRankTask<T extends RankablePost>(
  candidates: ScoredCandidate<T>[],
  config: FeedDiversityConfig
) {
  const author = labels();
  const topic = labels();
  const media = labels();
  const hasNative = candidates.some((item) => item.native !== undefined);
  const unique =
    new Set(candidates.map((item) => item.post.id)).size === candidates.length;
  const hasMomentum =
    unique &&
    candidates.length > 0 &&
    candidates.every(
      (item) =>
        item.momentum !== undefined &&
        !item.native &&
        !item.features &&
        item.sourceMask === undefined
    );
  const canScore =
    (!hasNative || candidates.every((item) => item.native !== undefined)) &&
    candidates.every((item) => item.features?.length === 11) &&
    unique;
  const sorted =
    canScore || hasMomentum
      ? candidates.toSorted((a, b) =>
          a.post.id < b.post.id ? -1 : Number(a.post.id > b.post.id)
        )
      : ordered(candidates);
  const features = canScore ? sorted.map((item) => item.features) : undefined;
  const native =
    canScore && hasNative ? sorted.map((item) => item.native) : undefined;
  const rows = sorted.map(({ post }) => [
    author(post.authorId),
    post.semanticTags?.slice(0, 2).map(topic) ?? [],
    post.mediaKeys?.map(media) ?? [],
  ]);
  const sources = sorted.some((item) => item.sourceMask !== undefined)
    ? sorted.map((item) => item.sourceMask ?? 0)
    : undefined;
  const weights = sources ? sourceWeights() : undefined;
  return {
    sorted,
    payload: JSON.stringify({
      config,
      rows,
      features,
      sources,
      weights,
      native,
      momentum: hasMomentum ? sorted.map((item) => item.momentum) : undefined,
    }),
  };
}

function sourceWeights() {
  const configured = process.env.ASM_FEED_WEIGHTS;
  const values =
    typeof configured === "string"
      ? configured.split(",").map(Number)
      : undefined;
  if (
    values?.length === 7 &&
    values.some((n) => n > 0) &&
    values.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
  ) {
    return values;
  }
  return [30, 20, 15, 10, 10, 10, 5];
}
