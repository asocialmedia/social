"use client";

import { Button } from "@asm/ui/shadui/button";
import { useState } from "react";

export function UnavailablePosts({
  message,
  retrying,
  onRetry,
}: {
  message: string;
  retrying: boolean;
  onRetry: () => void;
}) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!message || dismissed === message) {
    return null;
  }
  return (
    <aside
      aria-label="Unavailable posts"
      className="surface-3d mx-3 my-2 flex flex-wrap items-center justify-between gap-3 rounded-xl p-3 text-sm"
    >
      <output className="font-medium">{message}</output>
      <div className="ml-auto flex gap-2">
        <Button
          type="button"
          variant="premium-neutral"
          size="sm"
          onClick={() => setDismissed(message)}
        >
          Dismiss
        </Button>
        <Button
          type="button"
          variant="premium"
          size="sm"
          disabled={retrying}
          onClick={onRetry}
        >
          {retrying ? "Retrying…" : "Retry"}
        </Button>
      </div>
    </aside>
  );
}
