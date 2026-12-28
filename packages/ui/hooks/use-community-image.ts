import { useEffect, useState } from "react";

// Retry only the signed proxy URL. Remounting it after a delay reruns the
// viewer and verdict checks, including when classification was still pending.
export function useCommunityImage(path: string | null | undefined) {
  const [failure, setFailure] = useState<{
    path: string;
    count: number;
    waiting: boolean;
  }>();
  const current = failure?.path === path ? failure : undefined;
  useEffect(() => {
    if (
      !current?.waiting ||
      !current.path.startsWith("/api/media/lemmy?") ||
      current.count > 2
    ) {
      return;
    }
    const timer = setTimeout(
      () => {
        setFailure({ ...current, waiting: false });
      },
      current.count === 1 ? 2000 : 10_000
    );
    return () => clearTimeout(timer);
  }, [current]);
  return {
    failed: Boolean(current?.waiting),
    handleError() {
      if (path && !current?.waiting) {
        setFailure({ path, count: (current?.count ?? 0) + 1, waiting: true });
      }
    },
  };
}
