import { expect, mock, test } from "bun:test";

import { useMediaPreviewStore } from "./media-preview-store";

test("closing an already-closed media preview does not notify subscribers", () => {
  useMediaPreviewStore.getState().close();
  const listener = mock();
  const unsubscribe = useMediaPreviewStore.subscribe(listener);
  try {
    useMediaPreviewStore.getState().close();
    expect(listener).not.toHaveBeenCalled();

    useMediaPreviewStore.getState().open({
      bounds: { height: 100, width: 100, x: 0, y: 0 },
      media: { id: "img-1", type: "IMAGE" },
      post: {
        id: "post-1",
        createdAt: "2027-01-01T00:00:00Z",
        userId: "author",
      },
    });
    expect(listener).toHaveBeenCalledTimes(1);

    useMediaPreviewStore.getState().close();
    expect(listener).toHaveBeenCalledTimes(2);

    useMediaPreviewStore.getState().close();
    expect(listener).toHaveBeenCalledTimes(2);
  } finally {
    unsubscribe();
    useMediaPreviewStore.getState().close();
  }
});
