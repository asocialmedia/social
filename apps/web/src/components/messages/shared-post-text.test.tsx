import { expect, mock, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

mock.module("./post-embed", () => ({
  BlueskyPostEmbed: ({ uri }: { uri: string }) => (
    <article data-source="bluesky">{uri}</article>
  ),
  PostEmbed: ({ postId }: { postId: string }) => (
    <article data-source="asm">{postId}</article>
  ),
}));
const { SharedPostText } = await import("./shared-post-text");

test("received shares render one in-app card and preserve the sender's caption", () => {
  const uri = "at://did:plc:abc/app.bsky.feed.post/3abc";
  for (const [path, id] of [
    [`network/bluesky?uri=${encodeURIComponent(uri)}`, uri],
    ["a/art/posts/abcdef12/morning", "abcdef12"],
  ]) {
    const html = renderToStaticMarkup(
      <SharedPostText
        content={`Morning light\nhttps://asocialmedia.cc/${path}`}
      />
    );
    expect(html.match(/<article/gu)).toHaveLength(1);
    expect(html).toContain(id);
    expect(html).toContain("Morning light");
    expect(html).not.toContain("Open shared post");
    expect(html).not.toContain("https://asocialmedia.cc/");
  }
});

test("ordinary text and lookalike links remain ordinary messages", () => {
  const text = "https://asocialmedia.cc.example/posts/abcdef12";
  expect(renderToStaticMarkup(<SharedPostText content={text} />)).toBe(text);
});
