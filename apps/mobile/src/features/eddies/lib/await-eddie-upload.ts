import {
  getScopeAttachments,
  scopeReadiness,
  subscribeAttachments,
} from "@/features/media-upload/state/attachment-store";

// Follow the exact tile, including a finalization already in progress when
// Send was tapped. Never downgrade a cancelled image to a text-only reply.
export function awaitEddieUpload(
  scope: string,
  localId: string,
  signal?: AbortSignal
) {
  // oxlint-disable-next-line promise/avoid-new -- Bridge the upload store subscription to the pending send.
  return new Promise<string>((resolve, reject) => {
    function stop() {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", check);
      unsubscribe();
    }
    function check() {
      const [draft] = getScopeAttachments(scope);
      if (
        signal?.aborted ||
        !draft ||
        draft.localId !== localId ||
        scopeReadiness([draft]).hasError
      ) {
        stop();
        reject(new Error("Attachment upload failed"));
      } else if (!scopeReadiness([draft]).isBusy && draft.mediaId) {
        stop();
        resolve(draft.mediaId);
      }
    }
    const unsubscribe = subscribeAttachments(check);
    const timeout = setTimeout(() => {
      stop();
      reject(new Error("Attachment still uploading"));
    }, 120_000);
    signal?.addEventListener("abort", check, { once: true });
    check();
  });
}
