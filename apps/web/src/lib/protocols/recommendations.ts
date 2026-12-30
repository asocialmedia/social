import type { UserProfile } from "@asm/db";
import type { ExternalPost } from "@asm/protocols/contracts";
import {
  externalRegionalRelevance,
  discoveryLinkText,
  externalPostTopics,
  publicEvidence,
  createExternalTopicMatcher,
  mergeTopicWeights,
} from "@asm/protocols/contracts";
import {
  discoveryTopicsSchema,
  matchesAvoidedTopic,
  networkInterestTerms,
  networkInterestScore,
  isExternalTrendingPost,
  externalTrendEvidence,
  externalTrendingMomentum,
  isPromotionCommentary,
} from "@asm/protocols/discovery";
import type { NetworkTopicScope } from "@asm/protocols/discovery";

import { externalNetworkInterestScore } from "@/lib/posts/network-content-policy";
import {
  uniqueFeedContent,
  externalCopyContext,
} from "@/lib/posts/unique-feed-content";
import type { NetworkFeedContext } from "@/lib/recommendations/network-context";

import { explorationMode } from "./exploration";
import { semanticNeighbors } from "./semantic-retrieval";

export function normalizeDiscoveryTopics(topics: readonly string[]): string[] {
  return [
    ...new Set(
      topics
        .map((topic) =>
          topic
            .normalize("NFKC")
            .toLowerCase()
            .replaceAll(/[^\p{L}\p{M}\p{N} _-]/gu, " ")
            .replaceAll(/\s+/gu, " ")
            .trim()
        )
        .filter((topic) => discoveryTopicsSchema.safeParse([topic]).success)
    ),
  ];
}

export function isRetrievalTopic(topic: string): boolean {
  return (
    topic.length <= 64 &&
    !/(?:^|\b)(?:category|portal|wikipedia|lists?|outlines?|stubs?|glossar(?:y|ies)|templates?)(?:\b|:)|\bby (?:country|period|type|medium|source|studio|composer|director|writer|year|date|genre|setting)\b|\b(?:debuts|endings|years) (?:in|of|by)\b|\b(?:articles|pages) (?:with|needing|using|about)\b/iu.test(
      topic
    )
  );
}

export function relatedDiscoveryTopics(
  interests: readonly string[],
  scope?: NetworkTopicScope
): string[] {
  const aliases = new Set(
    normalizeDiscoveryTopics([
      ...interests,
      ...interests.flatMap((interest) => scope?.aliases?.[interest] ?? []),
    ])
  );
  return normalizeDiscoveryTopics(
    interests.flatMap((interest) => scope?.related?.[interest] ?? [])
  )
    .filter((topic) => topic.length >= 4 && !aliases.has(topic))
    .filter(isRetrievalTopic)
    .toSorted(
      (first, second) =>
        first.split(" ").length - second.split(" ").length ||
        first.length - second.length
    )
    .slice(0, 80);
}

export function relatedFeedTopics(context: NetworkFeedContext) {
  if (explorationMode(context.selected) === "focused") {
    return [];
  }
  const direct =
    "directNeighbors" in context ? context.directNeighbors : undefined;
  const persona = "persona" in context ? context.persona : undefined;
  const choose = (observed: readonly string[]) =>
    viewerDiscoveryTopics(
      context.selected.interests,
      context.topicScope,
      context.profile,
      [...context.preferences.avoidedTopics, ...(persona?.avoidedTopics ?? [])],
      observed
    );
  const topics = choose(direct ?? []);
  const scoped =
    "scopedNeighbors" in context ? context.scopedNeighbors : undefined;
  return topics.length || !scoped?.length ? topics : choose(scoped);
}

// Replace complete public snapshots so deletions and stale publishers age out.
type Associations = Map<
  string,
  { until: number; topics: Map<string, string[]> }
>;
const runtime = globalThis as typeof globalThis & {
  asmAssociations?: Associations;
};
runtime.asmAssociations ??= new Map();
const associations = runtime.asmAssociations;
export function publicAnchors() {
  return [
    ...new Set(
      [...associations.values()]
        .filter((store) => store.until > Date.now())
        .flatMap((store) => [...store.topics.keys()].slice(0, 128))
    ),
  ];
}
export function replaceAssociations(
  source: string,
  links: readonly { term: string; related: string[] }[]
) {
  associations.set(source, {
    until: Date.now() + 180_000,
    topics: new Map(links.map((row) => [row.term, row.related])),
  });
}
export function publicNeighbors(roots: readonly string[]) {
  const now = Date.now();
  return [
    ...new Set(
      [...associations.values()].flatMap((snapshot) =>
        snapshot.until > now
          ? roots.flatMap(
              (root) => snapshot.topics.get(root.toLowerCase()) ?? []
            )
          : []
      )
    ),
  ];
}

// This distinction applies only to inventory we already hold. The list of
// topics that can leave Web on a protocol request stays conservative.
export function locallyRejectedTopics(profile: UserProfile) {
  const weak = new Set(profile.incidentalSkips);
  return new Set(
    Object.entries(profile.negativeTagWeights ?? {})
      .filter(([term, weight]) => weight > 0 && !weak.has(term))
      .map(([term]) => term)
  );
}

export function localDiscoveryTopics(
  context: NetworkFeedContext,
  learned: readonly string[],
  interests: readonly string[] = context.selected.interests,
  sharedNeighbors: readonly string[] = []
) {
  if (explorationMode(context.selected) === "focused") {
    return [];
  }
  const excluded = [
    ...context.preferences.avoidedTopics.flatMap((term) => [
      term,
      ...(context.topicScope?.avoided[term] ?? []),
    ]),
    ...("persona" in context ? context.persona.avoidedTopics : []),
    ...locallyRejectedTopics(context.profile),
  ];
  const roots = normalizeDiscoveryTopics(interests);
  const neighbors = normalizeDiscoveryTopics([
    ...semanticNeighbors(roots),
    ...sharedNeighbors,
    ...publicNeighbors(roots),
  ]).filter((topic) => !roots.includes(topic) && isRetrievalTopic(topic));
  return [
    ...new Set(
      [
        ...learned.slice(0, 2),
        ...neighbors.slice(0, 3),
        ...learned.slice(2, 15),
        ...neighbors.slice(3),
      ].filter((topic) => !matchesAvoidedTopic(topic, [topic], excluded))
    ),
  ].slice(0, 40);
}

export function isRelatedFeedPost(
  post: ExternalPost,
  context: NetworkFeedContext,
  neighbors: readonly string[],
  learned: readonly string[] = []
) {
  if (
    !neighbors.length ||
    externalNetworkInterestScore(
      post,
      context.selected.interests,
      context.topicScope
    ) > 0
  ) {
    return false;
  }
  // Public neighbors are exploratory. A word in a credit, attachment or
  // quoted reply is insufficient. A learned subject can use authored prose.
  const tags = publicEvidence(externalPostTopics(post), post.text);
  if (tags.some((tag) => neighbors.includes(tag))) {
    return true;
  }
  const personal = learned.filter((term) => neighbors.includes(term));
  return (
    personal.length > 0 && networkInterestScore(post.text, [], personal) > 0
  );
}

// Hashtags can describe an audience as well as the actual subject. When
// only labels match, distribute confidence among the author's distinct tags.
// A caption, meaningful title or independent semantic match restores it.
function topicFocus(
  post: ExternalPost,
  interests: readonly string[],
  scope: NetworkTopicScope | undefined,
  confidence: number
) {
  if (!interests.length || confidence > 0) {
    return 1;
  }
  const tags = publicEvidence(externalPostTopics(post), post.text);
  if (tags.length < 2) {
    return 1;
  }
  const words = post.text.replaceAll(
    /https?:\/\/\S+|@\S+|#[\p{L}\p{M}\p{N}_]+/giu,
    " "
  );
  return networkInterestScore(
    `${words} ${discoveryLinkText(post)}`,
    [],
    interests,
    scope
  )
    ? 1
    : 1 / Math.sqrt(tags.length);
}

export function viewerDiscoveryTopics(
  interests: readonly string[],
  scope: NetworkTopicScope | undefined,
  profile: UserProfile,
  avoided: readonly string[],
  observed: readonly string[] = []
): string[] {
  if (!interests.length) {
    return [];
  }
  const excluded = [
    ...avoided.flatMap((root) => [root, ...(scope?.avoided[root] ?? [])]),
    ...Object.entries(profile.negativeTagWeights ?? {})
      .filter(([, weight]) => weight > 0)
      .map(([topic]) => topic),
  ];
  const direct = new Set(
    normalizeDiscoveryTopics(
      interests.flatMap((root) => [root, ...(scope?.aliases?.[root] ?? [])])
    )
  );
  const weights = mergeTopicWeights(
    profile.expandedEntityWeights,
    profile.topicAffinities,
    profile.sessionTagWeights
  );
  const learned = normalizeDiscoveryTopics(observed).filter(
    (topic) => topic.length >= 4 && isRetrievalTopic(topic)
  );
  return [...new Set([...learned, ...relatedDiscoveryTopics(interests, scope)])]
    .filter(
      (topic) =>
        !direct.has(topic) && !matchesAvoidedTopic(topic, [topic], excluded)
    )
    .toSorted((a, b) => (weights[b] ?? 0) - (weights[a] ?? 0))
    .slice(0, 80);
}

export function discoveryTopics(
  profile: UserProfile,
  interests: readonly string[] = [],
  scope?: NetworkTopicScope
): string[] {
  if (interests.length) {
    const chosen = networkInterestTerms(interests);
    const aliases = interests.flatMap((root) => scope?.aliases?.[root] ?? []);
    return normalizeDiscoveryTopics([
      ...chosen.filter((term) => term.split(" ").length <= 3),
      ...aliases.toSorted((a, b) => a.length - b.length),
      ...chosen,
    ])
      .filter(
        (topic) =>
          topic.length >= 4 || /\p{N}/u.test(topic) || chosen.includes(topic)
      )
      .filter(isRetrievalTopic)
      .slice(0, 5);
  }
  const weights = mergeTopicWeights(
    profile.tagWeights,
    profile.topicAffinities,
    profile.sessionTagWeights
  );
  const negative = mergeTopicWeights(profile.negativeTagWeights);
  const summaryTopics = Object.keys(
    mergeTopicWeights(
      Object.fromEntries(
        (profile.summary?.topTags ?? []).map((tag) => [tag, 1])
      )
    )
  );
  const ranked = Object.entries(weights)
    .filter(([tag, weight]) => weight >= 0.15 && (negative[tag] ?? 0) < weight)
    .toSorted((first, second) => second[1] - first[1])
    .map(([tag]) => tag);
  const direct = normalizeDiscoveryTopics([
    ...ranked,
    ...summaryTopics.filter(
      (tag) =>
        (weights[tag] ?? 0) >= 0.15 &&
        (negative[tag] ?? 0) < (weights[tag] ?? 0)
    ),
  ]).filter(isRetrievalTopic);
  const related = normalizeDiscoveryTopics(
    Object.entries(profile.expandedEntityWeights ?? {})
      .filter(
        ([topic, weight]) =>
          weight >= 0.15 && !direct.includes(topic) && !(negative[topic] > 0)
      )
      .toSorted((a, b) => b[1] - a[1])
      .map(([topic]) => topic)
  )
    .filter(isRetrievalTopic)
    .find((topic) => !direct.includes(topic));
  return related ? [...direct.slice(0, 4), related] : direct.slice(0, 5);
}

// Shrink small samples towards neutral and compare endorsement rates within
// each network. Missing audience data and reply-only activity earn no bonus.
export function relativeMomentum(posts: readonly ExternalPost[], now: number) {
  const cohorts = new Map<
    string,
    { id: string; rate: number; confidence: number }[]
  >();
  for (const post of posts) {
    const { followers } = post.author.upstreamCounts;
    const { likes, reposts, quotes } = post.upstreamCounts;
    const endorsements = (likes ?? 0) + 2 * (reposts ?? 0) + (quotes ?? 0);
    const age = (now - Date.parse(post.createdAt)) / 3_600_000;
    if (
      !followers ||
      followers < 1 ||
      !Number.isFinite(followers) ||
      !(endorsements > 0) ||
      !(age >= 0)
    ) {
      continue;
    }
    const group = cohorts.get(post.source) ?? [];
    group.push({
      id: post.id,
      rate:
        Math.log1p(endorsements) /
        (Math.log1p(followers + endorsements) * Math.sqrt(1 + age)),
      confidence: endorsements / (endorsements + 5),
    });
    cohorts.set(post.source, group);
  }
  const boosts = new Map<string, number>();
  for (const group of cohorts.values()) {
    if (group.length < 3) {
      continue;
    }
    const ordered = group.map((row) => row.rate).toSorted((a, b) => a - b);
    const center = ordered[Math.floor(ordered.length / 2)];
    for (const row of group) {
      const lift = (row.rate - center) / (row.rate + center);
      if (lift > 0) {
        boosts.set(row.id, lift * row.confidence);
      }
    }
  }
  return boosts;
}

function scoreExternalForViewer(
  posts: ExternalPost[],
  profile: UserProfile,
  options: {
    locale?: string;
    now?: number;
    mode?: "personalized" | "trending";
    trendGrowth?: ReadonlyMap<string, number>;
    topics?: ReadonlyMap<string, string[]>;
    interests?: readonly string[];
    topicScope?: NetworkTopicScope;
    recentlyServed?: ReadonlySet<string>;
    peerServed?: ReadonlySet<string>;
    primaryIds?: ReadonlySet<string>;
    socialProof?: ReadonlyMap<string, number>;
    captionConfidence?: (post: ExternalPost) => number;
    followedAuthors?: ReadonlySet<string>;
    allowExploration?: boolean;
    video?: boolean;
  } = {}
) {
  const now = options.now ?? Date.now();
  const relative =
    options.mode === "trending" ? relativeMomentum(posts, now) : undefined;
  const interests = options.interests ?? [];
  const positive = mergeTopicWeights(
    profile.tagWeights,
    profile.topicAffinities,
    profile.sessionTagWeights,
    profile.expandedEntityWeights
  );
  const negative = mergeTopicWeights(profile.negativeTagWeights);
  const positiveTerms = Object.entries(positive);
  const negativeTerms = Object.entries(negative);
  const available = new Set(posts.map((post) => post.id));
  const score = (post: ExternalPost, fit: number) => {
    const matchTopic = createExternalTopicMatcher({
      ...post,
      tags: [...(post.tags ?? []), ...(options.topics?.get(post.id) ?? [])],
    });
    let value = options.followedAuthors?.has(post.author.id) ? 3 : 0;
    for (const [tag, weight] of positiveTerms) {
      value += matchTopic(tag) * Math.log1p(Math.max(0, weight));
    }
    for (const [tag, weight] of negativeTerms) {
      value -= matchTopic(tag) * Math.log1p(Math.max(0, weight)) * 2;
    }
    value += Math.log1p(
      Math.max(
        0,
        profile.authorWeights[`${post.source}:${post.author.id}`] ??
          profile.authorWeights[post.author.id] ??
          0
      )
    );
    value -=
      Math.log1p(
        Math.max(
          0,
          profile.negativeAuthorWeights?.[`${post.source}:${post.author.id}`] ??
            profile.negativeAuthorWeights?.[post.author.id] ??
            0
        )
      ) * 2;
    const formats = post.media.length
      ? [...new Set(post.media.map((media) => media.type))]
      : ["text" as const];
    value +=
      Math.max(
        ...formats.map((format) => profile.formatAffinities?.[format] ?? 0)
      ) * 0.3;
    value += externalRegionalRelevance(post, options.locale ?? "all") * 0.2;
    const hours = Math.max(0, (now - Date.parse(post.createdAt)) / 3_600_000);
    const counts = post.upstreamCounts;
    // A contextless reply with little independent evidence should not outrank
    // original work simply because it has never appeared on an earlier page.
    const support =
      (counts.likes ?? 0) + (counts.reposts ?? 0) + (counts.quotes ?? 0);
    const substance =
      post.media.length || post.externalLink || post.quote
        ? 1
        : Math.min(1, post.text.trim().length / 100);
    const uncertainty = (1 - substance) / Math.sqrt(1 + support);
    if (post.replyTo) {
      value -=
        0.1 +
        (options.mode === "trending" || available.has(post.replyTo)
          ? 0
          : uncertainty * 1.5);
    }

    value +=
      Math.min(1, Math.max(0, options.socialProof?.get(post.id) ?? 0)) * 2;
    // Positive evidence can lift a substantive caption. Missing vectors,
    // short visual works and a temporarily cold index receive no penalty.
    const confidence = options.captionConfidence?.(post) ?? 0;
    const focus = topicFocus(post, interests, options.topicScope, confidence);
    const affinityFit = fit * focus;
    if (Number.isFinite(confidence) && value >= 0) {
      value += 2 * Math.max(0, Math.min(1, confidence));
    }
    // A long tag list can match many unrelated interests. Reduce its rank
    // without penalizing concise captions, links, or untagged visual art.
    const tags = new Set(post.text.toLowerCase().match(/#[\p{L}\p{N}_]+/gu));
    const caption = post.text
      .replaceAll(/https?:\/\/\S+|#[\p{L}\p{N}_]+|@\S+/gu, " ")
      .trim();
    const stuffing = Math.min(
      4,
      Math.max(0, tags.size - 4) * (caption.length < 24 ? 0.8 : 0.35)
    );
    // Repeated price tiers are weak evidence of a catalogue. Preserve
    // commentary and single prices. A ranking cost never hides a post.
    const prices = new Set(
      caption.normalize("NFKC").match(/\p{Sc}\s*\d+(?:[.,]\d+)*/gu)
    );
    const listing =
      prices.size > 1 && !isPromotionCommentary(caption)
        ? Math.min(3, Math.log2(prices.size) * 1.5)
        : 0;
    // Exposure in the other ranked tab only breaks close contests. Keep
    // strong trends and never remove the fallback in a sparse window.
    const seen =
      (options.recentlyServed?.has(post.id) ? 3 : 0) +
      (options.peerServed?.has(post.id) ? 1.5 : 0) +
      stuffing +
      listing;
    if (options.mode === "trending") {
      const observed = options.trendGrowth?.get(post.id) ?? 0;
      const growth = Number.isFinite(observed)
        ? Math.max(0, Math.min(1.5, observed))
        : 0;
      // Favor direct matches over incidental mentions, with diminishing returns for keyword lists.
      const affinity =
        Math.min(1, affinityFit) * 2 +
        Math.max(0, Math.min(3, affinityFit) - 1) * 0.4 +
        2 * Math.tanh(value / 3);
      // An old topic match is not evidence of renewed activity. Retain negative feedback in full.
      const hasEndorsement =
        (counts.likes ?? 0) + (counts.reposts ?? 0) + (counts.quotes ?? 0) > 0;
      const credit =
        (hasEndorsement ? 1 : 0.25) / (1 + Math.max(0, hours - 6) / 24);
      const prior =
        Math.min(0, affinity) +
        Math.max(0, affinity) * credit +
        growth +
        (relative?.get(post.id) ?? 0) -
        seen;
      return {
        prior,
        hours,
        score: prior + externalTrendingMomentum(counts, hours),
      };
    }
    value += 0.15 / (1 + hours / 24);
    const engagement =
      (counts.likes ?? 0) +
      (counts.reposts ?? 0) * 2 +
      (counts.replies ?? 0) +
      (counts.quotes ?? 0) * 2;
    value +=
      Math.min(2, Math.log1p(engagement) * 0.35) / (1 + hours / 24) ** 0.8;
    if (options.video) {
      value +=
        Math.min(4, Math.log1p(engagement) * 0.5) / (1 + hours / 24) ** 0.8;
    }
    const personalized =
      Math.min(1, affinityFit) * 4 +
      Math.max(0, Math.min(3, affinityFit) - 1) * 0.5 +
      2 / (1 + hours / 2) +
      value -
      seen;
    return { prior: personalized, hours, score: personalized };
  };
  return uniqueFeedContent(
    posts
      .filter(
        (post) => options.mode !== "trending" || isExternalTrendingPost(post)
      )
      .map((post) => ({
        post,
        fit: externalNetworkInterestScore(post, interests, options.topicScope),
      }))
      .filter(
        ({ fit }) => options.allowExploration || !interests.length || fit > 0
      )
      .map(({ post, fit }) => ({
        post,
        ...score(post, fit),
        tags: [
          ...new Set([
            ...(options.topics?.get(post.id) ?? []),
            ...(post.tags ?? []),
          ]),
        ],
        conversation: post.replyRoot ?? post.replyTo ?? post.id,
      }))
      .toSorted(
        (first, second) =>
          Number(options.primaryIds?.has(second.post.id) ?? false) -
            Number(options.primaryIds?.has(first.post.id) ?? false) ||
          second.score - first.score
      ),
    (item) => item.post.text,
    (item) => externalCopyContext(item.post)
  );
}

type ExternalCandidates = ReturnType<typeof scoreExternalForViewer>;
type ExternalOptions = NonNullable<
  Parameters<typeof scoreExternalForViewer>[2]
>;

export function rankExternalForViewer(
  ...args: Parameters<typeof scoreExternalForViewer>
) {
  return diversifyExternal(scoreExternalForViewer(...args), args[2] ?? {});
}

const equalityGroup = () => {
  const labels = new Map<string, number>();
  return (key: string) => {
    const index = labels.get(key) ?? labels.size;
    labels.set(key, index);
    return index;
  };
};

function encodeExternalRanking(
  candidates: ExternalCandidates,
  trending: boolean
) {
  const author = equalityGroup();
  const topic = equalityGroup();
  const conversation = equalityGroup();
  return JSON.stringify({
    config: { pageSize: candidates.length },
    rows: candidates.map((item) => [
      author(item.post.author.id),
      item.tags.map(topic),
      [conversation(item.conversation)],
    ]),
    external: {
      scores: candidates.map((item) => item.prior),
      trending,
      evidence: trending
        ? candidates.map((item) =>
            externalTrendEvidence(item.post.upstreamCounts, item.hours)
          )
        : undefined,
    },
  });
}

export async function scheduleExternalForViewer(
  posts: ExternalPost[],
  profile: UserProfile,
  options: ExternalOptions,
  dispatch: (payload: string, size: number) => Promise<number[] | null>
) {
  const candidates = scoreExternalForViewer(posts, profile, options);
  // Loopback scheduler and Redis beat the quadratic local pass at 200 rows.
  if (
    candidates.length >= 200 &&
    candidates.length <= 256 &&
    candidates.every((item) => item.tags.length <= 32)
  ) {
    const order = await dispatch(
      encodeExternalRanking(candidates, options.mode === "trending"),
      candidates.length
    );
    if (
      order &&
      order.length === candidates.length &&
      new Set(order).size === order.length &&
      order.every(
        (index) =>
          Number.isInteger(index) && index >= 0 && index < candidates.length
      )
    ) {
      return order.map((index) => candidates[index].post);
    }
  }
  return diversifyExternal(candidates, options);
}

// Reward independent coverage, discounting tags shared by the whole batch.
function corroborateTrends(candidates: ExternalCandidates) {
  const coverage = new Map<string, Set<string>>();
  const authors = new Set<string>();
  for (const { post, tags } of candidates) {
    authors.add(post.author.id);
    for (const tag of tags) {
      const support = coverage.get(tag) ?? new Set<string>();
      support.add(post.author.id);
      coverage.set(tag, support);
    }
  }
  for (const candidate of candidates) {
    let best = 0;
    for (const tag of candidate.tags) {
      const count = coverage.get(tag)?.size ?? 0;
      best = Math.max(
        best,
        Math.min(3, count - 1) * (1 - count / authors.size)
      );
    }
    candidate.score = Math.round((candidate.score + best * 0.2) * 1e6) / 1e6;
  }
}

function diversifyExternal(
  candidates: ExternalCandidates,
  options: ExternalOptions
) {
  const result: ExternalPost[] = [];
  const authors = new Map<string, number>();
  const topics = new Map<string, number>();
  const conversations = new Set<string>();
  const trending = options.mode === "trending";
  const threadCost = trending ? 2.5 : 1;
  if (trending) {
    corroborateTrends(candidates);
  }
  while (candidates.length) {
    let selected = 0;
    let best = -Infinity;
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      // A shared umbrella topic should not drown out a new subtopic.
      let total = 0;
      let strongest = 0;
      for (const tag of candidate.tags) {
        const count = Math.min(3, topics.get(tag) ?? 0);
        total += count;
        strongest = Math.max(strongest, count);
      }
      const mean = total / Math.max(1, candidate.tags.length);
      const saturation = trending ? (strongest + mean) / 2 : mean;
      // A second independent breakout can beat a stale backfill. Keep a steep cost beyond two.
      const previous = authors.get(candidate.post.author.id) ?? 0;
      const authorCost =
        trending && previous > 0 ? 2.5 + (previous - 1) * 8 : previous * 8;
      const repetition =
        authorCost +
        saturation * 0.8 +
        (conversations.has(candidate.conversation) ? threadCost : 0);
      const value = candidate.score - repetition;
      if (value > best) {
        best = value;
        selected = index;
      }
    }
    const [candidate] = candidates.splice(selected, 1);
    result.push(candidate.post);
    authors.set(
      candidate.post.author.id,
      (authors.get(candidate.post.author.id) ?? 0) + 1
    );
    conversations.add(candidate.conversation);
    for (const tag of candidate.tags) {
      topics.set(tag, (topics.get(tag) ?? 0) + 1);
    }
  }
  return result;
}

// Preserve the order inside each source. A repeated source pays a growing
// cost against a nearby alternative, discounted when that alternative is older.
// Do not promote demoted rows or backfill old inventory ahead of fresh results.
export function diversifyDiscoverySources(
  ranked: ExternalPost[],
  demoted: ReadonlySet<string>,
  now = Date.now()
): ExternalPost[] {
  const recent = (post: ExternalPost) =>
    !demoted.has(post.id) && Date.parse(post.createdAt) >= now - 48 * 3_600_000;
  const bluesky = ranked.filter(
    (post) => post.source === "bluesky" && recent(post)
  );
  const mastodon = ranked.filter(
    (post) => post.source === "mastodon" && recent(post)
  );
  if (!bluesky.length || !mastodon.length) {
    return ranked;
  }
  const positions = new Map(ranked.map((post, index) => [post, index]));
  let primary = 0;
  let federated = 0;
  let consecutive = 0;
  return ranked.map((post) => {
    if (!recent(post)) {
      consecutive = 0;
      return post;
    }
    const first = bluesky[primary];
    const second = mastodon[federated];
    let preferPrimary = Boolean(first);
    if (first && second) {
      const gap = (positions.get(second) ?? 0) - (positions.get(first) ?? 0);
      const age = (candidate: ExternalPost) =>
        1 +
        Math.max(0, now - Date.parse(candidate.createdAt)) / (6 * 3_600_000);
      const cost = Math.sign(gap) * Math.log1p(Math.abs(gap));
      const pressure =
        consecutive > 0
          ? consecutive * Math.sqrt(age(first) / age(second))
          : consecutive * Math.sqrt(age(second) / age(first));
      preferPrimary = cost > pressure;
    }
    if (preferPrimary) {
      primary += 1;
      consecutive = Math.max(0, consecutive) + 1;
      return first;
    }
    federated += 1;
    consecutive = Math.min(0, consecutive) - 1;
    return second;
  });
}

// Estimate a related-content budget from the balance of positive and negative
// evidence for nearby subjects. Never reserve space when the pool is empty.
export function explorationBudget(
  profile: UserProfile,
  terms: readonly string[],
  mode: ReturnType<typeof explorationMode> = "adaptive"
) {
  if (mode === "focused") {
    return 0;
  }
  const ceiling = mode === "broad" ? 9 : 6;
  if (!terms.length) {
    return Math.round((ceiling * 2) / 3);
  }
  const positive = mergeTopicWeights(
    profile.tagWeights,
    profile.topicAffinities,
    profile.sessionTagWeights
  );
  const negative = mergeTopicWeights(profile.negativeTagWeights);
  const total = (weights: Record<string, number>) =>
    terms.reduce(
      (sum, term) => sum + Math.log1p(Math.max(0, weights[term] ?? 0)),
      0
    );
  const likes = total(positive);
  const skips = total(negative);
  return Math.round((ceiling * (2 + likes)) / (3 + likes + skips));
}

// A mixed page can defer primary rows under a viewer-scoped continuation.
export function boundDiscoveryPage(
  ranked: ExternalPost[],
  primary: ExternalPost[],
  relatedIds: ReadonlySet<string>,
  chronological = false,
  exploration = 4,
  primaryLimit = 50
) {
  const limit = 50;
  const consumed = new Set(primary.map((post) => post.id));
  const winners = new Set(
    uniqueFeedContent(
      ranked.toSorted(
        (a, b) => Number(consumed.has(b.id)) - Number(consumed.has(a.id))
      ),
      (post) => post.text,
      externalCopyContext
    )
  );
  const unique = ranked.filter((post) => winners.has(post));
  if (chronological) {
    return { items: unique.slice(0, limit), deferred: unique.slice(limit) };
  }
  const regular = unique.filter((post) => !relatedIds.has(post.id));
  // A sparse or heavily filtered shortlist fits directly. Splitting a few
  // extra rows into a separate request would make the next scroll shallow.
  const available = regular.filter((post) => consumed.has(post.id)).length;
  const reserved = available >= primaryLimit * 1.5 ? primaryLimit : available;
  let primaryRemaining = reserved;
  const deferred: ExternalPost[] = [];
  let remaining = Math.max(0, limit - reserved);
  const result = regular
    .filter((post) => {
      if (consumed.has(post.id)) {
        if (primaryRemaining <= 0) {
          deferred.push(post);
          return false;
        }
        primaryRemaining -= 1;
        return true;
      }
      if (!remaining) {
        if (post.source === "mastodon") {
          deferred.push(post);
        }
        return false;
      }
      remaining -= 1;
      return true;
    })
    .slice(0, limit);
  const represented = new Set(result.map((post) => post.author.id));
  // A niche with one creator can still offer a different subject. In a
  // larger pool spend exploration on authors missing from the main page.
  if (
    !unique.some(
      (post) => relatedIds.has(post.id) && !represented.has(post.author.id)
    )
  ) {
    represented.clear();
  }
  const related = unique
    .filter((post) => {
      if (!relatedIds.has(post.id) || represented.has(post.author.id)) {
        return false;
      }
      represented.add(post.author.id);
      return true;
    })
    .slice(0, Math.min(exploration, limit - result.length));
  for (const [index, item] of related.entries()) {
    result.splice(
      Math.floor(((index + 1) * 20) / Math.max(1, exploration)) - 1,
      0,
      item
    );
  }
  return { items: result, deferred };
}
