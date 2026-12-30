import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("react-native", () => ({
  StyleSheet: { hairlineWidth: 1 },
  View: ({
    children,
    accessibilityLabel,
  }: {
    children: ReactNode;
    accessibilityLabel?: string;
  }) => <div aria-label={accessibilityLabel}>{children}</div>,
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
mock.module("lucide-react-native", () => ({ Globe: () => null }));
mock.module("./mastodon-icon", () => ({ MastodonIcon: () => null }));
mock.module("@/components/surface/recipes", () => ({
  metaChip: () => ({ shadows: "" }),
}));
mock.module("@/theme", () => ({
  useAppTheme: () => ({ theme: {}, isDark: true }),
}));

const { MastodonRepliesHeader } = await import("./mastodon-replies-header");
test.each([
  [1, "reply"],
  [4, "replies"],
] as const)(
  "a Mastodon header with %i replies labels the count and visibility",
  (count, noun) => {
    const html = renderToStaticMarkup(<MastodonRepliesHeader count={count} />);
    expect(html).toContain(`aria-label="${count} public Mastodon ${noun}"`);
    expect(html).toContain(`<span>Mastodon ${noun}</span>`);
    expect(html).toContain(`<span>${count}</span>`);
    expect(html).toContain("<span>Public</span>");
    expect(html).not.toContain("Use the heart");
  }
);
