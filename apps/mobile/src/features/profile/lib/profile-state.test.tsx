import { afterAll, beforeEach, expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";

import type { FeedPost } from "@/features/feed/lib/feed-types";

import type { ProfileFeedPage } from "./profile-api";
import type { ProfileViewTab } from "./profile-tab-memory";
import type { ProfileHeaderProfile } from "./profile-view-model";

const fetchProfileMock = mock<() => Promise<ProfileHeaderProfile>>();
const fetchPageMock =
  mock<
    (
      userId: string,
      tab: ProfileViewTab,
      cursor: string | null
    ) => Promise<ProfileFeedPage>
  >();
const viewerClearers: (() => void)[] = [];

mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie: () => Promise.resolve("session") },
}));
mock.module("@/features/auth/state/install", () => ({
  useInstall: () => ({
    runWithInstallToken: (fn: () => Promise<unknown>) => fn(),
  }),
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: { id: "viewer-1" } }),
}));
mock.module("@/features/feed/state/follow-state-store", () => ({
  useFollowStateStore: { getState: () => ({ setFollowing: () => {} }) },
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://asm.test",
}));
mock.module("@/lib/offline/logout", () => ({
  registerViewerCache: (clear: () => void) => {
    viewerClearers.push(clear);
  },
}));
mock.module("./profile-api", () => ({
  fetchProfileByUsername: fetchProfileMock,
  fetchProfileFeedPage: fetchPageMock,
  fetchProfileUserList: () => Promise.resolve([]),
  mutateFollow: () => Promise.resolve({ kind: "error", message: "unused" }),
}));

const { useProfile, useProfileFeed } = await import("./profile-state");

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

beforeEach(() => {
  for (const clear of viewerClearers) {
    clear();
  }
  fetchProfileMock.mockReset();
  fetchPageMock.mockReset();
});

const headerProfile: ProfileHeaderProfile = {
  aura: 0,
  badge: null,
  badges: [],
  blueskyHandle: null,
  communityMemberships: [],
  createdAt: "2026-01-01T00:00:00Z",
  customDomain: null,
  customUrls: [],
  followers: [],
  githubUsername: null,
  linkedinUsername: null,
  redditUsername: null,
  twitterUsername: null,
  _count: { followers: 1, following: 1, posts: 2 },
  avatarUrl: null,
  bannerUrl: null,
  bio: null,
  displayName: "Ada",
  id: "profile-1",
  isFollowing: false,
  username: "ada",
};

function post(id: string): FeedPost {
  return {
    _count: { bookmarks: 0, comments: 0, responses: 0, vote: 0 },
    attachments: [],
    bookmarks: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    id,
    mentions: [],
    tags: [],
    userId: "profile-1",
    vote: [],
  };
}

let latestFeed: ReturnType<typeof useProfileFeed> | null = null;
function Probe({ tab }: { tab: ProfileViewTab }) {
  useProfile("ada");
  const value = useProfileFeed({ enabled: true, tab, username: "ada" });
  useLayoutEffect(() => {
    latestFeed = value;
  });
  return null;
}

test("a stale pagination response cannot overwrite a newer refresh", async () => {
  const slowNext = Promise.withResolvers<ProfileFeedPage>();
  let firstCalls = 0;
  fetchProfileMock.mockResolvedValue(headerProfile);
  fetchPageMock.mockImplementation((_userId, _tab, cursor) => {
    if (cursor === "c1") {
      return slowNext.promise;
    }
    firstCalls += 1;
    return Promise.resolve({
      items: [post(firstCalls === 1 ? "old-1" : "fresh-1")],
      kind: "posts",
      nextCursor: firstCalls === 1 ? "c1" : null,
      nextCursorAt: null,
    });
  });

  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => {
      root.render(<Probe tab="posts" />);
    });
    expect(latestFeed?.posts.map((row) => row.id)).toEqual(["old-1"]);

    await act(async () => {
      latestFeed?.fetchNext();
      await Promise.resolve();
    });
    await act(async () => {
      await latestFeed?.refresh();
    });
    expect(latestFeed?.posts.map((row) => row.id)).toEqual(["fresh-1"]);

    await act(async () => {
      slowNext.resolve({
        items: [post("stale-2")],
        kind: "posts",
        nextCursor: "c2",
        nextCursorAt: null,
      });
      await slowNext.promise;
    });
    expect(latestFeed?.posts.map((row) => row.id)).toEqual(["fresh-1"]);
  } finally {
    await act(() => root.unmount());
  }
});

test("in-flight pagination on one tab does not block refresh on another tab", async () => {
  const slowPostsNext = Promise.withResolvers<ProfileFeedPage>();
  let gustsRefreshed = false;
  fetchProfileMock.mockResolvedValue(headerProfile);
  fetchPageMock.mockImplementation((_userId, tab, cursor) => {
    if (tab === "posts") {
      if (cursor === "p1") {
        return slowPostsNext.promise;
      }
      return Promise.resolve({
        items: [post("p-1")],
        kind: "posts",
        nextCursor: "p1",
        nextCursorAt: null,
      });
    }
    const id = gustsRefreshed ? "g-fresh" : "g-1";
    gustsRefreshed = true;
    return Promise.resolve({
      items: [post(id)],
      kind: "posts",
      nextCursor: null,
      nextCursorAt: null,
    });
  });

  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => {
      root.render(<Probe tab="posts" />);
    });
    await act(async () => {
      latestFeed?.fetchNext();
      await Promise.resolve();
    });

    await act(() => {
      root.render(<Probe tab="gusts" />);
    });
    expect(latestFeed?.posts.map((row) => row.id)).toEqual(["g-1"]);

    await act(async () => {
      await latestFeed?.refresh();
    });
    expect(latestFeed?.posts.map((row) => row.id)).toEqual(["g-fresh"]);

    await act(async () => {
      slowPostsNext.resolve({
        items: [post("p-2")],
        kind: "posts",
        nextCursor: null,
        nextCursorAt: null,
      });
      await slowPostsNext.promise;
    });
  } finally {
    await act(() => root.unmount());
  }
});

test("viewer cache clear discards in-flight profile feed writes", async () => {
  const slowFirst = Promise.withResolvers<ProfileFeedPage>();
  fetchProfileMock.mockResolvedValue(headerProfile);
  fetchPageMock.mockReturnValue(slowFirst.promise);

  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(() => {
      root.render(<Probe tab="posts" />);
    });
    await act(() => {
      for (const clear of viewerClearers) {
        clear();
      }
    });
    await act(async () => {
      slowFirst.resolve({
        items: [post("leaked")],
        kind: "posts",
        nextCursor: null,
        nextCursorAt: null,
      });
      await slowFirst.promise;
    });
    expect(latestFeed?.posts).toEqual([]);
  } finally {
    await act(() => root.unmount());
  }
});

test("a rejected follow rolls back and cannot trigger a success toast", async () => {
  fetchProfileMock.mockResolvedValue(headerProfile);
  const root = createRoot(document.createElement("div"));
  let profile: ReturnType<typeof useProfile> | undefined;
  function HeaderProbe() {
    const value = useProfile("ada");
    useLayoutEffect(() => {
      profile = value;
    });
    return null;
  }
  try {
    await act(() => root.render(<HeaderProbe />));
    await act(async () => {
      expect(await profile?.follow(true)).toBe(false);
    });
    expect(profile?.isFollowing).toBe(false);
    expect(profile?.profile?._count.followers).toBe(1);
  } finally {
    await act(() => root.unmount());
  }
});
