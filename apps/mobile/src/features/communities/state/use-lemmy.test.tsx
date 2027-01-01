import { afterAll, expect, mock, spyOn, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

const network = {
  ready: true,
  viewer: "first",
  scope: "preferences",
  settings: { preferences: { showExplicitContent: true } },
};
mock.module("@/features/network/state/use-network-settings", () => ({
  useNetworkSettings: () => network,
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({
    user: network.viewer === "guest" ? null : { id: network.viewer },
    isPending: false,
  }),
}));
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie: () => Promise.resolve("test") },
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://asm.test",
}));
let focused = true;
const appListeners = new Set<(state: string) => void>();
mock.module("expo-router", () => ({
  useIsFocused: () => focused,
  useRouter: () => ({ push: mock() }),
}));
mock.module("@/components/feedback/toast", () => ({ toast: mock() }));
mock.module("@/features/feed/components/post-actions", () => ({
  BookmarkAction: ({
    active,
    disabled,
    onPress,
  }: {
    active: boolean;
    disabled: boolean;
    onPress: () => void;
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {active ? "Remove" : "Save"}
    </button>
  ),
}));
function Box({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}
const handleScroll = mock();
const handleScrollEndDrag = mock();
const pullShift = { value: 18 };
const list = mock((_props: Record<string, unknown>) => (
  <div data-reader-list="" />
));
mock.module("react-native-gesture-handler", () => ({ GestureDetector: Box }));
mock.module("@/components/feedback/use-pull-to-refresh", () => ({
  usePullToRefresh: ({
    onRefresh,
    refreshing,
    updatedMessage,
  }: {
    onRefresh: () => void;
    refreshing: boolean;
    updatedMessage: string;
  }) => ({
    pullShift,
    onScroll: handleScroll,
    onScrollEndDrag: handleScrollEndDrag,
    loader: (
      <button
        type="button"
        aria-label={updatedMessage}
        aria-busy={refreshing}
        onClick={onRefresh}
      />
    ),
  }),
}));
mock.module("react-native", () => ({
  Animated: {
    View: ({
      children,
      style,
    }: {
      children: ReactNode;
      style: { transform: { translateY: unknown }[] };
    }) => (
      <div
        data-pull-shift={
          style.transform[0]?.translateY === pullShift ? "linked" : "missing"
        }
      >
        {children}
      </div>
    ),
  },
  FlatList: list,
  ScrollView: Box,
  View: Box,
  AppState: {
    currentState: "active",
    addEventListener: (_event: string, listener: (state: string) => void) => {
      appListeners.add(listener);
      return { remove: () => appListeners.delete(listener) };
    },
  },
}));
const { useLemmy, useLemmyViewer } = await import("./use-lemmy");
const { useLemmyReader } = await import("./use-lemmy-reader");
const { LemmyBookmarkButton } =
  await import("../components/lemmy-bookmark-button");
const { LemmyReaderList } = await import("../components/lemmy-reader-list");
const { updateConnectivity } = await import("@/lib/network/connectivity");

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

const replies = () =>
  Response.json({
    communities: [
      { title: "Public", nsfw: false },
      { title: "Restricted", nsfw: true },
    ],
    partial: false,
  });

function Probe({ post, enabled = true }: { post?: string; enabled?: boolean }) {
  const { data, error } = useLemmy(
    post ? { kind: "discussion", post } : { kind: "directory" },
    enabled
  );
  if (data && "communities" in data) {
    return (
      <span>{data.communities.map((entry) => entry.title).join(",")}</span>
    );
  }
  if (error) {
    return <span>Retry</span>;
  }
  return <span>{data === null ? "Unavailable" : "Hidden"}</span>;
}

test("native reads hide stale private results across viewers and distinguish missing content from outages", async () => {
  const late = Promise.withResolvers<Response>();
  const requests: { url: string; cookie: string | null }[] = [];
  const request = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        requests.push({
          url: String(url),
          cookie: new Headers(init?.headers).get("cookie"),
        });
        if (requests.length === 1) {
          return late.promise;
        }
        if (String(url).includes("post=")) {
          return Promise.resolve(
            Response.json(
              {},
              { status: String(url).includes("gone") ? 404 : 503 }
            )
          );
        }
        return Promise.resolve(replies());
      },
      { preconnect: fetch.preconnect }
    )
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => root.render(<Probe enabled={false} />));
    expect(requests).toHaveLength(0);
    await act(() => root.render(<Probe />));
    expect(requests).toEqual([
      { url: "https://asm.test/api/protocols/lemmy", cookie: "test" },
    ]);
    network.viewer = "guest";
    await act(() => root.render(<Probe />));
    expect(requests.at(-1)?.cookie).toBeNull();
    expect(host.textContent).toBe("Public");
    await act(async () => {
      late.resolve(replies());
      await late.promise;
    });
    expect(host.textContent).toBe("Public");
    network.viewer = "second";
    await act(() => root.render(<Probe />));
    expect(host.textContent).toBe("Public,Restricted");
    network.settings.preferences.showExplicitContent = false;
    await act(() => root.render(<Probe />));
    expect(host.textContent).toBe("Public");
    await act(() => root.render(<Probe post="gone" />));
    expect(host.textContent).toBe("Unavailable");
    await act(() => root.render(<Probe post="outage" />));
    expect(host.textContent).toBe("Retry");
  } finally {
    request.mockRestore();
    await act(() => root.unmount());
  }
});

function PreviewProbe({ visible }: { visible: boolean }) {
  const { data } = useLemmy(
    { kind: "preview", post: "opaque&sort=new" },
    visible
  );
  return (
    <span>{data && "postId" in data ? data.comments[0]?.body : null}</span>
  );
}

test("comment previews wait for visibility and clear when a viewer or age setting changes", async () => {
  const requests: string[] = [];
  const request = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (url: Parameters<typeof fetch>[0]) => {
        requests.push(String(url));
        return Promise.resolve(
          Response.json({
            postId: "https://example.org/post/9",
            nsfw: true,
            comments: [{ body: "Hidden preview" }],
          })
        );
      },
      { preconnect: fetch.preconnect }
    )
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  const original = {
    viewer: network.viewer,
    explicit: network.settings.preferences.showExplicitContent,
  };
  try {
    network.viewer = "preview-reader";
    network.settings.preferences.showExplicitContent = true;
    await act(() => root.render(<PreviewProbe visible={false} />));
    expect(requests).toHaveLength(0);
    await act(() => root.render(<PreviewProbe visible />));
    expect(requests).toEqual([
      "https://asm.test/api/protocols/lemmy?preview=opaque%26sort%3Dnew",
    ]);
    expect(host.textContent).toBe("Hidden preview");
    network.settings.preferences.showExplicitContent = false;
    await act(() => root.render(<PreviewProbe visible />));
    expect(host.textContent).toBe("");
    network.viewer = "guest";
    network.settings.preferences.showExplicitContent = true;
    await act(() => root.render(<PreviewProbe visible />));
    expect(host.textContent).toBe("");
    expect(requests).toHaveLength(3);
  } finally {
    request.mockRestore();
    await act(() => root.unmount());
    network.viewer = original.viewer;
    network.settings.preferences.showExplicitContent = original.explicit;
  }
});

const reconnect = () => {
  updateConnectivity(false);
  updateConnectivity(true);
};
const appState = (state: string) => {
  for (const listener of appListeners) {
    listener(state);
  }
};

function ReaderProbe({ discussion = false }: { discussion?: boolean }) {
  const { data, refetch } = useLemmyReader(
    useLemmyViewer(),
    discussion
      ? { kind: "discussion", post: "thread" }
      : { kind: "feed", community: "science", sort: "hot", cursor: "two" }
  );
  const post = data && "post" in data ? data.post : null;
  const feed = data && "posts" in data ? data.posts : [];
  return (
    <>
      <LemmyReaderList
        listRef={{ current: null }}
        discussion={discussion}
        failed={false}
        data={[]}
        renderItem={() => null}
        refetch={refetch}
      />
      <span>{post?.title ?? feed[0]?.title ?? "Unavailable"}</span>
    </>
  );
}

test("visible readers revalidate on return, foreground, reconnect and pull, clearing removed content", async () => {
  const requests: string[] = [];
  const request = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (url: Parameters<typeof fetch>[0]) => {
        requests.push(String(url));
        const community = { nsfw: false };
        const post = { title: `Version ${requests.length}`, nsfw: false };
        if (requests.length === 8) {
          return Promise.resolve(Response.json({}, { status: 404 }));
        }
        return Promise.resolve(
          Response.json(
            String(url).includes("post=")
              ? { community, post, comments: [] }
              : { community, posts: [post], nextCursor: null }
          )
        );
      },
      { preconnect: fetch.preconnect }
    )
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => root.render(<ReaderProbe />));
    expect(host.textContent).toBe("Version 1");
    focused = false;
    await act(() => root.render(<ReaderProbe />));
    await act(reconnect);
    expect(requests).toHaveLength(1);
    focused = true;
    await act(() => root.render(<ReaderProbe />));
    expect(host.textContent).toBe("Version 2");
    await act(() => appState("background"));
    await act(reconnect);
    expect(requests).toHaveLength(2);
    await act(() => appState("active"));
    expect(host.textContent).toBe("Version 3");
    await act(reconnect);
    expect(host.textContent).toBe("Version 4");
    const props = list.mock.calls.at(-1)?.[0];
    const reader = host.querySelector("[data-reader-list]");
    expect(reader).toBeTruthy();
    expect(reader?.closest('[data-pull-shift="linked"]')).toBeNull();
    expect(reader?.querySelector("button")).toBeNull();
    expect(props?.onScroll).toBe(handleScroll);
    expect(props?.onScrollEndDrag).toBe(handleScrollEndDrag);
    expect(props).not.toHaveProperty("onRefresh");
    expect(props).not.toHaveProperty("refreshControl");
    expect(props).not.toHaveProperty("refreshing");
    await act(() =>
      host
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Community updated"]'
        )
        ?.click()
    );
    expect(host.textContent).toBe("Version 5");
    expect(new Set(requests)).toEqual(
      new Set([
        "https://asm.test/api/protocols/lemmy?community=science&sort=hot&cursor=two",
      ])
    );
    await act(() => root.render(<ReaderProbe discussion />));
    expect(host.textContent).toBe("Version 6");
    await act(() =>
      host
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Discussion updated"]'
        )
        ?.click()
    );
    expect(host.textContent).toBe("Version 7");
    await act(reconnect);
    expect(requests.at(-1)).toBe(
      "https://asm.test/api/protocols/lemmy?post=thread"
    );
    expect(host.textContent).toBe("Unavailable");
  } finally {
    focused = true;
    request.mockRestore();
    await act(() => root.unmount());
  }
  expect(appListeners.size).toBe(0);
});

test("a directory remount reuses the viewer's cards without a second read", async () => {
  const original = network.viewer;
  network.viewer = "return-visitor";
  const request = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(() => Promise.resolve(replies()), {
      preconnect: fetch.preconnect,
    })
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => root.render(<Probe />));
    await act(() => root.render(null));
    await act(() => root.render(<Probe />));
    expect(host.textContent).toContain("Public");
    expect(request).toHaveBeenCalledTimes(1);
    network.viewer = "another-reader";
    await act(() => root.render(<Probe />));
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    request.mockRestore();
    await act(() => root.unmount());
    network.viewer = original;
  }
});

function BookmarkProbe({ discussion = false }: { discussion?: boolean }) {
  const { data } = useLemmyReader(
    useLemmyViewer(),
    discussion
      ? { kind: "discussion", post: "alternate-ref" }
      : { kind: "feed", community: "tech", sort: "new" }
  );
  if (!data || !("community" in data)) {
    return null;
  }
  const post = "post" in data ? data.post : data.posts[0];
  return post ? <LemmyBookmarkButton post={post} /> : null;
}

test("native feed and discussion sync a save by canonical ID and keep it after a failed removal", async () => {
  const writes: unknown[] = [];
  const request = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/bookmarks")) {
          writes.push([
            init?.method,
            JSON.parse(String(init?.body)),
            new Headers(init?.headers).get("cookie"),
          ]);
          if (writes.length === 2) {
            return Promise.resolve(new Response(null, { status: 503 }));
          }
          return Promise.resolve(
            init?.method === "POST"
              ? Response.json({ id: "saved" })
              : new Response(null, { status: 204 })
          );
        }
        const community = { nsfw: false };
        const post = {
          id: "https://example.org/post/14",
          nsfw: false,
          bookmarkId: null,
          ref: "feed-ref",
        };
        return Promise.resolve(
          Response.json(
            url.includes("post=")
              ? {
                  community,
                  post: { ...post, ref: "alternate-ref" },
                  comments: [],
                }
              : { community, posts: [post], nextCursor: null }
          )
        );
      },
      { preconnect: fetch.preconnect }
    )
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() =>
      root.render(
        <>
          <BookmarkProbe />
          <BookmarkProbe discussion />
        </>
      )
    );
    expect(host.textContent).toBe("SaveSave");
    await act(() => host.querySelectorAll("button")[0]?.click());
    expect(host.textContent).toBe("RemoveRemove");
    await act(() => host.querySelectorAll("button")[1]?.click());
    expect(host.textContent).toBe("RemoveRemove");
    await act(() => host.querySelectorAll("button")[1]?.click());
    expect(host.textContent).toBe("SaveSave");
    expect(writes).toEqual([
      ["POST", { ref: "feed-ref" }, "test"],
      ["DELETE", { id: "saved" }, "test"],
      ["DELETE", { id: "saved" }, "test"],
    ]);
  } finally {
    request.mockRestore();
    await act(() => root.unmount());
  }
});

const scrollEvent = (y: number) => ({
  nativeEvent: { contentOffset: { y } },
});

test("Lemmy sticky header ignores idle jitter and keeps revealed sorts through holds", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const callerScrollEndDrag = mock();
  const sticky = {
    identity: <div data-sticky-identity="">Identity</div>,
    sorts: <div data-sticky-sorts="">Sorts</div>,
  };
  try {
    await act(() =>
      root.render(
        <LemmyReaderList
          listRef={{ current: null }}
          discussion={false}
          failed={false}
          data={[]}
          renderItem={() => null}
          refetch={() => Promise.resolve()}
          ListHeaderComponent={<div>Header</div>}
          stickyHeader={sticky}
          onScrollEndDrag={callerScrollEndDrag}
        />
      )
    );
    const props = list.mock.calls.at(-1)?.[0] as Record<
      string,
      ((event: unknown) => void) | undefined
    >;
    const header = props.ListHeaderComponent as {
      props?: { onLayout?: (event: unknown) => void };
    };
    await act(() => {
      header?.props?.onLayout?.({ nativeEvent: { layout: { height: 248 } } });
    });
    const onScroll = () =>
      (
        (list.mock.calls.at(-1)?.[0] ?? {}) as Record<
          string,
          (e: unknown) => void
        >
      ).onScroll;
    const onBeginDrag = () =>
      (
        (list.mock.calls.at(-1)?.[0] ?? {}) as Record<
          string,
          (e: unknown) => void
        >
      ).onScrollBeginDrag;
    const onEndDrag = () =>
      (
        (list.mock.calls.at(-1)?.[0] ?? {}) as Record<
          string,
          (e: unknown) => void
        >
      ).onScrollEndDrag;
    const onMomentumEnd = () =>
      (
        (list.mock.calls.at(-1)?.[0] ?? {}) as Record<
          string,
          (e: unknown) => void
        >
      ).onMomentumScrollEnd;

    // Idle scroll past the header shows identity without hiding via jitter.
    await act(() => {
      onScroll()(scrollEvent(220));
      onScroll()(scrollEvent(260));
    });
    expect(host.querySelector("[data-sticky-identity]")).toBeTruthy();
    expect(host.querySelector("[data-sticky-sorts]")).toBeTruthy();

    // A deliberate drag down hides sorts and stale momentum-end does not clear drag.
    await act(() => {
      onBeginDrag()(scrollEvent(220));
      onMomentumEnd()(scrollEvent(220));
      onScroll()(scrollEvent(260));
    });
    expect(host.querySelector("[data-sticky-identity]")).toBeTruthy();
    expect(host.querySelector("[data-sticky-sorts]")).toBeNull();

    // A deliberate reverse drag reveals sorts and hold jitter must not re-hide them.
    await act(() => {
      onScroll()(scrollEvent(240));
    });
    expect(host.querySelector("[data-sticky-sorts]")).toBeTruthy();
    await act(() => {
      onScroll()(scrollEvent(290));
      onEndDrag()(scrollEvent(290));
    });
    expect(host.querySelector("[data-sticky-sorts]")).toBeTruthy();
    expect(callerScrollEndDrag).toHaveBeenCalledTimes(1);
    expect(handleScrollEndDrag).toHaveBeenCalledTimes(1);

    // Returning to offset 0 restores the expanded header.
    await act(() => {
      onScroll()(scrollEvent(0));
    });
    expect(host.querySelector("[data-sticky-identity]")).toBeNull();
    expect(host.querySelector("[data-sticky-sorts]")).toBeNull();
  } finally {
    await act(() => root.unmount());
  }
});
