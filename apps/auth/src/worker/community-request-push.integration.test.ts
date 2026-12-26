import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { randomUUID } from "node:crypto";

import {
  cancelCommunityMembershipRequest,
  decideCommunityMembershipRequest,
  joinCommunity,
  prisma,
  redis,
  unreadNotificationCache,
} from "@asm/db";
import type { DispatchDeps, PushDelivery } from "@asm/notifications/server";

const delivered: PushDelivery[] = [];
const deliveryTargets: {
  browser: string[];
  native: string[];
  userId: string;
}[] = [];
let retryable = false;
mock.module("@asm/notifications/server", () => ({
  dispatchNotificationPush: async (
    notification: PushDelivery,
    deps: DispatchDeps
  ) => {
    const userId = notification.recipientId;
    const [subscriptions, tokens] = await Promise.all([
      deps.listSubscriptions(userId),
      deps.listDeviceTokens(userId),
    ]);
    deliveryTargets.push({
      browser: subscriptions.map(({ endpoint }) => endpoint),
      native: tokens.map(({ token }) => token),
      userId,
    });
    delivered.push(notification);
    return {
      device: { failed: 0, sent: tokens.length, unregistered: [] },
      retryable,
      web: { expired: [], failed: 0, sent: subscriptions.length },
    };
  },
}));
const { processNotificationCreated } = await import("./runtime/jobs");

const communityId = randomUUID();
const owner = randomUUID();
const moderator = randomUUID();
const member = randomUUID();
const applicant = randomUUID();
const users = [owner, moderator, member, applicant];
const browserEndpoint = "https://fcm.googleapis.com/fcm/send/browser-fixture";
const nativeToken = crypto.randomUUID();
let requestId = "";
let ownerNotification = "";
let moderatorNotification = "";

beforeAll(async () => {
  await prisma.orm.public.Users.createAll(
    users.map((id) => ({
      displayName: "Push test account",
      email: `${id}@example.invalid`,
      id,
      username: `push-${id}`,
    }))
  );
  await prisma.orm.public.Communities.create({
    _type: "PRIVATE",
    activeMemberCount: 3,
    description: "Private membership notification integration test",
    id: communityId,
    name: "Private push test",
    ownerId: owner,
    slug: `push${communityId.replaceAll("-", "")}`,
  });
  await prisma.orm.public.CommunityMembers.createAll([
    { communityId, role: "OWNER", status: "ACTIVE", userId: owner },
    { communityId, role: "MODERATOR", status: "ACTIVE", userId: moderator },
    { communityId, role: "PARTICIPANT", status: "ACTIVE", userId: member },
  ]);
  await prisma.orm.public.DevicePushTokens.create({
    platform: "android",
    token: nativeToken,
    userId: owner,
  });
  await prisma.orm.public.PushSubscriptions.create({
    auth: "auth-fixture",
    endpoint: browserEndpoint,
    p256dh: "public-key-fixture",
    userId: owner,
  });
  await joinCommunity(communityId, applicant);
  const request = await prisma.orm.public.CommunityMembers.where({
    communityId,
    userId: applicant,
  }).first();
  if (!request) {
    throw new Error("Request not created");
  }
  requestId = request.id;
  const notifications = await prisma.orm.public.Notifications.where({
    communityId,
    membershipRequestId: requestId,
  }).all();
  ownerNotification =
    notifications.find((row) => row.recipientId === owner)?.id ?? "";
  moderatorNotification =
    notifications.find((row) => row.recipientId === moderator)?.id ?? "";
  expect(notifications.map((row) => row.recipientId).toSorted()).toEqual(
    [owner, moderator].toSorted()
  );
}, 30_000);

beforeEach(async () => {
  delivered.length = 0;
  deliveryTargets.length = 0;
  retryable = false;
  await prisma.orm.public.CommunityChatSanctions.where({
    communityId,
  }).deleteAndCount();
  await prisma.orm.public.CommunityMembers.where({
    communityId,
    userId: moderator,
  }).updateFirst({ role: "MODERATOR" });
  await prisma.orm.public.CommunityMembers.where({
    communityId,
    userId: applicant,
  }).deleteAndCount();
  await prisma.orm.public.CommunityMembers.create({
    communityId,
    id: requestId,
    role: "PARTICIPANT",
    status: "PENDING",
    userId: applicant,
  });
  await prisma.orm.public.Communities.where({ id: communityId }).updateFirst({
    activeMemberCount: 3,
  });
  await prisma.orm.public.Notifications.where({ communityId }).updateFirst({
    read: false,
  });
});

afterAll(async () => {
  const notifications = await prisma.orm.public.Notifications.select("id")
    .where({ communityId })
    .all();
  await prisma.orm.public.Communities.where({
    id: communityId,
  }).deleteAndCount();
  await prisma.orm.public.Users.where((row) =>
    row.id.in(users)
  ).deleteAndCount();
  await redis.del(
    ...users.map((id) => `unread:notif:${id}`),
    ...notifications.map((row) => `unread:notif:event:${row.id}`)
  );
});

test("a real application produces push deliveries for its owner and moderator only", async () => {
  await Promise.all([
    processNotificationCreated({
      notificationId: ownerNotification,
      recipientId: owner,
    }),
    processNotificationCreated({
      notificationId: moderatorNotification,
      recipientId: moderator,
    }),
  ]);
  expect(delivered.map((row) => row.recipientId).toSorted()).toEqual(
    [owner, moderator].toSorted()
  );
  expect(deliveryTargets).toContainEqual({
    browser: [browserEndpoint],
    native: [nativeToken],
    userId: owner,
  });
  for (const row of delivered) {
    expect(row).toMatchObject({
      membershipRequestId: requestId,
      type: "COMMUNITY_JOIN_REQUEST",
    });
  }
});

test("demotion and bans applied after submission suppress delivery", async () => {
  await prisma.orm.public.CommunityMembers.where({
    communityId,
    userId: moderator,
  }).updateFirst({ role: "PARTICIPANT" });
  await processNotificationCreated({
    notificationId: moderatorNotification,
    recipientId: moderator,
  });
  await prisma.orm.public.CommunityChatSanctions.create({
    actorId: owner,
    communityId,
    kind: "BAN",
    userId: owner,
  });
  await processNotificationCreated({
    notificationId: ownerNotification,
    recipientId: owner,
  });
  expect(delivered).toHaveLength(0);
});

test("cancel and re-request never send an obsolete request notification", async () => {
  await cancelCommunityMembershipRequest(communityId, applicant);
  await joinCommunity(communityId, applicant);
  await processNotificationCreated({
    notificationId: ownerNotification,
    recipientId: owner,
  });
  expect(delivered).toHaveLength(0);
  const current = await prisma.orm.public.CommunityMembers.where({
    communityId,
    userId: applicant,
  }).first();
  expect(current?.id).not.toBe(requestId);
  const notification = await prisma.orm.public.Notifications.where({
    communityId,
    membershipRequestId: current?.id ?? "",
    recipientId: owner,
  }).first();
  if (!notification) {
    throw new Error("New request notification missing");
  }
  await processNotificationCreated({
    notificationId: notification.id,
    recipientId: owner,
  });
  expect(delivered).toHaveLength(1);
  expect(delivered[0]).toMatchObject({ membershipRequestId: current?.id });
});

test("a decision completed before the worker runs suppresses the request push", async () => {
  await decideCommunityMembershipRequest(
    communityId,
    owner,
    requestId,
    "approve"
  );
  await processNotificationCreated({
    notificationId: ownerNotification,
    recipientId: owner,
  });
  expect(delivered).toHaveLength(0);
});

test("read requests and requests without current private-community context stay in-app", async () => {
  const data = {
    _type: "COMMUNITY_JOIN_REQUEST" as const,
    issuerId: applicant,
    recipientId: owner,
  };
  const rows = await Promise.all([
    prisma.orm.public.Notifications.create({
      ...data,
      communityId,
      membershipRequestId: requestId,
      read: true,
    }),
    prisma.orm.public.Notifications.create({ ...data, communityId }),
    prisma.orm.public.Notifications.create({
      ...data,
      membershipRequestId: requestId,
    }),
  ]);
  await Promise.all(
    rows.map(({ id }) =>
      processNotificationCreated({ notificationId: id, recipientId: owner })
    )
  );
  await prisma.orm.public.Communities.where({ id: communityId }).updateFirst({
    _type: "RESTRICTED",
  });
  try {
    await processNotificationCreated({
      notificationId: ownerNotification,
      recipientId: owner,
    });
    expect(delivered).toHaveLength(0);
  } finally {
    await prisma.orm.public.Communities.where({ id: communityId }).updateFirst({
      _type: "PRIVATE",
    });
    await redis.del(...rows.map(({ id }) => `unread:notif:event:${id}`));
  }
});

test("approval and decline decisions stay in-app while ordinary notifications load native registrations", async () => {
  const rows = await prisma.orm.public.Notifications.createAll([
    {
      _type: "COMMUNITY_JOIN_APPROVED",
      communityId,
      issuerId: owner,
      recipientId: applicant,
    },
    {
      _type: "COMMUNITY_JOIN_DECLINED",
      communityId,
      issuerId: owner,
      recipientId: applicant,
    },
    { _type: "FOLLOW", communityId, issuerId: applicant, recipientId: owner },
  ]);
  await Promise.all(
    rows.map(({ id, recipientId }) =>
      processNotificationCreated({ notificationId: id, recipientId })
    )
  );
  expect(delivered).toEqual([expect.objectContaining({ type: "FOLLOW" })]);
  expect(deliveryTargets).toEqual([
    { browser: [browserEndpoint], native: [nativeToken], userId: owner },
  ]);
});

test("retryable transport failures leave the same unread count after retried delivery", async () => {
  await unreadNotificationCache.reset(owner);
  await redis.del(`unread:notif:event:${ownerNotification}`);
  const job = { notificationId: ownerNotification, recipientId: owner };
  retryable = true;
  await expect(processNotificationCreated(job)).rejects.toThrow(
    "Push dispatch infrastructure unavailable"
  );
  expect(await unreadNotificationCache.get(owner)).toBe(1);
  retryable = false;
  await processNotificationCreated(job);
  expect(delivered).toHaveLength(2);
  expect(await unreadNotificationCache.get(owner)).toBe(1);
});

test("queued notifications respect either block direction before counting or dispatching", async () => {
  const notification = await prisma.orm.public.Notifications.create({
    _type: "FOLLOW",
    issuerId: moderator,
    recipientId: owner,
  });
  const job = { recipientId: owner, notificationId: notification.id };
  await unreadNotificationCache.reset(owner);
  const attempt = async (blockerId: string, blockedId: string) => {
    const pair = { blockerId, blockedId };
    await prisma.orm.public.Blocks.create(pair);
    try {
      await processNotificationCreated(job);
      expect(delivered).toHaveLength(0);
      expect(await unreadNotificationCache.get(owner)).toBeNull();
    } finally {
      await prisma.orm.public.Blocks.where(pair).deleteAndCount();
    }
  };
  await attempt(owner, moderator);
  await attempt(moderator, owner);
});
