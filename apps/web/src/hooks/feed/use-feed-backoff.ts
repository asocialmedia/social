"use client";

import { useEffect, useState } from "react";

// Anchor each source's delay to its own page so another source cannot restart it.
export function useFeedBackoff(updatedAt: number, delay: number) {
  const deadline = delay ? updatedAt + delay : 0;
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!deadline) {
      return;
    }
    const timer = setTimeout(
      () => setElapsed(deadline),
      Math.max(0, deadline - Date.now())
    );
    return () => clearTimeout(timer);
  }, [deadline]);
  return deadline !== 0 && elapsed !== deadline;
}
