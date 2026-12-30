import { expect, test } from "bun:test";

import { lemmyShareContent } from "@asm/ui/lib/lemmy-share";

import type { ComposerDraft } from "../state/composer-store";
import {
  composerPublishContext,
  draftForComposerOpen,
  draftWithContext,
  hasFleetContent,
  removeHnStory,
  resolveComposerMode,
} from "./composer-context";

const draft: ComposerDraft = { mentions: [], tags: [], text: "" };
const story = {
  descendants: 4,
  score: 20,
  storyId: 123,
  title: "Story without an external URL",
};

test("normal compose clears a previous community destination and Gust clears fleet-only embeds", () => {
  const previous = {
    ...draft,
    communityId: "old",
    communitySharePostId: "source",
    hnStory: story,
    text: "My thoughts",
  };
  const fleet = draftForComposerOpen(previous, "post", false);
  expect(fleet.communityId).toBeUndefined();
  expect(fleet.communitySharePostId).toBeUndefined();
  expect(fleet.hnStory).toEqual(story);
  const gust = draftForComposerOpen(previous, "gust", false);
  expect(gust.hnStory).toBeUndefined();
  expect(gust.text).toBe("My thoughts");
  expect(draftForComposerOpen(previous, "post", true).hnStory).toBeUndefined();
});

test("an attached Hacker News story enables a fleet without a caption", () => {
  const next = draftWithContext(
    { ...draft, communityId: "old" },
    { kind: "hn", story }
  );
  expect(next.text).toBe(`Sharing: "${story.title}"`);
  expect(hasFleetContent({ ...next, text: "" }, 0)).toBe(true);
  expect(composerPublishContext(next).hnStory).toEqual(story);
  expect(next.communityId).toBeUndefined();
  expect(hasFleetContent(removeHnStory(next), 0)).toBe(false);
  expect(removeHnStory({ ...next, text: "My own caption" }).text).toBe(
    "My own caption"
  );
});

test("a community reshare publishes to the global feed with source attribution", () => {
  const next = draftWithContext(
    { ...draft, communityId: "source-community", hnStory: story },
    {
      kind: "share",
      source: {
        name: "ASM",
        slug: "asocialmedia",
        sourcePostId: "source-post",
      },
    }
  );
  expect(hasFleetContent(next, 0)).toBe(true);
  expect(next.communityShare?.slug).toBe("asocialmedia");
  expect(composerPublishContext(next)).toEqual({
    communityId: undefined,
    communitySharePostId: "source-post",
    hnStory: undefined,
    parentPostId: undefined,
    worldStory: undefined,
  });
  expect(
    composerPublishContext({ ...next, communityId: "legacy-source" })
      .communityId
  ).toBeUndefined();
});

test("responding clears previous publishing targets while keeping the author's draft", () => {
  const previous = {
    ...draft,
    communityId: "old-community",
    communitySharePostId: "old-source",
    hnStory: story,
    tags: ["native"],
    text: "My thoughts",
  };
  const next = draftWithContext(previous, { kind: "reply" });
  expect(next.text).toBe("My thoughts");
  expect(next.tags).toEqual(["native"]);
  expect(composerPublishContext(next, "parent")).toEqual({
    communityId: undefined,
    communitySharePostId: undefined,
    hnStory: undefined,
    parentPostId: "parent",
    worldStory: undefined,
  });
  expect(composerPublishContext(previous, "parent")).toEqual(
    composerPublishContext(next, "parent")
  );
});

test("posting inside a community and removing that destination match web", () => {
  const next = draftWithContext(draft, {
    community: { id: "community", slug: "native" },
    kind: "community",
  });
  expect(next.communitySlug).toBe("native");
  expect(composerPublishContext(next).communityId).toBe("community");
  expect(hasFleetContent(next, 0)).toBe(false);
  expect(hasFleetContent(next, 1)).toBe(true);
  expect(
    composerPublishContext(draftWithContext(next, { kind: "global" }))
      .communityId
  ).toBeUndefined();
});

test("a reply pins post mode: setMode(gust) with a replyTo is a no-op", () => {
  // Responses are always posts, so mode=="gust" with a reply set is an
  // unrepresentable combination the store must never hold.
  expect(resolveComposerMode(true, "gust")).toBe("post");
  expect(resolveComposerMode(true, "post")).toBe("post");
  expect(resolveComposerMode(false, "gust")).toBe("gust");
  expect(resolveComposerMode(false, "post")).toBe("post");
});

test("World shares attach structured story metadata, leave caption text untouched and clear old destinations", () => {
  const worldStory = {
    author: "NASA Science",
    key: "a".repeat(64),
    published: 1_700_000_000_000,
    source: "nasa" as const,
    summary: "Summary",
    tags: ["Space"],
    title: "Launch",
    url: "https://example.org/launch",
  };
  const shared = draftWithContext(
    { ...draft, text: "Worth reading", communityId: "old", hnStory: story },
    { kind: "world", story: worldStory }
  );
  expect(shared.text).toBe("Worth reading");
  expect(shared.worldStory).toEqual(worldStory);
  expect(shared.communityId).toBeUndefined();
  expect(shared.hnStory).toBeUndefined();
  expect(composerPublishContext(shared).worldStory).toMatchObject({
    source: "nasa",
    title: "Launch",
    url: "https://example.org/launch",
  });
});

test("Lemmy cards keep the caption editable and are valid without text", () => {
  const url = "https://example.org/post/4";
  const source = {
    url,
    title: "Title",
    author: "@reader",
    community: "!news@example.org",
  };
  const next = draftWithContext(
    { ...draft, text: "Worth a read", communityId: "old", hnStory: story },
    { kind: "lemmy", source }
  );
  expect(next.text).toBe("Worth a read");
  expect(next.lemmyShare).toEqual(source);
  expect(next.communityId).toBeUndefined();
  expect(next.hnStory).toBeUndefined();
  expect(lemmyShareContent(next.text, next.lemmyShare)).toBe(
    `Worth a read\n${url}`
  );
  expect(hasFleetContent({ ...next, text: "" }, 0)).toBe(true);
  expect(draftForComposerOpen(next, "post", false)).toEqual(next);
  expect(draftForComposerOpen(next, "gust", false).lemmyShare).toBeUndefined();
  expect(draftForComposerOpen(next, "post", true).lemmyShare).toBeUndefined();
  const removed = draftWithContext(next, { kind: "global" });
  expect(removed.lemmyShare).toBeUndefined();
  expect(removed.text).toBe("Worth a read");
});
