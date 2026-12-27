import { isFeedPromotion } from "@asm/protocols/discovery";
import type { WorldStory } from "@asm/ui/lib/world-stories";

// RSS titles and summaries are both publisher copy. Keep the destination separate
// so a link never supplies a call to action or a synthetic trailing URL.
export function worldPromotionPost(story: WorldStory) {
  return {
    id: `world:${story.key}`,
    userId: `world:${story.source}`,
    content: [story.title, story.summary].filter(Boolean).join("\n"),
    externalLink: {
      url: story.url,
      title: story.title,
      thumbnailUrl: story.image,
    },
  };
}

const disclosure =
  /^(?:sponsored(?: content| post| article)?|advertorial|paid (?:post|partnership|content|advertisement))$/iu;
const disclosurePrefix =
  /^(?:\[(?:ad|sponsored|advertorial|paid post)\]|(?:sponsored(?: content| post| article)?|advertorial|paid (?:post|partnership|content|advertisement))\s*[:|])/iu;

// Publisher editions are immutable. Cache only the deterministic check, never a
// viewer's decision or a Redis miss. An edited entry has a new object identity.
const promotions = new WeakMap<WorldStory, boolean>();
export function isWorldPromotion(story: WorldStory) {
  const cached = promotions.get(story);
  if (cached !== undefined) {
    return cached;
  }
  const result =
    story.tags.some((tag) => disclosure.test(tag.trim())) ||
    disclosurePrefix.test(story.title.trim()) ||
    disclosurePrefix.test(story.summary.trim()) ||
    isFeedPromotion(worldPromotionPost(story));
  promotions.set(story, result);
  return result;
}
