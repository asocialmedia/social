import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { MastodonRepliesHeader } from "./mastodon-replies-header";

test("Mastodon identifies the public reply count without instructions about the heart", () => {
  const html = renderToStaticMarkup(<MastodonRepliesHeader count={4} />);
  expect(html).toContain("Mastodon replies");
  expect(html).toContain(">4</span>");
  expect(html).toContain("Public");
  expect(html).not.toContain("Retry");
  expect(html).not.toContain("heart");
  expect(renderToStaticMarkup(<MastodonRepliesHeader count={1} />)).toContain(
    "Mastodon reply"
  );
});

test("partial discussions retain a retry action even when no public replies loaded", () => {
  expect(renderToStaticMarkup(<MastodonRepliesHeader count={0} />)).toBe("");
  expect(
    renderToStaticMarkup(<MastodonRepliesHeader count={0} onRetry={() => {}} />)
  ).toContain("Retry missing replies");
});
