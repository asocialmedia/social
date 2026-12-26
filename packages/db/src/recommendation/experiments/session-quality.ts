import type { UserProfile } from "../persona/profile";
import type { CandidatePost } from "../ranking/score-candidate";

export interface SessionExposure {
  authors: Record<string, number>;
  topics: Record<string, number>;
  expiresAt: number;
}

export function sessionExposure(
  events: readonly {
    eventType: string;
    createdAt: Date;
    id: string;
    author: string;
    topics: readonly string[];
  }[],
  now: number
): SessionExposure {
  const authors = new Map<string, number>();
  const topics = new Map<string, number>();
  const seen = new Set<string>();
  const windowMs = 30 * 60_000;
  let expiresAt = 0;
  for (const event of events) {
    const at = event.createdAt.getTime();
    if (
      event.eventType !== "IMPRESSION" ||
      !(at > now - windowMs && at <= now) ||
      seen.has(event.id)
    ) {
      continue;
    }
    seen.add(event.id);
    expiresAt = Math.max(expiresAt, at + windowMs);
    authors.set(event.author, (authors.get(event.author) ?? 0) + 1);
    for (const topic of new Set(event.topics.slice(0, 3))) {
      topics.set(topic, (topics.get(topic) ?? 0) + 1);
    }
  }
  return {
    authors: Object.fromEntries(authors),
    topics: Object.fromEntries(topics),
    expiresAt,
  };
}

export function qualityFactors(
  candidate: CandidatePost,
  profile: UserProfile,
  now: number
) {
  const exposure = profile.sessionExposure;
  const neutral = { visibility: 1, discovery: 0 };
  if (!exposure || exposure.expiresAt <= now) {
    return neutral;
  }
  const author = exposure.authors[candidate.authorId] ?? 0;
  const topics = candidate.semanticTags?.slice(0, 3) ?? [];
  const repeated = Math.max(
    0,
    ...topics.map((tag) =>
      Object.hasOwn(exposure.topics, tag) ? (exposure.topics[tag] ?? 0) : 0
    )
  );
  const penalty = Math.min(
    0.35,
    Math.max(0, author - 1) * 0.07 + Math.max(0, repeated - 3) * 0.03
  );
  const unfamiliar =
    author === 0 &&
    !profile.authorWeights[candidate.authorId] &&
    !profile.negativeAuthorWeights?.[candidate.authorId] &&
    !candidate.isVisited;
  const relevant =
    topics.some((tag) => (profile.sessionTagWeights?.[tag] ?? 0) > 0) &&
    !topics.some((tag) => (profile.negativeTagWeights?.[tag] ?? 0) > 0);
  return {
    visibility: 1 - penalty,
    discovery: unfamiliar && relevant && repeated < 4 ? 0.15 : 0,
  };
}
