import type { PlaybackClock } from "@/features/gusts/lib/playback-clock";

// Only a direct transition from a preview can share its clock. Never persist
// playback in the route, where a copied link or a cold start could inherit it.
export function createVideoHandoff(now = Date.now) {
  let pending:
    | {
        postId: string;
        mediaId: string;
        clock: PlaybackClock;
        expires: number;
        accepted: boolean;
      }
    | undefined;

  return {
    offer(postId: string, mediaId: string, clock: PlaybackClock) {
      pending = {
        postId,
        mediaId,
        clock,
        expires: now() + 30_000,
        accepted: false,
      };
    },
    read(postId: string, mediaId: string) {
      if (
        pending?.postId === postId &&
        pending.mediaId === mediaId &&
        !pending.accepted &&
        pending.expires > now()
      ) {
        return pending.clock;
      }
      return null;
    },
    accept(clock: PlaybackClock) {
      if (pending?.clock === clock) {
        pending.accepted = true;
        pending.expires = Infinity;
      }
    },
    leave(clocks: Map<string, PlaybackClock>) {
      if (pending?.accepted && clocks.get(pending.mediaId) === pending.clock) {
        pending.expires = now() + 30_000;
      }
    },
    // The feed row may have been recycled while its screen was hidden.
    takeBack(postId: string, mediaId: string) {
      if (
        pending?.accepted &&
        pending.postId === postId &&
        pending.mediaId === mediaId
      ) {
        const entry = pending;
        pending = undefined;
        return entry.expires > now() ? entry.clock.get() : null;
      }
      return null;
    },
  };
}

export const videoHandoff = createVideoHandoff();

export function resumeSeconds(seconds: number, duration: number) {
  if (
    !Number.isFinite(seconds) ||
    seconds <= 0 ||
    (duration > 0 && seconds >= duration)
  ) {
    return 0;
  }
  return seconds;
}
