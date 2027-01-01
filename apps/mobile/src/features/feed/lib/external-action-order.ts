import type { ExternalPost } from "@asm/protocols/contracts";

type Actions = NonNullable<ExternalPost["asm"]>;

// Sequence requests before awaiting cookies or network I/O. A write takes
// its place when confirmed, so reads started during the write also yield.
let sequence = 0;
export function nextActionOrder() {
  sequence += 1;
  return sequence;
}

// Keep request metadata off the wire and out of persisted snapshots. The
// controls in a card, its discussion and the media viewer share this object.
const readOrders = new WeakMap<Actions, number>();
type ActionPost = Pick<ExternalPost, "asm" | "quote">;
export function beginExternalRead() {
  const order = nextActionOrder();
  return function noteExternalRead(post: ActionPost | null | undefined) {
    if (
      post?.asm &&
      typeof post.asm === "object" &&
      !readOrders.has(post.asm)
    ) {
      readOrders.set(post.asm, order);
    }
    if (post?.quote) {
      noteExternalRead(post.quote);
    }
  };
}

export function externalReadOrder(actions: Actions) {
  return readOrders.get(actions) ?? 0;
}
