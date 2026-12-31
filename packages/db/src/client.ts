import { excerpt } from "@asm/notifications/shared";
import type { NotificationPreview } from "@asm/notifications/shared";
import type {
  ExternalAiSource,
  RecommendationSource,
} from "@asm/protocols/contracts";
import { promotionalImageText } from "@asm/protocols/discovery";
import type { ResultType } from "@prisma/orm-postgres/components/runtime";
import { and } from "@prisma/orm-postgres/orm-client";
import type {
  Collection,
  CollectionRowOf,
  CollectionTypeStateOf,
  HasRow,
  HasTypeState,
} from "@prisma/orm-postgres/orm-client";

import type { Contract } from "../generated/prisma/contract";
import {
  visibleAccount,
  visibleAuthor,
  communityContentVisibilityWhere,
  communityVisibilityWhere,
} from "./communities/visibility";
import type { PrismaOrm } from "./prisma";
import { fromPrismaDateTime } from "./prisma";

export interface CommunityRoleRow {
  community: {
    accentColor: string;
    avatarUrl: string | null;
    name: string;
    slug: string;
  };
  role: "MEMBER" | "MODERATOR" | "OWNER" | "PARTICIPANT";
}

type UserQueryData = ResultType<ReturnType<typeof getUserDataQuery>>;

export interface UserData extends Omit<
  UserQueryData,
  "accounts" | "communityMembers" | "createdAt" | "followsFollows"
> {
  blueskyHandle?: string | null;
  communityMemberships: CommunityRoleRow[];
  createdAt: Date;
  followers: { followerId: string }[];
  _count?: Awaited<ReturnType<typeof getUserProfileCounts>>;
  mutuals?: Awaited<ReturnType<typeof getUserProfileMutuals>>;
}

export function mapUserData(user: UserQueryData): UserData {
  const { accounts, communityMembers, createdAt, followsFollows, ...scalars } =
    user;
  const blueskyHandle = accounts?.[0]?.issuer || null;
  return {
    blueskyHandle,
    ...scalars,
    communityMemberships: communityMembers.flatMap((membership) =>
      membership.community
        ? [
            {
              community: membership.community,
              role: membership.role,
            },
          ]
        : []
    ),
    createdAt: fromPrismaDateTime(createdAt),
    followers: followsFollows,
  };
}

export function getPublicUserQuery(orm: PrismaOrm, loggedInUserId: string) {
  const query = projectPublicUserQuery(orm.public.Users, loggedInUserId);
  return query.where(visibleAccount(loggedInUserId));
}

// Existing memberships must resolve even when a deleted account is hidden from discovery.
export function getConversationMemberQuery(orm: PrismaOrm) {
  return projectPublicUserQuery(orm.public.Users, "").include(
    "messageIdentities",
    (identity) => identity.select("publicKey")
  );
}

function projectPublicUserQuery(
  users: HasRow<CollectionRowOf<PrismaOrm["public"]["Users"]>> &
    HasTypeState<CollectionTypeStateOf<PrismaOrm["public"]["Users"]>> &
    Pick<PrismaOrm["public"]["Users"], "select">,
  loggedInUserId: string
) {
  return users
    .select(
      "aura",
      "avatarUrl",
      "badge",
      "badges",
      "bannerUrl",
      "bio",
      "createdAt",
      "customDomain",
      "customUrls",
      "displayName",
      "displayUsername",
      "githubUsername",
      "id",
      "linkedinUsername",
      "redditUsername",
      "twitterUsername",
      "username"
    )
    .include("accounts", (accounts) =>
      accounts.where({ providerId: "bluesky" }).select("accountId", "issuer")
    )
    .include("communityMembers", (memberships) =>
      memberships
        .where((member) =>
          and(
            member.status.eq("ACTIVE"),
            member.role.in(["OWNER", "MODERATOR", "MEMBER"]),
            member.community.some(
              communityContentVisibilityWhere(loggedInUserId)
            )
          )
        )
        .select("role")
        .include("community", (community) =>
          community.select("accentColor", "avatarUrl", "name", "slug")
        )
    )
    .include("followsFollows", (follows) =>
      follows.where({ followerId: loggedInUserId }).select("followerId")
    );
}

export function getUserDataQuery(orm: PrismaOrm, loggedInUserId: string) {
  return getPublicUserQuery(orm, loggedInUserId);
}

// Profile counts are totals, not the viewer-filtered follow relation above.
export async function getUserProfileCounts(orm: PrismaOrm, userId: string) {
  const [followers, following, posts, externalFollowing] = await Promise.all([
    orm.public.Follows.where({ followingId: userId }).aggregate(
      (aggregate) => ({ count: aggregate.count() })
    ),
    orm.public.Follows.where({ followerId: userId }).aggregate((aggregate) => ({
      count: aggregate.count(),
    })),
    orm.public.Posts.where({ userId }).aggregate((aggregate) => ({
      count: aggregate.count(),
    })),
    orm.public.ExternalFollows.where({ userId }).aggregate((aggregate) => ({
      count: aggregate.count(),
    })),
  ]);
  return {
    followers: followers.count,
    following: following.count + externalFollowing.count,
    posts: posts.count,
  };
}

export async function getUserProfileMutuals(
  orm: PrismaOrm,
  userId: string,
  viewerId: string
) {
  const users = (kind: "followers" | "following") =>
    orm.public.Users.select("id", "username", "displayName", "avatarUrl")
      .where((user) =>
        and(
          user.id.notIn([userId, viewerId]),
          user.username.isNotNull(),
          user.username.neq(""),
          user.followsFollows.some((follow) => follow.followerId.eq(viewerId)),
          kind === "followers"
            ? user.follows.some((follow) => follow.followingId.eq(userId))
            : user.followsFollows.some((follow) =>
                follow.followerId.eq(userId)
              ),
          user.blocks.none((block) => block.blockerId.in([userId, viewerId])),
          user.blocksBlocks.none((block) =>
            block.blockedId.in([userId, viewerId])
          )
        )
      )
      .orderBy((user) => user.id.asc());
  const preview = async (kind: "followers" | "following") => {
    const query = users(kind);
    const [rows, total] = await Promise.all([
      query.limit(3).all(),
      query.aggregate((aggregate) => ({ count: aggregate.count() })),
    ]);
    return { count: total.count, users: rows };
  };
  const [followers, following] =
    viewerId && viewerId !== userId
      ? await Promise.all([preview("followers"), preview("following")])
      : [
          { count: 0, users: [] },
          { count: 0, users: [] },
        ];
  return {
    counts: { followers: followers.count, following: following.count },
    followers: followers.users.flatMap((user) =>
      user.username ? [{ ...user, username: user.username }] : []
    ),
    following: following.users.flatMap((user) =>
      user.username ? [{ ...user, username: user.username }] : []
    ),
  };
}

export async function getUserProfileSummary(
  orm: PrismaOrm,
  userId: string,
  viewerId: string
) {
  const [_count, mutuals] = await Promise.all([
    getUserProfileCounts(orm, userId),
    getUserProfileMutuals(orm, userId, viewerId),
  ]);
  return { _count, mutuals };
}

export function getPrivateUserQuery(orm: PrismaOrm, loggedInUserId: string) {
  return orm.public.Users.select(
    "aura",
    "avatarKey",
    "avatarUrl",
    "badge",
    "badges",
    "bannerKey",
    "bannerUrl",
    "bio",
    "createdAt",
    "customDomain",
    "customUrls",
    "displayName",
    "displayUsername",
    "email",
    "emailVerified",
    "githubUsername",
    "googleId",
    // Private on purpose: this is the reader's own privacy setting and it belongs
    // to nobody else's payload. `getPublicUserQuery` deliberately does not carry
    // it - another account's policy is reported by the den search, as a decision
    // this viewer may act on rather than a fact about that person.
    "groupAddPolicy",
    "id",
    "lastLoginMethod",
    "linkedinUsername",
    "redditId",
    "redditUsername",
    "twitterUsername",
    "twoFactorEnabled",
    "username"
  )
    .include("communityMembers", (memberships) =>
      memberships
        .where((member) =>
          and(
            member.status.eq("ACTIVE"),
            member.role.in(["OWNER", "MODERATOR", "MEMBER"]),
            member.community.some(
              communityContentVisibilityWhere(loggedInUserId)
            )
          )
        )
        .select("role")
        .include("community", (community) =>
          community.select("accentColor", "avatarUrl", "name", "slug")
        )
    )
    .include("followsFollows", (follows) =>
      follows.where({ followerId: loggedInUserId }).select("followerId")
    );
}

export type PrivateUserData = ResultType<
  ReturnType<typeof getPrivateUserQuery>
>;

type NormalizedQuery<Query extends HasRow & HasTypeState> = Collection<
  Contract,
  "Posts",
  CollectionRowOf<Query>,
  CollectionTypeStateOf<Query>
>;

// Keep one row shape instead of retaining every intermediate include intersection.
function normalizeQuery<Query extends PrismaOrm["public"]["Posts"]>(
  query: Query
): NormalizedQuery<Query> {
  return query as NormalizedQuery<Query>;
}

function buildPostDataQuery(orm: PrismaOrm, loggedInUserId: string) {
  const interactions = normalizeQuery(
    orm.public.Posts.include("bookmarks", (bookmarks) =>
      bookmarks.combine({
        total: bookmarks.count(),
        viewer: bookmarks.where({ userId: loggedInUserId }).select("userId"),
      })
    )
      .include("comments", (comments) =>
        comments.where((comment) => comment.deleted.eq(false)).count()
      )
      .include("mentions", (mentions) =>
        mentions.include("user", (user) =>
          user.select("avatarUrl", "displayName", "id", "username")
        )
      )
  );
  const mediaAndVotes = normalizeQuery(
    interactions
      .include("postMedias", (media) =>
        media.select(
          "id",
          "_type",
          "thumbnailKey",
          "hasHls",
          "width",
          "height",
          "mimeType",
          "techMetadata",
          "aiGenerated",
          "altText",
          "ocrText",
          "generatedAltText",
          "originalProvenanceId",
          "blurDataUrl",
          "transcript"
        )
      )
      .include("posts", (responses) => responses.count())
      .include("postToTags", (postTags) =>
        postTags.include("tag", (tag) => tag.select("name"))
      )
      .include("votes", (votes) =>
        votes.combine({
          totalUp: votes.where((vote) => vote.value.eq(1)).count(),
          viewer: votes
            .where({ userId: loggedInUserId })
            .select("userId", "value"),
        })
      )
  );
  const context = normalizeQuery(
    mediaAndVotes
      .include("community", (community) =>
        community.select("accentColor", "id", "name", "slug", "mature")
      )
      .include("communityPostShares", (share) =>
        share
          .select("sourcePostId")
          .include("community", (community) =>
            community.select("slug", "mature")
          )
      )
      .include("hnStoryShares")
      .include("externalParent", (parent) => parent.select("uri"))
      // Preserve the include's table scope so later self-relations get distinct aliases.
      .include("user", (user) => projectPublicUserQuery(user, loggedInUserId))
  );
  return normalizeQuery(
    context.include("parentPost", (parent) =>
      parent
        .where(communityVisibilityWhere(loggedInUserId))
        .select(
          "content",
          "createdAt",
          "embeds",
          "explicitContent",
          "id",
          "isGust",
          "moderated",
          "userId"
        )
        .include("postMedias", (media) =>
          media.select(
            "id",
            "_type",
            "width",
            "height",
            "mimeType",
            "ocrText",
            "aiGenerated",
            "altText",
            "thumbnailKey",
            "hasHls"
          )
        )
        .include("community", (community) =>
          community.select("slug", "accentColor", "id", "name", "mature")
        )
        .include("user", (user) =>
          user
            .select(
              "avatarUrl",
              "badge",
              "badges",
              "displayName",
              "id",
              "username"
            )
            .include("communityMembers", (memberships) =>
              memberships
                .where((member) =>
                  and(
                    member.status.eq("ACTIVE"),
                    member.role.in(["OWNER", "MODERATOR", "MEMBER"]),
                    member.community.some(
                      communityContentVisibilityWhere(loggedInUserId)
                    )
                  )
                )
                .select("role")
                .include("community", (community) =>
                  community.select("accentColor", "avatarUrl", "name", "slug")
                )
            )
        )
    )
  );
}

export type PostQueryData = ResultType<ReturnType<typeof buildPostDataQuery>>;

type PostDataQuery = Collection<
  Contract,
  "Posts",
  PostQueryData,
  CollectionTypeStateOf<PrismaOrm["public"]["Posts"]>
>;

export function getPostDataQuery(
  orm: PrismaOrm,
  loggedInUserId: string
): PostDataQuery {
  const query = buildPostDataQuery(orm, loggedInUserId);
  return query.where(visibleAuthor(loggedInUserId));
}

export interface PostParentData {
  attachments: {
    aiGenerated?: boolean | null;
    altText?: string | null;
    thumbnailKey?: string | null;
    hasHls?: boolean;
    promotionalImage?: boolean;
    width?: number | null;
    height?: number | null;
    mimeType?: string;
    id: string;
    type: "AUDIO" | "DOCUMENT" | "IMAGE" | "VIDEO";
  }[];
  community: {
    slug: string;
    accentColor?: string;
    id?: string;
    name?: string;
  } | null;
  content: string;
  createdAt: Date;
  embeds: unknown;
  explicitContent?: boolean;
  id: string;
  isGust: boolean;
  moderated: boolean;
  user: CommunityRoleUser;
  userId: string;
}

export interface PostData extends Omit<
  PostQueryData,
  | "editedAt"
  | "editCount"
  | "replyPolicy"
  | "bookmarks"
  | "comments"
  | "communityPostShares"
  | "createdAt"
  | "eligibleViewCount"
  | "hnStoryShares"
  | "parentPost"
  | "postMedias"
  | "postToTags"
  | "posts"
  | "rankedViewCount"
  | "reviewedEligibleViewCount"
  | "user"
  | "viewAuraHoldReason"
  | "votes"
> {
  editedAt?: Date | null;
  editCount?: number;
  replyPolicy?: string;
  threadReplyRestriction?: string | null;
  recommendation?: { requestId: string };
  networkRecommendationToken?: string;
  recommendationSources?: RecommendationSource[];
  _count: {
    bookmarks: number;
    comments: number;
    responses: number;
    vote: number;
  };
  attachments: {
    promotionalImage?: boolean;
    id: string;
    thumbnailKey: string | null;
    attributionPublic?: boolean;
    aiGenerated?: boolean | null;
    aiGeneratedSource?: ExternalAiSource;
    altText?: string | null;
    generatedAltText?: string | null;
    originalProvenanceId?: string | null;
    blurDataUrl?: string | null;
    transcript?: string | null;
    hasHls?: boolean;
    width?: number | null;
    height?: number | null;
    mimeType?: string;
    type: "AUDIO" | "DOCUMENT" | "IMAGE" | "VIDEO";
  }[];
  bookmarks: { userId: string }[];
  createdAt: Date;
  communityShare: {
    community: { slug: string };
    sourcePostId: string;
  } | null;
  hnStoryShare: PostQueryData["hnStoryShares"][number] | undefined;
  parentPost: PostParentData | null;
  tags: { name: string }[];
  user: UserData;
  vote: { userId: string; value: number }[];
  aura: number;
}

interface CommunityRoleUser {
  avatarUrl: string | null;
  badge: string | null;
  badges: readonly string[];
  communityMemberships: CommunityRoleRow[];
  displayName: string;
  id: string;
  username: string;
}

export function mapPostData(post: PostQueryData): PostData {
  if (!post.user) {
    throw new Error(`Post ${post.id} has no author`);
  }
  const {
    bookmarks,
    communityPostShares,
    eligibleViewCount: _eligibleViewCount,
    hnStoryShares,
    postMedias,
    posts,
    postToTags,
    rankedViewCount: _rankedViewCount,
    reviewedEligibleViewCount: _reviewedEligibleViewCount,
    user,
    viewAuraHoldReason: _viewAuraHoldReason,
    votes,
    ...scalarsAndRelations
  } = post;
  return {
    ...scalarsAndRelations,
    editedAt: post.editedAt ? fromPrismaDateTime(post.editedAt) : null,
    _count: {
      bookmarks: bookmarks.total,
      comments: post.comments,
      responses: posts,
      vote: votes.totalUp,
    },
    attachments: postMedias.map((media) => ({
      ...(promotionalImageText(media.ocrText)
        ? { promotionalImage: true }
        : {}),
      aiGenerated: media.aiGenerated,
      altText: media.altText,
      attributionPublic:
        media.techMetadata !== null &&
        typeof media.techMetadata === "object" &&
        !Array.isArray(media.techMetadata) &&
        "attributionPublic" in media.techMetadata &&
        media.techMetadata.attributionPublic === true,
      blurDataUrl: media.blurDataUrl,
      generatedAltText: media.generatedAltText,
      hasHls: media.hasHls,
      height: media.height,
      id: media.id,
      mimeType: media.mimeType,
      originalProvenanceId: media.originalProvenanceId,
      thumbnailKey: media.thumbnailKey,
      transcript: media.transcript,
      type: media._type,
      width: media.width,
    })),
    bookmarks: bookmarks.viewer,
    communityShare:
      communityPostShares[0] && communityPostShares[0].community
        ? {
            community: communityPostShares[0].community,
            sourcePostId: communityPostShares[0].sourcePostId,
          }
        : null,
    createdAt: fromPrismaDateTime(post.createdAt),
    hnStoryShare: hnStoryShares[0],
    parentPost: post.parentPost
      ? (() => {
          const {
            postMedias: parentPostMedias,
            user: parentUser,
            ...parent
          } = post.parentPost;
          if (!parentUser) {
            throw new Error(`Post ${post.parentPost.id} has no author`);
          }
          return {
            ...parent,
            attachments: parentPostMedias.map((media) => ({
              ...(promotionalImageText(media.ocrText)
                ? { promotionalImage: true }
                : {}),
              aiGenerated: media.aiGenerated,
              altText: media.altText,
              thumbnailKey: media.thumbnailKey,
              hasHls: media.hasHls,
              height: media.height,
              id: media.id,
              mimeType: media.mimeType,
              type: media._type,
              width: media.width,
            })),
            createdAt: fromPrismaDateTime(parent.createdAt),
            user: {
              avatarUrl: parentUser.avatarUrl,
              badge: parentUser.badge,
              badges: parentUser.badges ?? [],
              communityMemberships: parentUser.communityMembers.flatMap(
                (membership) =>
                  membership.community
                    ? [
                        {
                          community: membership.community,
                          role: membership.role,
                        },
                      ]
                    : []
              ),
              displayName: parentUser.displayName,
              id: parentUser.id,
              username: parentUser.username,
            },
          };
        })()
      : null,
    tags: postToTags.flatMap((postTag) => (postTag.tag ? [postTag.tag] : [])),
    user: mapUserData(user),
    vote: votes.viewer,
  };
}

export interface GustFollowingSource {
  avatarUrl: string | null;
  id: string;
  username: string;
}

export interface GustsPage {
  nextCursor: string | null;
  posts: (PostData & { followingSources?: GustFollowingSource[] })[];
}

export interface PostsPage {
  nextCursor: string | null;
  posts: PostData[];
}

export function getCommentDataQuery(orm: PrismaOrm, loggedInUserId: string) {
  const query = orm.public.Comments.where((comment) =>
    comment.user.none((author) => author.banned.eq(true))
  )
    .include("postMedias", (media) =>
      media
        .where((item) =>
          item.status.in(["QUARANTINED", "SCANNING", "PROCESSING", "READY"])
        )
        .select(
          "id",
          "_type",
          "mimeType",
          "width",
          "height",
          "status",
          "aiGenerated",
          "altText",
          "transcript"
        )
    )
    .include("commentVotes", (commentVotes) =>
      commentVotes.where({ userId: loggedInUserId }).select("userId", "value")
    )
    .include("user", (user) => projectPublicUserQuery(user, loggedInUserId));
  return loggedInUserId
    ? query
        .where((comment) =>
          comment.user.none((author) =>
            author.blocks.some((edge) => edge.blockerId.eq(loggedInUserId))
          )
        )
        .where((comment) =>
          comment.user.none((author) =>
            author.blocksBlocks.some((edge) =>
              edge.blockedId.eq(loggedInUserId)
            )
          )
        )
    : query;
}

export type CommentQueryData = ResultType<
  ReturnType<typeof getCommentDataQuery>
>;

export interface CommentData extends Omit<
  CommentQueryData,
  "commentVotes" | "createdAt" | "postMedias" | "user"
> {
  attachments?: (Omit<CommentQueryData["postMedias"][number], "_type"> & {
    type: CommentQueryData["postMedias"][number]["_type"];
  })[];
  accountDeleted?: boolean;
  createdAt: Date;
  user: UserData | null;
  vote: CommentQueryData["commentVotes"];
}

export function mapCommentData(comment: CommentQueryData): CommentData {
  const { commentVotes, createdAt, user, postMedias, ...rest } = comment;
  if (comment.userId === null || !user) {
    return {
      ...rest,
      accountDeleted: true,
      attachments: [],
      aura: 0,
      content: "",
      createdAt: fromPrismaDateTime(createdAt),
      creationAura: 0,
      deleted: true,
      postReceivedAura: 0,
      receivedAura: 0,
      user: null,
      userId: null,
      vote: [],
    };
  }
  return {
    ...rest,
    attachments: comment.deleted
      ? []
      : postMedias.map(({ _type, ...media }) => ({
          ...media,
          type: _type,
          altText: media.status === "READY" ? media.altText : null,
          transcript: media.status === "READY" ? media.transcript : null,
        })),
    createdAt: fromPrismaDateTime(createdAt),
    user: mapUserData(user),
    vote: commentVotes,
  };
}

export interface CommentVoteInfo {
  aura: number;
  userVote: number;
}

export interface CommentsPage {
  comments: CommentData[];
  previousCursor: string | null;
}

export function getNotificationDataQuery(orm: PrismaOrm) {
  return (
    orm.public.Notifications.include("comment", (comment) =>
      comment
        .select("id", "parentId", "content", "postId", "deleted")
        .include("postMedias", (media) =>
          media
            .where({
              status: "READY",
              visibility: "PUBLIC",
              messageLifecycleProtected: false,
              messageViewOnce: false,
              incognitoSessionId: null,
            })
            .select("id", "_type", "altText")
            .orderBy((item) => item.createdAt.asc())
            .limit(10)
        )
        .include("parent", (parent) => parent.select("userId"))
    )
      .include("community", (community) =>
        community.select("accentColor", "id", "name", "slug", "mature", "_type")
      )
      // The den a den row names, and nothing else about it. `name` is the second
      // half of the copy for a message ("Alice in Study group: sent a message")
      // and the whole of it for a removal ("Alice removed you from Study group").
      // The member list is never selected, so it cannot reach a client that
      // renders this row. A dissolve carries no conversation at all - the den row
      // is gone - and the copy has to survive that.
      .include("conversation", (conversation) =>
        conversation.select("_type", "id", "name")
      )
      .include("issuer", (issuer) =>
        issuer.select("avatarUrl", "displayName", "id", "username")
      )
      .include("post", (post) =>
        post
          .select(
            "content",
            "id",
            "isGust",
            "parentPostId",
            "moderated",
            "explicitContent"
          )
          .include("postMedias", (media) =>
            media
              .where({
                status: "READY",
                visibility: "PUBLIC",
                messageLifecycleProtected: false,
                messageViewOnce: false,
                incognitoSessionId: null,
              })
              .select("id", "_type", "altText")
              .orderBy((item) => item.createdAt.asc())
              .limit(10)
          )
          .include("communityPostShares", (shares) =>
            shares.select("id").limit(1)
          )
          .include("community", (community) =>
            community.select("slug", "mature", "_type")
          )
      )
  );
}

export type NotificationQueryData = ResultType<
  ReturnType<typeof getNotificationDataQuery>
>;

export interface NotificationData extends Omit<
  NotificationQueryData,
  | "comment"
  | "post"
  | "community"
  | "_type"
  | "createdAt"
  | "issuer"
  | "membershipRequestId"
  | "channelId"
  | "threadId"
  | "chatMessageId"
  | "safetyCaseId"
> {
  preview?: NotificationPreview | null;
  comment: Pick<
    NonNullable<NotificationQueryData["comment"]>,
    "id" | "parentId" | "parent"
  > | null;
  post:
    | (Pick<
        NonNullable<NotificationQueryData["post"]>,
        "id" | "isGust" | "content" | "parentPostId"
      > & {
        community: { slug: string; mature: boolean } | null;
      })
    | null;
  community: Omit<
    NonNullable<NotificationQueryData["community"]>,
    "_type"
  > | null;
  channelId?: string | null;
  threadId?: string | null;
  chatMessageId?: string | null;
  safetyCaseId?: string | null;

  membershipRequestId?: string | null;
  createdAt: Date;
  issuer: NonNullable<NotificationQueryData["issuer"]>;
  type: NotificationQueryData["_type"];
}

// The feed and worker select the same bounded, authorized subject. Storage
// keys, visibility metadata and raw comment bodies never enter the wire row.
function previewForRow(row: NotificationQueryData): NotificationPreview | null {
  const { post, comment } = row;
  if (
    !post ||
    post.moderated ||
    (row._type === "COMMUNITY_POST" && row.count > 1) ||
    ![
      "COMMENT",
      "AMPLIFY",
      "MENTION",
      "REPLY",
      "PUBLISHED",
      "TRANSCRIPTION",
      "COMMUNITY_POST",
    ].includes(row._type)
  ) {
    return null;
  }
  if (
    (row.commentId || row._type === "COMMENT") &&
    (!comment || comment.deleted || comment.postId !== post.id)
  ) {
    return null;
  }
  const subject = comment ?? post;
  const text = excerpt(subject.content);
  const [first] = subject.postMedias;
  if (!first) {
    return text ? { text } : null;
  }
  return {
    text,
    media: {
      id: first.id,
      type: first._type,
      count: subject.postMedias.length,
      alt: excerpt(first.altText, 100) || undefined,
    },
  };
}

export function mapNotificationData(
  notification: NotificationQueryData
): NotificationData {
  const { _type, createdAt, issuer, post, comment, community, ...rest } =
    notification;
  if (!issuer) {
    throw new Error(`Notification ${notification.id} has no issuer`);
  }
  const visibleIssuer =
    _type === "COMMUNITY_JOIN_DECLINED" && community
      ? {
          avatarUrl: null,
          displayName: community.name,
          id: community.id,
          username: community.slug,
        }
      : issuer;
  return {
    ...rest,
    comment: comment && {
      id: comment.id,
      parentId: comment.parentId,
      parent: comment.parent,
    },
    community: community && {
      accentColor: community.accentColor,
      id: community.id,
      name: community.name,
      slug: community.slug,
      mature: community.mature,
    },
    post: post && {
      id: post.id,
      content: post.moderated ? "" : excerpt(post.content),
      isGust: post.isGust,
      parentPostId: post.parentPostId,
      community: post.community && {
        slug: post.community.slug,
        mature: post.community.mature,
      },
    },
    preview: previewForRow(notification),
    createdAt: fromPrismaDateTime(createdAt),
    issuer: visibleIssuer,
    issuerId: visibleIssuer.id,
    type: _type,
  };
}

export interface NotificationsPage {
  nextCursor: string | null;
  notifications: NotificationData[];
}

export interface FollowerInfo {
  followers: number;
  isFollowedByUser: boolean;
}

export interface ResponsesPage {
  previousCursor: string | null;
  responses: PostData[];
}

export interface TagWithCount {
  _count?: {
    posts: number;
  };
  createdAt: Date;
  id: string;
  name: string;
  updatedAt: Date;
}

export interface VoteInfo {
  aura: number;
  userVote: number;
}

export interface BookmarkInfo {
  isBookmarkedByUser: boolean;
}

export interface NotificationCountInfo {
  unreadCount: number;
}

// Message shapes. The server only ever sees ciphertext; the include below
// is intentionally lean (no plaintext fields to leak).
//
// Den columns ride along on the conversation row and on each member's row
// (role), and the wrapper identity on each key row, because the client needs all
// three to fan a root key out to N members and to gate management routes. They
// are selected explicitly rather than through a wildcard so adding a den column
// later is a deliberate line here instead of a silent widening of every payload.
export function getMessageConversationDataQuery(orm: PrismaOrm) {
  return orm.public.MessageConversations.select(
    "avatarMediaId",
    "createdById",
    "description",
    "id",
    "inviteCode",
    "name",
    "ownerId",
    "pairKey",
    "_type",
    "createdAt",
    // The roster-only change counter, carried on every conversation payload so a
    // client can tell whether the detail it is holding has been overtaken. See
    // the column's note in contract.prisma for what does and does not move it.
    "membershipSeq",
    "updatedAt"
  )
    .include("messageConversationKeys", (keys) =>
      keys.select(
        "conversationId",
        "createdAt",
        "encryptedKey",
        "id",
        "iv",
        "ownerUserId",
        "ratchetCounter",
        "version",
        "wrapperPublicKey",
        "wrapperUserId"
      )
    )
    .include("messageConversationMembers", (members) =>
      members
        .select(
          "conversationId",
          "createdAt",
          "invitedById",
          "lastDeliveredAt",
          "lastReadAt",
          "lastReadSequence",
          "unreadCount",
          // Den-only. The client needs it to render a den somebody left as
          // read-only rather than as one they are still in, and the write routes
          // need it to refuse them with a reason the composer can show.
          "leftAt",
          "mutedAt",
          "role",
          "themeKey",
          "userId",
          "wallpaperDim",
          "wallpaperKey",
          "wallpaperMediaId"
        )
        .include("user", (user) =>
          user
            .select(
              "avatarUrl",
              "badge",
              "badges",
              "bannerUrl",
              "displayName",
              "id",
              "username"
            )
            .include("communityMembers", (memberships) =>
              memberships
                .where((member) =>
                  and(
                    member.status.eq("ACTIVE"),
                    member.role.in(["OWNER", "MODERATOR", "MEMBER"]),
                    member.community.some(communityContentVisibilityWhere(""))
                  )
                )
                .select("role")
                .include("community", (community) =>
                  community.select("accentColor", "avatarUrl", "name", "slug")
                )
            )
            .include("messageIdentities", (identity) =>
              identity.select("publicKey")
            )
        )
    );
}

export type MessageConversationData = ResultType<
  ReturnType<typeof getMessageConversationDataQuery>
>;

export interface MessagePage {
  // Index of the requested anchor inside `messages` (oldest-first), set only on
  // an anchored (`?around=`) read. -1 means the anchor is no longer visible to
  // this user — deleted, or hidden with "delete for me" — and the caller got
  // the nearest older window instead.
  anchorIndex?: number;
  messages: MessageData[];
  // Cursor for paging newer. Absent on the default read (new messages arrive
  // over the realtime stream), present once a window has been anchored in the
  // middle of history and the transcript has to grow upward as well as down.
  nextCursor?: string | null;
  previousCursor: string | null;
}

export interface ConversationListPage {
  conversations: MessageConversationData[];
  hasMore: boolean;
}

export interface BookmarkCountInfo {
  lemmyCount: number;
  totalCount: number;
  gustCount: number;
  hnCount: number;
  postCount: number;
}

export interface MessageCountInfo {
  error?: string;
  unreadCount: number;
}

export interface ShareStats {
  clicks: number;
  platform: string;
  shares: number;
}

export interface ShareResponse {
  shares: number;
}

export interface ClickResponse {
  clicks: number;
}

export interface FormStatus {
  error?: string;
  isLoading: boolean;
  isResending: boolean;
}

export interface SignUpFormProps {
  onError?: (error: Error) => void;
  onSuccess?: () => void;
}

export function getMessageDataQuery(orm: PrismaOrm) {
  return orm.public.Messages.include("sender", (sender) =>
    sender.select(
      "avatarUrl",
      "badge",
      "badges",
      "displayName",
      "id",
      "username"
    )
  );
}

export type MessageData = ResultType<ReturnType<typeof getMessageDataQuery>>;

export interface MentionData {
  createdAt: Date;
  id: string;
  postId: string;
  user: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string | null;
  };
  userId: string;
}

export function getMentionDataQuery(orm: PrismaOrm) {
  return orm.public.Mentions.include("user", (user) =>
    user.select("avatarUrl", "displayName", "id", "username")
  );
}

export interface UnfollowUserDialogProps {
  handleUnfollow: (userId: string) => void;
  onClose: () => void;
  open: boolean;
  user: UserData;
}
