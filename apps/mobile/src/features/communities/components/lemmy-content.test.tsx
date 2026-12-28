import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function Surface({
  children,
  accessibilityRole,
}: {
  children?: ReactNode;
  accessibilityRole?: string;
}) {
  return <span role={accessibilityRole}>{children}</span>;
}

mock.module("react-native", () => ({ Text: Surface, View: Surface }));
mock.module("expo-image", () => ({
  Image: ({ source }: { source: { uri: string } }) => <span>{source.uri}</span>,
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("@/features/auth/lib/auth-client", () => ({ authClient: {} }));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: null }),
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://asm.test",
}));
mock.module("@/features/home/components/profile-utils", () => ({
  hostLabel: (url: string) => new URL(url).hostname,
}));
mock.module("@/lib/interaction/open-url", () => ({ openExternalUrl: mock() }));
mock.module("@/features/settings/components/settings-ui", () => ({
  SettingsCard: Surface,
  SettingsButton: ({ label }: { label: string }) => <span>{label}</span>,
}));

const { LemmyImage, LemmyText, LemmyMatureNotice } =
  await import("./lemmy-content");

test("native Markdown stays text, names external destinations and never mounts inline media", () => {
  const html = renderToStaticMarkup(
    <LemmyText text="**A** <script>alert(1)</script> [article](https://example.org/story) ![alt](https://tracker.org/pixel) [unsafe](javascript:bad)" />
  );
  expect(html).toContain("&lt;script&gt;");
  expect(html).toContain("article (example.org)");
  expect(html.match(/role="link"/gu)).toHaveLength(1);
  expect(html).not.toMatch(/<script>|tracker.org|javascript:/u);
});

test("the reveal notice suppresses private descendants and guest images require the ASM proxy", () => {
  const html = renderToStaticMarkup(
    <>
      <LemmyMatureNotice mature>
        <LemmyText text="Private content" />
      </LemmyMatureNotice>
      <LemmyImage explicit path="/api/media/lemmy?ref=private" style={{}} />
      <LemmyImage
        explicit={false}
        path="https://tracker.org/image"
        style={{}}
      />
      <LemmyImage
        explicit={false}
        path="/api/media/lemmy?ref=public"
        style={{}}
      />
    </>
  );
  expect(html).toContain("Show content");
  expect(html).toContain("https://asm.test/api/media/lemmy?ref=public");
  expect(html).not.toMatch(/private|tracker.org/iu);
});
