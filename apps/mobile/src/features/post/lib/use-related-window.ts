import { useState } from "react";

// Detail uses a ScrollView. Keep a full network page of rich cards from
// mounting in one commit while the reader is still looking at the post.
const batchSize = 3;

export function relatedWindow(count: number, limit = batchSize) {
  const visible = Math.min(count, limit);
  return {
    visible,
    buffered: visible < count,
    next: visible + batchSize,
  };
}

export function useRelatedWindow<T>(scope: string, rows: T[]) {
  const [window, setWindow] = useState({ scope, limit: batchSize });
  if (scope !== window.scope) {
    setWindow({ scope, limit: batchSize });
  }
  const { visible, buffered, next } = relatedWindow(rows.length, window.limit);
  return {
    rows: rows.slice(0, visible),
    buffered,
    advance() {
      // Multiple events from one layout all request the same next batch.
      if (window.limit !== next) {
        setWindow({ scope, limit: next });
      }
    },
  };
}
