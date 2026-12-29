import type { ExternalPost } from "./contracts";

function canonicalTopic(value: string): string {
  return value.normalize("NFKC").toLowerCase().trim().replace(/^#+/u, "");
}

export function externalPostTopics(post: ExternalPost): string[] {
  return [
    ...new Set(
      [...(post.tags ?? []), ...(post.facets?.tags ?? [])]
        .map(canonicalTopic)
        .filter((tag) => tag.length >= 2 && tag.length <= 80)
    ),
  ].slice(0, 40);
}

export function mergeTopicWeights(
  ...maps: (Record<string, number> | undefined)[]
): Record<string, number> {
  const result: Record<string, number> = Object.create(null);
  for (const map of maps) {
    for (const [raw, weight] of Object.entries(map ?? {})) {
      const topic = canonicalTopic(raw);
      if (topic && Number.isFinite(weight)) {
        result[topic] = (result[topic] ?? 0) + weight;
      }
    }
  }
  return result;
}

const topicPatterns = new Map<string, RegExp>();

function topicPattern(topic: string): RegExp {
  const existing = topicPatterns.get(topic);
  if (existing) {
    return existing;
  }
  const escaped = topic.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `(?:^|[^\\p{L}\\p{N}_])${escaped}(?=$|[^\\p{L}\\p{N}_])`,
    "u"
  );
  if (topicPatterns.size >= 512) {
    topicPatterns.delete(topicPatterns.keys().next().value ?? "");
  }
  topicPatterns.set(topic, pattern);
  return pattern;
}

// A reaction asset can describe an animation unrelated to the caption.
// Recognize attachment metadata by its structure independently of the host.
export function discoveryLinkText(post: ExternalPost) {
  const link = post.externalLink;
  if (
    !link ||
    /^\s*alt\s*:/iu.test(link.description ?? "") ||
    /\.(?:gifv?|webp|mp4)(?:$|[?#])/iu.test(link.url)
  ) {
    return "";
  }
  // Preview descriptions often advertise unrelated site-wide content.
  // They still participate in moderation, but titles carry discovery evidence.
  return link.title ?? "";
}

function linkDomains(post: ExternalPost): string[] {
  return [
    ...(post.facets?.links ?? []),
    ...(post.externalLink ? [post.externalLink.url] : []),
  ].flatMap((link) => {
    try {
      return [new URL(link).hostname.replace(/^www\./u, "")];
    } catch {
      return [];
    }
  });
}

// Author-declared topics are stronger than incidental text or descriptive alt text.
// Quotes and author bios do not silently become topics of this post.
export function externalTopicMatch(
  post: ExternalPost,
  rawTopic: string
): number {
  return createExternalTopicMatcher(post)(rawTopic);
}

// Prepare each post once instead of normalizing its text and media for every persona term.
export function createExternalTopicMatcher(
  post: ExternalPost
): (topic: string) => number {
  const tags = new Set(externalPostTopics(post));
  const text = post.text.normalize("NFKC").toLowerCase();
  const linkText = discoveryLinkText(post).normalize("NFKC").toLowerCase();
  const altTexts = post.media.map((media) =>
    media.alt.normalize("NFKC").toLowerCase()
  );
  const domains = new Set(linkDomains(post));
  return (rawTopic) => {
    const topic = canonicalTopic(rawTopic);
    if (topic.length < 2 || topic.length > 80) {
      return 0;
    }
    if (tags.has(topic)) {
      return 1;
    }
    // Most persona terms are absent. Avoid compiling and running Unicode expressions for those misses.
    const inText = text.includes(topic);
    const inLink = linkText.includes(topic);
    const inAlt = altTexts.some((alt) => alt.includes(topic));
    if (!inText && !inLink && !inAlt) {
      return domains.has(topic) ? 0.25 : 0;
    }
    const pattern = topicPattern(topic);
    if (inText && pattern.test(text)) {
      return 0.7;
    }
    if (inLink && pattern.test(linkText)) {
      return 0.5;
    }
    if (inAlt && altTexts.some((alt) => pattern.test(alt))) {
      return 0.35;
    }
    return domains.has(topic) ? 0.25 : 0;
  };
}

interface RegionalContext {
  language: string;
  region?: string;
  names: string[];
}
const regions = new Map<string, RegionalContext | null>();

function regionContext(locale: string) {
  const cached = regions.get(locale);
  if (cached !== undefined) {
    return cached;
  }
  let result: RegionalContext | null = null;
  try {
    const { language, region } = new Intl.Locale(locale);
    const names = new Set<string>();
    if (region) {
      for (const lang of new Set([language, "en"])) {
        const label = new Intl.DisplayNames([lang], {
          type: "region",
          fallback: "none",
        }).of(region);
        if (label && label !== region) {
          names.add(canonicalTopic(label));
        }
      }
    }
    result = { language, region, names: [...names] };
  } catch {
    // Undeclared or malformed locales provide no regional evidence.
  }
  if (regions.size >= 128) {
    regions.clear();
  }
  regions.set(locale, result);
  return result;
}

// Use localized region names and declared regional languages consistently
// across retrieval and ranking. An author's profile never supplies location.
export function externalRegionalRelevance(
  post: ExternalPost,
  locale: string
): number {
  const preference = regionContext(locale);
  if (!preference?.region) {
    return 0;
  }
  const content = [
    post.text,
    ...externalPostTopics(post),
    discoveryLinkText(post),
  ]
    .join(" ")
    .normalize("NFKC")
    .toLowerCase();
  if (
    preference.names.some(
      (term) => content.includes(term) && topicPattern(term).test(content)
    )
  ) {
    return 2;
  }
  return post.languages.some((language) => {
    const declared = regionContext(language);
    return (
      declared?.region === preference.region &&
      declared?.language === preference.language
    );
  })
    ? 1
    : 0;
}

// Keep label eligibility independent of hashtag matching and moderation preferences.
export function isAiDeclarationLabel(value: string): boolean {
  return /^ai[-_ ]?generated(?:[-_ ](?:content|media))?$/iu.test(value.trim());
}

export type ExternalAiSource =
  | "bluesky-label"
  | "bluesky-tag"
  | "mastodon-tag"
  | "mastodon-label";

type AiPost = Pick<ExternalPost, "labels"> &
  Partial<
    Pick<
      ExternalPost,
      | "source"
      | "selfLabels"
      | "aiGenerated"
      | "tags"
      | "facets"
      | "text"
      | "warning"
    >
  >;

// Match whole generation tags only. Generic AI discussion, alt text, profile
// labels and quoted posts do not describe how this post was made.
function generationTag(value: string) {
  return /^(?:ai(?:generated(?:content|media|art|images?|videos?|music)?|art|artwork|images?|videos?|illustration|music)|generatedbyai|madewithai)$/u.test(
    canonicalTopic(value).replaceAll(/[-_ ]/gu, "")
  );
}

function hasGenerationHashtag(text?: string) {
  if (!text || !/[#＃]/u.test(text)) {
    return false;
  }
  const hashtags = /(?:^|[\s([{“‘"',])#(?<tag>[\p{L}\p{N}\p{M}_-]+)/gu;
  for (const match of text.normalize("NFKC").matchAll(hashtags)) {
    if (match.groups?.tag && generationTag(match.groups.tag)) {
      return true;
    }
  }
  return false;
}

export function externalAiBadge(post: AiPost) {
  if (post.warning) {
    return;
  }
  const mastodon = post.source === "mastodon";
  const declared =
    post.aiGenerated === true ||
    [post.labels, post.selfLabels].some(
      (labels) =>
        Array.isArray(labels) &&
        labels.some(
          (label) => typeof label === "string" && isAiDeclarationLabel(label)
        )
    );
  if (declared) {
    return {
      aiGenerated: true,
      aiGeneratedSource: mastodon ? "mastodon-label" : "bluesky-label",
    } as const;
  }
  const tagged = [post.tags, post.facets?.tags].some(
    (tags) =>
      Array.isArray(tags) &&
      tags.some((tag) => typeof tag === "string" && generationTag(tag))
  );
  if (tagged || hasGenerationHashtag(post.text)) {
    return {
      aiGenerated: true,
      aiGeneratedSource: mastodon ? "mastodon-tag" : "bluesky-tag",
    } as const;
  }
}

export function externalAiDeclaration(post: AiPost): boolean {
  return Boolean(externalAiBadge(post));
}

export function aiBadgeInfo(source?: ExternalAiSource) {
  if (!source) {
    return {
      label: "AI-generated content",
      explanation:
        "This media’s provenance declares AI generation or AI editing.",
    };
  }
  const network = source.startsWith("mastodon") ? "Mastodon" : "Bluesky";
  const kind = source.endsWith("-tag") ? "tag" : "label";
  return {
    label: `AI-generated content (${network} ${kind})`,
    explanation: `This ${network} post carries an AI-generated ${kind}. This is a content declaration, not verified media provenance.`,
  };
}

// Concealed and compact parent previews bypass the gallery and need one inline marker.
export function parentPreviewAiBadge(
  parent: {
    attachments?: readonly {
      aiGenerated?: boolean | null;
      aiGeneratedSource?: ExternalAiSource;
    }[];
    explicitContent?: boolean;
  },
  external?: AiPost,
  compact = false
) {
  if (!compact && !parent.explicitContent && parent.attachments?.length) {
    return;
  }
  if (external) {
    return externalAiBadge(external);
  }
  return parent.attachments?.find(
    (attachment) => attachment.aiGenerated === true
  );
}

// Older persisted presentation rows can retain the source declaration but
// lack the attachment flag. Only repair media belonging to this exact post.
export function restoreExternalAiBadges<
  T extends {
    id: string;
    aiGenerated?: boolean | null;
    aiGeneratedSource?: ExternalAiSource;
  },
>(post: {
  id: string;
  external?: ExternalPost;
  attachments?: T[];
}): T[] | undefined {
  const { attachments, external } = post;
  if (
    !external ||
    external.id !== post.id ||
    !Array.isArray(attachments) ||
    !Array.isArray(external.media)
  ) {
    return;
  }
  const badge = externalAiBadge(external);
  if (!badge) {
    return;
  }
  let repaired: T[] | undefined;
  for (const [index, media] of attachments.entries()) {
    if (
      !media ||
      (media.aiGenerated === true &&
        media.aiGeneratedSource === badge.aiGeneratedSource) ||
      !external.media.some((source) => source.url === media.id)
    ) {
      continue;
    }
    repaired ??= [...attachments];
    repaired[index] = {
      ...media,
      ...badge,
    };
  }
  return repaired;
}
