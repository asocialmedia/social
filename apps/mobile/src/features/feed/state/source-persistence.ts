import type { FeedSource } from "@asm/protocols/discovery";

// A user's selection always wins over a late startup read. Serialize writes
// so an older selection cannot become the default on the next launch.
export function createSourcePersistence(
  read: () => Promise<string | null>,
  write: (source: FeedSource) => Promise<void>,
  restore: (source: FeedSource) => void
) {
  let selected = false;
  let hydration: Promise<void> | undefined;
  let writes = Promise.resolve();
  async function load() {
    const source = await read().catch(() => null);
    if (
      !selected &&
      (source === "all" ||
        source === "asm" ||
        source === "bluesky" ||
        source === "mastodon")
    ) {
      restore(source);
    }
  }
  return {
    hydrate() {
      hydration ??= load();
      return hydration;
    },
    select(source: FeedSource) {
      selected = true;
      writes = writes
        .then(() => write(source))
        .catch(() => {
          // Later selections can still be persisted after a storage failure.
        });
      return writes;
    },
  };
}
