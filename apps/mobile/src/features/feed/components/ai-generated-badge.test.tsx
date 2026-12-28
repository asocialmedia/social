import { expect, mock, test } from "bun:test";

import { parentPreviewAiBadge } from "@asm/protocols/contracts";
import { createElement } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function Surface({
  children,
  accessibilityLabel,
  accessibilityHint,
}: {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}) {
  return createElement(
    "span",
    { "aria-label": accessibilityLabel, title: accessibilityHint },
    children
  );
}
mock.module("react-native", () => ({
  Pressable: Surface,
  Text: Surface,
  StyleSheet: { create: (styles: object) => styles },
}));
mock.module("lucide-react-native", () => ({ Sparkles: () => null }));
mock.module("@/components/surface/gradient-3d", () => ({
  Gradient3D: Surface,
}));
mock.module("@/components/feedback/toast", () => ({ toast: () => {} }));

const { AiGeneratedBadge, ExternalAiBadge } =
  await import("./ai-generated-badge");

test("Android labels native provenance and explains the source of external declarations", () => {
  const native = renderToStaticMarkup(
    <AiGeneratedBadge media={{ aiGenerated: true }} />
  );
  expect(native).toContain("AI Generated");
  expect(native).toContain('aria-label="AI-generated content"');
  expect(native).not.toContain("Bluesky label");
  const external = renderToStaticMarkup(
    <ExternalAiBadge post={{ labels: [], selfLabels: ["ai-generated"] }} />
  );
  expect(external).toContain(
    'aria-label="AI-generated content (Bluesky label)"'
  );
  expect(external).toContain("not verified media provenance");
});

test("Android omits the pill when evidence is absent or negative", () => {
  for (const aiGenerated of [false, null, undefined]) {
    expect(
      renderToStaticMarkup(<AiGeneratedBadge media={{ aiGenerated }} />)
    ).toBe("");
  }
  expect(
    renderToStaticMarkup(<ExternalAiBadge post={{ labels: ["promotion"] }} />)
  ).toBe("");
});

test("Android parent covers get one inline marker while visible galleries own their labels", () => {
  const parent = {
    explicitContent: true,
    attachments: [{ aiGenerated: null }, { aiGenerated: true }],
  };
  const native = parentPreviewAiBadge(parent);
  const declared = parentPreviewAiBadge(parent, { labels: ["ai-generated"] });
  expect(
    native && renderToStaticMarkup(<AiGeneratedBadge inline media={native} />)
  ).toContain('aria-label="AI-generated content"');
  expect(
    declared &&
      renderToStaticMarkup(<AiGeneratedBadge inline media={declared} />)
  ).toContain('aria-label="AI-generated content (Bluesky label)"');
  expect(
    parentPreviewAiBadge({ ...parent, explicitContent: false })
  ).toBeUndefined();
  expect(
    parentPreviewAiBadge(parent, { labels: ["promotion"] })
  ).toBeUndefined();
  expect(
    parentPreviewAiBadge(
      { attachments: [] },
      { labels: [], selfLabels: ["ai-generated"] }
    )
  ).toEqual(declared);
});

test("Mastodon hashtags use the ASM badge with an accurate source hint", () => {
  const html = renderToStaticMarkup(
    <ExternalAiBadge
      post={{ source: "mastodon", labels: [], text: "Birds #AIGenerated" }}
    />
  );
  expect(html).toContain("AI Generated");
  expect(html).toContain("AI-generated content (Mastodon tag)");
  expect(html).not.toContain("Bluesky");
});
