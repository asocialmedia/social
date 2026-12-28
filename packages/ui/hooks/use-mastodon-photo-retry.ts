import { useEffect, useState } from "react";

// Each gallery photo is keyed by its revision-bound URL. Retry that same proxy
// once after a transient failure, without retaining bytes across revisions.
export function useMastodonPhotoRetry(mediaId: string, onFailure: () => void) {
  const [phase, setPhase] = useState<"initial" | "waiting" | "retry">(
    "initial"
  );
  useEffect(() => {
    if (phase !== "waiting") {
      return;
    }
    const timer = setTimeout(() => setPhase("retry"), 1000);
    return () => clearTimeout(timer);
  }, [phase]);

  return {
    attempt: phase === "retry" ? 1 : 0,
    handleError() {
      if (
        phase === "retry" ||
        !mediaId.startsWith("/api/protocols/mastodon/attachment?")
      ) {
        onFailure();
      } else {
        setPhase("waiting");
      }
    },
    handleLoad() {
      if (phase === "waiting") {
        setPhase("initial");
      }
    },
  };
}
