// Taste-profile and user-persona construction for the For-You feed.
// Turns a user's recent positive and negative engagement into normalized per-author,
// per-topic affinities, format preferences, topic clusters, and a 384-dimensional taste vector.

import {
  blendVectors,
  computeCentroid,
  EMBEDDING_DIMENSION,
} from "../semantic/vector";
import { globalKnowledgeGraph } from "../topics/knowledge-graph";

export type ProfileSignalKind =
  | "amplify"
  | "bookmark"
  | "follow"
  | "comment"
  | "commentVote"
  | "upvote"
  | "downvote"
  | "hide"
  | "ownPost"
  | "ownGust"
  | "interest"
  | "search"
  | "view"
  | "viewComplete"
  | "dwell"
  | "skip"
  | "notInterested";

export interface ProfileSignal {
  authorId: string;
  createdAt?: Date;
  embedding?: number[];
  embeddingModel?: string | null;
  hasAudio?: boolean;
  hasImage?: boolean;
  hasVideo?: boolean;
  kind: ProfileSignalKind;
  tags: string[];
}

// Dynamic topic category is completely open-ended without static enumerations.
export type TopicCategory = string;

export interface UserPersonaSummary {
  dominantTopic: string;
  preferredFormat: "video" | "image" | "audio" | "text" | "balanced";
  topTags: string[];
}

export interface UserProfile {
  sessionExposure?: import("../experiments/session-quality").SessionExposure;
  authorWeights: Record<string, number>;
  tagWeights: Record<string, number>;
  expandedEntityWeights?: Record<string, number>;
  negativeAuthorWeights?: Record<string, number>;
  negativeTagWeights?: Record<string, number>;
  incidentalSkips?: string[];
  topicAffinities?: Record<string, number>;
  formatAffinities?: {
    audio: number;
    image: number;
    text: number;
    video: number;
  };
  tasteVector?: number[];
  embeddingModel?: string;
  sessionTagWeights?: Record<string, number>;
  signalCount?: number;
  summary?: UserPersonaSummary;
}

// Signal weights: bookmarks are deliberate save actions, amplify is public endorsement,
// comments are deep engagement, search is active discovery intent, downvote/hide are negative.
export const SIGNAL_WEIGHTS: Record<ProfileSignalKind, number> = {
  amplify: 2,
  bookmark: 3,
  comment: 2,
  commentVote: 1,
  downvote: -2,
  dwell: 1.5,
  follow: 3,
  hide: -3,
  interest: 8,
  notInterested: -4,
  ownGust: 3,
  ownPost: 3.5,
  search: 0.3,
  skip: -0.75,
  upvote: 1.5,
  view: 0.5,
  viewComplete: 2.5,
};

// The window that makes a signal "in-session". A reader pivoting interests is
// visible in the last half hour, well before the 7-day profile centroid moves.
export const SESSION_WINDOW_MS = 30 * 60_000;
// In-session taste leads so a pivot takes effect immediately, but the long-term
// centroid still anchors the vector against one stray click.
export const SESSION_VECTOR_WEIGHT = 0.7;

function addWeight(
  weights: Record<string, number>,
  key: string,
  amount: number
): void {
  weights[key] = (weights[key] ?? 0) + amount;
}

// Scales every weight so the map sums to 1.0, turning counts into distribution shares.
function normalize(
  weights: Record<string, number>,
  minimumMass = 0
): Record<string, number> {
  const total = Math.max(
    minimumMass,
    Object.values(weights).reduce((a, b) => a + b, 0)
  );
  if (total === 1) {
    return { ...weights };
  }
  if (total <= 0) {
    return {};
  }
  const normalized: Record<string, number> = {};
  for (const [key, weight] of Object.entries(weights)) {
    normalized[key] = weight / total;
  }
  return normalized;
}

// Saturating scale for negative weights: preserves intensity without zeroing scores (cap at 0.9)
function saturateNegative(
  weights: Record<string, number>
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [key, weight] of Object.entries(weights)) {
    // Map raw magnitude to [0, 0.9) via hyperbolic saturation
    result[key] = weight / (weight + 5);
    if (result[key] >= 0.9) {
      result[key] = 0.89;
    }
  }
  return result;
}

// Dynamically extracts entity frequencies from tags without static categories.
export function classifyTopicCategories(
  tags: string[]
): Record<string, number> {
  const result: Record<string, number> = {};
  if (!tags || tags.length === 0) {
    return result;
  }

  for (const raw of tags) {
    const clean = raw.toLowerCase().trim().replace(/^#+/, "");
    if (clean.length >= 2) {
      result[clean] = (result[clean] ?? 0) + 1;
    }
  }
  return result;
}

// Builds the rich user persona from engagement signals.
export function buildUserProfile(
  signals: ProfileSignal[],
  options?: { knowledgeGraph?: typeof globalKnowledgeGraph; now?: Date }
): UserProfile {
  const now = options?.now ?? new Date();
  // A lone search keeps low confidence instead of normalizing into a complete preference.
  const searchOnly =
    signals.some((signal) => signal.kind === "search") &&
    !signals.some(
      (signal) => signal.kind !== "search" && SIGNAL_WEIGHTS[signal.kind] > 0
    );
  const minimumMass = searchOnly ? 6 : 0;
  const authorWeights: Record<string, number> = {};
  const tagWeights: Record<string, number> = {};
  const negativeAuthorWeights: Record<string, number> = {};
  const negativeTagWeights: Record<string, number> = {};
  const deliberate = new Set<string>();

  const formatCounts = { audio: 0, image: 0, text: 0, video: 0 };
  const topicCounts: Record<string, number> = {};

  const modelMass = new Map<string, number>();
  for (const signal of signals) {
    if (
      signal.embeddingModel &&
      signal.embedding?.length === EMBEDDING_DIMENSION &&
      SIGNAL_WEIGHTS[signal.kind] > 0
    ) {
      modelMass.set(
        signal.embeddingModel,
        (modelMass.get(signal.embeddingModel) ?? 0) +
          SIGNAL_WEIGHTS[signal.kind]
      );
    }
  }
  const embeddingModel = [...modelMass].toSorted((a, b) => b[1] - a[1])[0]?.[0];
  const sessionTagWeights: Record<string, number> = {};
  const seenSearchTopics = new Set<string>();
  const tasteVectors: number[][] = [];
  const tasteWeights: number[] = [];
  // Short-horizon vectors, so a reader who pivots mid-session is reflected
  // before the long-term centroid would catch up.
  const sessionVectors: number[][] = [];
  const sessionWeights: number[] = [];
  let positiveSignalCount = 0;

  for (const signal of signals) {
    const rawWeight = SIGNAL_WEIGHTS[signal.kind] ?? 1;
    const isNegative = rawWeight < 0;

    // Exponential recency time-decay (7-day half-life for interest evolution)
    let recencyFactor = 1;
    if (signal.createdAt) {
      const ageHours = Math.max(
        0,
        (now.getTime() - signal.createdAt.getTime()) / 3_600_000
      );
      recencyFactor = 0.5 ** (ageHours / (7 * 24));
    }
    const magnitude = Math.abs(rawWeight) * recencyFactor;

    if (isNegative) {
      if (signal.authorId) {
        addWeight(negativeAuthorWeights, signal.authorId, magnitude);
      }
      const distinctTags = [...new Set(signal.tags)].filter(Boolean);
      for (const tag of distinctTags) {
        if (signal.kind !== "skip") {
          deliberate.add(tag);
        }
        addWeight(negativeTagWeights, tag, magnitude / distinctTags.length);
      }
      continue;
    }

    positiveSignalCount += 1;

    if (
      signal.authorId &&
      signal.kind !== "ownPost" &&
      signal.kind !== "ownGust"
    ) {
      addWeight(authorWeights, signal.authorId, magnitude);
    }

    const distinctTags = [...new Set(signal.tags)].filter((tag) => {
      if (!tag) {
        return false;
      }
      if (signal.kind !== "search") {
        return true;
      }
      const day = (signal.createdAt ?? now).toISOString().slice(0, 10);
      const key = `${day}:${tag}`;
      if (seenSearchTopics.has(key)) {
        return false;
      }
      seenSearchTopics.add(key);
      return true;
    });
    for (const tag of distinctTags) {
      addWeight(tagWeights, tag, magnitude / distinctTags.length);
    }

    // Accumulate topic and entity affinities dynamically
    const categories = classifyTopicCategories(distinctTags);
    for (const [cat, count] of Object.entries(categories)) {
      if (count > 0) {
        addWeight(topicCounts, cat, count * magnitude);
      }
    }

    // Searches and configured interests do not imply a preferred media format.
    if (signal.kind === "search" || signal.kind === "interest") {
      // Format preferences come from observed content interactions.
    } else if (signal.hasVideo) {
      formatCounts.video += magnitude * 1.2;
    } else if (signal.hasAudio) {
      formatCounts.audio += magnitude;
    } else if (signal.hasImage) {
      formatCounts.image += magnitude;
    } else {
      formatCounts.text += magnitude * 0.8;
    }

    // Accumulate taste vector for high-intent signals (bookmark, amplify, comment, upvote)
    if (
      signal.kind !== "search" &&
      signal.createdAt &&
      now.getTime() - signal.createdAt.getTime() < 30 * 60_000
    ) {
      for (const tag of distinctTags) {
        addWeight(sessionTagWeights, tag, magnitude);
      }
    }
    if (
      embeddingModel &&
      signal.embeddingModel === embeddingModel &&
      signal.embedding &&
      signal.embedding.length === EMBEDDING_DIMENSION
    ) {
      tasteVectors.push(signal.embedding);
      tasteWeights.push(magnitude);
      if (
        signal.kind !== "search" &&
        signal.createdAt &&
        now.getTime() - signal.createdAt.getTime() < SESSION_WINDOW_MS
      ) {
        sessionVectors.push(signal.embedding);
        sessionWeights.push(magnitude);
      }
    }
  }

  // Format distribution
  const totalFormat =
    formatCounts.video +
    formatCounts.image +
    formatCounts.audio +
    formatCounts.text;
  const formatAffinities =
    totalFormat > 0
      ? {
          audio: formatCounts.audio / totalFormat,
          image: formatCounts.image / totalFormat,
          text: formatCounts.text / totalFormat,
          video: formatCounts.video / totalFormat,
        }
      : { audio: 0.1, image: 0.35, text: 0.25, video: 0.3 };

  // Topic distribution
  const totalTopic = Math.max(
    minimumMass,
    Object.values(topicCounts).reduce((a, b) => a + b, 0)
  );
  const topicAffinities: Record<string, number> = {};
  if (totalTopic > 0) {
    for (const [cat, count] of Object.entries(topicCounts)) {
      topicAffinities[cat] = count / totalTopic;
    }
  }

  // Taste vector centroid
  // Dual-tier taste: the long-term centroid is the anchor, and an in-session
  // centroid pulls it toward what the reader is doing right now. With no
  // session signals the long-term vector is returned untouched. With no
  // embeddings at all this stays a zero vector, which callers already treat as
  // "no signal" rather than as a missing field.
  const longTermVector = computeCentroid(tasteVectors, tasteWeights);
  const tasteVector =
    sessionVectors.length > 0
      ? blendVectors(
          longTermVector,
          computeCentroid(sessionVectors, sessionWeights),
          SESSION_VECTOR_WEIGHT
        )
      : longTermVector;

  // Dominant topic & preferred format summary
  let dominantTopic = "general";
  let maxTopicScore = 0;
  for (const [cat, score] of Object.entries(topicAffinities)) {
    if (score > maxTopicScore && score >= 0.15) {
      maxTopicScore = score;
      dominantTopic = cat;
    }
  }

  let preferredFormat: UserPersonaSummary["preferredFormat"] = "balanced";
  if (formatAffinities.video > 0.45) {
    preferredFormat = "video";
  } else if (formatAffinities.image > 0.45) {
    preferredFormat = "image";
  } else if (formatAffinities.text > 0.45) {
    preferredFormat = "text";
  } else if (formatAffinities.audio > 0.4) {
    preferredFormat = "audio";
  }

  const topTags = Object.entries(tagWeights)
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([tag]) => tag);

  const normalizedTagWeights = normalize(tagWeights, minimumMass);
  const kg = options?.knowledgeGraph ?? globalKnowledgeGraph;
  const expandedEntityWeights = kg.spreadingActivation(normalizedTagWeights);

  return {
    authorWeights: normalize(authorWeights, minimumMass),
    embeddingModel,
    expandedEntityWeights,
    formatAffinities,
    negativeAuthorWeights: saturateNegative(negativeAuthorWeights),
    negativeTagWeights: saturateNegative(negativeTagWeights),
    // A swipe can reflect timing or playback. Keep its ranking penalty but
    // require accumulated evidence comparable to an intentional rejection
    // before removing the whole subject from local exploration.
    incidentalSkips: Object.keys(negativeTagWeights).filter(
      (tag) =>
        !deliberate.has(tag) &&
        negativeTagWeights[tag] < Math.abs(SIGNAL_WEIGHTS.notInterested)
    ),
    sessionTagWeights: normalize(sessionTagWeights),
    signalCount: positiveSignalCount,
    summary: {
      dominantTopic,
      preferredFormat,
      topTags,
    },
    tagWeights: normalizedTagWeights,
    tasteVector,
    topicAffinities,
  };
}

type SkipEvidence = Pick<UserProfile, "incidentalSkips" | "negativeTagWeights">;

export function mergeIncidentalSkips(
  base: SkipEvidence,
  profile: SkipEvidence
) {
  const weakBase = new Set(base.incidentalSkips);
  const weakProfile = new Set(profile.incidentalSkips);
  return [...new Set([...weakBase, ...weakProfile])].filter(
    (tag) =>
      (!base.negativeTagWeights?.[tag] || weakBase.has(tag)) &&
      (!profile.negativeTagWeights?.[tag] || weakProfile.has(tag))
  );
}
