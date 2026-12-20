import { expect, test } from "bun:test";

import type { CommunityChatRoom } from "./community-chat";
import {
  ChannelShare,
  sharedPostLink,
  sharedPostTarget,
  sharedLink,
  sharedMessage,
  shareScore,
  shareExcerpt,
  suggestedPeople,
  writableChannels,
} from "./share-targets";

const member = (id: string) => ({
  userId: id,
  user: { id, username: id, displayName: id, avatarUrl: null },
});
const dm = (id: string, score: number, type = "DM") => ({
  conversation: { type, members: [member("me"), member(id)] },
  shareScore: score,
});
test("suggestions rank frequent recent DMs without misrouting a group or muted conversation", () => {
  const now = Date.now();
  const frequent = shareScore(15, now - 86_400_000, now);
  const stale = shareScore(500, now - 90 * 86_400_000, now);
  const fresh = shareScore(0, now, now);
  const muted = dm("muted", 100);
  expect(
    suggestedPeople(
      [
        dm("new", fresh),
        dm("regular", frequent),
        dm("den", 100, "DEN"),
        dm("old", stale),
        dm("regular", 1),
        {
          conversation: {
            ...muted.conversation,
            members: [{ ...member("me"), mutedAt: "today" }, member("muted")],
          },
        },
      ],
      "me"
    ).map((p) => p.id)
  ).toEqual(["regular", "new", "old"]);
});
const url =
  "https://asocialmedia.cc/network/bluesky?uri=at%3A%2F%2Fdid%3Aplc%3Aa";
test("local posts stay cards and Bluesky sends use the same resolvable link on both clients", () => {
  expect(
    sharedMessage("local", "https://asocialmedia.cc/posts/local", " hi ")
  ).toEqual({ type: "post", postId: "local", content: "hi" });
  expect(sharedMessage(undefined, url, " hi ")).toEqual({
    type: "text",
    content: `hi\n${url}`,
  });
  expect(sharedMessage("at://did:plc:a", url, "")).toEqual({
    type: "text",
    content: url,
  });
});
const room: CommunityChatRoom = {
  id: "one",
  name: "lobby",
  kind: "CHANNEL",
  channelType: "TEXT",
  archived: false,
  locked: false,
  visibility: "PUBLIC",
  changeSequence: "1",
  nextSequence: "2",
  parentRoomId: null,
  slug: "lobby",
  slowModeSeconds: 0,
  sortOrder: 0,
  topic: null,
};
const permissions = {
  canRead: true,
  canSend: true,
  isMember: true,
  canManage: false,
};
test("channel picker hides locked, archived, staff-only and restricted destinations", () => {
  const channels = [
    room,
    { ...room, archived: true },
    { ...room, locked: true },
    { ...room, channelType: "ANNOUNCEMENT" as const },
  ];
  expect(writableChannels({ permissions, channels })).toEqual([room]);
  expect(
    writableChannels({
      permissions: {
        ...permissions,
        canSend: false,
        writeRestriction: "TIMEOUT",
      },
      channels,
    })
  ).toEqual([]);
});
test.each([true, false])(
  "retries reuse the operation id, including after Back (%s)",
  async (back) => {
    const calls: unknown[] = [];
    let done = 0;
    const flow = new ChannelShare({
      inbox: () =>
        Promise.resolve({
          communities: [
            { community: { name: "Test", slug: "test", avatarUrl: null } },
          ],
        }),
      channels: () => Promise.resolve({ permissions, channels: [room] }),
      uuid: () => String(calls.length),
      update: () => {},
      done: () => {
        done += 1;
      },
      send: (slug, id, input) => {
        calls.push([slug, id, input]);
        return calls.length === 1
          ? Promise.reject(new Error("offline"))
          : Promise.resolve({});
      },
    });
    await flow.load();
    await flow.choose("test");
    await flow.choose("one");
    expect(flow.snapshot().confirm).toBe(true);
    expect(flow.snapshot()).toMatchObject({
      community: { slug: "test", name: "Test" },
      channelName: "lobby",
    });
    expect(calls).toHaveLength(0);
    await Promise.all([flow.send(url, "test"), flow.send(url, "test")]);
    expect(flow.snapshot().error).toBeTruthy();
    if (back) {
      flow.back();
      await flow.choose("one");
    }
    await flow.send(url, "test");
    await flow.send(url, "test");
    expect(calls).toEqual(
      Array.from({ length: 2 }, () => [
        "test",
        "one",
        { clientId: "0", content: `test\n${url}` },
      ])
    );
    expect(done).toBe(1);
  }
);

test("DM and chat links route only the canonical share, keeping captions intact", () => {
  expect(sharedPostLink(`Look\n${url}`)).toEqual({
    caption: "Look\n",
    href: url,
    path: url.slice("https://asocialmedia.cc".length),
  });
  expect(
    sharedPostLink("https://asocialmedia.cc.example/posts/123")
  ).toBeNull();
  expect(
    sharedPostLink("https://asocialmedia.cc/posts/../settings")
  ).toBeNull();
  expect(sharedPostLink("https://asocialmedia.cc/a/test/posts/123")?.path).toBe(
    "/a/test/posts/123"
  );
});

test("share previews collapse blank lines without modifying the source", () => {
  expect(shareExcerpt(" Favorite Anime in 2019\n\n Carole and Tuesday ")).toBe(
    "Favorite Anime in 2019 Carole and Tuesday"
  );
});
test("Hermes suggestions keep the inbox order for equal scores", () => {
  const inbox = [dm("one", 2), dm("two", 2), dm("three", 4)];
  Object.defineProperty(inbox, "toSorted", { value: undefined });
  expect(suggestedPeople(inbox, "me").map((person) => person.id)).toEqual([
    "three",
    "one",
    "two",
  ]);
  expect(inbox[0]?.shareScore).toBe(2);
});

test("a canonical shared post wins over links in its caption without sending arbitrary URLs to the post reader", () => {
  const uri = "at://did:plc:abc/app.bsky.feed.post/3abc";
  const caption = "See https://example.org/also";
  const link = `https://asocialmedia.cc/network/bluesky?uri=${encodeURIComponent(uri)}`;
  expect(sharedPostTarget(sharedLink(link, caption))).toMatchObject({
    uri,
    caption: `${caption}\n`,
  });
  for (const path of [
    "/posts/abcd1234/hello",
    "/a/art/posts/abcd1234",
    "/gusts?id=abcd1234",
  ]) {
    expect(sharedPostTarget(`https://asocialmedia.cc${path}`)?.postId).toBe(
      "abcd1234"
    );
  }
  expect(
    sharedPostTarget(link.replace("asocialmedia.cc", "asocialmedia.cc.example"))
  ).toBeNull();
  expect(
    sharedPostTarget(
      link.replace("app.bsky.feed.post", "app.bsky.actor.profile")
    )
  ).toBeNull();
  expect(sharedPostTarget(`${link}\nmore`)).toBeNull();
});
