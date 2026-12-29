import { expect, test } from "bun:test";

import config from "../../../../app.json";
import {
  externalShareUrl,
  nativeNetworkPath,
  profileShareUrl,
} from "./network-paths";

const uri = "at://did:plc:alice/app.bsky.feed.post/123";

test("Android claims exact email actions and leaves provider callbacks in the browser", () => {
  const claims = config.expo.android.intentFilters.flatMap(
    (filter) => filter.data
  );
  const claimed = (path: string) =>
    claims.some(
      (entry) =>
        ("path" in entry && entry.path === path) ||
        ("pathPrefix" in entry &&
          typeof entry.pathPrefix === "string" &&
          path.startsWith(entry.pathPrefix))
    );
  for (const path of [
    "/verify-email",
    "/reset-password/confirm",
    "/reset-password",
  ]) {
    expect(claimed(path)).toBe(true);
  }
  for (const path of [
    "/api/auth/callback/google",
    "/verify-email/other",
    "/unsupported",
  ]) {
    expect(claimed(path)).toBe(false);
  }
  for (const path of [
    "/posts/123",
    "/a/code/posts/123",
    "/gusts",
    "/network/bluesky",
    "/messages/join/invite",
    "/",
  ]) {
    expect(claimed(path)).toBe(false);
    expect(claimed(`/open-app${path}`)).toBe(true);
    expect(
      nativeNetworkPath(
        path === "/network/bluesky"
          ? `${path}?uri=${encodeURIComponent(uri)}`
          : path
      )
    ).not.toBeNull();
  }
});
test("canonical external shares return to the ASM discussion and media", () => {
  const shared = externalShareUrl(uri);
  expect(nativeNetworkPath(shared)).toBe(
    `/external-post?${new URLSearchParams({ uri })}`
  );
  expect(nativeNetworkPath(`${shared}&media=2`)).toBe(
    `/external-media?${new URLSearchParams({ index: "2", uri })}`
  );
});
test("maps author links, community post slugs, media and conversation links", () => {
  expect(
    nativeNetworkPath("/network/bluesky/profile?actor=did%3Aplc%3Aalice")
  ).toBe("/external-profile?actor=did%3Aplc%3Aalice");
  expect(nativeNetworkPath("/a/code/posts/123/a-post-slug/media/2")).toBe(
    "/a/code/posts/123/media/2"
  );
  expect(nativeNetworkPath("/a/code/posts/123/a-post-slug")).toBe(
    "/a/code/posts/123"
  );
  expect(nativeNetworkPath("/posts/123/a-post-slug")).toBe("/posts/123");
  expect(
    nativeNetworkPath("asocialmedia://settings?tab=account&state=nonce")
  ).toBe("/settings?tab=account&state=nonce");
  expect(nativeNetworkPath("/messages?c=den-123")).toBe("/messages/den-123");
  expect(nativeNetworkPath("/messages/join/invite")).toBe(
    "/messages/join/invite"
  );
});
test.each([
  "https://attacker.test/posts/123",
  "//attacker.test/posts/123",
  // oxlint-disable-next-line eslint/no-script-url -- A rejected scheme is a security regression fixture.
  "javascript:alert(1)",
  "/network/bluesky?uri=https://attacker.test",
  "/messages?c=",
  "/messages?c=../settings",
])("rejects invalid or foreign destinations: %s", (path) => {
  expect(nativeNetworkPath(path)).toBeNull();
});
test("short profile URLs open the native profile", () => {
  expect(nativeNetworkPath("/alice")).toBe("/users/alice");
  expect(nativeNetworkPath("https://asocialmedia.cc/alice_2/followers")).toBe(
    "/users/alice_2/followers"
  );
  // Web routes are never usernames, whether or not native has a screen.
  expect(nativeNetworkPath("/gusts")).toBe("/gusts");
  expect(nativeNetworkPath("/about")).toBe("/legal/about");
  expect(nativeNetworkPath("/Privacy")).toBeNull();
  expect(nativeNetworkPath("/verify-email")).toBeNull();
  // Every native top-level route survives the system-intent redirect instead
  // of falling through to /notifications.
  expect(nativeNetworkPath("asocialmedia://world?source=nasa")).toBe(
    "/world?source=nasa"
  );
  expect(nativeNetworkPath("asocialmedia://hackernews?sort=score")).toBe(
    "/hackernews?sort=score"
  );
  expect(nativeNetworkPath("asocialmedia://camera")).toBe("/camera");
});
test("community settings links open the native staff dialog", () => {
  expect(nativeNetworkPath("https://asocialmedia.cc/a/code/settings")).toBe(
    "/a/code?settings=1"
  );
  expect(nativeNetworkPath("/a/code/settings/?requests=1")).toBe(
    "/a/code?settings=1"
  );
  expect(nativeNetworkPath("/a/code/settings/extra")).toBeNull();
});

test("community chat links open the chat, not the notifications list", () => {
  expect(nativeNetworkPath("https://asocialmedia.cc/a/code/chat")).toBe(
    "/a/code/chat"
  );
  expect(nativeNetworkPath("/a/code/chat/general")).toBe(
    "/a/code/chat/general"
  );
  expect(nativeNetworkPath("/a/code/chat/general/threads/t1?message=m_1")).toBe(
    "/a/code/chat/general/threads/t1?message=m_1"
  );
  // A jump target that is not an id is dropped, never forwarded.
  expect(nativeNetworkPath("/a/code/chat/general?message=../x")).toBe(
    "/a/code/chat/general"
  );
});
test("video share links open the post media viewer on that video", () => {
  expect(nativeNetworkPath("https://asocialmedia.cc/watch/p1/m_2")).toBe(
    "/posts/p1/media/0?mediaId=m_2"
  );
  expect(nativeNetworkPath("/watch/p1")).toBeNull();
  expect(nativeNetworkPath("/watch/p1/../x")).toBeNull();
});
test("legal pages open the in-app document screen", () => {
  expect(nativeNetworkPath("asocialmedia://privacy")).toBe("/legal/privacy");
  expect(nativeNetworkPath("https://asocialmedia.cc/toc/")).toBe(
    "/legal/terms"
  );
});
test("Android claims video share links", () => {
  const claims = config.expo.android.intentFilters.flatMap(
    (filter) => filter.data
  );
  for (const host of ["asocialmedia.cc", "www.asocialmedia.cc"]) {
    expect(
      claims.some(
        (entry) =>
          entry.host === host &&
          "pathPrefix" in entry &&
          entry.pathPrefix === "/open-app/watch/"
      )
    ).toBe(true);
  }
});

test("hostless app links preserve the selected home tab and nested paths", () => {
  expect(nativeNetworkPath("asocialmedia:///?tab=latest")).toBe("/?tab=latest");
  expect(nativeNetworkPath("asocialmedia://?tab=following")).toBe(
    "/?tab=following"
  );
  expect(nativeNetworkPath("asocialmedia:///settings?tab=privacy")).toBe(
    "/settings?tab=privacy"
  );
  expect(
    nativeNetworkPath("asocialmedia:////other.example/settings")
  ).toBeNull();
});

test("shared profile links use web paths and round trip without resolving reserved names as screens", () => {
  expect(profileShareUrl({ username: "taylor" })).toBe(
    "https://asocialmedia.cc/taylor"
  );
  expect(profileShareUrl({ username: "Settings" })).toBe(
    "https://asocialmedia.cc/users/Settings"
  );
  expect(nativeNetworkPath(profileShareUrl({ username: "taylor" }))).toBe(
    "/users/taylor"
  );
  const url = profileShareUrl({ actor: "did:plc:alice" });
  expect(url).toBe(
    "https://asocialmedia.cc/network/bluesky/profile?actor=did%3Aplc%3Aalice"
  );
  expect(nativeNetworkPath(url)).toBe(
    "/external-profile?actor=did%3Aplc%3Aalice"
  );
});

test("history profile shares and the follows settings link resolve without collisions", () => {
  const url = profileShareUrl({ username: "history" });
  expect(url).toBe("https://asocialmedia.cc/users/history");
  expect(nativeNetworkPath(url)).toBe("/users/history");
  expect(nativeNetworkPath("/history")).toBe("/history");
  expect(nativeNetworkPath("/network/bluesky/following")).toBe(
    "/external-following"
  );
});

test("explicit browser handoffs preserve the intended post, tab and media", () => {
  for (const path of [
    "/?tab=latest",
    "/posts/123/media/1",
    "/messages?c=123",
    `/network/bluesky?uri=${encodeURIComponent(uri)}&media=2`,
  ]) {
    expect(nativeNetworkPath(`https://asocialmedia.cc/open-app${path}`)).toBe(
      nativeNetworkPath(path)
    );
  }
  expect(nativeNetworkPath("/open-app//evil.test")).toBeNull();
});

test("Den invites preserve the server code for the native join dialog", () => {
  for (const link of [
    "https://asocialmedia.cc/open-app/messages/join/Az73",
    "asocialmedia:///messages/join/Az73",
    "/messages/join/Az73",
  ]) {
    expect(nativeNetworkPath(link)).toBe("/messages/join/Az73");
  }
  expect(
    nativeNetworkPath("https://evil.example/messages/join/Az73")
  ).toBeNull();
});

test("deletion status opens without propagating query strings or fragments", () => {
  for (const link of [
    "/deletion-status?receipt=private",
    "asocialmedia://deletion-status#private",
    "https://asocialmedia.cc/deletion-status/?code=private",
  ]) {
    expect(nativeNetworkPath(link)).toBe("/deletion-status");
  }
  expect(nativeNetworkPath("https://example.org/deletion-status")).toBeNull();
});

test("a colliding profile name keeps its account path instead of opening a deletion form", () => {
  const link = profileShareUrl({ username: "Deletion-Status" });
  expect(nativeNetworkPath(link)).toBe("/users/Deletion-Status");
});

test("Mastodon uses the shared external media and follow manager routes", () => {
  const encoded = encodeURIComponent(
    "https://mastodon.social/users/artist/statuses/42"
  );
  expect(nativeNetworkPath("/network/mastodon/following")).toBe(
    "/external-following?source=mastodon"
  );
  expect(nativeNetworkPath(`/network/mastodon?uri=${encoded}&media=2`)).toBe(
    `/external-media?index=2&uri=${encoded}`
  );
  expect(
    nativeNetworkPath(`/network/mastodon?uri=${encoded}&media=4`)
  ).toBeNull();
});

test("Lemmy links isolate opaque references from native slugs and unsafe targets", () => {
  for (const key of ["post", "community"]) {
    const path = `/communities/lemmy?${key}=Ab9_-7`;
    expect(
      nativeNetworkPath(`https://www.asocialmedia.cc/open-app${path}&utm=tag`)
    ).toBe(path);
    expect(nativeNetworkPath(`asocialmedia:${path}`)).toBe(path);
  }
  for (const query of [
    "",
    "post=a&community=x",
    "post=a&post=b",
    "post=https://evil.test",
    "community=../users",
    `post=${"a".repeat(2049)}`,
    "community=",
  ]) {
    expect(nativeNetworkPath(`/communities/lemmy?${query}`)).toBeNull();
  }
});
