import { expect, test } from "bun:test";

import { shareThumbnail } from "./share-thumbnail";

const api = "https://asm.example";
test("share thumbnails use video posters and never hand a stream to the image decoder", () => {
  const video = { id: "clip", type: "VIDEO" };
  expect(shareThumbnail(api, { attachments: [video] })).toBe(
    `${api}/api/media/clip?thumb=1`
  );
  const external = { ...video, id: "https://example.org/video.m3u8" };
  expect(shareThumbnail(api, { attachments: [external] })).toBeNull();
  expect(
    shareThumbnail(api, {
      attachments: [
        { ...external, thumbnailKey: "https://example.org/poster.jpg" },
      ],
    })
  ).toBe("https://example.org/poster.jpg");
});
test("link previews are proxied and hidden media cannot be restored by an override", () => {
  const post = {
    embeds: JSON.stringify([
      {
        type: "youtube",
        url: "https://youtu.be/abcdefghijk",
        videoId: "abcdefghijk",
        title: "Demo",
      },
    ]),
  };
  expect(shareThumbnail(api, post)).toBe(
    `${api}/api/link-preview/image?url=${encodeURIComponent(
      "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg"
    )}`
  );
  expect(shareThumbnail(api, { ...post, moderated: true }, "image")).toBeNull();
  expect(
    shareThumbnail(api, { ...post, explicitContent: true }, "image")
  ).toBeNull();
});
