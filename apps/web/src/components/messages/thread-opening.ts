import { fetchConversationDetail, fetchMessages } from "@/lib/messages/client";
import { fetchChatLifecycle } from "@/lib/messages/lifecycle-client";

// Keep the speculative response outside the query cache until lifecycle checks
// succeed. A rejected request must be handled even if the thread never mounts.
function stage<T>(
  read: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal
) {
  const controller = new AbortController();
  const result = read(
    AbortSignal.any([signal, controller.signal, AbortSignal.timeout(15_000)])
  );
  void result.catch(() => null);
  const abort = () => controller.abort();
  return (consumer: AbortSignal) => {
    consumer.throwIfAborted();
    consumer.addEventListener("abort", abort, { once: true });
    return result.finally(() => consumer.removeEventListener("abort", abort));
  };
}

export function createThreadOpening(id: string) {
  const detail = (signal: AbortSignal) => fetchConversationDetail(id, signal);
  const page = (signal: AbortSignal) =>
    fetchMessages(id, { kind: "older" }, 100, { signal });
  let takeDetail: typeof detail | undefined;
  let takePage: typeof page | undefined;
  let current: AbortController | undefined;

  function dispose() {
    current?.abort();
    current = undefined;
    takeDetail = undefined;
    takePage = undefined;
  }

  return {
    dispose,
    async load(signal: AbortSignal) {
      dispose();
      const controller = new AbortController();
      current = controller;
      const scoped = AbortSignal.any([signal, controller.signal]);
      const lifecycle = fetchChatLifecycle(id, scoped);
      const stagedDetail = stage(detail, scoped);
      const stagedPage = stage(page, scoped);
      try {
        const snapshot = await lifecycle;
        scoped.throwIfAborted();
        if (
          snapshot.clearedAt ||
          snapshot.activeSession ||
          snapshot.privateDeliveryVersion
        ) {
          dispose();
        } else {
          takeDetail = stagedDetail;
          takePage = stagedPage;
        }
        return snapshot;
      } catch (error) {
        controller.abort();
        throw error;
      }
    },
    detail(signal: AbortSignal) {
      const fetch = takeDetail ?? detail;
      takeDetail = undefined;
      return fetch(signal);
    },
    page(signal: AbortSignal) {
      const fetch = takePage ?? page;
      takePage = undefined;
      return fetch(signal);
    },
  };
}
export type ThreadOpening = ReturnType<typeof createThreadOpening>;
