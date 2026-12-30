import { expect, mock, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let user: { id: string } | null = null;
let canLike = false;
let liked = false;
let mastodonConnected: boolean | undefined;
let mastodonError = false;

mock.module("react-native", () => ({
  Pressable: ({
    children,
    disabled,
  }: {
    children: ReactNode;
    disabled: boolean;
  }) => (
    <button type="button" disabled={disabled}>
      {children}
    </button>
  ),
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
mock.module("lucide-react-native", () => ({
  Heart: ({ fill, opacity }: { fill: string; opacity: number }) => (
    <svg fill={fill} opacity={opacity} />
  ),
}));
mock.module("expo-router", () => ({ useRouter: () => ({}) }));
mock.module("@/theme", () => ({
  useAppTheme: () => ({ theme: { dividerText: "gray" } }),
}));
mock.module("@/components/feedback/toast", () => ({ toast: mock() }));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user }),
}));
mock.module("@/features/network/lib/network-api", () => ({
  networkRequest: mock(),
}));
mock.module("@/features/network/state/use-protocol-resource", () => ({
  invalidateProtocolResources: mock(),
  useProtocolResource: (key: string) => {
    if (key.startsWith("mastodon-connection:")) {
      return {
        data:
          mastodonConnected === undefined
            ? undefined
            : { connected: mastodonConnected, handle: "alice@example.org" },
        error: mastodonError ? "Unavailable" : null,
      };
    }
    return {
      data: key.startsWith("bluesky-connection:")
        ? { canLike }
        : { liked, likes: 13 },
    };
  },
}));
mock.module("./mastodon-actions", () => ({ MastodonActions: () => null }));
mock.module("./post-actions", () => ({
  ActionLabel: ({ children }: { children: string }) => <span>{children}</span>,
}));

const { ExternalLikeAction } = await import("./external-like-action");

function renderLike(source: ExternalPost["source"]) {
  const post: ExternalPost = {
    author: {
      displayName: "Author",
      handle: "author.test",
      id: "author",
      labels: [],
      source,
      upstreamCounts: {},
      url: "https://example.test/author",
    },
    createdAt: "2026-10-18T00:00:00Z",
    id: "post",
    indexedAt: "2026-10-18T00:00:01Z",
    labels: [],
    languages: [],
    media: [],
    revision: "revision",
    segments: [{ text: "Post" }],
    source,
    text: "Post",
    upstreamCounts: { likes: 12, replies: 0, reposts: 0, quotes: 0 },
    url: "https://example.test/post",
  };
  return renderToStaticMarkup(<ExternalLikeAction post={post} />);
}

test("guest and unlinked Bluesky hearts dim while the upstream count and setup action remain available", () => {
  for (const viewer of [null, { id: "viewer" }]) {
    user = viewer;
    canLike = false;
    liked = true;
    const html = renderLike("bluesky");
    expect(html).toContain('<svg fill="none" opacity="0.5">');
    expect(html).toContain("<span>12</span>");
    expect(html).not.toContain("disabled");
  }
});

test("a connected Bluesky heart stays at full opacity before and after liking", () => {
  user = { id: "viewer" };
  canLike = true;
  liked = false;
  expect(renderLike("bluesky")).toContain('<svg fill="none" opacity="1">');
  liked = true;
  const html = renderLike("bluesky");
  expect(html).toContain('<svg fill="#f43f5e" opacity="1">');
  expect(html).toContain("<span>13</span>");
});

test("Mastodon actions require a signed-in viewer and confirmed connection", () => {
  const viewer = { id: "viewer" };
  for (const [session, connected, failed] of [
    [null, true, false],
    [viewer, false, false],
    [viewer, undefined, false],
    [viewer, true, true],
  ] as const) {
    user = session;
    mastodonConnected = connected;
    mastodonError = failed;
    const html = renderLike("mastodon");
    expect(html).toContain("disabled");
    expect(html).toContain('<svg fill="none" opacity="0.5">');
    expect(html).toContain("<span>12</span>");
  }
});

test("a linked Mastodon account can open the actions menu", () => {
  user = { id: "viewer" };
  mastodonConnected = true;
  mastodonError = false;
  const html = renderLike("mastodon");
  expect(html).not.toContain("disabled");
  expect(html).toContain('<svg fill="none" opacity="1">');
});
