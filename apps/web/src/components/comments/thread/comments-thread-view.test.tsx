import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { CommentsThreadView } from "./comments-thread-view";

test("native and external discussions share composer, empty, and row spacing", () => {
  const html = renderToStaticMarkup(
    <CommentsThreadView
      loading={false}
      failed={false}
      empty
      composer={<div>Editor</div>}
    >
      <div>Comment row</div>
    </CommentsThreadView>
  );
  expect(html).toContain('aria-label="Eddies on asocialmedia"');
  expect(html).toContain('class="space-y-4"');
  expect(html).toContain("No eddie yet.");
  expect(html).toContain("divide-border/40 divide-y pt-1");
});

test("loading uses the shared thread skeleton before exposing the editor", () => {
  const html = renderToStaticMarkup(
    <CommentsThreadView
      loading
      failed={false}
      empty={false}
      composer={<div>Editor</div>}
    >
      {null}
    </CommentsThreadView>
  );
  expect(html).not.toContain("Editor");
  expect(html).toContain("animate-pulse");
});

function render(count: number, previewHref?: string, hasNext = false) {
  return renderToStaticMarkup(
    <CommentsThreadView
      loading={false}
      failed={false}
      empty={false}
      composer={null}
      pagination={hasNext ? <button type="button">Next page</button> : null}
      previewHref={previewHref}
    >
      {Array.from({ length: count }, (_, i) => (
        <article key={String(i)}>
          Thread {i + 1}
          <div>Child {i + 1}</div>
        </article>
      ))}
    </CommentsThreadView>
  );
}
test("feed previews stop between threads and keep the full discussion reachable", () => {
  const preview = render(4, "/post");
  expect(preview).toContain("Child 3");
  expect(preview).not.toContain("Thread 4");
  expect(preview).toContain('href="/post"');
  expect(render(3, "/post")).not.toContain("Show more eddies");
  expect(render(2, "/post", true)).toContain("Show more eddies");
  expect(render(4, undefined, true)).toMatch(/Child 4.*Next page/u);
});
