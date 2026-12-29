import { and } from "@prisma/orm-postgres/orm-client";

import prisma, { toPrismaDateTime } from "../prisma";
import type { PrismaTransaction } from "../prisma";
import { canReadMature } from "../recommendation/persona/account-policy";
import {
  invalidateCommunityCreationAggregates,
  invalidateCommunityStats,
} from "./aura";
import { CommunityError } from "./errors";
import { communityUserIsBanned } from "./membership-policy";
import {
  claimCommunityMutation,
  getCommunityById,
  isCommunityModerator,
} from "./service";
import { visibleAccount } from "./visibility";

interface Settings {
  name: string;
  description: string;
  topics: string[];
  accentColor: string;
  rules: string[];
  access?: "PUBLIC" | "RESTRICTED" | "PRIVATE" | "INVITE";
  mature?: boolean;
}

async function requireStaff(
  tx: PrismaTransaction,
  communityId: string,
  actorId: string
) {
  await claimCommunityMutation(tx, communityId);
  const member = await tx.orm.public.CommunityMembers.select("role", "status")
    .where({ communityId, userId: actorId })
    .first();
  if (
    member?.status !== "ACTIVE" ||
    !["OWNER", "MODERATOR"].includes(member.role) ||
    (await communityUserIsBanned(communityId, actorId, tx.orm))
  ) {
    throw new CommunityError(
      "FORBIDDEN",
      "Only community staff can manage settings"
    );
  }
  return member.role;
}

export async function updateCommunitySettings(
  communityId: string,
  actorId: string,
  input: Settings
) {
  if (input.mature && !(await canReadMature(actorId))) {
    throw new CommunityError(
      "FORBIDDEN",
      "Mature communities are unavailable for this account"
    );
  }
  await prisma.transaction(async (tx) => {
    const role = await requireStaff(tx, communityId, actorId);
    if (
      role !== "OWNER" &&
      (input.access !== undefined || input.mature !== undefined)
    ) {
      throw new CommunityError(
        "FORBIDDEN",
        "Only the owner can change access and age settings"
      );
    }
    const { access, mature, name, description, rules, topics, accentColor } =
      input;
    if (access && access !== "INVITE") {
      await tx.orm.public.CommunityInvitations.where({
        communityId,
      }).deleteAndCount();
    }
    await tx.orm.public.Communities.where({ id: communityId }).updateFirst({
      ...(access
        ? {
            _type: access === "INVITE" ? "PRIVATE" : access,
            inviteOnly: access === "INVITE",
          }
        : {}),
      ...(mature === undefined ? {} : { mature }),
      name,
      description,
      rules,
      topics: [...new Set(topics)],
      accentColor,
      updatedAt: toPrismaDateTime(new Date()),
    });
  });
  await Promise.all([
    invalidateCommunityCreationAggregates(),
    invalidateCommunityStats(communityId),
  ]);
  return getCommunityById(communityId);
}

export async function listInvitations(communityId: string, actorId: string) {
  if (!(await isCommunityModerator(communityId, actorId))) {
    throw new CommunityError(
      "FORBIDDEN",
      "Only community staff can view invitations"
    );
  }
  const rows = await prisma.orm.public.CommunityInvitations.select("userId")
    .where((row) =>
      and(
        row.communityId.eq(communityId),
        row.expiresAt.gt(toPrismaDateTime(new Date()))
      )
    )
    .include("user", (user) => user.select("username"))
    .all();
  return rows.flatMap((row) => (row.user ? [row.user.username] : []));
}

export async function changeInvitation(
  communityId: string,
  actorId: string,
  username: string,
  revoke: boolean
) {
  await prisma.transaction(async (tx) => {
    await requireStaff(tx, communityId, actorId);
    const community = await tx.orm.public.Communities.select("inviteOnly")
      .where({ id: communityId })
      .first();
    if (!community?.inviteOnly) {
      throw new CommunityError("FORBIDDEN", "Save invite-only access first");
    }
    const user = await tx.orm.public.Users.select("id")
      .where((row) =>
        and(row.username.eq(username), visibleAccount(actorId)(row))
      )
      .first();
    if (!user || (await communityUserIsBanned(communityId, user.id, tx.orm))) {
      throw new CommunityError("NOT_FOUND", "Account unavailable");
    }
    const key = { communityId, userId: user.id };
    if (revoke) {
      await tx.orm.public.CommunityInvitations.where(key).deleteAndCount();
      return;
    }
    const member = await tx.orm.public.CommunityMembers.select("status")
      .where(key)
      .first();
    if (member) {
      throw new CommunityError(
        "ALREADY_MEMBER",
        member.status === "ACTIVE"
          ? "Already a member"
          : "Review their existing request in Moderation"
      );
    }
    const expiresAt = toPrismaDateTime(new Date(Date.now() + 7 * 86_400_000));
    await tx.orm.public.CommunityInvitations.upsert({
      conflictOn: ["communityId", "userId"],
      create: { ...key, expiresAt },
      update: { expiresAt },
    });
  });
}
