// The video element fills its container (h-full w-full) and object-contain
// shrinks the actual picture inside it, so the element's box cannot tell a
// tap on the video apart from a tap on the letterbox bars: the picture's
// rect can. Returns whether a click point falls on the visible content.
export function isClickInVideoContent(
  clientX: number,
  clientY: number,
  video: {
    videoWidth: number;
    videoHeight: number;
    getBoundingClientRect: () => Pick<
      DOMRect,
      "width" | "height" | "left" | "top"
    >;
  }
): boolean {
  const rect = video.getBoundingClientRect();
  const naturalWidth = video.videoWidth;
  const naturalHeight = video.videoHeight;
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    // Metadata not loaded yet: treat the whole element as content.
    return true;
  }
  const scale = Math.min(
    rect.width / naturalWidth,
    rect.height / naturalHeight
  );
  const contentWidth = naturalWidth * scale;
  const contentHeight = naturalHeight * scale;
  const contentLeft = rect.left + (rect.width - contentWidth) / 2;
  const contentTop = rect.top + (rect.height - contentHeight) / 2;
  return (
    clientX >= contentLeft &&
    clientX <= contentLeft + contentWidth &&
    clientY >= contentTop &&
    clientY <= contentTop + contentHeight
  );
}
