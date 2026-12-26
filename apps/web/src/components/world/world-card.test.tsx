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

function render(source: Outlet, summary: string, cached = true) {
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
    key: "key",
    author: "Reporter",
    tags: ["News"],
    url,
    published: 0,
    summary,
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
    expect(markup).toContain(`/world/${source}.`);
    expect(markup).not.toContain("surface-3d");
    expect(markup).toContain("Extra information about the story.");
    expect(markup).toContain(
      "/api/link-preview/image?url=https%3A%2F%2Fexample.org%2Fimage.png"
    );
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

test("each image has its space reserved before metadata arrives and fades in after decode", () => {
  for (const source of sources) {
    const ratio = {
      guardian: "aspect-[5/4]",
      nasa: "aspect-[4/3]",
      variety: "aspect-[2.35]",
    };
    const expected =
      source === "guardian" || source === "nasa" || source === "variety"
        ? ratio[source]
        : "aspect-video";
    for (const cached of [true, false]) {
      const markup = render(source, "", cached);
      expect(markup).toContain(expected);
      expect(markup).toContain("grid-rows-[1fr]");
      expect(markup).toContain(cached ? "transition-opacity" : "animate-pulse");
    }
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
  const individual = sidebar("hackernews", { a: 1, b: 5 });
  expect(individual).not.toContain("Moon");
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

test("Guardian reserves a right thumbnail before the full-width summary and uses the app font", () => {
  const markup = render(
    "guardian",
    "A longer summary that stays below the thumbnail and headline."
  );
  expect(markup).toContain("w-24 shrink-0 sm:w-28");
  expect(markup.indexOf("aspect-[5/4]")).toBeLessThan(
    markup.indexOf("A longer summary")
  );
  for (const source of sources) {
    expect(render(source, "")).not.toMatch(/font-(?:serif|mono)/);
  }
});
