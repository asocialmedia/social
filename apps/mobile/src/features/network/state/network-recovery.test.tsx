import { afterAll, expect, mock, spyOn, test } from "bun:test";

import {
  defaultNetworkPreferences,
  feedHeadFreshMs,
} from "@asm/protocols/discovery";
import { Window } from "happy-dom";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";

import { recentNetworkSearchScope } from "../../search/lib/recent-search-scope";
import type { ProtocolPage } from "./use-protocol-pages";

const retryPreferences = mock(() => Promise.resolve());
const network = {
  previewing: false,
  error: "Preferences unavailable",
  locale: "en",
  ready: false,
  refetch: retryPreferences,
  request: { locale: "en", profile: "default", scope: "test" },
  scope: "test",
  settings: { preferences: defaultNetworkPreferences() },
};
mock.module("@/features/network/state/use-network-settings", () => ({
  useNetworkSettings: () => network,
}));
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie: () => Promise.resolve() },
}));
const foreground = new Set<() => void>();
mock.module("@/features/feed/lib/feed-events", () => ({
  subscribeFeedForeground: (listener: () => void) => {
    foreground.add(listener);
    return () => foreground.delete(listener);
  },
  subscribeFeedReads: () => () => {},
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://asm.test",
}));
mock.module("@/lib/lifecycle/telemetry", () => ({ logWarn() {} }));
const files = new Map<string, string>();
const historyFile = (viewer: string) =>
  `asm-network-search-${encodeURIComponent(viewer)}.json`;
mock.module("expo-file-system", () => ({
  File: class {
    readonly name: string;
    constructor(_directory: unknown, name: string) {
      this.name = name;
    }
    text() {
      return Promise.resolve(files.get(this.name) ?? "[]");
    }
    write(contents: string) {
      files.set(this.name, contents);
      return Promise.resolve();
    }
  },
  Paths: { document: "memory" },
}));
const { useFeedTab } = await import("../../feed/state/use-feed");
const { feedCache, feedHeadExpired } =
  await import("../../feed/state/feed-store");
const { useProtocolPages } = await import("./use-protocol-pages");
const { useRecentNetworkSearches } =
  await import("../../search/state/use-recent-network-searches");
const dom = new Window();
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value,
    writable: true,
  });
}
afterAll(async () => {
  await dom.happyDOM.close();
  for (const [key, descriptor] of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("a failed preference prerequisite exposes an error and retries the preferences read", async () => {
  let feed: ReturnType<typeof useFeedTab> | undefined;
  function Probe() {
    const value = useFeedTab({
      enabled: true,
      userId: "viewer",
      variant: "latest",
    });
    useEffect(() => {
      feed = value;
    }, [value]);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    expect(feed?.status).toBe("error");
    expect(feed?.error).toBe("Preferences unavailable");
    await act(() => feed?.refresh());
    expect(retryPreferences).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
  }
});

function post(id: string) {
  return { createdAt: "2026-10-17T10:00:00.000Z", id, userId: "author" };
}

function PreviewFeed({ userId }: { userId: string }) {
  const feed = useFeedTab({ enabled: true, userId, variant: "latest" });
  return <span>{feed.posts.map((item) => item.id).join(",")}</span>;
}

test("a saved policy can paint native posts without enabling live feed reads", async () => {
  const mount = document.createElement("div");
  const root = createRoot(mount);
  const previousError = network.error;
  network.error = "";
  network.previewing = true;
  const key = "latest:reader:test:en";
  feedCache.applyPage(key, [post("saved")], null, {}, false);
  feedCache.invalidate(key);
  const fetchFeed = spyOn(globalThis, "fetch");
  try {
    await act(() => root.render(<PreviewFeed userId="reader" />));
    expect(mount.textContent).toBe("saved");
    await act(() => root.render(<PreviewFeed userId="someone-else" />));
    expect(mount.textContent).toBe("");
    network.previewing = false;
    await act(() => root.render(<PreviewFeed userId="reader" />));
    expect(mount.textContent).toBe("");
    expect(feedCache.get(key).stale).toBe(true);
    expect(fetchFeed).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
    network.error = previousError;
    network.previewing = false;
    fetchFeed.mockRestore();
    feedCache.clear();
  }
});

test.each(["top", "drag", "anchor"])(
  "the opening native read only completes an untouched preview at the top (%s)",
  async (position) => {
    const key = "personalized:opening-viewer:test:en";
    const response = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<boolean>();
    const fetchFeed = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        () => {
          started.resolve(true);
          return response.promise;
        },
        { preconnect: fetch.preconnect }
      )
    );
    feedCache.applyPage(key, [post("saved")], "tail", {}, false);
    if (position === "anchor") {
      feedCache.rememberAnchor(key, "saved");
    }
    network.ready = true;
    let dragged = false;
    const canOpenAtTop = () => !dragged;
    let feed: ReturnType<typeof useFeedTab> | undefined;
    function Probe() {
      const value = useFeedTab({
        canOpenAtTop,
        enabled: true,
        userId: "opening-viewer",
        variant: "personalized",
      });
      useEffect(() => {
        feed = value;
      }, [value]);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    try {
      await act(() => root.render(<Probe />));
      await act(async () => {
        await started.promise;
      });
      expect(fetchFeed).toHaveBeenCalledTimes(1);
      dragged = position === "drag";
      await act(async () => {
        response.resolve(
          Response.json({
            posts: [post("opening"), post("saved")],
            nextCursor: "new-cursor",
          })
        );
        await Bun.sleep(5);
      });
      const atTop = position === "top";
      expect(feed?.posts.map((item) => item.id)).toEqual(
        atTop ? ["opening", "saved"] : ["saved"]
      );
      expect(feed?.newItems.map((item) => item.id)).toEqual(
        atTop ? [] : ["opening"]
      );
      expect(feedCache.get(key).cursor).toBe("tail");
      expect(feed?.status).toBe("success");
    } finally {
      await act(() => root.unmount());
      network.ready = false;
      fetchFeed.mockRestore();
      feedCache.clear();
    }
  }
);

test("native feed foreground refresh retains deep rows and uses the previous tail", async () => {
  const key = "personalized:foreground-viewer:test:en";
  const requests: (string | null)[] = [];
  let head = [post("buffered"), post("first")];
  const fetchFeed = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (url: Parameters<typeof fetch>[0]) => {
        const cursor = new URL(String(url)).searchParams.get("cursor");
        requests.push(cursor);
        return Promise.resolve(
          Response.json(
            cursor
              ? { nextCursor: null, posts: [post("older")] }
              : { nextCursor: "new-head", posts: head }
          )
        );
      },
      { preconnect: fetch.preconnect }
    )
  );
  feedCache.applyPage(key, [post("first")], "second", {}, false);
  feedCache.applyPage(key, [post("deep")], "tail", {}, true);
  network.ready = true;
  let feed: ReturnType<typeof useFeedTab> | undefined;
  function Probe() {
    const value = useFeedTab({
      enabled: true,
      userId: "foreground-viewer",
      variant: "personalized",
    });
    useEffect(() => {
      feed = value;
    }, [value]);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const waitForPost = (id: string) => {
    const arrived = Promise.withResolvers<boolean>();
    const unsubscribe = feedCache.subscribe(() => {
      if (
        feedCache
          .get(key)
          .pages.some((page) => page.some((item) => item.id === id))
      ) {
        unsubscribe();
        arrived.resolve(true);
      }
    });
    return arrived.promise;
  };
  try {
    await act(() => root.render(<Probe />));
    const deadline = Date.now() + 2000;
    while (!feed?.newItems.length && Date.now() < deadline) {
      // oxlint-disable-next-line no-await-in-loop -- Flush React between asynchronous feed updates.
      await act(async () => {
        await Bun.sleep(5);
      });
    }
    expect(feed?.newItems.map((item) => item.id)).toEqual(["buffered"]);
    await act(async () => {
      feedCache.patch(key, { fetchedAt: Date.now() - feedHeadFreshMs });
      head = [post("arrival"), post("buffered"), post("deep")];
      const refreshed = Promise.withResolvers<boolean>();
      const unsubscribe = feedCache.subscribe(() => {
        if (!feedHeadExpired(feedCache.get(key).fetchedAt, Date.now())) {
          unsubscribe();
          refreshed.resolve(true);
        }
      });
      for (const listener of foreground) {
        listener();
      }
      await refreshed.promise;
    });
    expect(feed?.posts.map((item) => item.id)).toEqual(["first", "deep"]);
    expect(feed?.newItems.map((item) => item.id)).toEqual([
      "arrival",
      "buffered",
    ]);
    await act(() => {
      feed?.showNewPosts();
    });
    expect(feed?.posts.map((item) => item.id)).toEqual([
      "arrival",
      "buffered",
      "first",
      "deep",
    ]);
    expect(feedCache.get(key).pageCursors).toEqual(["second", "tail"]);
    expect(feed?.newItems).toEqual([]);
    await act(async () => {
      const arrived = waitForPost("older");
      feed?.fetchNext();
      await arrived;
    });
    expect(requests.at(-1)).toBe("tail");
    expect(feed?.posts.map((item) => item.id)).toEqual([
      "arrival",
      "buffered",
      "first",
      "deep",
      "older",
    ]);
  } finally {
    await act(() => root.unmount());
    network.ready = false;
    fetchFeed.mockRestore();
    feedCache.clear();
  }
});

test("refresh aborts pagination and restores the ability to load another page", async () => {
  const delayed = Promise.withResolvers<ProtocolPage<string, string>>();
  const requests: AbortSignal[] = [];
  const read = (cursor: string | null, signal: AbortSignal) => {
    if (!cursor) {
      return Promise.resolve({ cursor: "next", items: ["first"] });
    }
    requests.push(signal);
    return requests.length === 1
      ? delayed.promise
      : Promise.resolve({ cursor: null, items: ["new-page"] });
  };
  let pages: ReturnType<typeof useProtocolPages<string, string>> | undefined;
  function Probe() {
    const value = useProtocolPages("recovery-pages", read);
    useEffect(() => {
      pages = value;
    }, [value]);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe />));
    await act(async () => {
      await Bun.sleep(10);
    });
    await act(() => {
      void pages?.fetchNext();
    });
    expect(pages?.loadingMore).toBe(true);
    await act(async () => {
      await pages?.refresh();
    });
    expect(requests[0]?.aborted).toBe(true);
    expect(pages?.loadingMore).toBe(false);
    await act(() => delayed.resolve({ cursor: null, items: ["aborted-page"] }));
    expect(pages?.items).not.toContain("aborted-page");
    await act(async () => {
      await pages?.fetchNext();
    });
    expect(pages?.items).toEqual(["first", "new-page"]);
    expect(pages?.loadingMore).toBe(false);
  } finally {
    await act(() => root.unmount());
  }
});

test("recent searches keep one persistent file through preference revisions and stay profile scoped", async () => {
  let recent: ReturnType<typeof useRecentNetworkSearches> | undefined;
  function Probe({
    profile,
    revision,
    generation,
  }: {
    profile: string;
    revision: number;
    generation: number;
  }) {
    void revision;
    void generation;
    const value = useRecentNetworkSearches(
      recentNetworkSearchScope("viewer", profile)
    );
    useEffect(() => {
      recent = value;
    }, [value]);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => {
      root.render(<Probe profile="anime" revision={1} generation={1} />);
      await Promise.resolve();
    });
    await act(async () => {
      await Bun.sleep(10);
    });
    await act(() => recent?.remember("animation", "all"));
    expect(files.size).toBe(1);
    await act(() =>
      root.render(<Probe profile="anime" revision={2} generation={0} />)
    );
    expect(recent?.items[0]?.query).toBe("animation");
    expect(files.size).toBe(1);
    await act(async () => {
      root.render(<Probe profile="engineering" revision={3} generation={2} />);
      await Promise.resolve();
    });
    await act(async () => {
      await Bun.sleep(10);
    });
    expect(recent?.items).toEqual([]);
    await act(async () => {
      root.render(<Probe profile="anime" revision={4} generation={0} />);
      await Promise.resolve();
    });
    await act(async () => {
      await Bun.sleep(10);
    });
    expect(recent?.items[0]?.query).toBe("animation");
  } finally {
    await act(() => root.unmount());
  }
});

test("long result labels survive a cold history read without dropping other recents", async () => {
  let recent: ReturnType<typeof useRecentNetworkSearches> | undefined;
  function Probe({ viewer }: { viewer: string }) {
    const value = useRecentNetworkSearches(viewer);
    useEffect(() => {
      recent = value;
    }, [value]);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const showHistory = async (viewer: string) => {
    await act(async () => {
      root.render(<Probe viewer={viewer} />);
      await Promise.resolve();
    });
    await act(async () => {
      await Bun.sleep(10);
    });
  };
  try {
    await showHistory("long-label-writer");
    await act(() => recent?.remember("previous search", "asm"));
    await act(() =>
      recent?.remember("long post", "bluesky", {
        href: "/network/bluesky?uri=at%3A%2F%2Fdid%3Aplc%3Aexample%2Fapp.bsky.feed.post%2F1",
        label: "long Bluesky post ".repeat(40),
      })
    );
    expect(recent?.items).toHaveLength(2);
    expect(recent?.items[0]?.label).toHaveLength(280);
    const saved = files.get(historyFile("long-label-writer"));
    expect(saved).toBeDefined();
    const entries = JSON.parse(saved ?? "[]");
    expect(entries[0].label).toHaveLength(280);
    // A fresh cache key forces a disk read, as on the next app launch.
    files.set(historyFile("long-label-reader"), saved ?? "[]");
    await showHistory("long-label-reader");
    expect(recent?.items.map((item) => item.query)).toEqual([
      "long post",
      "previous search",
    ]);
    // Recover older files that were saved before labels were normalized.
    entries[0].label = "legacy long post ".repeat(40);
    files.set(historyFile("legacy-label-reader"), JSON.stringify(entries));
    await showHistory("legacy-label-reader");
    expect(recent?.items).toHaveLength(2);
    expect(recent?.items[0]?.label).toHaveLength(280);
    expect(recent?.items[1]?.query).toBe("previous search");
  } finally {
    await act(() => root.unmount());
  }
});

test("Home isolates ASM pages and keeps off-topic Latest rows while enforcing safety", async () => {
  const previous = network.settings.preferences;
  network.settings.preferences = {
    ...previous,
    showExplicitContent: false,
    profiles: previous.profiles.map((profile) => ({
      ...profile,
      interests: ["astronomy"],
    })),
  };
  network.ready = true;
  const fetchFeed = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (url: Parameters<typeof fetch>[0]) => {
        const source = new URL(String(url)).searchParams.get("source");
        return Promise.resolve(
          Response.json({
            nextCursor: null,
            posts: [
              { ...post(String(source)), content: "gardening" },
              {
                ...post("hidden"),
                explicitContent: true,
                content: "gardening",
              },
            ],
          })
        );
      },
      { preconnect: fetch.preconnect }
    )
  );
  let rows: string[] = [];
  function Probe({
    source,
    variant,
  }: {
    source: "all" | "asm";
    variant: "personalized" | "latest";
  }) {
    const feed = useFeedTab({
      enabled: true,
      source,
      userId: "scope-viewer",
      variant,
    });
    useEffect(() => {
      rows = feed.posts.map((item) => item.id);
    }, [feed.posts]);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Probe source="all" variant="personalized" />));
    expect(rows).toEqual([]);
    await act(() => root.render(<Probe source="asm" variant="personalized" />));
    expect(rows).toEqual(["asm"]);
    await act(() => root.render(<Probe source="all" variant="personalized" />));
    expect(rows).toEqual([]);
    await act(() => root.render(<Probe source="all" variant="latest" />));
    expect(rows).toEqual(["all"]);
    expect(
      feedCache.get("personalized:scope-viewer:test:en").pages[0]?.[0]?.id
    ).toBe("all");
  } finally {
    await act(() => root.unmount());
    network.ready = false;
    network.settings.preferences = previous;
    fetchFeed.mockRestore();
    feedCache.clear();
  }
});

for (const cursor of [null, "existing-tail"]) {
  test(`empty foreground recovery clears the error and keeps a continuation from ${cursor ?? "a new page"}`, async () => {
    const userId = "recovering";
    const key = `personalized:${userId}:test:en`;
    let page = 0;
    const fetchFeed = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        () =>
          Promise.resolve(
            Response.json({ nextCursor: `tail-${(page += 1)}`, posts: [] })
          ),
        { preconnect: fetch.preconnect }
      )
    );
    feedCache.applyPage(key, [], cursor, {}, false);
    feedCache.patch(key, { status: "error", error: "offline" });
    network.ready = true;
    function Probe() {
      useFeedTab({
        enabled: true,
        userId,
        variant: "personalized",
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    try {
      await act(() => root.render(<Probe />));
      await act(async () => {
        await Bun.sleep(15);
      });
      expect(feedCache.get(key)).toMatchObject({
        status: "success",
        error: null,
        cursor: cursor ?? "tail-3",
      });
    } finally {
      await act(() => root.unmount());
      fetchFeed.mockRestore();
      feedCache.clear();
    }
  });
}

test("publishing during a response read discards the stale page and refreshes once", async () => {
  const { invalidateProtocolResources } =
    await import("./use-protocol-resource");
  const key = "external-responses:viewer:pending";
  const delayed = Promise.withResolvers<ProtocolPage<string, string>>();
  const read = mock(() =>
    Promise.resolve({ cursor: null, items: ["published"] } as ProtocolPage<
      string,
      string
    >)
  );
  read.mockImplementationOnce(() => delayed.promise);
  function Probe() {
    const pages = useProtocolPages(key, read);
    return <span>{pages.items.join(",")}</span>;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => root.render(<Probe />));
    await act(() => invalidateProtocolResources(key));
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => {
      delayed.resolve({ cursor: null, items: ["stale"] });
      await delayed.promise;
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe("published");
  } finally {
    await act(() => root.unmount());
  }
});

test("automatic discussion paging retries a failed cursor once and stops on a repeat", async () => {
  const api = await import("../../feed/lib/external-interactions");
  const { useExternalDiscussion } =
    await import("../../feed/state/use-external-discussion");
  const cursor = { id: "first", createdAt: "2026-10-01T00:00:00.000Z" };
  const comment = {
    ...cursor,
    source: "asm" as const,
    userId: "author",
    deleted: false,
    content: "Hello",
    user: { id: "author", username: "author", displayName: "Author" },
    aura: 2,
    userVote: 0 as const,
  };
  const read = spyOn(api, "readExternalDiscussion")
    .mockResolvedValueOnce({ comments: { cursor, items: [comment] } })
    .mockRejectedValueOnce(new Error("Connection interrupted"))
    .mockResolvedValueOnce({
      comments: { cursor, items: [comment, { ...comment, id: "second" }] },
    });
  let discussion: ReturnType<typeof useExternalDiscussion> | undefined;
  function Probe() {
    const value = useExternalDiscussion("at://paging");
    useEffect(() => {
      discussion = value;
    }, [value]);
    return <span>{value.comments.map((item) => item.id).join(",")}</span>;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => root.render(<Probe />));
    await act(async () => {
      await Promise.all([discussion?.loadMore(), discussion?.loadMore()]);
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe("first");
    expect(discussion?.pageFailed).toBe(true);
    await act(async () => {
      await discussion?.loadMore();
    });
    expect(discussion?.pageFailed).toBe(false);
    expect(discussion?.hasMore).toBe(false);
    expect(host.textContent).toBe("first,second");
    expect(read).toHaveBeenCalledTimes(3);
  } finally {
    read.mockRestore();
    await act(() => root.unmount());
  }
});

test("confirmed votes survive remounting an external discussion row", async () => {
  const api = await import("../../feed/lib/external-interactions");
  const { useExternalDiscussion } =
    await import("../../feed/state/use-external-discussion");
  const read = spyOn(api, "readExternalDiscussion").mockResolvedValue({
    comments: {
      cursor: null,
      items: [
        {
          id: "reply",
          source: "asm",
          userId: "author",
          deleted: false,
          content: "Hello",
          createdAt: "2026-10-01T00:00:00.000Z",
          user: { id: "author", username: "author", displayName: "Author" },
          aura: 2,
          userVote: 0,
        },
      ],
    },
  });
  let discussion: ReturnType<typeof useExternalDiscussion> | undefined;
  function Probe({ visible }: { visible: boolean }) {
    const value = useExternalDiscussion("at://discussion");
    useEffect(() => {
      discussion = value;
    }, [value]);
    const [comment] = value.comments;
    return visible && comment ? (
      <span>
        {comment.aura}/{comment.userVote}
      </span>
    ) : null;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => root.render(<Probe visible />));
    expect(host.textContent).toBe("2/0");
    await act(() => root.render(<Probe visible={false} />));
    await act(() =>
      discussion?.handleVoteConfirmed("reply", { aura: 3, userVote: 1 })
    );
    await act(() => root.render(<Probe visible />));
    expect(host.textContent).toBe("3/1");
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    read.mockRestore();
    await act(() => root.unmount());
  }
});

test.each([
  "mastodon-profile:reader:https://mastodon.social/users/demo",
  "lemmy:reader:scope:false:/api/protocols/lemmy",
])(
  "%s drops offline content and ignores a superseded reader after reconnect",
  async (key) => {
    const { useProtocolResource, invalidateProtocolResources } =
      await import("./use-protocol-resource");
    const stale = Promise.withResolvers<string>();
    const read = mock(() => Promise.resolve("current"));
    read.mockImplementationOnce(() => stale.promise);
    function Probe({ online }: { online: boolean }) {
      const result = useProtocolResource(key, read, online);
      return <span>{result.data ?? "unavailable"}</span>;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(() => root.render(<Probe online />));
      await act(() => root.render(<Probe online={false} />));
      await act(() => root.render(<Probe online />));
      expect(host.textContent).toBe("current");
      await act(async () => {
        stale.resolve("withdrawn");
        await stale.promise;
      });
      expect(host.textContent).toBe("current");
      await act(() => root.render(<Probe online={false} />));
      expect(host.textContent).toBe("unavailable");
      await act(() => root.render(<Probe online />));
      expect(read).toHaveBeenCalledTimes(3);
      read.mockRejectedValueOnce(new Error("Gone"));
      await act(() => invalidateProtocolResources(key));
      expect(host.textContent).toBe("unavailable");
    } finally {
      await act(() => root.unmount());
    }
  }
);

test("a prepared neighbour becomes visible without fetching its first page twice", async () => {
  const fetchFeed = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      () =>
        Promise.resolve(
          Response.json({ posts: [post("prepared")], nextCursor: "tail" })
        ),
      { preconnect: fetch.preconnect }
    )
  );
  network.ready = true;
  const canOpenAtTop = mock(() => true);
  function Neighbour({ active }: { active: boolean }) {
    const feed = useFeedTab({
      active,
      canOpenAtTop,
      enabled: true,
      userId: "neighbour",
      variant: "latest",
    });
    return <span>{feed.posts.at(0)?.id}</span>;
  }
  const node = document.createElement("div");
  const root = createRoot(node);
  try {
    await act(() => root.render(<Neighbour active={false} />));
    await act(async () => {
      await Bun.sleep(10);
    });
    expect(fetchFeed).toHaveBeenCalledTimes(1);
    await act(() => root.render(<Neighbour active />));
    await act(async () => {
      await Bun.sleep(10);
    });
    expect(node.textContent).toBe("prepared");
    expect(fetchFeed).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
    network.ready = false;
    fetchFeed.mockRestore();
    feedCache.clear();
  }
});
