import { expect, test } from "bun:test";

import {
  createCommunityChatChannel,
  getCommunityChatInbox,
  getCommunityChatMessages,
  listCommunityChatChannels,
  prisma,
  sendCommunityChatMessage,
  toPrismaDateTime,
} from "@asm/db";
import { ChannelShare, sharedPostLink } from "@asm/messages";

import { disposableUsers } from "@/lib/test-support/disposable-users";

import { orderShareDestinations } from "./share-order";

const ids = (id: string) => id;
test.each([
  "https://asocialmedia.cc/posts/12345678",
  "https://asocialmedia.cc/network/bluesky?uri=at%3A%2F%2Fdid%3Aplc%3Atest%2Fapp.bsky.feed.post%2F123",
])("a shared link reaches a second channel member once: %s", async (url) => {
  const users = disposableUsers("channel shares");
  const owner = await users.create();
  const peer = await users.create();
  const db = prisma.orm.public;
  const community = await db.Communities.create({
    _type: "PUBLIC",
    activeMemberCount: 2,
    description: "Test",
    name: "Share test",
    ownerId: owner,
    slug: `share${crypto.randomUUID().slice(0, 8)}`,
  });
  try {
    await db.CommunityMembers.create({
      communityId: community.id,
      role: "OWNER",
      status: "ACTIVE",
      userId: owner,
    });
    await db.CommunityMembers.create({
      communityId: community.id,
      role: "PARTICIPANT",
      status: "ACTIVE",
      userId: peer,
    });
    const room = await createCommunityChatChannel({
      creatorId: owner,
      communityId: community.id,
      channelType: "TEXT",
      name: "general",
    });
    let done = false;
    const flow = new ChannelShare({
      inbox: async () => ({ communities: await getCommunityChatInbox(peer) }),
      channels: () => listCommunityChatChannels(community.id, peer),
      send: (_slug, roomId, input) =>
        sendCommunityChatMessage({ ...input, userId: peer, roomId }),
      uuid: () => crypto.randomUUID(),
      update: () => {},
      done: () => {
        done = true;
      },
    });
    await flow.load();
    await flow.choose(community.slug);
    await flow.choose(room.id);
    expect(flow.snapshot().confirm).toBe(true);
    await Promise.all([
      flow.send(url, "Read this"),
      flow.send(url, "Read this"),
    ]);
    expect(done).toBe(true);
    const rooms = ["other", room.id, "third"];
    expect(await orderShareDestinations(rooms, peer, "channel", ids)).toEqual([
      room.id,
      "other",
      "third",
    ]);
    expect(await orderShareDestinations(rooms, owner, "channel", ids)).toEqual(
      rooms
    );
    expect(
      await orderShareDestinations(["other", "third"], peer, "channel", ids)
    ).toEqual(["other", "third"]);
    expect(
      await orderShareDestinations(
        ["other", community.id],
        peer,
        "community",
        ids
      )
    ).toEqual([community.id, "other"]);
    const page = await getCommunityChatMessages({
      roomId: room.id,
      userId: owner,
    });
    const messages = page.messages.filter(
      (message) => message.sender.id === peer
    );
    expect(messages).toHaveLength(1);
    const payload = messages[0]?.payload;
    if (payload?.type !== "text") {
      throw new Error("No link delivered");
    }
    expect(sharedPostLink(payload.content)).toMatchObject({
      caption: "Read this\n",
      href: url,
    });
    await db.CommunityChatMessages.where({
      roomId: room.id,
      senderId: peer,
    }).updateFirst({ deletedAt: toPrismaDateTime(new Date()) });
    expect(await orderShareDestinations(rooms, peer, "channel", ids)).toEqual(
      rooms
    );
  } finally {
    await db.Communities.where({ id: community.id }).deleteAndCount();
    await users.clean();
  }
});
