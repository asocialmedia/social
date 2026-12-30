import { isFeedPromotion } from "@asm/protocols/discovery";
import type { WorldStory } from "@asm/ui/lib/world-stories";

// RSS titles and summaries are both publisher copy. Keep the destination separate
// so a link never supplies a call to action or a synthetic trailing URL.
function createWorldPost(story: WorldStory) {
  return Object.freeze({
    id: `world:${story.key}`,
    userId: `world:${story.source}`,
    content: [story.title, story.summary].filter(Boolean).join("\n"),
    externalLink: Object.freeze({
      url: story.url,
      title: story.title,
      thumbnailUrl: story.image,
    }),
  });
}

// The per-revision input carries no viewer, classifier or dismissal state.
interface PublisherInput {
  key: string;
  source: WorldStory["source"];
  summary: string;
  post: ReturnType<typeof createWorldPost>;
  promotional?: boolean;
}
const inputs = new WeakMap<WorldStory, PublisherInput>();
function publisherInput(story: WorldStory): PublisherInput {
  const cached = inputs.get(story);
  if (
    cached &&
    cached.key === story.key &&
    cached.source === story.source &&
    cached.summary === story.summary &&
    cached.post.externalLink.title === story.title &&
    cached.post.externalLink.url === story.url &&
    cached.post.externalLink.thumbnailUrl === story.image
  ) {
    return cached;
  }
  const input = {
    key: story.key,
    source: story.source,
    summary: story.summary,
    post: createWorldPost(story),
  };
  inputs.set(story, input);
  return input;
}

export function worldPromotionPost(story: WorldStory) {
  return publisherInput(story).post;
}

const disclosure =
  /^(?:sponsored(?: content| post| article)?|advertorial|paid (?:post|partnership|content|advertisement))$/iu;
const disclosurePrefix =
  /^(?:\[(?:ad|sponsored|advertorial|paid post)\]|(?:sponsored(?: content| post| article)?|advertorial|paid (?:post|partnership|content|advertisement))\s*[:|])/iu;

export function isWorldPromotion(story: WorldStory) {
  // Tags can change independently of the revision sent for classification.
  if (story.tags.some((tag) => disclosure.test(tag.trim()))) {
    return true;
  }
  const input = publisherInput(story);
  input.promotional ??=
    disclosurePrefix.test(story.title.trim()) ||
    disclosurePrefix.test(story.summary.trim()) ||
    isFeedPromotion(input.post);
  return input.promotional;
}
