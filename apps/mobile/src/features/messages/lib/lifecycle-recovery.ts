import { RequestTimeoutError } from "@/lib/network/http-get";

// Some native operations ignore abort, including cookie reads and response body parsing.
export async function boundedChatRead<T>(
  read: (signal: AbortSignal) => Promise<T> | T,
  parent?: AbortSignal,
  timeoutMs = 15_000
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: () => void;
  // oxlint-disable-next-line promise/avoid-new -- bridge abort events and a timer to a single deadline
  const deadline = new Promise<never>((_resolve, reject) => {
    cancel = () => {
      reject(new Error("Chat read cancelled"));
      controller.abort();
    };
    timer = setTimeout(() => {
      reject(new RequestTimeoutError(timeoutMs));
      controller.abort();
    }, timeoutMs);
  });
  const abort = () => cancel();
  try {
    if (parent?.aborted) {
      abort();
      return await deadline;
    }
    parent?.addEventListener("abort", abort);
    return await Promise.race([deadline, read(controller.signal)]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", abort);
  }
}

export function chatPoller(read: () => Promise<void>, delay: () => number) {
  let disposed = false;
  let pending = false;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => {
    if (disposed) {
      return;
    }
    if (running) {
      pending = true;
      return;
    }
    clearTimeout(timer);
    running = true;
    void read().finally(() => {
      running = false;
      if (disposed) {
        return;
      }
      if (pending) {
        pending = false;
        refresh();
      } else {
        timer = setTimeout(refresh, delay());
      }
    });
  };
  return {
    refresh,
    stop: () => {
      disposed = true;
      clearTimeout(timer);
    },
  };
}
