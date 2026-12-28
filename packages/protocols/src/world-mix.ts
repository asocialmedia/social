// oxlint-disable no-bitwise -- SimHash, keyword hashing, and popcount are bitwise math.
// World "All" mixer — exact TypeScript mirror of crates/ranking/src/world.rs.
// Provides per-outlet cadence normalization, breaking-news SimHash clustering
// with corroboration boost, volume-normalized outlet fairness, category rhythm,
// topic/keyword saturation, visual-vs-text pacing, and cross-refresh rotation.

import type { FeedDiversityConfig, RankablePost } from "./rank-feed";

const OUTLET_WINDOW = 18;
const CATEGORY_WINDOW = 12;
const TOPIC_WINDOW = 18;
const SIMHASH_WINDOW = 40;
const MEDIA_WINDOW = 18;
const SIMHASH_MAX_DISTANCE = 10;
const EXPLORATION_SLOTS = 36;
const ROTATION_SLOTS = 24;
const ACTIVE_SCAN_LIMIT = 256;

const STOPWORDS = new Set([
  "about",
  "after",
  "against",
  "also",
  "amid",
  "among",
  "before",
  "being",
  "between",
  "could",
  "first",
  "from",
  "have",
  "into",
  "just",
  "like",
  "more",
  "most",
  "news",
  "over",
  "says",
  "should",
  "some",
  "than",
  "that",
  "their",
  "them",
  "there",
  "these",
  "they",
  "this",
  "those",
  "through",
  "under",
  "very",
  "what",
  "when",
  "where",
  "which",
  "while",
  "with",
  "world",
  "would",
  "year",
  "years",
]);

export interface WorldMixCandidate<T extends RankablePost = RankablePost> {
  ageHours: number;
  baseScore: number;
  category: string;
  engagement: number;
  hasImage: boolean;
  hasSummary: boolean;
  post: T;
  simhash: readonly [number, number];
}

export interface WorldRotationState {
  recentCategories?: Readonly<Record<string, number>>;
  recentOutlets?: Readonly<Record<string, number>>;
}

// 32-bit FNV-1a hash split into two independent seeds for an exact [hi, lo]
// 64-bit SimHash that serializes safely through JSON without IEEE-754 loss.
function fnv32(text: string, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.codePointAt(i) ?? 0;
    hash = Math.imul(hash, 16_777_619) >>> 0;
  }
  return hash >>> 0;
}

export function headlineSimhash(title: string): readonly [number, number] {
  const tokens = title
    .toLowerCase()
    .match(/[\p{L}\p{N}]{2,}/gu)
    ?.slice(0, 32);
  if (!tokens || tokens.length < 4) {
    return [0, 0];
  }
  const hiAcc = new Int32Array(32);
  const loAcc = new Int32Array(32);
  for (const token of new Set(tokens)) {
    const hi = fnv32(token, 2_166_136_261);
    const lo = fnv32(token, 2_654_435_761);
    for (let bit = 0; bit < 32; bit += 1) {
      hiAcc[bit] = (hiAcc[bit] ?? 0) + ((hi >>> bit) & 1 ? 1 : -1);
      loAcc[bit] = (loAcc[bit] ?? 0) + ((lo >>> bit) & 1 ? 1 : -1);
    }
  }
  let outHi = 0;
  let outLo = 0;
  for (let bit = 0; bit < 32; bit += 1) {
    if ((hiAcc[bit] ?? 0) > 0) {
      outHi = (outHi | (1 << bit)) >>> 0;
    }
    if ((loAcc[bit] ?? 0) > 0) {
      outLo = (outLo | (1 << bit)) >>> 0;
    }
  }
  return [outHi, outLo];
}

// Extracts deterministic stopword-filtered keyword keys so untagged feeds
// (e.g. Aeon, NPR, BBC Sport) still participate in topic saturation checks.
export function keywordTopicKeys(title: string, maxKeys = 2): string[] {
  const words = title.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const word of words) {
    if (STOPWORDS.has(word) || seen.has(word)) {
      continue;
    }
    seen.add(word);
    keys.push(`kw:${fnv32(word, 2_166_136_261).toString(36)}`);
    if (keys.length >= maxKeys) {
      break;
    }
  }
  return keys;
}

function popcount32(value: number): number {
  let n = value >>> 0;
  n -= (n >>> 1) & 0x55_55_55_55;
  n = (n & 0x33_33_33_33) + ((n >>> 2) & 0x33_33_33_33);
  return (((n + (n >>> 4)) & 0x0f_0f_0f_0f) * 0x01_01_01_01) >>> 24;
}

function hamming(aHi: number, aLo: number, bHi: number, bLo: number): number {
  return popcount32((aHi ^ bHi) >>> 0) + popcount32((aLo ^ bLo) >>> 0);
}

function freshness(relativeAge: number): number {
  return 0.55 / (1 + relativeAge / 10) ** 0.85 + 0.45 / (1 + relativeAge / 42);
}

function completeness(
  hasImage: boolean,
  hasSummary: boolean,
  engagement: number
): number {
  const img = hasImage ? 0.18 : 0;
  const sum = hasSummary ? 0.1 : 0;
  const eng = engagement > 0 ? 0.22 * (1 - Math.exp(-engagement / 3)) : 0;
  return img + sum + eng;
}

function outletBalance(count: number): number {
  return 1 / (1 + Math.log1p(count / 25));
}

function medianCadence(ages: number[]): number {
  if (ages.length < 2) {
    return 1;
  }
  const sorted = ages.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? ((sorted[mid - 1] ?? 18) + (sorted[mid] ?? 18)) / 2
      : (sorted[mid] ?? 18);
  const clampedMedian = Math.max(4, Math.min(96, median));
  return Math.max(0.45, Math.min(3, clampedMedian / 18));
}

function intrinsicScore(
  candidate: WorldMixCandidate,
  outletCount: number,
  cadence: number
): number {
  const prior = Math.max(-5, Math.min(20, candidate.baseScore));
  const fresh = freshness(candidate.ageHours / cadence);
  const quality = completeness(
    candidate.hasImage,
    candidate.hasSummary,
    candidate.engagement
  );
  return prior * 0.65 + (fresh * 1.6 + quality) * outletBalance(outletCount);
}

function visualPacingPenalty(
  recentVisual: boolean[],
  isVisual: boolean
): number {
  const len = recentVisual.length;
  if (len < 2) {
    return 0;
  }
  if (
    recentVisual[len - 1] !== isVisual ||
    recentVisual[len - 2] !== isVisual
  ) {
    return 0;
  }
  const last3 = len >= 3 && recentVisual[len - 3] === isVisual;
  if (isVisual) {
    return last3 ? 0.85 : 0.35;
  }
  return last3 ? 1 : 0.45;
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function unbump(map: Map<string, number>, key: string): void {
  const next = (map.get(key) ?? 0) - 1;
  if (next <= 0) {
    map.delete(key);
  } else {
    map.set(key, next);
  }
}

function gapOutletPenalty(gap: number): number {
  if (gap === 1) {
    return 10;
  }
  if (gap === 2) {
    return 4.5;
  }
  if (gap <= 5) {
    return 1.8;
  }
  if (gap <= 9) {
    return 0.6;
  }
  return 0;
}

function gapCategoryPenalty(gap: number): number {
  if (gap === 1) {
    return 2.8;
  }
  if (gap === 2) {
    return 1.15;
  }
  if (gap <= 4) {
    return 0.4;
  }
  return 0;
}

function sortByPostId<T extends RankablePost>(
  candidates: WorldMixCandidate<T>[]
): WorldMixCandidate<T>[] {
  return candidates.toSorted((a, b) =>
    a.post.id < b.post.id ? -1 : Number(a.post.id > b.post.id)
  );
}

// Identifies near-duplicate breaking stories across distinct outlets so the UI
// can show "Also covered by ..." pills on each cluster lead.
export function findWorldClusters<T extends RankablePost>(
  candidates: WorldMixCandidate<T>[]
): Map<string, string[]> {
  // Sort by post ID so cluster leads match mixWorldSnapshot and encodeWorldMixTask.
  const ordered = sortByPostId(candidates);
  const outletAges = new Map<string, number[]>();
  for (const entry of ordered) {
    const bucket = outletAges.get(entry.post.authorId) ?? [];
    bucket.push(entry.ageHours);
    outletAges.set(entry.post.authorId, bucket);
  }
  const outletCadence = new Map<string, number>();
  for (const [outlet, ages] of outletAges) {
    outletCadence.set(outlet, medianCadence(ages));
  }
  const intrinsic = ordered.map((entry) =>
    intrinsicScore(
      entry,
      outletAges.get(entry.post.authorId)?.length ?? 1,
      outletCadence.get(entry.post.authorId) ?? 1
    )
  );
  const byBase = Array.from({ length: ordered.length }, (_, i) => i).toSorted(
    (a, b) => (intrinsic[b] ?? 0) - (intrinsic[a] ?? 0) || a - b
  );
  const leaders: {
    hi: number;
    leadId: string;
    lo: number;
    outlets: Set<string>;
  }[] = [];
  for (const i of byBase) {
    const entry = ordered[i];
    if (!entry) {
      continue;
    }
    const [hi, lo] = entry.simhash;
    if (hi === 0 && lo === 0) {
      continue;
    }
    const outlet = entry.post.authorId;
    const match = leaders.find(
      (leader) => hamming(hi, lo, leader.hi, leader.lo) <= SIMHASH_MAX_DISTANCE
    );
    if (match) {
      match.outlets.add(outlet);
    } else {
      leaders.push({
        hi,
        leadId: entry.post.id,
        lo,
        outlets: new Set([outlet]),
      });
    }
  }
  const result = new Map<string, string[]>();
  for (const leader of leaders) {
    if (leader.outlets.size > 1) {
      const leadOutlet = ordered.find((c) => c.post.id === leader.leadId)?.post
        .authorId;
      result.set(
        leader.leadId,
        [...leader.outlets].filter((outlet) => outlet !== leadOutlet)
      );
    }
  }
  return result;
}

export function mixWorldOrder<T extends RankablePost>(
  candidates: WorldMixCandidate<T>[],
  rotation?: WorldRotationState
): number[] {
  const size = candidates.length;
  if (size <= 1) {
    return candidates.map((_, i) => i);
  }

  const outletAges = new Map<string, number[]>();
  for (const entry of candidates) {
    const bucket = outletAges.get(entry.post.authorId) ?? [];
    bucket.push(entry.ageHours);
    outletAges.set(entry.post.authorId, bucket);
  }
  const outletCadence = new Map<string, number>();
  for (const [outlet, ages] of outletAges) {
    outletCadence.set(outlet, medianCadence(ages));
  }

  const intrinsic = candidates.map((entry) =>
    intrinsicScore(
      entry,
      outletAges.get(entry.post.authorId)?.length ?? 1,
      outletCadence.get(entry.post.authorId) ?? 1
    )
  );

  // Greedy leader clustering over non-zero SimHashes across distinct outlets.
  const byBase = Array.from({ length: size }, (_, i) => i).toSorted(
    (a, b) => (intrinsic[b] ?? 0) - (intrinsic[a] ?? 0) || a - b
  );
  const leaders: {
    hi: number;
    lead: number;
    lo: number;
    outlets: Set<string>;
  }[] = [];
  const collapsed = Array.from<boolean>({ length: size }).fill(false);
  for (const i of byBase) {
    const entry = candidates[i];
    if (!entry) {
      continue;
    }
    const [hi, lo] = entry.simhash;
    if (hi === 0 && lo === 0) {
      continue;
    }
    const outlet = entry.post.authorId;
    const match = leaders.find(
      (leader) => hamming(hi, lo, leader.hi, leader.lo) <= SIMHASH_MAX_DISTANCE
    );
    if (match) {
      if (!match.outlets.has(outlet)) {
        match.outlets.add(outlet);
        collapsed[i] = true;
      }
    } else {
      leaders.push({ hi, lead: i, lo, outlets: new Set([outlet]) });
    }
  }
  for (const leader of leaders) {
    const extra = Math.max(0, leader.outlets.size - 1);
    if (extra > 0) {
      intrinsic[leader.lead] =
        (intrinsic[leader.lead] ?? 0) + 0.35 * Math.log1p(extra);
    }
  }

  const remaining = Array.from({ length: size }, (_, i) => i).toSorted(
    (a, b) => {
      const sa = (intrinsic[a] ?? 0) - (collapsed[a] ? 10 : 0);
      const sb = (intrinsic[b] ?? 0) - (collapsed[b] ? 10 : 0);
      return sb - sa || a - b;
    }
  );

  const order: number[] = [];
  const outletLast = new Map<string, number>();
  const outletSeen = new Set<string>();
  const categoryLast = new Map<string, number>();
  const recentOutlets: string[] = [];
  const recentCategories: string[] = [];
  const recentTopics: (readonly string[])[] = [];
  const recentMedia: (readonly string[])[] = [];
  const recentHashes: (readonly [number, number])[] = [];
  const recentVisual: boolean[] = [];
  const outletWin = new Map<string, number>();
  const categoryWin = new Map<string, number>();
  const topicWin = new Map<string, number>();
  const mediaWin = new Map<string, number>();

  while (remaining.length > 0) {
    const pos = order.length;
    const scanLen = Math.min(remaining.length, ACTIVE_SCAN_LIMIT);
    let bestSlot = 0;
    let bestScore = Number.NEGATIVE_INFINITY;
    let bestIndex = Number.POSITIVE_INFINITY;

    for (let slot = 0; slot < scanLen; slot += 1) {
      const i = remaining[slot];
      const entry = i === undefined ? undefined : candidates[i];
      if (i === undefined || !entry) {
        continue;
      }
      const outlet = entry.post.authorId;
      const tags = entry.post.semanticTags?.slice(0, 2) ?? [];
      const media = entry.post.mediaKeys ?? [];
      const [hi, lo] = entry.simhash;

      let penalty = collapsed[i] ? 10 : 0;
      const prevOutlet = outletLast.get(outlet);
      if (prevOutlet !== undefined) {
        penalty += gapOutletPenalty(pos - prevOutlet);
      }
      penalty += 1.4 * (outletWin.get(outlet) ?? 0);

      const prevCategory = categoryLast.get(entry.category);
      if (prevCategory !== undefined) {
        penalty += gapCategoryPenalty(pos - prevCategory);
      }
      penalty += 0.75 * (categoryWin.get(entry.category) ?? 0);

      let maxTopic = 0;
      for (const tag of tags) {
        maxTopic = Math.max(maxTopic, topicWin.get(tag) ?? 0);
      }
      penalty += 0.65 * maxTopic;

      if (media.some((key) => mediaWin.has(key))) {
        penalty += 6;
      }

      if (!collapsed[i] && (hi !== 0 || lo !== 0)) {
        const start = Math.max(0, recentHashes.length - SIMHASH_WINDOW);
        for (let h = recentHashes.length - 1; h >= start; h -= 1) {
          const prevHash = recentHashes[h];
          if (
            prevHash &&
            hamming(hi, lo, prevHash[0], prevHash[1]) <= SIMHASH_MAX_DISTANCE
          ) {
            penalty += 8;
            break;
          }
        }
      }

      penalty += visualPacingPenalty(recentVisual, entry.hasImage);

      if (pos < ROTATION_SLOTS && rotation) {
        const prevO = Math.min(4, rotation.recentOutlets?.[outlet] ?? 0);
        const prevC = Math.min(
          4,
          rotation.recentCategories?.[entry.category] ?? 0
        );
        penalty += 0.45 * prevO + 0.3 * prevC;
      }

      const bonus =
        pos < EXPLORATION_SLOTS && !outletSeen.has(outlet) ? 0.65 : 0;
      const score = (intrinsic[i] ?? 0) + bonus - penalty;
      if (score > bestScore || (score === bestScore && i < bestIndex)) {
        bestScore = score;
        bestSlot = slot;
        bestIndex = i;
      }
    }

    const [chosen] = remaining.splice(bestSlot, 1);
    const entry = chosen === undefined ? undefined : candidates[chosen];
    if (chosen === undefined || !entry) {
      break;
    }
    const outlet = entry.post.authorId;
    const tags = entry.post.semanticTags?.slice(0, 2) ?? [];
    const media = entry.post.mediaKeys ?? [];

    outletLast.set(outlet, pos);
    outletSeen.add(outlet);
    categoryLast.set(entry.category, pos);
    recentVisual.push(entry.hasImage);

    recentOutlets.push(outlet);
    bump(outletWin, outlet);
    if (recentOutlets.length > OUTLET_WINDOW) {
      const evicted = recentOutlets[recentOutlets.length - OUTLET_WINDOW - 1];
      if (evicted !== undefined) {
        unbump(outletWin, evicted);
      }
    }

    recentCategories.push(entry.category);
    bump(categoryWin, entry.category);
    if (recentCategories.length > CATEGORY_WINDOW) {
      const evicted =
        recentCategories[recentCategories.length - CATEGORY_WINDOW - 1];
      if (evicted !== undefined) {
        unbump(categoryWin, evicted);
      }
    }

    recentTopics.push(tags);
    for (const tag of tags) {
      bump(topicWin, tag);
    }
    if (recentTopics.length > TOPIC_WINDOW) {
      const evicted = recentTopics[recentTopics.length - TOPIC_WINDOW - 1];
      for (const tag of evicted ?? []) {
        unbump(topicWin, tag);
      }
    }

    recentMedia.push(media);
    for (const key of media) {
      bump(mediaWin, key);
    }
    if (recentMedia.length > MEDIA_WINDOW) {
      const evicted = recentMedia[recentMedia.length - MEDIA_WINDOW - 1];
      for (const key of evicted ?? []) {
        unbump(mediaWin, key);
      }
    }

    if (entry.simhash[0] !== 0 || entry.simhash[1] !== 0) {
      recentHashes.push(entry.simhash);
    }

    order.push(chosen);
  }

  return order;
}

export function mixWorldSnapshot<T extends RankablePost>(
  candidates: WorldMixCandidate<T>[],
  rotation?: WorldRotationState
): T[] {
  // Match encodeWorldMixTask's post ID sort so remote and local tie-breaks agree.
  const sorted = sortByPostId(candidates);
  return mixWorldOrder(sorted, rotation).flatMap((index) => {
    const item = sorted[index]?.post;
    return item ? [item] : [];
  });
}

const denseLabels = () => {
  const map = new Map<string, number>();
  return {
    get: (key: string) => map.get(key),
    id: (key: string) => {
      const existing = map.get(key);
      if (existing !== undefined) {
        return existing;
      }
      const next = map.size;
      map.set(key, next);
      return next;
    },
  };
};

// Encodes a privacy-safe World mixer task for crates/ranking/src/world.rs.
// Only dense equality group IDs, numeric signals, and 64-bit SimHashes leave
// the web process — never raw titles, URLs, or viewer identities.
export function encodeWorldMixTask<T extends RankablePost>(
  candidates: WorldMixCandidate<T>[],
  config: FeedDiversityConfig,
  rotation?: WorldRotationState
) {
  const outlet = denseLabels();
  const topic = denseLabels();
  const media = denseLabels();
  const category = denseLabels();
  const sorted = sortByPostId(candidates);
  const rows = sorted.map(({ post }) => [
    outlet.id(post.authorId),
    post.semanticTags?.slice(0, 2).map(topic.id) ?? [],
    post.mediaKeys?.slice(0, 32).map(media.id) ?? [],
  ]);
  const signals = sorted.map((entry) => [
    Math.min(
      2232,
      Math.max(0, Number.isFinite(entry.ageHours) ? entry.ageHours : 0)
    ),
    Math.max(
      -100,
      Math.min(100, Number.isFinite(entry.baseScore) ? entry.baseScore : 0)
    ),
    category.id(entry.category),
    entry.hasImage,
    entry.hasSummary,
    entry.simhash[0] >>> 0,
    entry.simhash[1] >>> 0,
    Math.max(
      0,
      Math.min(1000, Number.isFinite(entry.engagement) ? entry.engagement : 0)
    ),
  ]);
  const recentOutlets: [number, number][] = [];
  if (rotation?.recentOutlets) {
    for (const [key, count] of Object.entries(rotation.recentOutlets)) {
      const id = outlet.get(key);
      if (id !== undefined && count > 0) {
        recentOutlets.push([id, Math.min(1000, Math.floor(count))]);
      }
      if (recentOutlets.length >= 128) {
        break;
      }
    }
  }
  const recentCategories: [number, number][] = [];
  if (rotation?.recentCategories) {
    for (const [key, count] of Object.entries(rotation.recentCategories)) {
      const id = category.get(key);
      if (id !== undefined && count > 0) {
        recentCategories.push([id, Math.min(1000, Math.floor(count))]);
      }
      if (recentCategories.length >= 128) {
        break;
      }
    }
  }
  return {
    payload: JSON.stringify({
      config,
      rows,
      world: {
        signals,
        ...(recentOutlets.length ? { recent_outlets: recentOutlets } : {}),
        ...(recentCategories.length
          ? { recent_categories: recentCategories }
          : {}),
      },
    }),
    sorted,
  };
}
