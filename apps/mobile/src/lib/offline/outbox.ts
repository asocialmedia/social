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

// Only acknowledge the exact item that was attempted. A newer toggle may
// have replaced it while the network request was outstanding.
export async function replayPending(
  items: Pending[],
  ops: {
    active: (id: string) => boolean;
    deliver: (item: Pending, active: () => boolean) => Promise<boolean>;
    finish: (item: Pending, result: "sent" | "expired" | "rejected") => void;
  }
) {
  for (const item of items) {
    const active = () => ops.active(item.id);
    if (!active()) {
      continue;
    }
    if (Date.now() - item.created >= 86_400_000) {
      ops.finish(item, "expired");
      continue;
    }
    try {
      // oxlint-disable-next-line no-await-in-loop -- retain send order across ratchet versions
      const sent = await ops.deliver(item, active);
      if (!sent) {
        break;
      }
    } catch (error) {
      const status = Number(
        error && typeof error === "object" && "status" in error
          ? error.status
          : 0
      );
      if (![400, 403, 404, 410, 422].includes(status)) {
        break;
      }
      if (active()) {
        ops.finish(item, "rejected");
      }
      continue;
    }
    if (active()) {
      ops.finish(item, "sent");
    }
  }
}
