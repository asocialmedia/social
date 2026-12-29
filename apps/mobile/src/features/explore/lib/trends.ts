import { z } from "zod";

const profile = z.object({
  avatarUrl: z.string().nullish(),
  badge: z.string().nullish(),
  badges: z.array(z.string()).optional(),
  displayName: z.string().nullish(),
  username: z.string().min(1),
});
const auraProfile = profile.extend({
  type: z.literal("aura"),
  aura: z.number(),
});
const trend = z.discriminatedUnion("type", [
  profile.extend({ type: z.literal("mention"), count: z.number() }),
  auraProfile,
  z.object({
    type: z.literal("hashtag"),
    hashtag: z.string().min(1),
    count: z.number(),
  }),
  z.object({
    type: z.literal("coverage_topic"),
    source: z.enum(["mastodon", "rss"]),
    topic: z.string().min(1),
    displayName: z.string(),
    description: z.string(),
    link: z.url().refine((value) => value.startsWith("https://")),
  }),
  z.object({
    type: z.literal("bluesky_topic"),
    topic: z.string().min(1),
    displayName: z.string().optional(),
    description: z.string().nullish(),
  }),
]);
export const trendsSchema = z.object({
  items: z.array(trend),
  topAura: z.array(auraProfile),
  unavailable: z.array(z.string()),
});
export function trendLink(item: z.infer<typeof trend>) {
  switch (item.type) {
    case "hashtag": {
      const tag = item.hashtag.replace(/^#/, "");
      return {
        kind: "tag",
        target: tag,
        label: `#${tag}`,
        context: `${item.count} posts`,
      } as const;
    }
    case "coverage_topic": {
      return {
        kind: "topic",
        target: item.link,
        label: item.displayName,
        context: item.description,
      } as const;
    }
    case "bluesky_topic": {
      return {
        kind: "topic",
        target: `https://bsky.app/search?q=${encodeURIComponent(item.topic)}`,
        label: item.displayName || item.topic,
        context: "Bluesky",
      } as const;
    }
    case "mention": {
      return {
        kind: "user",
        target: item.username,
        label: `@${item.username}`,
        context: `${item.count} ${item.count === 1 ? "mention" : "mentions"}`,
      } as const;
    }
    default: {
      return {
        kind: "user",
        target: item.username,
        label: `@${item.username}`,
        context: `${item.aura} aura`,
      } as const;
    }
  }
}

export type Trends = z.infer<typeof trendsSchema>;
// Local items and network topics alternate. Always fit the first round of
// distinct sources in the collapsed list, including the last publisher.
export function trendPreviewLimit(topics: Trends["items"]) {
  const origins = new Set(
    topics.flatMap((row) => {
      if (row.type === "coverage_topic") {
        return [row.source];
      }
      return row.type === "bluesky_topic" ? ["bluesky"] : [];
    })
  );
  return Math.max(3, origins.size * 2);
}

const sources = {
  hashtag: "hashtags",
  mention: "mentions",
  bluesky_topic: "bluesky",
  aura: "aura",
};

export function mergeTrends(
  previous: Trends | undefined,
  fresh: Trends
): Trends {
  if (!previous || !fresh.unavailable.length) {
    return fresh;
  }
  const retained = previous.items.filter((item) =>
    fresh.unavailable.includes(
      item.type === "coverage_topic" ? item.source : sources[item.type]
    )
  );
  const seen = new Set<string>();
  const items = [...fresh.items, ...retained].filter((item) => {
    const id = `${item.type}:${trendLink(item).target.toLowerCase()}`;
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  });
  return {
    ...fresh,
    items: items.slice(0, 30),
    topAura: fresh.unavailable.includes("aura")
      ? previous.topAura
      : fresh.topAura,
  };
}
