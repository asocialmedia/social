import { beforeEach, describe, expect, test } from "bun:test";

import { useComposerStore } from "./composer-store";

describe("composer store openComposer mode semantics", () => {
  beforeEach(() => {
    useComposerStore.setState({ isOpen: false, mode: "post" });
  });

  test("bare open preserves the current mode", () => {
    useComposerStore.getState().setMode("gust");
    useComposerStore.getState().openComposer();
    expect(useComposerStore.getState().mode).toBe("gust");
    expect(useComposerStore.getState().isOpen).toBe(true);
  });

  test("bare open on a fresh session keeps the post default", () => {
    useComposerStore.getState().openComposer();
    expect(useComposerStore.getState().mode).toBe("post");
  });

  test("an explicit mode argument wins over the current mode", () => {
    useComposerStore.getState().setMode("gust");
    useComposerStore.getState().openComposer("post");
    expect(useComposerStore.getState().mode).toBe("post");
    useComposerStore.getState().openComposer("gust");
    expect(useComposerStore.getState().mode).toBe("gust");
  });
});

test("World starts a global post with structured story metadata and clears it on close", () => {
  const story = {
    author: "NASA Science",
    key: "a".repeat(64),
    published: 1_700_000_000_000,
    source: "nasa" as const,
    summary: "Summary",
    tags: ["Space"],
    title: "A headline",
    url: "https://www.nasa.gov/",
  };
  const store = useComposerStore.getState();
  store.setMode("gust");
  store.shareStory(story);
  expect(useComposerStore.getState()).toMatchObject({
    mode: "post",
    isOpen: true,
    replyTo: null,
    community: null,
    worldStory: story,
  });
  store.closeComposer();
  expect(useComposerStore.getState().worldStory).toBeNull();
});

test("a Lemmy card stays in post mode and cannot leak into another destination", () => {
  const share = {
    author: "@reader@example.org",
    community: "!news@example.org",
    title: "A discussion",
    url: "https://example.org/post/1",
  };
  const store = useComposerStore.getState();
  store.shareLemmy(share);
  store.setMode("gust");
  expect(useComposerStore.getState().mode).toBe("post");
  store.openComposerForCommunityShare({
    accentColor: "ember",
    communityName: "News",
    communitySlug: "news",
    sourcePostId: "asm-post",
  });
  expect(useComposerStore.getState().lemmyShare).toBeNull();
  store.shareLemmy(share);
  expect(useComposerStore.getState().communityShare).toBeNull();
  store.closeComposer();
  expect(useComposerStore.getState().lemmyShare).toBeNull();
});
