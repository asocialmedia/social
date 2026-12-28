import { containsLemmyShare } from "@asm/ui/lib/lemmy-share";
import type { WorldStory } from "@asm/ui/lib/world-stories";

import type {
  ComposerDraft,
  ComposerMode,
  HnShareDraft,
} from "../state/composer-store";

export type ComposerContext =
  | { kind: "global" | "reply" }
  | { kind: "world"; story: WorldStory }
  | { kind: "lemmy"; url: string }
  | { kind: "hn"; story: HnShareDraft }
  | { kind: "community"; community: { id: string; slug: string } }
  | { kind: "share"; source: NonNullable<ComposerDraft["communityShare"]> };

function hnCaption(story: HnShareDraft): string {
  return `Sharing: "${story.title}"`;
}

export function removeHnStory(draft: ComposerDraft): ComposerDraft {
  return {
    ...draft,
    hnStory: undefined,
    text:
      draft.hnStory && draft.text === hnCaption(draft.hnStory)
        ? ""
        : draft.text,
  };
}

export function removeWorldStory(draft: ComposerDraft): ComposerDraft {
  return {
    ...draft,
    worldStory: undefined,
  };
}

export function draftWithContext(
  draft: ComposerDraft,
  context: ComposerContext
): ComposerDraft {
  const cleared = {
    ...removeHnStory(draft),
    communityId: undefined,
    communityShare: undefined,
    communitySharePostId: undefined,
    communitySlug: undefined,
    hnStory: undefined,
    worldStory: undefined,
  };
  switch (context.kind) {
    case "lemmy": {
      const text = cleared.text.trimEnd();
      return {
        ...cleared,
        text: containsLemmyShare(text, context.url)
          ? text
          : [text, context.url].filter(Boolean).join("\n"),
      };
    }
    case "world": {
      return {
        ...cleared,
        worldStory: context.story,
      };
    }
    case "community": {
      return {
        ...cleared,
        communityId: context.community.id,
        communitySlug: context.community.slug,
      };
    }
    case "share": {
      return {
        ...cleared,
        communityShare: context.source,
        communitySharePostId: context.source.sourcePostId,
      };
    }
    case "hn": {
      return {
        ...cleared,
        hnStory: context.story,
        text: cleared.text.trim() ? cleared.text : hnCaption(context.story),
      };
    }
    default: {
      return cleared;
    }
  }
}

// A reply target forces post mode (responses are always posts): opening with
// a reply pins the mode, so a later setMode("gust") — including the
// draft-hydration path — must not produce mode=="gust" with a reply set.
export function resolveComposerMode(
  replying: boolean,
  requested: ComposerMode
): ComposerMode {
  return replying ? "post" : requested;
}

export function hasFleetContent(
  draft: ComposerDraft,
  mediaCount: number
): boolean {
  return Boolean(
    draft.text.trim() ||
    mediaCount > 0 ||
    draft.hnStory ||
    draft.worldStory ||
    draft.communitySharePostId
  );
}

export function draftForComposerOpen(
  draft: ComposerDraft,
  mode: ComposerMode,
  replying: boolean
): ComposerDraft {
  if (replying || mode === "gust") {
    return draftWithContext(draft, { kind: replying ? "reply" : "global" });
  }
  let context: ComposerContext = { kind: "global" };
  if (draft.worldStory) {
    context = { kind: "world", story: draft.worldStory };
  } else if (draft.hnStory) {
    context = { kind: "hn", story: draft.hnStory };
  }
  return draftWithContext(draft, context);
}

export function composerPublishContext(draft: ComposerDraft, replyId?: string) {
  return {
    communityId:
      replyId || draft.communitySharePostId ? undefined : draft.communityId,
    communitySharePostId: replyId ? undefined : draft.communitySharePostId,
    hnStory: replyId ? undefined : draft.hnStory,
    parentPostId: replyId,
    worldStory:
      replyId || !draft.worldStory
        ? undefined
        : {
            author: draft.worldStory.author,
            comments: draft.worldStory.comments,
            discussion: draft.worldStory.discussion,
            image: draft.worldStory.image,
            key: draft.worldStory.key,
            points: draft.worldStory.points,
            published: draft.worldStory.published,
            source: draft.worldStory.source,
            summary: draft.worldStory.summary,
            title: draft.worldStory.title,
            url: draft.worldStory.url,
          },
  };
}
