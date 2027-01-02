import { expect, mock, test } from "bun:test";

import type { PropsWithChildren } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function Surface({
  children,
  accessibilityLabel,
  accessibilityState,
  className,
}: PropsWithChildren<{
  accessibilityLabel?: string;
  accessibilityState?: { busy: boolean };
  className?: string;
}>) {
  return (
    <div
      className={className}
      aria-label={accessibilityLabel}
      aria-busy={accessibilityState?.busy}
    >
      {children}
    </div>
  );
}
mock.module("react-native", () => ({ View: Surface }));
mock.module("react-native-reanimated", () => ({
  default: { View: Surface },
  useAnimatedStyle: (read: () => { opacity: number }) => read(),
}));
mock.module("@/components/feedback/use-skeleton-pulse", () => ({
  useSkeletonPulse: () => ({ get: () => 0.6 }),
}));
mock.module("@/theme", () => ({
  useAppTheme: () => ({ theme: { dividerLine: "#aaa" } }),
}));

const {
  CommunityCountSkeleton,
  CommunityDirectorySkeleton,
  JoinRequestsSkeleton,
} = await import("./community-directory-skeleton");

test("the community directory reserves banners and avatars with a single busy region", () => {
  const initial = renderToStaticMarkup(<CommunityDirectorySkeleton />);
  expect(initial.match(/aria-busy="true"/g)).toHaveLength(1);
  expect(initial.match(/h-28/g)).toHaveLength(2);
  expect(initial.match(/size-14/g)).toHaveLength(2);
  const more = renderToStaticMarkup(<CommunityDirectorySkeleton count={1} />);
  expect(more.match(/h-28/g)).toHaveLength(1);
});

test("community skeletons have accessible progress labels with no visible loading text", () => {
  for (const placeholder of [
    <CommunityDirectorySkeleton key="directory" />,
    <CommunityCountSkeleton key="count" />,
    <JoinRequestsSkeleton key="requests" />,
    <JoinRequestsSkeleton key="more" count={1} />,
  ]) {
    const html = renderToStaticMarkup(placeholder);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("aria-label=");
    let text = "";
    new HTMLRewriter()
      .onDocument({
        text(chunk) {
          text += chunk.text;
        },
      })
      .transform(html);
    expect(text).toBe("");
  }
});
