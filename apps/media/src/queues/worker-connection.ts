// BullMQ creates separate blocking connections. Stagger recovery after a tunnel reset.
export function workerConnection(url: string) {
  return {
    keepAlive: 15_000,
    maxRetriesPerRequest: null,
    retryStrategy(attempt: number) {
      const delay = Math.min(15_000, 500 * 2 ** Math.min(attempt - 1, 5));
      return delay + Math.floor(Math.random() * 500);
    },
    url,
  };
}
