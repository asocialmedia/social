import { z } from "zod";

import { mastodonPostSchema } from "./mastodon";

const result = z.object({ post: mastodonPostSchema.nullable() });

// An already buffered loop makes no further range requests. Keep it mounted
// only while the original and the approved media revision are still current.
export function watchMastodonClip(
  uri: string,
  revision: string,
  read: (signal: AbortSignal) => Promise<unknown>,
  withdraw: () => void
) {
  const controller = new AbortController();
  let pending = false;
  async function check() {
    if (pending || controller.signal.aborted) {
      return;
    }
    pending = true;
    let valid = false;
    try {
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(9000),
      ]);
      const { post } = result.parse(await read(signal));
      valid =
        !signal.aborted &&
        post?.id === uri &&
        post.revision === revision &&
        post.media[0]?.type === "video";
    } catch {
      // A failed check cannot grant another playback window.
    } finally {
      pending = false;
    }
    if (!valid && !controller.signal.aborted) {
      stop();
      withdraw();
    }
  }
  const timer = setInterval(() => {
    void check();
  }, 30_000);
  function stop() {
    clearInterval(timer);
    controller.abort();
  }
  return { check, stop };
}
