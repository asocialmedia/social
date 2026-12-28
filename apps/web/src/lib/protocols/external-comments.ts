import type { ExternalPost } from "@asm/protocols/contracts";
import type { ExternalComment } from "@asm/protocols/discovery";

export function mapExternalReplies(
  replies: ExternalPost[],
  rootUri: string
): ExternalComment[] {
  return replies.map((reply) => ({
    content: reply.text,
    createdAt: reply.createdAt,
    deleted: false,
    id: reply.id,
    parentId: reply.replyTo === rootUri ? null : (reply.replyTo ?? null),
    rootId: rootUri,
    source: reply.source,
    uri: reply.id,
    user: {
      avatarUrl: reply.author.avatarUrl ?? null,
      displayName: reply.author.displayName || reply.author.handle,
      handle: reply.author.handle,
      id: reply.author.id,
      username: reply.author.handle,
    },
    userId: reply.author.id,
  }));
}

export function mapLocalComments(
  items: {
    accountDeleted?: boolean;
    aura: number;
    userVote: number;
    parentId?: string | null;
    content: string;
    createdAt: string;
    deleted: boolean;
    id: string;
    user: {
      avatarUrl: string | null;
      displayName: string;
      id: string;
      username: string;
    } | null;
    userId: string | null;
  }[]
): ExternalComment[] {
  return items.map((comment) => ({
    accountDeleted: comment.accountDeleted,
    aura: comment.aura,
    userVote: comment.userVote,
    content: comment.content,
    createdAt: comment.createdAt,
    deleted: comment.deleted,
    id: comment.id,
    parentId: comment.parentId ?? null,
    rootId: null,
    source: "asm",
    user: {
      avatarUrl: comment.user?.avatarUrl ?? null,
      displayName:
        comment.user?.displayName || comment.user?.username || "Deleted User",
      id: comment.user?.id ?? comment.userId ?? "",
      username: comment.user?.username || "deleted",
    },
    userId: comment.userId ?? "",
  }));
}
