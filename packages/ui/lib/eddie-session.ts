import { useLayoutEffect } from "react";

// A composer may unmount while a send is pending. Only the session provider
// can reliably distinguish navigation from an account switch in that case.
let active: { viewerId: string; controller: AbortController } | undefined;

// Keep the swap outside React compilation. The optimized native effect
// re-read the module binding after assignment and aborted the new session.
function changeEddieViewer(viewerId: string | undefined) {
  if (active?.viewerId === viewerId) {
    return;
  }
  const previousController = active?.controller;
  active = viewerId
    ? { viewerId, controller: new AbortController() }
    : undefined;
  previousController?.abort();
}

export function useEddieSession(viewerId: string | undefined) {
  useLayoutEffect(() => {
    changeEddieViewer(viewerId);
  }, [viewerId]);
}

export function eddieSessionSignal(viewerId: string) {
  if (active?.viewerId === viewerId) {
    return active.controller.signal;
  }
  const stale = new AbortController();
  stale.abort();
  return stale.signal;
}

// Some platform pickers and downloads cannot be cancelled. Release the
// waiting outbox immediately and ignore their eventual result.
export function waitForEddieTask<T>(task: Promise<T>, signal: AbortSignal) {
  // oxlint-disable-next-line promise/avoid-new -- Bridge the session's abort event to the pending task.
  return new Promise<T>((resolve, reject) => {
    function cancel() {
      reject(new Error("Account changed"));
    }
    if (signal.aborted) {
      cancel();
    } else {
      signal.addEventListener("abort", cancel, { once: true });
    }
    void task
      .then(resolve)
      .catch(reject)
      .finally(() => {
        signal.removeEventListener("abort", cancel);
      });
  });
}
