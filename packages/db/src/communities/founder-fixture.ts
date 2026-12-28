import { or } from "@prisma/orm-postgres/orm-client";

import { getQueue, NOTIFICATIONS_QUEUE } from "../../queue";
import prisma from "../prisma";
import { redis } from "../redis";
import { communityCreationAuraRequirement } from "./constants";

// Join and founding rewards do not count toward earned standing. Credit just
// enough independent activity for the last community this suite needs.
export async function seedFounderStanding(
  ownerId: string,
  communities: number
) {
  const amount = communityCreationAuraRequirement(communities - 1);
  if (amount === null) {
    throw new Error("Fixture exceeds the community ownership limit");
  }
  await prisma.orm.public.Users.where({ id: ownerId }).updateFirst({
    aura: amount,
  });
  await prisma.orm.public.AuraLogs.create({
    _type: "POST_CREATION",
    amount,
    issuerId: ownerId,
    targetUserId: ownerId,
    userId: ownerId,
  });
}

// The owner and readers are unique to one test run. Their IDs are known
// before setup starts, even when a community or post fails to be created.
export async function removeFounderFixtures(
  ownerId: string,
  readers: string[]
) {
  const userIds = [ownerId, ...readers];
  const notifications = prisma.orm.public.Notifications.where((row) =>
    or(row.issuerId.in(userIds), row.recipientId.in(userIds))
  );
  const [notices, communities] = await Promise.all([
    notifications.select("id").all(),
    prisma.orm.public.Communities.select("id").where({ ownerId }).all(),
  ]);
  await notifications.deleteAndCount();
  await prisma.orm.public.Posts.where({ userId: ownerId }).deleteAndCount();
  await prisma.orm.public.AuraLogs.where((row) =>
    or(row.issuerId.in(userIds), row.userId.in(userIds))
  ).deleteAndCount();
  await prisma.orm.public.Communities.where({ ownerId }).deleteAndCount();
  await prisma.orm.public.Users.where((user) =>
    user.id.in(userIds)
  ).deleteAndCount();
  // Private and restricted joins also enqueue a notification and consume a
  // sliding request budget. Remove only keys belonging to these fixtures.
  await Promise.all([
    ...notices.map(({ id }) =>
      getQueue(NOTIFICATIONS_QUEUE).remove(`notification-created-${id}`)
    ),
    redis.del(
      ...userIds.flatMap((id) => [
        `ratelimit:community-request-user:${id}:sliding`,
        ...communities.map(
          (community) =>
            `ratelimit:community-request:${id}:${community.id}:sliding`
        ),
      ])
    ),
  ]);
}
