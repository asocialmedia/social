import { expect, test } from "bun:test";

import type { LemmyComment } from "@asm/protocols/contracts";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

import { EddieView } from "@/components/comments/item/eddie-view";

import { LemmyEddies } from "./eddies";

function reply(id: string, depth: number, body = id): LemmyComment {
  return {
    author: `@${id}@example.org`,
    id: `https://example.org/comment/${id}`,
    body,
    depth,
    published: "2026-06-01T13:00:00Z",
    score: 1,
  };
}

test("native Eddie presentation retains actions, composer and replies with no disclosure by default", () => {
  const html = renderToStaticMarkup(
    <EddieView
      depth={0}
      isLast
      avatar="Avatar"
      author="Author"
      createdAt="2026-06-01T13:00:00Z"
      actions={<button type="button">Reply</button>}
      composer={<textarea defaultValue="Composer" />}
      replies="Child"
    >
      Content
    </EddieView>
  );
  expect(html).toContain("group/eddie");
  expect(html).toMatch(/Avatar.*Author.*Reply.*Content.*Composer.*Child/u);
  expect(html).not.toContain("Collapse replies");
});

test("Lemmy Eddies keep the adapter order, depth and safe markup without ASM interactions", () => {
  const html = renderToStaticMarkup(
    <LemmyEddies
      comments={[
        reply("orphan", 1),
        reply("root", 0, "**Root** <ScRiPt defer>actor</script>"),
        reply("gap", 2),
        reply(
          "child",
          1,
          "[read](https://example.org/read) ![pic](https://tracker.org/image)"
        ),
        reply("grandchild", 2),
        reply("sibling", 1),
        reply("other", 0),
      ]}
    />
  );
  expect(html).toContain('aria-label="Replies on Lemmy"');
  expect(html.match(/group\/eddie /gu)).toHaveLength(5);
  expect(html.match(/Collapse replies/gu)).toHaveLength(2);
  expect(html).toMatch(/@root@.*@child@.*@grandchild@.*@sibling@.*@other@/u);
  expect(html).toContain("Reply level 2");
  expect(html).toContain("&lt;ScRiPt defer&gt;actor&lt;/script&gt;");
  expect(html).toContain('rel="noopener noreferrer nofollow ugc"');
  expect(html).toContain("1 point");
  expect(html).not.toMatch(
    /@gap@|@orphan@|tracker\.org|<script\b|<textarea|Reply to eddie|aura|\/users\//iu
  );
});

test("collapsing one Lemmy branch leaves its siblings visible and restores its nested replies", async () => {
  const dom = new Window({ url: "http://localhost" });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: dom,
    ResizeObserver: dom.ResizeObserver,
    document: dom.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true });
  }
  const container = document.createElement("main");
  const root = createRoot(container);
  try {
    await act(() =>
      root.render(
        <LemmyEddies
          comments={[
            reply("root", 0),
            reply("child", 1),
            reply("nested", 2),
            reply("sibling", 1),
          ]}
        />
      )
    );
    const button = container.querySelectorAll("button").item(1);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    await act(() => button.click());
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).not.toContain("@nested@");
    expect(container.textContent).toContain("@sibling@");
    await act(() => button.click());
    expect(container.textContent).toContain("@nested@");
  } finally {
    await act(() => root.unmount());
    for (const [name, descriptor] of originals) {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, name);
      }
    }
    await dom.happyDOM.close();
  }
});
