export const QUICK_MESSAGE_REACTIONS = ["❤️", "👍", "😂", "😮", "😢"] as const;

export const REACTION_CATEGORIES = [
  { id: 0, label: "Smileys" },
  { id: 1, label: "People" },
  { id: 3, label: "Nature" },
  { id: 4, label: "Food" },
  { id: 5, label: "Travel" },
  { id: 6, label: "Activities" },
  { id: 7, label: "Objects" },
  { id: 8, label: "Symbols" },
  { id: 9, label: "Flags" },
] as const;

export const REACTION_SKIN_TONES = [
  "Default",
  "Light",
  "Medium-light",
  "Medium",
  "Medium-dark",
  "Dark",
] as const;

export interface ReactionEmoji {
  emoji: string;
  label: string;
  group: number;
  search: string;
  variants: readonly { emoji: string; label: string }[];
}

export interface ReactionCatalog {
  artwork?: (emoji: string) => number | string | undefined;
  emojis: readonly ReactionEmoji[];
  allowed: ReadonlySet<string>;
}

let catalogPromise: Promise<ReactionCatalog> | undefined;

// Keep the Unicode dataset out of the transcript's initial bundle.
export function loadReactionCatalog(): Promise<ReactionCatalog> {
  catalogPromise ??= readReactionCatalog();
  return catalogPromise;
}

// The server only needs Unicode. The picker resolves local Expo resources or
// content-hashed Next image URLs on demand, without embedding image bytes in JS.
export async function loadPickerCatalog(): Promise<ReactionCatalog> {
  const [catalog, images] = await Promise.all([
    loadReactionCatalog(),
    import("@asm/config/emoji-images.generated.js").catch(() => { /* empty */ }),
  ]);
  if (!images) {
    return catalog;
  }
  return {
    ...catalog,
    artwork(emoji) {
      const asset = images.emojiImage(emoji);
      if (typeof asset === "number" || !asset) {
        return asset;
      }
      return "default" in asset ? asset.default.src : asset.src;
    },
  };
}

async function readReactionCatalog(): Promise<ReactionCatalog> {
  try {
    const [{ default: data }, { default: codes }] = await Promise.all([
      import("emojibase-data/en/compact.json"),
      import("emojibase-data/en/shortcodes/emojibase.json"),
    ]);
    const emojis: ReactionEmoji[] = [];
    const allowed = new Set<string>();
    for (const entry of data) {
      if (entry.group === undefined || entry.group === 2) {
        continue;
      }
      const variants = (entry.skins ?? []).map((skin) => ({
        emoji: skin.unicode,
        label: skin.label,
      }));
      allowed.add(entry.unicode);
      for (const variant of variants) {
        allowed.add(variant.emoji);
      }
      const aliases = codes[entry.hexcode] ?? [];
      emojis.push({
        emoji: entry.unicode,
        group: entry.group,
        label: entry.label,
        search: normalizeEmojiSearch(
          [
            entry.label,
            ...(entry.tags ?? []),
            ...(Array.isArray(aliases) ? aliases : [aliases]),
          ].join(" ")
        ),
        variants,
      });
    }
    return { allowed, emojis };
  } catch (error) {
    catalogPromise = undefined;
    throw error;
  }
}

function normalizeEmojiSearch(value: string): string {
  return value
    .toLowerCase()
    .replaceAll("\uFE0F", "")
    .replaceAll(/[:_-]/gu, " ")
    .trim();
}

export function searchReactionEmojis(
  catalog: ReactionCatalog,
  query: string,
  group: number,
  tone = 0
): readonly ReactionEmoji[] {
  const tokens = normalizeEmojiSearch(query).split(/\s+/u).filter(Boolean);
  const exact = query.trim().replaceAll("\uFE0F", "");
  return catalog.emojis.flatMap((entry) => {
    const exactVariant = exact
      ? entry.variants.find(
          (variant) => variant.emoji.replaceAll("\uFE0F", "") === exact
        )
      : undefined;
    if (tokens.length > 0) {
      if (
        !exactVariant &&
        entry.emoji.replaceAll("\uFE0F", "") !== exact &&
        !tokens.every((token) => entry.search.includes(token))
      ) {
        return [];
      }
    } else if (entry.group !== group) {
      return [];
    }
    const variant = exactVariant ?? entry.variants[tone - 1];
    return [
      variant
        ? { ...entry, emoji: variant.emoji, label: variant.label }
        : entry,
    ];
  });
}
