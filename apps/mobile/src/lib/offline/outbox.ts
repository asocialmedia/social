export type Intent =
  | { kind: "bookmark"; postId: string; save: boolean }
  | { kind: "vote"; postId: string; value: 1 | -1 | 0; commentId?: string }
  | {
      kind: "message";
      conversationId: string;
      publicKey: string;
      content: string;
    };
export type Pending = Intent & { id: string; created: number };
export function coalesce(items: Pending[], item: Pending) {
  const result = items.filter((old) => {
    if (
      old.kind === "message" ||
      item.kind === "message" ||
      old.kind !== item.kind ||
      old.postId !== item.postId
    ) {
      return true;
    }
    return (
      old.kind === "vote" &&
      item.kind === "vote" &&
      old.commentId !== item.commentId
    );
  });
  if (result.length >= 50) {
    throw new Error("Offline queue full. Connect before sending more.");
  }
  return [...result, item];
}
export function outboxOwner(base: string, user: string) {
  return `asm.pending.v1.${Array.from(
    new TextEncoder().encode(JSON.stringify([base, user])),
    (n) => n.toString(16).padStart(2, "0")
  ).join("")}`;
}
