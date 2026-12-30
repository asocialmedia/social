import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("react-native", () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
mock.module("lucide-react-native", () => ({
  Clapperboard: () => <i>asm</i>,
  Sparkles: () => <i>sparkles</i>,
}));
mock.module("@/features/feed/components/mastodon-icon", () => ({
  ExternalSourceIcon: ({ source }: { source: string }) => <i>{source}</i>,
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ isDark: false }) }));
const { ExploreBadge } = await import("./explore-badge");

test("the Gust badge keeps the network icon next to its label", () => {
  for (const source of ["asm", "bluesky", "mastodon"] as const) {
    const badge = renderToStaticMarkup(
      <ExploreBadge kind="gust" source={source} />
    );
    expect(badge).toContain(`<i>${source}</i><span>Gust</span>`);
  }
  expect(renderToStaticMarkup(<ExploreBadge kind="gust" />)).toContain(
    "<i>asm</i>"
  );
});
