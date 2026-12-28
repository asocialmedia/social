import {
  isExplicitTagOrTopic,
  matchesAvoidedTopic,
  networkInterestScore,
} from "@asm/protocols/discovery";
import type { NetworkTopicScope } from "@asm/protocols/discovery";

import type {
  TrendingAuraUser,
  TrendingFeed,
  NetworkTopic,
  TrendingHashtag,
  TrendingItem,
  TrendingMention,
} from "./trending-actions";

export type {
  TrendingAuraUser,
  TrendingBlueskyTopic,
  TrendingHashtag,
  TrendingItem,
  TrendingMention,
} from "./trending-actions";

export function safeTrendLabel(value: string) {
  const tokens = value
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u);
  return !tokens.some(
    (token) =>
      isExplicitTagOrTopic(token) ||
      /^(?:pussy|goon(?:ing|er|ers)?|sluts?|nudes?|onlyfans|fetish|sex(?:ual)?|xxx|hentai|lewd|fansly|r18)$/u.test(
        token
      )
  );
}

function safeTrend(item: TrendingItem) {
  if (item.type === "mention") {
    return true;
  }
  if (item.type === "hashtag") {
    return safeTrendLabel(item.hashtag);
  }
  return safeTrendLabel(item.topic) && safeTrendLabel(item.displayName);
}

export function filterTrendingForInterests(
  items: TrendingItem[],
  interests: readonly string[],
  avoided: readonly string[],
  scope?: NetworkTopicScope
): TrendingItem[] {
  return items.filter((item) => {
    if (!safeTrend(item)) {
      return false;
    }
    let text: string;
    if (item.type === "hashtag") {
      text = item.hashtag;
    } else if ("topic" in item) {
      text = `${item.topic} ${item.displayName} ${item.description ?? ""}`;
    } else {
      text = `${item.displayName} ${item.username}`;
    }
    return (
      !matchesAvoidedTopic(text, [text], avoided) &&
      (!interests.length ||
        networkInterestScore(
          text,
          [text, ...("topic" in item ? (item.matchedInterests ?? []) : [])],
          interests,
          scope
        ) > 0)
    );
  });
}

// Picks the top aura users to show in the Trending card. Always preserves
// the highest aura members so the leaderboard accurately reflects top
// standing rather than excluding them when they also receive mentions.
//
// Lives outside trending-actions.ts because that module is a "use server"
// action file, where every export must be an async server action.
export function selectTopAuraUsers(
  topAura: TrendingAuraUser[],
  _mentions?: TrendingMention[]
): TrendingAuraUser[] {
  return topAura.slice(0, 3);
}

// Interleaves network topics into the trending list without disturbing
// the relative order of existing ASM trending items (hashtags and mentions).
// Keep the top two local rows. With all three external sources present,
// alternate after that so the third source still fits in seven visible rows.
export function weaveTrendingItems(
  asmItems: (TrendingHashtag | TrendingMention)[],
  networkTopics: NetworkTopic[],
  maxItems = 7
): TrendingItem[] {
  if (networkTopics.length === 0) {
    return asmItems.slice(0, maxItems);
  }
  if (asmItems.length === 0) {
    return networkTopics.slice(0, maxItems);
  }

  const result: TrendingItem[] = [];
  let asmIndex = 0;
  let networkIndex = 0;
  const mixed = new Set(networkTopics.map((topic) => topic.source)).size >= 3;

  while (
    result.length < maxItems &&
    (asmIndex < asmItems.length || networkIndex < networkTopics.length)
  ) {
    for (
      let i = 0;
      i < (mixed && networkIndex > 0 ? 1 : 2) &&
      asmIndex < asmItems.length &&
      result.length < maxItems;
      i += 1
    ) {
      const nextAsm = asmItems[asmIndex];
      asmIndex += 1;
      if (nextAsm) {
        result.push(nextAsm);
      }
    }
    if (networkIndex < networkTopics.length && result.length < maxItems) {
      const nextBsky = networkTopics[networkIndex];
      networkIndex += 1;
      if (nextBsky) {
        result.push(nextBsky);
      }
    }
    if (asmIndex >= asmItems.length) {
      while (networkIndex < networkTopics.length && result.length < maxItems) {
        const remainingBsky = networkTopics[networkIndex];
        networkIndex += 1;
        if (remainingBsky) {
          result.push(remainingBsky);
        }
      }
      break;
    }
  }

  return result;
}

function sourceOf(item: TrendingItem) {
  if (item.type === "hashtag") {
    return "hashtags";
  }
  return item.type === "mention" ? "mentions" : item.source;
}

export function mergeTrendingFeed(
  previous: TrendingFeed | undefined,
  fresh: TrendingFeed
): TrendingFeed {
  if (!previous || !fresh.unavailable.length) {
    return { ...fresh, items: fresh.items.filter(safeTrend) };
  }
  const retained = previous.items.filter((item) =>
    fresh.unavailable.includes(sourceOf(item))
  );
  const seen = new Set<string>();
  const items = [...fresh.items, ...retained].filter((item) => {
    if (!safeTrend(item)) {
      return false;
    }
    let id: string;
    if (item.type === "hashtag") {
      id = item.hashtag;
    } else if (item.type === "mention") {
      id = item.userId;
    } else {
      id = item.topic;
    }
    const key = `${"topic" in item ? item.source : item.type}:${id.toLowerCase()}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  return {
    ...fresh,
    items: weaveTrendingItems(
      items.filter(
        (item) => item.type === "mention" || item.type === "hashtag"
      ),
      items.filter((item) => "topic" in item),
      30
    ),
    topAura: fresh.unavailable.includes("aura")
      ? previous.topAura
      : fresh.topAura,
  };
}
