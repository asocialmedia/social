import { abortable } from "@asm/protocols/discovery";

// Share only concurrent, viewer-independent work. Never reuse a settled value
// or let a disconnected reader cancel the transport for the others.
export function concurrentPublicRead<Value, Key = string>() {
  const pending = new Map<
    Key,
    {
      controller: AbortController;
      work: Promise<Value>;
      readers: number;
    }
  >();
  return async (
    key: Key,
    signal: AbortSignal,
    load: (signal: AbortSignal) => Promise<Value>
  ) => {
    signal.throwIfAborted();
    let entry = pending.get(key);
    if (!entry) {
      if (pending.size >= 128) {
        return abortable(load(signal), signal);
      }
      const controller = new AbortController();
      const work = load(controller.signal);
      entry = { controller, work, readers: 0 };
      pending.set(key, entry);
    }
    entry.readers += 1;
    try {
      return await abortable(entry.work, signal);
    } finally {
      entry.readers -= 1;
      if (!entry.readers) {
        pending.delete(key);
        if (signal.aborted) {
          entry.controller.abort(signal.reason);
        }
      }
    }
  };
}
