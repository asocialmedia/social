// A revision is delivered at least once. Only acknowledge a successful private read.
export function createMastodonSync(
  refresh: (signal: AbortSignal, revision: number) => Promise<void>,
  initial = 0,
  retryMs = 1000
) {
  let applied = initial;
  let pending: { revision: number; controller: AbortController } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    clearTimeout(timer);
    pending?.controller.abort();
    pending = undefined;
  }
  function receive(revision: number) {
    if (revision <= applied || (pending && revision <= pending.revision)) {
      return;
    }
    cancel();
    const controller = new AbortController();
    pending = { revision, controller };
    async function run(attempt: number) {
      try {
        await refresh(controller.signal, revision);
        if (!controller.signal.aborted) {
          applied = revision;
          pending = undefined;
        }
      } catch {
        if (!controller.signal.aborted) {
          if (attempt < 3) {
            timer = setTimeout(
              () => {
                void run(attempt + 1);
              },
              retryMs * 2 ** attempt
            );
          } else {
            // Leave the same revision eligible for replay on reconnect.
            pending = undefined;
          }
        }
      }
    }
    void run(0);
  }
  return { cancel, receive };
}
