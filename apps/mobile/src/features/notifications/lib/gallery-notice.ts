export const GALLERY_NOTICE_ID = "asm-gallery-save";

export function galleryNotice(video: boolean) {
  return {
    content: {
      title: video ? "Video saved" : "Image saved",
      body: "Saved to your gallery",
      sound: false,
      autoDismiss: true,
    },
    identifier: GALLERY_NOTICE_ID,
    trigger: { channelId: "downloads" },
  };
}

export function presentationForNotice(identifier: string, readingChat = false) {
  if (readingChat) {
    return {
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: false,
      shouldShowList: false,
    };
  }
  const gallery = identifier === GALLERY_NOTICE_ID;
  return {
    shouldPlaySound: !gallery,
    shouldSetBadge: !gallery,
    shouldShowBanner: !gallery,
    shouldShowList: true,
  };
}
