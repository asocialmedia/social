import { expect, mock, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";

import { externalPostView } from "@/lib/posts/presentation";

mock.module("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: mock() }),
  useSearchParams: () => new URLSearchParams(),
}));
const { default: PostCard } = await import("./post-card");
const source: ExternalPost = {
  author: {
    displayName: "Reader",
    handle: "reader.test",
    id: "did:plc:reader",
    labels: [],
    source: "bluesky",
    upstreamCounts: {},
    url: "https://bsky.app/profile/did:plc:reader",
  },
  createdAt: "2026-11-07T10:00:00.000Z",
  id: "at://did:plc:reader/app.bsky.feed.post/fixture",
  indexedAt: "2026-11-07T10:00:00.000Z",
  labels: [],
  languages: ["en"],
  media: [],
  revision: "revision",
  segments: [{ text: "Readable before hydration" }],
  source: "bluesky",
  text: "Readable before hydration",
  upstreamCounts: {},
  url: "https://bsky.app/profile/did:plc:reader/post/fixture",
};

for (const network of ["asm", "bluesky"] as const) {
  test(`${network} feed content stays readable if its entrance animation stalls before hydration`, () => {
    const client = new QueryClient();
    const dom = new Window();
    try {
      dom.document.body.innerHTML = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <PostCard
            post={{
              ...externalPostView(source),
              external: network === "bluesky" ? source : undefined,
            }}
            isJoined
          />
        </QueryClientProvider>
      );
      const card = dom.document.querySelector("article[data-post-id]");
      expect(card?.textContent).toContain("Readable before hydration");
      expect(card?.querySelector('[aria-label^="RSS feed from"]')).toBeNull();
      expect(
        Boolean(
          card?.querySelector('[aria-label="From Bluesky, on the AT Protocol"]')
        )
      ).toBe(network === "bluesky");
      expect(card?.classList.contains("animate-in")).toBe(true);
      expect(card?.classList.contains("fade-in")).toBe(false);
      expect(card?.classList.contains("fade-in-95")).toBe(true);
      expect(card?.classList.contains("[animation-duration:300ms]")).toBe(true);
      expect(card?.classList.contains("motion-reduce:animate-none")).toBe(true);
      expect(card?.getAttribute("style")).toBeNull();
    } finally {
      client.clear();
      dom.close();
    }
  });
}

test("Home renders a World story as a joined feed article with the publisher and local actions", async () => {
  const { HomeStory } = await import("@/components/world/home-story");
  const client = new QueryClient();
  const dom = new Window();
  try {
    const story = {
      source: "anime" as const,
      key: "a".repeat(64),
      title: "Premiere",
      summary: "New season",
      author: "Editor",
      tags: ["Anime"],
      published: 1_700_000_000_000,
      url: "https://www.animenewsnetwork.com/news/1",
      image: "https://example.org/news.jpg",
      eddies: 3,
      amplifications: 4,
    };
    dom.document.body.innerHTML = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <HomeStory story={story} />
      </QueryClientProvider>
    );
    const card = dom.document.querySelector(
      `article[data-post-id="world:${story.key}"]`
    );
    expect(card?.textContent).toContain("Anime News Network");
    expect(card?.classList.contains("fade-in-95")).toBe(true);
    const indicator = card?.querySelector(
      'a[aria-label="RSS feed from Anime News Network on World"]'
    );
    expect(indicator?.getAttribute("href")).toBe("/world?source=anime");
    expect(indicator?.querySelector("svg")?.classList.contains("size-4")).toBe(
      true
    );
    expect(card?.querySelector('[aria-label^="From Bluesky"]')).toBeNull();
    expect(card?.querySelector('[title*="views" i]')).toBeNull();
    expect(card?.textContent).toContain("New season");
    expect(card?.textContent).toContain("Premiere");
    expect(card?.querySelector('a[href="/world?source=anime"]')).toBeTruthy();
    expect(card?.querySelector('a[href^="/posts/"]')).toBeNull();
    expect(card?.querySelector('img[src^="/world/anime."]')).toBeTruthy();
    for (const [viewCount, expected] of [
      [0, "0"],
      [12_500, "12.5k"],
    ] as const) {
      const markup = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <HomeStory story={{ ...story, viewCount }} />
        </QueryClientProvider>
      );
      const container = dom.document.createElement("div");
      container.innerHTML = markup;
      const badges = container.querySelectorAll('[title="Publisher views"]');
      expect(badges).toHaveLength(2);
      for (const badge of badges) {
        expect(badge.textContent).toBe(expected);
      }
    }
    const trigger = card?.querySelector('button[aria-label="Post options"]');
    expect(trigger?.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger?.classList.contains("pill-3d-hover")).toBe(true);
    expect(trigger?.querySelector("svg")?.classList.contains("size-4")).toBe(
      true
    );
  } finally {
    client.clear();
    dom.close();
  }
});

test("the media sidebar selects one attachment, keeps the post actions and omits redundant selectors", async () => {
  const { MediaSidebarFooter } = await import("./media-sidebar-footer");
  const client = new QueryClient();
  const dom = new Window();
  const post = externalPostView(source);
  function render(count: number, moderated = false) {
    dom.document.body.innerHTML = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <MediaSidebarFooter
          post={{ ...post, moderated }}
          media={Array.from({ length: count }, (_, index) => ({
            type: "IMAGE" as const,
            id: `https://example.org/photo-${index}.jpeg`,
            altText: `Bird ${index + 1}`,
          }))}
          currentIndex={count - 1}
          onSelect={mock()}
        />
      </QueryClientProvider>
    );
    return dom.document.body;
  }
  try {
    for (const count of [2, 3, 4, 8]) {
      const card = render(count);
      const strip = card.querySelector('[aria-label="Post attachments"]');
      expect(strip?.querySelectorAll("button")).toHaveLength(count);
      expect(strip?.querySelectorAll('[aria-current="true"]')).toHaveLength(1);
      expect(
        strip
          ?.querySelector('[aria-current="true"]')
          ?.getAttribute("aria-description")
      ).toBe(`Bird ${count}`);
      expect(card.querySelector('[aria-live="polite"]')?.textContent).toBe(
        `${count} / ${count}`
      );
      expect(card.querySelector("time")?.getAttribute("datetime")).toBe(
        source.createdAt
      );
      for (const label of [
        "View eddies",
        "Amplify",
        "Mute",
        "Share",
        "Bookmark post",
      ]) {
        expect(card.querySelector(`[aria-label="${label}"]`)).not.toBeNull();
      }
    }
    expect(render(1).querySelector("fieldset")).toBeNull();
    expect(render(2, true).querySelector("fieldset")).toBeNull();
  } finally {
    client.clear();
    dom.close();
  }
});

test("single and bento images can paint before hydration and video feeds only request the poster", () => {
  const client = new QueryClient();
  const dom = new Window();
  try {
    for (const count of [1, 2, 4]) {
      const media = Array.from({ length: count }, (_, index) => ({
        alt: "Feed image",
        type: "image" as const,
        url: `https://cdn.bsky.app/photo/${index}`,
      }));
      dom.document.body.innerHTML = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <PostCard post={externalPostView({ ...source, media })} isJoined />
        </QueryClientProvider>
      );
      const images = dom.document.querySelectorAll('img[alt="Feed image"]');
      expect(images.length).toBeGreaterThan(0);
      for (const image of images) {
        expect(image.classList.contains("opacity-0")).toBe(false);
      }
    }
    const clip = {
      alt: "Clip",
      type: "video" as const,
      url: "https://video.bsky.app/test/playlist.m3u8",
      thumbnailUrl: "https://video.bsky.app/test/poster.jpg",
    };
    dom.document.body.innerHTML = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <PostCard
          post={externalPostView({ ...source, media: [clip] })}
          isJoined
        />
      </QueryClientProvider>
    );
    expect(
      dom.document
        .querySelector('img[alt="Video preview"]')
        ?.getAttribute("src")
    ).toBe(clip.thumbnailUrl);
    expect(
      dom.document
        .querySelector("video[data-feed-hls]")
        ?.getAttribute("preload")
    ).toBe("none");
    expect(dom.document.querySelector("video")?.getAttribute("src")).toBeNull();
  } finally {
    client.clear();
    dom.close();
  }
});
