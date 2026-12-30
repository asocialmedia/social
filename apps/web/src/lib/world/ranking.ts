import {
  blueskyMediaIsExplicit,
  externalTrendingMomentum,
  feedHistoryStart,
  matchesAvoidedTopic,
  matchesNetworkInterests,
  normalizeInterest,
  rankSnapshot,
  MIN_BLUESKY_TRENDING_ENGAGEMENT,
  trendingStrength,
  scopedNetworkPreferences,
} from "@asm/protocols/discovery";
import type { WorldSort } from "@asm/ui/lib/world-filters";
import { uniqueArticles } from "@asm/ui/lib/world-stories";
import type { Outlet, WorldStory, WorldEntry } from "@asm/ui/lib/world-stories";

import { explorationMode } from "@/lib/protocols/exploration";
import {
  semanticMatches,
  semanticNeighbors,
} from "@/lib/protocols/semantic-retrieval";
import type { NetworkFeedContext } from "@/lib/recommendations/network-context";

import {
  groupDistinctArticles,
  coverageScores,
  supportedCoverage,
} from "./coverage";
import { isWorldPromotion } from "./promotion";
import { boundedStories } from "./stories";

function normalize(value: string) {
  return normalizeInterest(value)
    .replaceAll(/[-_]+/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();
}
function metadataLabels(tags: string[]) {
  const labels = new Set<string>();
  for (const tag of tags) {
    labels.add(normalize(tag));
    for (const part of tag.split(/\s+[&/]\s+|\s*>\s*|\s*[,;|]\s*/u)) {
      const label = normalize(part);
      labels.add(label);
      // Interpret editorial categories such as "Anime News" without
      // inferring a topic from the publisher or the whole article body.
      const subject = label.replace(
        / (?:news|reviews?|features?|interviews?)$/u,
        ""
      );
      if (subject.length >= 4 && subject !== label) {
        labels.add(subject);
      }
    }
  }
  return [...labels].filter(Boolean);
}

// Retain one index per immutable publisher edition. No viewer data lives in this cache.
const labelsByStory = new WeakMap<WorldStory, string[]>();
function labelsFor(item: WorldStory) {
  let labels = labelsByStory.get(item);
  if (!labels) {
    labels = metadataLabels(item.tags);
    labelsByStory.set(item, labels);
  }
  return labels;
}

function relevance(context: NetworkFeedContext | undefined, sort: WorldSort) {
  const topicScope = context?.topicScope;
  const weights = {
    ...context?.profile.tagWeights,
    ...context?.profile.sessionTagWeights,
  };
  const interests = context?.selected.interests.length
    ? context.selected.interests
    : Object.keys(weights)
        .filter(
          (tag) =>
            weights[tag] >= 0.15 &&
            weights[tag] > (context?.profile.negativeTagWeights?.[tag] ?? 0)
        )
        .toSorted((a, b) => weights[b] - weights[a])
        .slice(0, 32);
  const terms = new Map<string, string>();
  for (const interest of interests) {
    // Taxonomy descendants aid discovery but cannot substantiate a trend
    // for a different subject. Keep exact interests and their aliases.
    for (const alias of [
      ...(topicScope?.aliases?.[interest] ?? []),
      ...(sort === "Trending" ? [] : (topicScope?.interests[interest] ?? [])),
    ]) {
      terms.set(normalize(alias), interest);
    }
  }
  for (const interest of interests) {
    terms.set(normalize(interest), interest);
  }
  const phrases = new Map<string, { words: string[]; interest: string }[]>();
  for (const [term, interest] of terms) {
    if (term.length < 4) {
      continue;
    }
    const words = tokens(term);
    if (!words[0]) {
      continue;
    }
    const group = phrases.get(words[0]) ?? [];
    group.push({ words, interest });
    phrases.set(words[0], group);
  }
  const deliberate = new Set(
    (context && "persona" in context ? context.persona.avoidedTopics : []).map(
      normalize
    )
  );
  const negative = new Set(
    Object.entries(context?.profile.negativeTagWeights ?? {})
      .filter(
        ([tag, penalty]) =>
          penalty > (weights[tag] ?? 0) && !interests.includes(tag)
      )
      .map(([tag]) => normalize(tag))
  );
  return { terms, weights, phrases, negative, deliberate };
}

const tokens = (text: string) =>
  normalize(text).match(/[\p{L}\p{N}+#]+/gu) ?? [];
const headlines = new WeakMap<WorldStory, string[]>();

// A full phrase in an informative headline is weaker evidence than a publisher label.
// Avoid short aliases, substrings and generic prose in article bodies.
function headlineWords(item: WorldStory) {
  let words = headlines.get(item);
  if (!words) {
    const parsed = tokens(item.title);
    words = parsed.length >= 3 ? parsed : [];
    headlines.set(item, words);
  }
  return words;
}

function headlineMatches(
  item: WorldStory,
  phrases: ReturnType<typeof relevance>["phrases"]
) {
  const words = headlineWords(item);
  const matched = new Set<string>();
  for (const [index, word] of words.entries()) {
    const candidates = phrases.get(word);
    if (!candidates) {
      continue;
    }
    for (const phrase of candidates) {
      if (
        phrase.words.every((part, offset) => words[index + offset] === part)
      ) {
        matched.add(phrase.interest);
      }
    }
  }
  return [...matched];
}

const indexes = new WeakMap<
  WorldStory[],
  {
    labels: Map<string, WorldStory[]>;
    titles: Map<string, WorldStory[]>;
  }
>();

function indexStory(
  index: Map<string, WorldStory[]>,
  term: string,
  item: WorldStory
) {
  const group = index.get(term);
  if (group) {
    group.push(item);
  } else {
    index.set(term, [item]);
  }
}

function inventory(items: WorldStory[]) {
  const existing = indexes.get(items);
  if (existing) {
    return existing;
  }
  const labels = new Map<string, WorldStory[]>();
  const titles = new Map<string, WorldStory[]>();
  for (const item of items.toSorted((a, b) => b.published - a.published)) {
    for (const label of labelsFor(item)) {
      indexStory(labels, label, item);
    }
    for (const word of new Set(headlineWords(item))) {
      indexStory(titles, word, item);
    }
  }
  const index = { labels, titles };
  indexes.set(items, index);
  return index;
}

// Image lookups and cursors need no tokenization or publication-time sort.
const byKey = new WeakMap<WorldStory[], Map<string, WorldStory>>();

export function articleWindow(
  items: WorldStory[],
  keys: string[],
  limit = keys.length,
  offset = 0
) {
  let lookup = byKey.get(items);
  if (!lookup) {
    lookup = new Map();
    for (const story of items) {
      lookup.set(story.key, story);
    }
    byKey.set(items, lookup);
  }
  const stories: WorldStory[] = [];
  for (
    let index = offset;
    index < keys.length && stories.length < limit;
    index += 1
  ) {
    const story = lookup.get(keys[index]);
    if (story) {
      stories.push(story);
    }
  }
  return stories;
}

function homeHistoryStart(sort: WorldSort, now: number) {
  if (sort === "Mixed") {
    return feedHistoryStart("personalized", now);
  }
  return feedHistoryStart(sort === "Latest" ? "latest" : "trending", now);
}

function relatedArticles(context: NetworkFeedContext) {
  const roots = context.selected.interests;
  const mode = explorationMode(context.selected);
  if (mode === "focused") {
    return new Set<string>();
  }
  const matches = semanticMatches("world", roots);
  const excluded = [
    ...scopedNetworkPreferences(context.preferences, context.topicScope)
      .avoidedTopics,
    ...("persona" in context ? context.persona.avoidedTopics : []),
  ];
  const adjacent = semanticNeighbors(roots).filter(
    (term) =>
      !(context.profile.negativeTagWeights?.[term] ?? 0) &&
      !matchesAvoidedTopic(term, [term], excluded)
  );
  // Related headlines must independently match a supported neighbor's vector.
  const limit = mode === "broad" ? 3 : 1;
  for (const id of semanticMatches("world", adjacent.slice(0, limit))) {
    matches.add(id);
  }
  return matches;
}

// Take turns across declared topics. Trending reads the full matched
// edition so a busy publisher's quiet stories cannot crowd out active ones.
export function homeCandidates(
  items: WorldStory[],
  context: NetworkFeedContext | undefined,
  now: number,
  sort: WorldSort = "Mixed",
  muted: ReadonlySet<Outlet> = new Set()
) {
  const notBefore = homeHistoryStart(sort, now);
  const limit = 512;
  const { terms, phrases } = relevance(context, sort);
  if (
    !context ||
    (context.preferences.contentLanguages.length &&
      !context.preferences.contentLanguages.includes("en"))
  ) {
    return [];
  }
  const inRange = (item: WorldStory) =>
    !muted.has(item.source) &&
    item.published >= notBefore &&
    item.published <= now + 300_000;
  const eligible = (item: WorldStory) =>
    inRange(item) && !isWorldPromotion(item);
  // Reserve each matching publisher's newest article before filling a
  // bounded head from high-volume feeds. Ranking still owns display order.
  const reserveOutlets = (pool: WorldStory[]) => {
    const leads = new Map<string, WorldStory>();
    for (const item of pool) {
      if (!leads.has(item.source) && eligible(item)) {
        leads.set(item.source, item);
      }
    }
    return [...leads.values()];
  };
  if (!terms.size) {
    if (sort === "Trending") {
      return items.filter(inRange);
    }
    const ordered = items.toSorted((a, b) => b.published - a.published);
    const sampled = boundedStories(ordered, limit, now, eligible);
    return [...new Set([...reserveOutlets(ordered), ...sampled])].slice(
      0,
      limit
    );
  }
  const { labels, titles } = inventory(items);
  const groups = [...terms.keys()].flatMap((term) => {
    const group = labels.get(term);
    return group ? [group] : [];
  });
  const headlineGroups = [...phrases.keys()].flatMap((term) => {
    const group = titles.get(term);
    return group
      ? [group.filter((item) => headlineMatches(item, phrases).length > 0)]
      : [];
  });
  groups.unshift(...headlineGroups);
  if (sort === "Mixed" && explorationMode(context.selected) !== "focused") {
    const related = relatedArticles(context);
    if (related.size) {
      groups.push(
        items
          .filter((item) => related.has(JSON.stringify([item.key, item.title])))
          .toSorted((a, b) => b.published - a.published)
      );
    }
  }
  if (sort === "Trending") {
    return [...new Set(groups.flat())].filter(inRange);
  }
  // Large topic lists keep some historical coverage before round-robin sampling.
  const quota = Math.ceil(limit / Math.max(1, groups.length));
  const samples = groups.map((group) =>
    boundedStories(group, quota, now, eligible)
  );
  const chosen = new Set<WorldStory>(
    reserveOutlets(groups.flat().toSorted((a, b) => b.published - a.published))
  );
  for (const lists of [samples, groups]) {
    for (let i = 0; lists.length && chosen.size < limit; i += 1) {
      for (let j = lists.length - 1; j >= 0; j -= 1) {
        const item = lists[j][i];
        if (!item || item.published < notBefore) {
          lists.splice(j, 1);
        } else if (eligible(item)) {
          chosen.add(item);
          if (chosen.size >= limit) {
            break;
          }
        }
      }
    }
  }
  return [...chosen];
}

const explicit = new WeakMap<WorldStory, boolean>();
function explicitStory(item: WorldStory, labels: string[]) {
  const existing = explicit.get(item);
  if (existing !== undefined) {
    return existing;
  }
  const result = blueskyMediaIsExplicit({
    text: `${item.title} ${item.summary}`,
    tags: labels,
  });
  explicit.set(item, result);
  return result;
}

function orderedArticles(
  items: WorldStory[],
  context: NetworkFeedContext | undefined,
  opens: Record<string, number>,
  votes: Map<string, number>,
  now: number,
  home: boolean,
  recent: ReadonlySet<string> = new Set(),
  sort: WorldSort = "Mixed",
  search = false,
  editionCoverage?: ReadonlyMap<string, number>
) {
  const notBefore = homeHistoryStart(sort, now);
  const topicScope = context?.topicScope;
  const avoided = context
    ? scopedNetworkPreferences(context.preferences, topicScope).avoidedTopics
    : [];
  const excluded = new Set(avoided.map(normalize));
  const languages = context?.preferences.contentLanguages;
  if (home && languages?.length && !languages.includes("en")) {
    return { ranked: [], pool: [] };
  }
  const { terms, weights, phrases, negative, deliberate } = relevance(
    context,
    sort
  );
  const semantic =
    home &&
    sort === "Mixed" &&
    context &&
    explorationMode(context.selected) !== "focused"
      ? relatedArticles(context)
      : new Set<string>();
  const ranked: { item: WorldEntry; score: number }[] = [];
  for (const item of items) {
    if (
      (home || (!search && (sort === "Latest" || sort === "Trending"))) &&
      (!Number.isFinite(item.published) ||
        item.published < notBefore ||
        item.published > now + 300_000)
    ) {
      continue;
    }
    // Publisher views are not interactions. Count independent opens or HN
    // activity, never the same opening twice. Recheck on continuations too.
    const opened = opens[item.key] ?? 0;
    const hn = item.source === "hackernews" && item.hnId;
    const points = hn ? (item.points ?? 0) : 0;
    const comments = hn ? (item.comments ?? 0) : 0;
    const engagement = Math.max(opened, points + comments);
    const coverage = editionCoverage?.get(item.key) ?? 0;
    if (
      !search &&
      sort === "Trending" &&
      (!Number.isFinite(engagement) ||
        (engagement < MIN_BLUESKY_TRENDING_ENGAGEMENT && !coverage))
    ) {
      continue;
    }
    const labels = labelsFor(item);
    if (
      (!search && isWorldPromotion(item)) ||
      labels.some(
        (label) =>
          excluded.has(label) ||
          (home &&
            negative.has(label) &&
            (!context?.selected.interests.length || deliberate.has(label)))
      ) ||
      explicitStory(item, labels) ||
      votes.get(item.key) === -1 ||
      (avoided.length &&
        matchesAvoidedTopic(
          `${item.title} ${item.summary}`,
          item.tags,
          avoided
        ))
    ) {
      continue;
    }
    const age = Math.max(0, now - item.published) / 3_600_000;
    const matchesContext = (topic: string) =>
      (topicScope?.qualifiers?.[topic]?.length ?? 0) < 2 ||
      matchesNetworkInterests(item.title, labels, [topic], topicScope);
    const matched = [
      ...new Set(
        labels
          .map((tag) => terms.get(tag))
          .filter((tag): tag is string => Boolean(tag))
          .filter(matchesContext)
      ),
    ];
    const hasLabel = matched.length > 0;
    if (!hasLabel && phrases.size) {
      matched.push(...headlineMatches(item, phrases).filter(matchesContext));
    }
    const related =
      !matched.length &&
      semantic.size > 0 &&
      semantic.has(JSON.stringify([item.key, item.title])) &&
      !labels.some((tag) => negative.has(tag) || deliberate.has(tag));
    if (
      home &&
      ((!related && !matched.length && (!context || terms.size > 0)) ||
        matchesAvoidedTopic("", labels, [
          "nsfw",
          "adult",
          "explicit",
          "hentai",
          "pornography",
        ]))
    ) {
      continue;
    }
    // Skips can attach weak negative weights to generic labels shared
    // by a whole publisher. Downrank these matches without vetoing them.
    const incidental = home && labels.some((label) => negative.has(label));
    const affinity = matched.reduce(
      (total, tag) =>
        total + 1 + Math.max(-0.5, Math.min(1, weights[tag] ?? 0)),
      0
    );
    let score: number;
    if (sort === "Trending") {
      // Daily opens and cumulative HN counters have different time windows.
      // Use the stronger signal and cap the contribution from replies.
      const discussion = externalTrendingMomentum(
        { likes: points, replies: comments, reposts: 0, quotes: 0 },
        age
      );
      score =
        Math.max(trendingStrength(opened, age), discussion, coverage) *
        (1 + Math.min(2, affinity) * 0.15);
    } else {
      score =
        (1 +
          Math.min(4, affinity) * (hasLabel ? 2 : 1) +
          Math.min(1, Math.log1p(opened) / 5)) /
        (1 + age / 36);
    }
    ranked.push({
      item: { ...item, matched },
      score: score * (recent.has(item.key) ? 0.08 : 1) * (incidental ? 0.5 : 1),
    });
  }
  const pool = uniqueArticles(
    ranked
      .toSorted((a, b) =>
        sort === "Latest"
          ? b.item.published - a.item.published
          : b.score - a.score
      )
      .map((row) => row.item)
  );
  return { ranked, pool };
}

export function scoreArticles(...args: Parameters<typeof orderedArticles>) {
  const { pool, ranked } = orderedArticles(...args);
  const scores = new Map(ranked.map(({ item, score }) => [item.key, score]));
  return pool.map((item) => ({
    score: scores.get(item.key) ?? 0,
    post: {
      id: item.key,
      authorId: item.source,
      semanticTags: item.matched?.length ? item.matched : labelsFor(item),
      mediaKeys: item.image ? [item.image] : [],
      item,
    },
  }));
}

// Compute coverage from the eligible recent edition, never from a partial
// continuation. Rebuild it on resume so withdrawals cannot sustain a trend.
export async function editionTrends(
  stories: WorldStory[],
  context: NetworkFeedContext | undefined,
  votes: Map<string, number>,
  now: number,
  home: boolean,
  verify: (stories: WorldStory[]) => Promise<WorldStory[]>
) {
  const recent = stories.filter(
    (item) =>
      item.published >= now - 48 * 3_600_000 && item.published <= now + 60_000
  );
  const { pool } = orderedArticles(
    recent,
    context,
    {},
    votes,
    now,
    home,
    new Set(),
    "Latest"
  );
  // Coverage needs the filtered edition, without building a second ranking payload.
  const groups = groupDistinctArticles(pool, now);
  // Singletons cannot establish coverage. Check each remaining story once,
  // including corroborators that won't be chosen as a topic representative.
  const candidates = new Set<string>();
  for (const group of groups.values()) {
    if (group.length > 1) {
      for (const article of group) {
        candidates.add(article.key);
      }
    }
  }
  const current = await verify(
    recent.filter((item) => candidates.has(item.key))
  );
  const eligible = new Set(current.map((item) => item.key));
  return coverageScores(supportedCoverage(groups, now, eligible));
}

export const articleDiversity = (home: boolean) => ({
  pageSize: home ? 10 : 18,
  maxSingleAuthorShare: 0.3,
  maxConsecutivePerAuthor: 1,
  maxSingleTopicShare: 0.6,
});

// Candidates arrive in descending relevance within each publisher. Charge
// diminishing marginal value only after suppression and deduplication.
export function balancePublishers(
  candidates: ReturnType<typeof scoreArticles>
) {
  const counts = new Map<string, number>();
  return candidates.map((row) => {
    const source = row.post.authorId;
    const position = (counts.get(source) ?? 0) + 1;
    counts.set(source, position);
    return position === 1
      ? row
      : { ...row, score: row.score / Math.sqrt(position) };
  });
}

// The generic diversity pass can promote a month-old singleton above the
// entire current edition. Scale that displacement by the relative age decay.
export function freshPublisherOrder<T extends { item: WorldStory }>(
  rows: T[],
  now: number
) {
  if (rows.length < 2) {
    return rows;
  }
  const decay = (row: T) =>
    1 + Math.max(0, now - row.item.published) / (36 * 3_600_000);
  const recent = Math.min(...rows.map(decay));
  const tolerance = recent * Math.sqrt(articleDiversity(true).pageSize);
  return rows
    .map((row, i) => ({
      row,
      position: (i + 1) * Math.max(1, decay(row) / tolerance),
    }))
    .toSorted((a, b) => a.position - b.position)
    .map(({ row }) => row);
}

export function rankArticles(...args: Parameters<typeof scoreArticles>) {
  const candidates = scoreArticles(...args);
  if (args[7] === "Latest") {
    return candidates.map((row) => row.post.item);
  }
  const mixed = args[5] && (args[7] ?? "Mixed") === "Mixed";
  const ranked = rankSnapshot(
    mixed ? balancePublishers(candidates) : candidates,
    articleDiversity(args[5])
  );
  return (mixed ? freshPublisherOrder(ranked, args[4]) : ranked).map(
    (row) => row.item
  );
}
