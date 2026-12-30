import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";

import { lemmyIconPath } from "@asm/ui/lib/lemmy-icon";
import {
  IsRestoringProvider,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";

let params = new URLSearchParams();
let explicit = false;
let nearViewport = false;
mock.module("react-intersection-observer", () => ({
  useInView: () => ({ inView: nearViewport, ref: () => {} }),
}));
mock.module("@/components/home/feedview/share-dialog", () => ({
  default: ({ shareUrl }: { shareUrl: string }) => <output>{shareUrl}</output>,
}));
let viewer = "viewer";
mock.module("@/lib/auth/session-context", () => ({
  useSession: () => ({ user: { id: viewer } }),
}));
mock.module("@/components/layouts/navigation/mobile/mobile-bottom-nav", () => ({
  default: () => null,
}));
mock.module("@/components/layouts/navigation/mobile/mobile-top-bar", () => ({
  default: () => null,
}));
mock.module("@/components/layouts/navigation/search-field", () => ({
  default: () => null,
}));
mock.module("next/navigation", () => ({ useSearchParams: () => params }));
mock.module("@/hooks/feed/use-network-settings", () => ({
  useNetworkSettings: () => ({
    ready: true,
    scope: explicit ? "explicit" : "safe",
    settings: { preferences: { showExplicitContent: explicit } },
    viewer,
  }),
}));

const community = {
  activeMonthly: 1,
  banner: null,
  category: "gaming",
  description:
    "Keep **spoilers** hidden.\n## Rules\n1. Stay on topic\n2. No spam",
  handle: "!games@example.org",
  icon: null,
  id: "https://example.org/c/games",
  nsfw: false,
  posts: 2,
  ref: "games",
  subscribers: 40,
  title: "Games",
};

const post = {
  author: "@actor@example.org",
  body: "Example article",
  comments: 1,
  id: "https://example.org/post/1",
  image: null,
  nsfw: false,
  published: "2026-12-15T00:00:00Z",
  ref: "ref1",
  score: 9,
  title: "First story",
  url: null,
};

const originals = new Map<string, PropertyDescriptor | undefined>();
const fetchOriginal = globalThis.fetch;
let dom: Window;
let root: Root | undefined;
let client: QueryClient;
const requests: string[] = [];

beforeAll(() => {
  dom = new Window({ url: "http://localhost/communities/lemmy" });
  Object.defineProperty(dom.document, "fonts", {
    value: { ready: Promise.resolve() },
  });
  for (const [key, value] of Object.entries({
    Element: dom.Element,
    Node: dom.Node,
    NodeFilter: dom.NodeFilter,
    HTMLElement: dom.HTMLElement,
    SVGElement: dom.SVGElement,
    CustomEvent: dom.CustomEvent,
    Event: dom.Event,
    MutationObserver: dom.MutationObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
    document: dom.document,
    ResizeObserver: dom.ResizeObserver,
    navigator: dom.navigator,
    window: dom,
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value,
      writable: true,
    });
  }
});

afterEach(async () => {
  await act(() => root?.unmount());
  root = undefined;
  client?.clear();
  dom.document.body.innerHTML = "";
  globalThis.fetch = fetchOriginal;
  requests.length = 0;
  viewer = "viewer";
  explicit = false;
  nearViewport = false;
});

afterAll(() => {
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
  dom.happyDOM.abort();
});

async function settle() {
  await act(async () => {
    await Bun.sleep(20);
  });
}

async function render(
  query: string,
  response: (params: URLSearchParams) => Response,
  restoring = false
) {
  const { default: Reader } =
    query === "directory"
      ? await import("@/app/(main)/communities/client-communities")
      : await import("./reader");
  params = new URLSearchParams(query);
  if (!root) {
    const host = dom.document.createElement("div");
    dom.document.body.append(host);
    root = createRoot(host);
    client = new QueryClient();
  }
  globalThis.fetch = mock(
    (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      requests.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}`);
      return response(url.searchParams);
    }
  ) as typeof fetch;
  await act(() =>
    root?.render(
      <QueryClientProvider client={client}>
        <IsRestoringProvider value={restoring}>
          <Reader />
        </IsRestoringProvider>
      </QueryClientProvider>
    )
  );
  await settle();
}

async function click(label: string) {
  const button = [...dom.document.querySelectorAll("button")].find(
    (node) => node.textContent === label
  );
  if (!button) {
    throw new Error(`Missing ${label}`);
  }
  await act(() => button.click());
  await settle();
}

async function chooseSource(label: string) {
  const trigger = dom.document.querySelector<HTMLButtonElement>(
    'button[aria-label$="choose community source"]'
  );
  if (!trigger) {
    throw new Error("Missing source selector");
  }
  await act(() => trigger.click());
  await settle();
  const items = [
    ...dom.document.querySelectorAll('[role="dialog"] button[aria-pressed]'),
  ];
  expect(
    dom.document.querySelector('[role="dialog"]')?.getAttribute("aria-label")
  ).toBe("Community source");
  expect(items).toHaveLength(3);
  expect(
    items.filter((option) => option.getAttribute("aria-pressed") === "true")
  ).toHaveLength(1);
  expect(items.at(2)?.querySelector("svg path")?.getAttribute("d")).toBe(
    lemmyIconPath
  );
  const item = items.find((option) => option.textContent?.startsWith(label));
  if (!(item instanceof dom.HTMLElement)) {
    throw new TypeError("Missing source option");
  }
  await act(() => item.click());
  await settle();
  expect(trigger.getAttribute("aria-label")).toBe(
    `${label}, choose community source`
  );
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
}

test("sorting clears page state, pagination deduplicates canonical posts and every request stays read-only", async () => {
  await render("community=games", (search) =>
    Response.json({
      community,
      posts: search.has("cursor")
        ? [
            post,
            {
              ...post,
              id: "https://example.org/post/2",
              ref: "ref2",
              title: "Second story",
            },
          ]
        : [post],
      nextCursor: "page_2",
    })
  );
  expect(dom.document.body.textContent).toContain("Keep spoilers hidden");
  expect(
    dom.document.querySelector('section[aria-label="Games posts"]')
  ).toBeTruthy();
  expect(dom.document.querySelector("header h1")?.textContent).toBe("Games");
  expect(dom.document.querySelector("aside")?.textContent).toContain(
    "Subscribers"
  );
  expect(dom.document.querySelector("aside")?.textContent).toContain(
    community.handle
  );
  expect(dom.document.body.textContent).not.toMatch(
    /Read.only|Join community|Create post|Aura/iu
  );
  const visit = dom.document.querySelector<HTMLAnchorElement>(
    'header a[target="_blank"]'
  );
  expect(visit?.classList.contains("btn-3d-lemmy")).toBe(true);
  expect(visit?.href).toBe(community.id);
  expect(visit?.textContent).toBe("Visit on Lemmy");
  const sidebar = dom.document.querySelector("aside");
  expect(sidebar?.querySelectorAll(".surface-3d")).toHaveLength(2);
  expect(sidebar?.querySelector("ol")?.children).toHaveLength(2);
  expect(sidebar?.textContent).toContain("Stay on topic");
  const openAbout = dom.document.querySelector<HTMLButtonElement>(
    "button[aria-label='About and rules']"
  );
  expect(openAbout?.classList.contains("icon-btn-inset")).toBe(true);
  await act(() => openAbout?.click());
  await settle();
  const drawer = dom.document.querySelector('[role="dialog"]');
  expect(drawer?.textContent).toContain("Stay on topic");
  expect(drawer?.textContent).toContain("Keep spoilers hidden");
  await act(() => drawer?.querySelector<HTMLButtonElement>("button")?.click());
  await settle();
  expect(dom.document.querySelector('[role="dialog"]')).toBeNull();
  expect(dom.document.querySelector("article")?.textContent).not.toContain(
    "Lemmy"
  );
  await click("Next");
  expect(dom.document.body.textContent).not.toContain("First story");
  expect(
    dom.document.querySelector('button[aria-current="page"]')?.textContent
  ).toBe("2");
  expect(dom.document.body.textContent).toContain("Second story");
  expect(dom.document.body.textContent).not.toContain("Load more posts");
  const hero = dom.document.querySelector("header h1");
  await click("new");
  expect(dom.document.querySelector("header h1")).toBe(hero);
  expect(
    dom.document.querySelector('fieldset button[aria-pressed="true"]')
      ?.textContent
  ).toBe("new");
  expect(dom.document.body.textContent).not.toContain("Second story");
  expect(requests).toEqual([
    "GET /api/protocols/lemmy?community=games&sort=active",
    "GET /api/protocols/lemmy?community=games&sort=active&cursor=page_2",
    "GET /api/protocols/lemmy?community=games&sort=new",
  ]);
});

test("a settled feed card shows its preview, skips empty discussions and keeps previews out of detail", async () => {
  nearViewport = true;
  const sample = {
    id: "reply",
    author: "@pat@example.org",
    score: 12,
    depth: 0,
    body: "Useful answer",
  };
  await render("community=games", (search) =>
    search.has("preview")
      ? Response.json({ postId: post.id, nsfw: false, comments: [sample] })
      : Response.json({
          community,
          posts: [post, { ...post, id: "other", ref: "ref2", comments: 0 }],
          nextCursor: null,
        })
  );
  expect(requests).toHaveLength(1);
  expect(
    dom.document
      .querySelector('a[aria-label="Back to communities"]')
      ?.classList.contains("size-8")
  ).toBe(true);
  await act(async () => {
    await Bun.sleep(300);
  });
  await settle();
  expect(requests.at(-1)).toBe("GET /api/protocols/lemmy?preview=ref1");
  expect(requests).toHaveLength(2);
  const preview = [...dom.document.querySelectorAll("article a")].find((link) =>
    link.textContent.includes("Top comments")
  );
  expect(preview?.getAttribute("href")).toBe("/communities/lemmy?post=ref1");
  expect(preview?.textContent).toContain("Useful answer");
  expect(preview?.textContent).toContain("@pat@example.org");
  await render("post=ref1", () =>
    Response.json({ community, post, comments: [], partial: false })
  );
  expect(dom.document.body.textContent).not.toContain("Top comments");
  expect(requests).toHaveLength(3);
});

test("failed or newly explicit previews stay out of the feed", async () => {
  nearViewport = true;
  await render("community=games", (search) => {
    if (!search.has("preview")) {
      return Response.json({
        community,
        posts: [post, { ...post, id: "other", ref: "ref2" }],
        nextCursor: null,
      });
    }
    return search.get("preview") === "ref1"
      ? Response.json({
          postId: post.id,
          nsfw: true,
          comments: [{ body: "Withheld" }],
        })
      : Response.json({}, { status: 503 });
  });
  await act(async () => {
    await Bun.sleep(300);
  });
  await settle();
  expect(requests).toHaveLength(3);
  expect(dom.document.querySelectorAll("article")).toHaveLength(2);
  expect(dom.document.body.textContent).not.toMatch(
    /Withheld|Top comments|Retry|unavailable/u
  );
});

test("the discussion keeps the community identity and navigation without native actions", async () => {
  await render("post=ref1", () =>
    Response.json({ community, post, comments: [], partial: false })
  );
  expect(
    dom.document
      .querySelector('a[aria-label="Back to !games@example.org"]')
      ?.getAttribute("href")
  ).toBe("/communities/lemmy?community=games");
  expect(dom.document.querySelector("article h1")?.textContent).toBe(
    post.title
  );
  expect(dom.document.querySelector("aside")?.textContent).toContain(
    community.handle
  );
  expect(dom.document.body.textContent).toContain("No public comments yet");
  expect(dom.document.body.textContent).not.toMatch(
    /Read.only|Join community|Create post|Aura/iu
  );
});

test("a reveal expires on viewer or 18+ preference changes", async () => {
  const response = () =>
    Response.json({
      community,
      post: { ...post, nsfw: true },
      comments: [],
      partial: false,
    });
  explicit = true;
  await render("post=ref1", response);
  expect(dom.document.body.textContent).not.toContain(post.title);
  await click("Show content");
  expect(dom.document.body.textContent).toContain(post.title);
  viewer = "second";
  await render("post=ref1", response);
  expect(dom.document.body.textContent).not.toContain(post.title);
  expect(dom.document.body.textContent).toContain("Show content");
  explicit = false;
  await render("post=ref1", response);
  expect(dom.document.body.textContent).not.toContain("Show content");
  expect(dom.document.body.textContent).toContain("hidden by your settings");
  expect(requests).toHaveLength(3);
});

test("a transient outage can be retried and a removed item stays unavailable", async () => {
  await render("post=ref1", () =>
    Response.json({}, { status: requests.length === 1 ? 503 : 404 })
  );
  expect(dom.document.body.textContent).toContain("temporarily unavailable");
  expect(dom.document.querySelector("h2")?.textContent).toBe(
    "Couldn’t reach Lemmy"
  );
  const alert = dom.document.querySelector('[role="alert"]');
  expect(alert?.parentElement?.querySelector('img[height="144"]')).toBeTruthy();
  expect(
    alert?.parentElement?.querySelector("button")?.classList.contains("btn-3d")
  ).toBe(true);
  expect(alert?.parentElement?.querySelector("a")).toBeNull();
  expect(
    dom.document
      .querySelector('a[aria-label="Back to communities"]')
      ?.getAttribute("href")
  ).toBe("/communities");
  await click("Retry");
  expect(dom.document.body.textContent).toContain(
    "unavailable or hidden by your settings"
  );
  expect(dom.document.body.textContent).not.toContain("Retry");
});

test("a community withdrawn during pagination retires the entire visible feed", async () => {
  await render("community=games", (search) =>
    search.has("cursor")
      ? Response.json({}, { status: 404 })
      : Response.json({ community, posts: [post], nextCursor: "second" })
  );
  expect(dom.document.body.textContent).toContain(post.title);
  await click("Next");
  expect(dom.document.body.textContent).not.toContain(post.title);
  expect(dom.document.body.textContent).toContain(
    "unavailable or hidden by your settings"
  );
});

test("a cursor page replaces its predecessor, with bounded controls and backtracking beyond five pages", async () => {
  await render("community=games", (search) => {
    const page = Number(search.get("cursor") ?? 1);
    return Response.json({
      community,
      posts: [
        {
          ...post,
          id: `https://example.org/post/${page}`,
          title: `Story ${page}`,
        },
      ],
      nextCursor: page === 7 ? null : String(page + 1),
    });
  });
  for (let page = 1; page < 7; page += 1) {
    // oxlint-disable-next-line no-await-in-loop -- Each click needs the previous page's cursor.
    await click("Next");
  }
  expect(dom.document.body.textContent).toContain("Story 7");
  expect(dom.document.querySelectorAll("article")).toHaveLength(1);
  expect(
    dom.document.querySelectorAll('button[aria-label^="Page "]')
  ).toHaveLength(5);
  await click("Previous");
  expect(dom.document.body.textContent).toContain("Story 6");
  await click("5");
  expect(dom.document.body.textContent).toContain("Story 5");
  await click("7");
  expect(dom.document.body.textContent).toContain("Story 7");
  viewer = "different";
  await render("community=games", () =>
    Response.json({ community, posts: [post], nextCursor: null })
  );
  expect(requests.at(-1)).not.toContain("cursor=");
  expect(dom.document.body.textContent).toContain("First story");
});

test("a failed page keeps navigation and retries the same cursor", async () => {
  await render("community=games", (search) => {
    if (search.has("cursor")) {
      return requests.length === 2
        ? Response.json({}, { status: 503 })
        : Response.json({ community, posts: [], nextCursor: null });
    }
    return Response.json({ community, posts: [post], nextCursor: "page2" });
  });
  await click("Next");
  expect(dom.document.body.textContent).toContain("Couldn’t load page 2");
  expect(
    dom.document
      .querySelector('[role="alert"]')
      ?.parentElement?.querySelector('img[height="144"]')
  ).toBeTruthy();
  expect(dom.document.body.textContent).not.toContain(post.title);
  await click("Retry");
  expect(requests.at(-1)).toContain("cursor=page2");
  await click("Previous");
  expect(dom.document.body.textContent).toContain(post.title);
});

function mockDirectory(includeNative: boolean) {
  mock.module("next/image", () => ({ default: () => null }));
  mock.module("@/app/(main)/session-provider", () => ({
    useSession: () => ({ user: null }),
  }));
  mock.module(
    "@/components/communities/create/community-create-button",
    () => ({
      CommunityCreateButton: () => (
        <button type="button">Create community</button>
      ),
    })
  );
  mock.module(
    "@/components/communities/create/create-community-dialog",
    () => ({ default: () => null })
  );
  mock.module("@/components/communities/rails/communities-right-rail", () => ({
    default: ({ compact }: { compact?: boolean }) =>
      compact ? (
        <button type="button">Community stats and history</button>
      ) : null,
  }));

  mock.module("@/hooks/auth/use-require-auth", () => ({
    useRequireAuth: () => ({}),
  }));
  mock.module("@/hooks/use-hide-on-scroll", () => ({
    useHideOnScroll: () => false,
  }));
  mock.module("@/lib/gooey-toast", () => ({ useToast: () => ({}) }));
  mock.module("@/lib/communities/client", () => ({
    useCommunityCreationQuotaQuery: () => ({}),
    useInfiniteCommunitiesQuery: ({ enabled }: { enabled: boolean }) => ({
      data: {
        pages: [
          {
            communities:
              enabled && includeNative
                ? [
                    {
                      id: "native",
                      slug: "retro",
                      name: "Retro Club",
                      accentColor: "ember",
                      description: "All things retro",
                      _count: { members: 73, posts: 42 },
                      createdAt: "2026-01-01T00:00:00Z",
                    },
                  ]
                : [],
            total: includeNative ? 1 : 0,
          },
        ],
      },
    }),
  }));
}

test("All waits for Lemmy during cache restoration when the ASM directory is empty", async () => {
  mockDirectory(false);
  const response = () =>
    Response.json({ communities: [community], partial: false });
  await render("directory", response, true);
  expect(requests).toHaveLength(0);
  expect(dom.document.body.textContent).not.toContain("Nothing in All yet");
  expect(dom.document.body.textContent).not.toContain("0 Results Found");
  expect(dom.document.body.textContent).toContain("Loading communities");
  await render("directory", response);
  expect(dom.document.body.textContent).toContain(community.handle);
  expect(dom.document.body.textContent).toContain("1 Result");
  expect(dom.document.body.textContent).toContain("Popular on Lemmy");
  expect(dom.document.body.textContent).toContain(
    "Most active this month on Lemmy"
  );
  const hero = dom.document.querySelector("header");
  expect(hero?.textContent).toContain("Create community");
  expect(hero?.textContent).toContain("All sources");
  const sourceRow = hero?.querySelector(
    "button[aria-label$='choose community source']"
  )?.parentElement;
  expect(hero?.textContent).toContain("Community stats and history");
  expect(sourceRow?.textContent).toContain("All sources");
  expect(sourceRow?.textContent).not.toContain("Community stats and history");
  expect(dom.document.body.textContent).not.toContain("ASM spaces");
  expect(dom.document.body.textContent).not.toContain("Read only");
  await chooseSource("ASM");
  expect(dom.document.body.textContent).not.toContain("Popular on Lemmy");
  expect(dom.document.body.textContent).not.toContain(
    "Most active this month on Lemmy"
  );
  expect(dom.document.body.textContent).toContain("Nothing in All yet");
  const trigger = dom.document.querySelector<HTMLButtonElement>(
    'button[aria-label="ASM, choose community source"]'
  );
  await act(() => trigger?.click());
  await settle();
  await click("Reset");
  expect(trigger?.getAttribute("aria-label")).toBe(
    "All, choose community source"
  );
  expect(dom.document.body.textContent).toContain(community.handle);
});

test("the directory isolates a failed Lemmy request and filters both sources after recovery", async () => {
  mockDirectory(true);
  await render("directory", () =>
    requests.length === 1
      ? Response.json({}, { status: 503 })
      : Response.json({
          communities: [
            community,
            { ...community, id: "other", nsfw: true, title: "Mature club" },
          ],
          partial: false,
        })
  );
  expect(dom.document.body.textContent).toContain(
    "Lemmy is temporarily unavailable"
  );
  expect(dom.document.body.textContent).toContain("Retro Club");
  await click("Retry");
  expect(dom.document.body.textContent).toContain("Retro Club");
  expect(dom.document.body.textContent).toContain(community.handle);
  expect(dom.document.body.textContent).not.toContain("Mature club");
  await chooseSource("Lemmy");
  expect(dom.document.body.textContent).toContain("Popular on Lemmy");
  expect(dom.document.body.textContent).toContain(
    "Most active this month on Lemmy"
  );
  expect(dom.document.body.textContent).not.toContain("Retro Club");
  expect(dom.document.body.textContent).toContain(community.handle);
  await chooseSource("ASM");
  expect(dom.document.body.textContent).not.toContain("Popular on Lemmy");
  expect(dom.document.body.textContent).not.toContain(
    "Most active this month on Lemmy"
  );
  expect(dom.document.body.textContent).toContain("Retro Club");
  expect(dom.document.body.textContent).not.toContain(community.handle);
  expect(requests).toEqual([
    "GET /api/protocols/lemmy",
    "GET /api/protocols/lemmy",
  ]);
});

const cachedDirectoryResponse = () =>
  Response.json({ communities: [community], partial: false });

test("returning to the directory reuses the correct viewer's data immediately", async () => {
  mockDirectory(true);
  await render("directory", cachedDirectoryResponse);
  await act(() => root?.render(null));
  await settle();
  await render("directory", cachedDirectoryResponse);
  expect(requests).toHaveLength(1);
  expect(dom.document.body.textContent).toContain("Popular on Lemmy");
  viewer = "another-viewer";
  await render("directory", cachedDirectoryResponse);
  expect(requests).toHaveLength(2);
});

test("a separate ASM action opens a removable Lemmy card without posting", async () => {
  const { useComposerStore } = await import("@/store/composer-store");
  await render("post=ref1", () =>
    Response.json({ community, post, comments: [], partial: false })
  );
  const link = dom.document.querySelector<HTMLButtonElement>(
    'button[aria-label="Share"]'
  );
  expect(link).toBeTruthy();
  await act(() => link?.click());
  await settle();
  expect(dom.document.querySelector("output")?.textContent).toBe(post.id);
  expect(useComposerStore.getState().isOpen).toBe(false);
  const share = dom.document.querySelector(
    'button[title="Post on asocialmedia"]'
  );
  expect(share?.querySelector(".sr-only")?.textContent).toBe(
    "Post on asocialmedia"
  );
  expect(share?.querySelector("svg")).toBeTruthy();
  await click("Post on asocialmedia");
  expect(useComposerStore.getState()).toMatchObject({
    lemmyShare: {
      url: post.id,
      author: post.author,
      title: post.title,
      community: community.handle,
    },
    isOpen: true,
    mode: "post",
    community: null,
    communityShare: null,
    replyTo: null,
  });
  expect(requests).toEqual(["GET /api/protocols/lemmy?post=ref1"]);
  const { LemmyShareCard } =
    await import("@/components/posts/editor/lemmy-share-card");
  const target = useComposerStore.getState().lemmyShare;
  if (!target) {
    throw new Error("Missing Lemmy draft");
  }
  await act(() =>
    root?.render(
      <LemmyShareCard
        share={target}
        onRemove={() => useComposerStore.getState().clearLemmyShare()}
      />
    )
  );
  const text = dom.document.body.textContent;
  expect(text).toContain(post.title);
  expect(text).toContain(community.handle);
  expect(text).toContain(post.author);
  expect(text).not.toContain(post.id);
  await act(() =>
    dom.document
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Remove Lemmy post"]'
      )
      ?.click()
  );
  expect(useComposerStore.getState().lemmyShare).toBeNull();
  expect(useComposerStore.getState().isOpen).toBe(true);
  useComposerStore.getState().closeComposer();
});

test("the Lemmy control saves and removes a discussion without casting a vote", async () => {
  await render("post=ref1", () =>
    Response.json({ community, post, comments: [], partial: false })
  );
  const score = dom.document.querySelector<HTMLButtonElement>(
    'button[aria-label^="Lemmy score"]'
  );
  expect(score?.disabled).toBe(true);
  const writes: unknown[] = [];
  globalThis.fetch = mock(
    (input: string | URL | Request, init?: RequestInit) => {
      writes.push([
        String(input),
        init?.method,
        JSON.parse(String(init?.body)),
      ]);
      return Promise.resolve(
        init?.method === "POST"
          ? Response.json({ id: "saved" })
          : new Response(null, { status: 204 })
      );
    }
  ) as typeof fetch;
  const toggle = async (name: string) => {
    const button = dom.document.querySelector<HTMLButtonElement>(
      `article header button[aria-label="${name}"]`
    );
    expect(button).toBeTruthy();
    await act(() => button?.click());
    await settle();
  };
  await toggle("Bookmark post");
  await toggle("Remove bookmark");
  expect(writes).toEqual([
    ["/api/protocols/lemmy/bookmarks", "POST", { ref: post.ref }],
    ["/api/protocols/lemmy/bookmarks", "DELETE", { id: "saved" }],
  ]);
  expect(
    dom.document.querySelector('button[aria-label="Bookmark post"]')
  ).toBeTruthy();
});
