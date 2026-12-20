import { expect, test } from "bun:test";

import { galleryNotice, presentationForNotice } from "./gallery-notice";

test("gallery confirmations reuse a quiet slot without showing private post details", () => {
  const image = galleryNotice(false);
  expect(image.identifier).toBe(galleryNotice(true).identifier);
  expect(image.content.title).toBe("Image saved");
  expect(galleryNotice(true).content.title).toBe("Video saved");
  expect(image.trigger.channelId).toBe("downloads");
  expect(presentationForNotice(image.identifier)).toEqual({
    shouldPlaySound: false,
    shouldSetBadge: false,
    shouldShowBanner: false,
    shouldShowList: true,
  });
  expect(presentationForNotice("message").shouldPlaySound).toBe(true);
});
