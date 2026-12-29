import { expect, mock, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { LinkStatusHint } from "@/components/layouts/feedback/link-status-hint";

import CommunitySectionLinkContent from "./community-section-link-content";

const linkModule = await import("next/link");
const { useLinkStatus } = linkModule;
let pending: boolean | undefined;
mock.module("next/link", () => ({
  ...linkModule,
  useLinkStatus: () => {
    const status = useLinkStatus();
    return { pending: pending ?? status.pending };
  },
}));

test("centers a pending skeleton while preserving the tab label and dimensions", () => {
  const tab = <CommunitySectionLinkContent>Chat</CommunitySectionLinkContent>;
  try {
    pending = false;
    expect(renderToStaticMarkup(tab)).not.toContain("data-section-pending");
    pending = true;
    const html = renderToStaticMarkup(tab);
    expect(html).toContain("opacity-0");
    expect(html).toContain(">Chat</span>");
    expect(html).toContain("absolute inset-0 m-auto");
    expect(html).toContain("animate-pulse");
    expect(html).not.toContain("animate-spin");
    expect(html).toContain("data-section-pending");
    expect(html).toContain('aria-busy="true"');
  } finally {
    pending = undefined;
  }
});

test("directory links use the navigation spinner and channel shortcuts retain their skeleton", () => {
  try {
    for (const href of [
      "/communities",
      "/communities/lemmy?post=ref",
      "/a/example/chat/general",
    ]) {
      pending = true;
      const hint = <LinkStatusHint href={href}>Icon</LinkStatusHint>;
      const html = renderToStaticMarkup(hint);
      expect(html).toContain(
        href.startsWith("/a/") ? "animate-pulse" : "animate-spin"
      );
      expect(html).not.toContain("Icon");
      expect(
        renderToStaticMarkup(
          <LinkStatusHint active href={href}>
            Icon
          </LinkStatusHint>
        )
      ).toBe("Icon");
      pending = false;
      expect(renderToStaticMarkup(hint)).toBe("Icon");
    }
    pending = true;
    expect(renderToStaticMarkup(<LinkStatusHint href="/messages" />)).toContain(
      "animate-spin"
    );
  } finally {
    pending = undefined;
  }
});
