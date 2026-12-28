import { expect, test } from "bun:test";

import type { LemmyPost } from "@asm/protocols/contracts";
import { renderToStaticMarkup } from "react-dom/server";

import { PostPreview } from "./preview";

const revision = "a".repeat(43);
const image = `/api/media/lemmy?ref=post_1&slot=image&revision=${revision}`;
const post: LemmyPost = {
  id: "https://piefed.social/post/10",
  ref: "post_1",
  author: "@reader@example.org",
  published: "2026-12-18T12:00:00Z",
  title: "A community submission",
  body: "",
  comments: 9,
  score: 1,
  nsfw: false,
  url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  image,
  linkTitle: "A video title",
  linkDescription: "More about <this> & that",
};
const render = (fields: Partial<LemmyPost> = {}) =>
  renderToStaticMarkup(<PostPreview post={{ ...post, ...fields }} />);

test("Lemmy uses the ASM embed card with supplied metadata and the original guarded thumbnail", () => {
  const html = render();
  expect(html).toContain("embed-panel-3d");
  expect(html).toContain("A video title");
  expect(html).toContain("More about &lt;this&gt; &amp; that");
  expect(html).toContain('href="https://www.youtube.com/watch?v=dQw4w9WgXcQ"');
  expect(html).toContain('rel="nofollow ugc noopener noreferrer"');
  expect(html).toContain('target="_blank"');
  expect(html).toContain(`src="${image.replaceAll("&", "&amp;")}"`);
  expect(html).not.toMatch(
    /hover:underline|<iframe|<video|<audio|favicon|src="https?:|link-preview|ytimg/u
  );
});

test("missing metadata and untrusted thumbnails leave a text-only link", () => {
  for (const invalid of [
    null,
    "https://tracker.example/image.webp",
    "//tracker.example/image",
    "/api/link-preview/image?url=https://tracker.example",
    image.replace("post_1", "post_2"),
    image.replace("slot=image", "slot=icon"),
    `${image}&url=https://tracker.example`,
  ]) {
    const html = render({
      image: invalid,
      linkTitle: null,
      linkDescription: null,
    });
    expect(html).toContain("A community submission");
    expect(html).not.toMatch(/<img|tracker\.example|link-preview/u);
  }
});

test("image-only posts keep their aspect ratio without creating an outbound link", () => {
  const html = render({ url: null });
  expect(html).toContain(`src="${image.replaceAll("&", "&amp;")}"`);
  expect(html).toContain("object-contain");
  expect(html).not.toMatch(/<a |link-preview|_next\/image/u);
  for (const url of [
    "http://example.org",
    "https://127.0.0.1",
    "data:text/plain,bad",
  ]) {
    expect(render({ url, image: "https://tracker.example/image.webp" })).toBe(
      ""
    );
  }
});
