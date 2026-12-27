import { expect, mock, test } from "bun:test";

import { createElement } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function Container({ children }: { children?: ReactNode }) {
  return createElement("span", null, children);
}
mock.module("react-native", () => ({
  View: Container,
  Text: Container,
  StyleSheet: { create: (s: unknown) => s },
}));
mock.module("expo-image", () => ({
  Image: ({ source }: { source: string }) =>
    createElement("span", { "data-art": source }),
}));
mock.module("@/theme", () => ({
  useAppTheme: () => ({ theme: { inputText: "#fff", dividerText: "#aaa" } }),
}));
const { ProfileEmptyState } = await import("./profile-empty-state");
test.each([true, false])(
  "the shared native profile state selects its mascot for media=%s",
  (media) => {
    const html = renderToStaticMarkup(
      <ProfileEmptyState
        media={media}
        title="Nothing here"
        description="Try another tab."
      />
    );
    expect(html).toContain(media ? "nomedia.png" : "notfound.png");
    expect(html).toContain("Nothing here");
    expect(html).toContain("Try another tab.");
    expect(html.match(/data-art=/gu)).toHaveLength(1);
  }
);
