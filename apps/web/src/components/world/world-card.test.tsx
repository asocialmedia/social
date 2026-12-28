import { expect, mock, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { outlets, sources } from "@/lib/world/stories";
import type { Outlet } from "@/lib/world/stories";

mock.module("@/hooks/auth/use-require-auth", () => ({
  useRequireAuth: () => ({ isLoggedIn: false, goToLogin: () => null }),
}));
mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({ user: null }),
}));
mock.module("@/components/messages/share-destinations", () => ({
  ShareDestinations: () => null,
}));
mock.module("@/lib/gooey-toast", () => ({ toast: () => null }));
const { WorldCard } = await import("./world-card");

function render(
  source: Outlet,
  summary: string,
  cached = true,
  extra: Partial<{
    image: string;
    imageStatus: "ready" | "missing" | "unknown";
  }> = {}
) {
  const client = new QueryClient();
  const url = "https://example.org/news";
  if (cached) {
    client.setQueryData(["link-preview", url], {
      imageUrl: "https://example.org/image.png",
      description: "Extra information about the story.",
    });
  }
  const story = {
    source,
    title: "A story",
    key: "a".repeat(64),
    author: "Reporter",
    tags: ["News"],
    url,
    published: 0,
    summary,
    ...extra,
  };
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <WorldCard story={story} joined saved />
    </QueryClientProvider>
  );
}

test("every outlet can fill missing images and descriptions from the guarded preview", () => {
  for (const source of sources) {
    const markup = render(source, "");
    expect(markup).toContain(outlets[source]);
    if (source === "toi") {
      expect(markup).toContain("TOI");
    } else {
      expect(markup).toContain(`/world/${source}.`);
    }
    expect(markup).not.toContain("surface-3d");
    expect(markup).toContain("Extra information about the story.");
    expect(markup).toContain(`/api/world/image?key=${"a".repeat(64)}`);
    expect(markup).toContain("Remove bookmark");
    expect(markup).toContain('aria-label="Post to feed"');
    expect(markup).not.toContain("group-hover:underline");
    expect(markup).toContain('aria-label="Share"');
  }
});

test("a long feed summary is expandable and never parsed as markup", () => {
  const markup = render(
    "nasa",
    `<script>example</script>${"A new discovery. ".repeat(40)}`
  );
  expect(markup).toContain("Show more");
  expect(markup).not.toContain("hover:underline");
  expect(markup).toContain("&lt;script&gt;");
});

const { WorldSidebar } = await import("./world-sidebar");

test("images only reserve 16:9 space when RSS or cache confirms an image exists", () => {
  for (const source of sources) {
    // No RSS image and uncached preview -> no speculative skeleton flash.
    const textOnly = render(source, "", false);
    expect(textOnly).not.toContain("aspect-video");
    expect(textOnly).not.toContain("animate-pulse");

    // Confirmed RSS image -> reserves 16:9 space immediately and fades in.
    const withImage = render(source, "", false, {
      image: "https://example.org/photo.jpg",
    });
    expect(withImage).toContain("aspect-video");
    expect(withImage).not.toContain("grid-template-rows");
    expect(withImage).toContain("transition-opacity");

    // Cache says ready even before RSS image field arrives -> requests cached
    // thumbnail URL and keeps a loading skeleton until it decodes.
    const ready = render(source, "", false, { imageStatus: "ready" });
    expect(ready).toContain("aspect-video");
    expect(ready).toContain("animate-pulse");
    expect(ready).toContain(`/api/world/image?key=${"a".repeat(64)}`);

    // Cache says missing -> never reserves a skeleton or renders an image box.
    const missing = render(source, "", true, {
      image: "https://example.org/photo.jpg",
      imageStatus: "missing",
    });
    expect(missing).not.toContain("aspect-video");
  }
});

test("World sidebar scopes stats and scores to visible stories", () => {
  const base = {
    author: "",
    tags: [],
    published: 1,
    summary: "",
    url: "https://example.org/",
  };
  const nasa = { ...base, source: "nasa" as const, key: "a", title: "Moon" };
  const hn = {
    ...base,
    source: "hackernews" as const,
    key: "b",
    title: "Compiler",
    points: 53,
    comments: 12,
  };
  function sidebar(
    selected: "all" | "hackernews" | "nasa",
    opens: Record<string, number>
  ) {
    const stories = [nasa, hn].filter(
      (story) => selected === "all" || story.source === selected
    );
    return renderToStaticMarkup(
      <WorldSidebar
        selected={selected}
        updated={1}
        stories={stories}
        opens={opens}
        onOpen={() => {}}
      />
    );
  }
  const popular = sidebar("all", { a: 1, b: 5 });
  expect(popular.indexOf("Compiler")).toBeLessThan(popular.indexOf("Moon"));
  expect(popular).not.toContain("Recents");
  expect(popular).toContain("All Sources");
  expect(popular).toContain("BBC News");
  const individual = sidebar("hackernews", { a: 1, b: 5 });
  expect(individual).not.toContain("Moon");
  expect(individual).not.toContain("All Sources");
  expect(individual).toContain("53 points");
  expect(individual).toContain("Comments");
  expect(individual).toContain("12");
  const empty = sidebar("nasa", {});
  expect(empty).not.toContain("Compiler");
  expect(empty).toContain("Showing feed order");
});

const { WorldSortMenu } = await import("./world-controls");

test("World sort uses the feed settings control and marks a custom selection", () => {
  const mixed = renderToStaticMarkup(
    <WorldSortMenu sort="Mixed" onSort={() => {}} />
  );
  const latest = renderToStaticMarkup(
    <WorldSortMenu sort="Latest" onSort={() => {}} />
  );
  expect(mixed).toContain("icon-btn-3d");
  expect(mixed).not.toContain("bg-primary");
  expect(latest).toContain("bg-primary");
  expect(latest).toContain("Sort World by Latest");
});

test("all outlets share the uniform editorial layout and app font", () => {
  for (const source of sources) {
    const markup = render(source, "A summary displayed beneath the headline.");
    expect(markup).toContain("aspect-video");
    expect(markup).not.toMatch(/font-(?:serif|mono)/);
  }
});

test("uncertain metadata uses a fixed compact guarded thumbnail without a separate preview lookup", () => {
  const markup = render("nasa", "", false, { imageStatus: "unknown" });
  expect(markup).toContain("size-20");
  expect(markup).not.toContain("aspect-video");
  expect(markup).toContain("/api/world/image?key=");
  expect(markup).not.toContain("/api/link-preview");
  expect(markup).not.toContain("grid-template-rows");
});
