import { and, or } from "@prisma/orm-postgres/orm-client";
import type { ModelAccessor } from "@prisma/orm-postgres/orm-client";
import type { AnyExpression } from "@prisma/orm-postgres/relational-core/ast";

import type { Contract } from "../../generated/prisma/contract";
import { toPrismaDateTime } from "../prisma";

export function visibleAccount(viewer: string) {
  return (user: ModelAccessor<Contract, "Users", "public">) =>
    viewer
      ? and(
          user.banned.eq(false),
          user.blocks.none((edge) => edge.blockerId.eq(viewer)),
          user.blocksBlocks.none((edge) => edge.blockedId.eq(viewer))
        )
      : user.banned.eq(false);
}
export function visibleAuthor(viewer: string) {
  // Deleted-account placeholders preserve redacted threads. They are not sign-in accounts.
  const author = (user: ModelAccessor<Contract, "Users", "public">) =>
    or(user.id.eq("sys-deleted"), visibleAccount(viewer)(user));
  return (post: ModelAccessor<Contract, "Posts", "public">) =>
    and(
      post.user.some(author),
      post.parentPost.none((parent) => parent.user.none(author))
    );
}

export function communityVisibilityWhere(
  userId: string
): (post: ModelAccessor<Contract, "Posts", "public">) => AnyExpression {
  return (post) => {
    const readableCommunity = communityContentVisibilityWhere(userId);

    const allowed = or(
      and(post.communityId.isNull(), post.communityPostShares.none()),
      post.community.some(readableCommunity),
      post.communityPostShares.some((share) =>
        share.community.some(readableCommunity)
      )
    );
    return and(allowed, visibleAuthor(userId)(post));
  };
}

export type PostVisibilityFilter = ReturnType<typeof communityVisibilityWhere>;

export function communityContentVisibilityWhere(
  userId: string
): (
  community: ModelAccessor<Contract, "Communities", "public">
) => AnyExpression {
  const now = toPrismaDateTime(new Date());
  return (community) =>
    userId
      ? or(
          community._type.neq("PRIVATE"),
          and(
            community.communityMembers.some((member) =>
              and(member.status.eq("ACTIVE"), member.userId.eq(userId))
            ),
            community.communityChatSanctions.none((sanction) =>
              and(
                sanction.userId.eq(userId),
                sanction.kind.eq("BAN"),
                or(sanction.expiresAt.isNull(), sanction.expiresAt.gt(now))
              )
            )
          )
        )
      : and(community._type.neq("PRIVATE"), community.mature.eq(false));
}

export function communityNotificationVisibilityWhere(
  userId: string
): (
  notification: ModelAccessor<Contract, "Notifications", "public">
) => AnyExpression {
  return (notification) =>
    and(
      notification.issuer.some(visibleAccount(userId)),
      or(
        notification.commentId.isNull(),
        notification.comment.some((comment) =>
          and(
            comment.deleted.eq(false),
            comment.post.some((post) =>
              and(
                post.moderated.eq(false),
                communityVisibilityWhere(userId)(post)
              )
            )
          )
        )
      ),
      or(
        notification.postId.isNull(),
        notification.post.some((post) =>
          and(
            or(notification._type.eq("MODERATION"), post.moderated.eq(false)),
            communityVisibilityWhere(userId)(post)
          )
        )
      ),
      or(
        notification.communityId.isNull(),
        notification._type.in([
          "COMMUNITY_JOIN_APPROVED",
          "COMMUNITY_JOIN_DECLINED",
        ]),
        notification.community.some(communityContentVisibilityWhere(userId))
      ),
      or(
        notification._type.neq("COMMUNITY_JOIN_REQUEST"),
        notification.community.some((community) =>
          community.communityMembers.some((member) =>
            and(
              member.userId.eq(userId),
              member.status.eq("ACTIVE"),
              member.role.in(["OWNER", "MODERATOR"])
            )
          )
        )
      )
    );
}

export function activeCommunityReviewer(userId: string, communityId?: string) {
  const now = toPrismaDateTime(new Date());
  return (member: ModelAccessor<Contract, "CommunityMembers", "public">) =>
    and(
      member.userId.eq(userId),
      member.status.eq("ACTIVE"),
      member.role.in(["OWNER", "MODERATOR"]),
      ...(communityId ? [member.communityId.eq(communityId)] : []),
      member.community.some((community) =>
        community.communityChatSanctions.none((sanction) =>
          and(
            sanction.userId.eq(userId),
            sanction.kind.eq("BAN"),
            or(sanction.expiresAt.isNull(), sanction.expiresAt.gt(now))
          )
        )
      )
    );
}
