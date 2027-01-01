import { lazy, Suspense, useEffect } from "react";

import { useMediaPreviewStore } from "../state/media-preview-store";

async function loadPreview() {
  const previewModule = await import("./media-preview");
  return { default: previewModule.MediaPreview };
}

const MediaPreview = lazy(loadPreview);

export function MediaPreviewLauncher() {
  const request = useMediaPreviewStore((state) => state.request);
  useEffect(() => {
    // Warm the module once without allocating a player, a sheet or an image.
    const idle = requestIdleCallback(() => {
      void loadPreview().catch(() => {
        // A failed warmup can retry on the first deliberate hold.
      });
    });
    return () => cancelIdleCallback(idle);
  }, []);
  return request ? (
    <Suspense fallback={null}>
      <MediaPreview
        key={`${request.post.id}:${request.media.id}`}
        request={request}
      />
    </Suspense>
  ) : null;
}
