import type { MessagePayload } from "./crypto";

// A post and its attached media are separate messages. Retrying the second
// must not create a second post, even when the first acknowledgement was lost.
export function createDraftDelivery<Draft = never>(nextId: () => string) {
  let pendingDraft: Draft | undefined;
  const parts = new Map<
    string,
    { signature: string; id: string; sent: boolean }
  >();
  return {
    begin(draft: Draft, clearComposer: () => void) {
      pendingDraft = draft;
      clearComposer();
      return draft;
    },
    clear() {
      pendingDraft = undefined;
      parts.clear();
    },
    pending: () => pendingDraft,
    async deliver(
      payload: MessagePayload,
      send: (body: MessagePayload, id: string) => Promise<void>
    ) {
      const signature = JSON.stringify(payload);
      const previous = parts.get(payload.type);
      const part =
        previous?.signature === signature
          ? previous
          : { signature, id: nextId(), sent: false };
      if (part.sent) {
        return;
      }
      parts.set(payload.type, part);
      await send(payload, part.id);
      part.sent = true;
    },
  };
}
