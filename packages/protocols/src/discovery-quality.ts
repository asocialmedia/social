import type { ExternalPost } from "./contracts";
import { discoveryLinkText } from "./post-metadata";

// Declared interests scope eligibility; actual activity is needed before quietly engaged posts join discovery.
export function isDiscoveryColdStart(
  interests: readonly string[],
  profile: {
    authorWeights?: Record<string, number>;
    tagWeights?: Record<string, number>;
    topicAffinities?: Record<string, number>;
    sessionTagWeights?: Record<string, number>;
  } = {},
  signalCount?: number
): boolean {
  if (signalCount !== undefined) {
    return signalCount < 3;
  }
  return (
    interests.length === 0 &&
    !Object.values(profile.authorWeights ?? {}).some(
      (weight) => Number.isFinite(weight) && weight >= 1
    ) &&
    ![
      profile.tagWeights,
      profile.topicAffinities,
      profile.sessionTagWeights,
    ].some((weights) =>
      Object.values(weights ?? {}).some(
        (weight) => Number.isFinite(weight) && weight >= 0.15
      )
    )
  );
}

// Keep discovery useful in isolation. A direct search, conversation, bookmark
// or author page can still show the item in its original context.
export function discoveryContextGap(post: ExternalPost) {
  const body = post.text
    .normalize("NFKC")
    .replaceAll(/https?:\/\/\S+|@\S+/giu, " ");
  const tags = body.match(/#[\p{L}\p{N}\p{M}_]+/gu) ?? [];
  const letters = body
    .replaceAll(/#[\p{L}\p{N}\p{M}_]+/gu, " ")
    .replaceAll(/[^\p{L}\p{N}]/gu, "").length;
  if (
    (!letters && tags.length >= 5) ||
    (tags.length >= 10 && letters < tags.length)
  ) {
    return "tag_list";
  }
  if (
    post.replyTo &&
    !post.media.length &&
    !post.quote &&
    !discoveryLinkText(post) &&
    letters < 24
  ) {
    return "short_reply";
  }
}

type LanguageRanker = (
  sample: string,
  options: { minLength: number }
) => [string, number][];
// Repeated watches and pagination reuse the same captions. Retain only an
// opaque digest and language probabilities. Each viewer still uses their
// own language choices and the post's current declaration.
export function cacheCaptionRanks(
  rank: LanguageRanker,
  digest: (body: string) => string,
  clock = Date.now
): LanguageRanker {
  const cache = new Map<
    string,
    { until: number; values: ReturnType<LanguageRanker> }
  >();
  return (body, options) => {
    const key = `${options.minLength}:${digest(body)}`;
    const at = clock();
    const existing = cache.get(key);
    if (existing && existing.until > at) {
      return existing.values;
    }
    const scores = rank(body, options);
    const peak = scores[0]?.[1] ?? 0;
    const values = scores.filter(
      ([, score], i) => i < 2 || score >= peak - 0.35
    );
    if (cache.size >= 2048) {
      cache.delete(cache.keys().next().value ?? "");
    }
    cache.set(key, { until: at + 300_000, values });
    return values;
  };
}

const languageNames = new Map<string, string>();
function canonicalLanguage(code: string) {
  const cached = languageNames.get(code);
  if (cached) {
    return cached;
  }
  const lang = new Intl.Locale(code).language;
  languageNames.set(code, lang);
  return lang;
}

// A declaration can rule a language out. A sufficiently long caption can
// also contradict a client default. Keep uncertain and multilingual text.
export function matchesCaptionLanguage(
  text: string,
  languages: readonly string[],
  preferences: readonly string[],
  rank: LanguageRanker
) {
  if (
    !preferences.length ||
    preferences.some((value) => !value || value === "auto" || value === "all")
  ) {
    return true;
  }
  const preferred = new Set(
    preferences.map((value) => value.toLowerCase().split("-")[0])
  );
  if (
    languages.length &&
    !languages.some((value) => preferred.has(value.toLowerCase().split("-")[0]))
  ) {
    return false;
  }
  const body = text
    .slice(0, 1200)
    .normalize("NFKC")
    .replaceAll(/https?:\/\/\S+|@\S+|#[\p{L}\p{N}\p{M}_]+/giu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim()
    .slice(0, 500);
  const minimum = languages.length ? 64 : 48;
  const letters = body.replaceAll(/[^\p{L}]/gu, "").length;
  if (letters < minimum) {
    return true;
  }
  const ranking = rank(body, { minLength: minimum });
  const [first, second] = ranking;
  if (
    !first ||
    first[0] === "und" ||
    (second && first[1] - second[1] < (languages.length ? 0.1 : 0.08))
  ) {
    return true;
  }
  const detected = canonicalLanguage(first[0]);
  if (preferred.has(detected) || detected.length !== 2) {
    return true;
  }
  // Allow greater uncertainty on shorter captions and when the publisher
  // explicitly selected a matching language.
  const margin = Math.max(
    0.2,
    Math.sqrt(minimum / letters) * (languages.length ? 0.25 : 0.23)
  );
  for (const [code, score] of ranking) {
    if (first[1] - score > margin) {
      break;
    }
    if (preferred.has(canonicalLanguage(code))) {
      return true;
    }
  }
  return false;
}
