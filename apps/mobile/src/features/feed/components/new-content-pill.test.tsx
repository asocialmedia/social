import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let pressed = false;
function Container({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}
const platform = { OS: "android", Version: 36 };
mock.module("react-native", () => ({
  Platform: platform,
  Pressable: ({
    children,
    accessibilityLabel,
  }: {
    children: (state: { pressed: boolean }) => ReactNode;
    accessibilityLabel: string;
  }) => (
    <button type="button" aria-label={accessibilityLabel}>
      {children({ pressed })}
    </button>
  ),
  StyleSheet: { create: (styles: unknown) => styles },
  Text: Container,
  View: Container,
}));
mock.module("@/components/surface/gradient-3d", () => ({
  Gradient3D: ({
    children,
    colors,
  }: {
    children: ReactNode;
    colors: string[];
  }) => <div data-fill={colors.join(",")}>{children}</div>,
}));
mock.module("lucide-react-native", () => ({
  ArrowUp: () => <span>↑</span>,
  UserRound: () => <span>Author</span>,
}));
mock.module("./feed-viewport", () => ({ FeedGlass: null }));
mock.module("expo-blur", () => ({
  BlurView: ({
    blurMethod,
    blurTarget,
  }: {
    blurMethod: string;
    blurTarget?: unknown;
  }) => <span data-blur={blurMethod} data-target={blurTarget === target} />,
}));
mock.module("expo-image", () => ({
  Image: ({ recyclingKey }: { recyclingKey: string }) => (
    <span data-avatar={recyclingKey} />
  ),
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://example.test",
}));
mock.module("@/lib/cache/image-cache", () => ({
  imageCachePolicy: () => "disk",
}));
mock.module("../../home/components/profile-utils", () => ({
  bskyAvatarForSize: (url: string) => url,
  resolveAvatarWithFallback: (_url: unknown, _base: string, id: string) => id,
}));

const target = { current: null };
const { NewContentPill } = await import("./new-content-pill");

test("pending photos have local initials and anonymous authors have an icon", () => {
  const authors = [
    { id: "a", username: "@alice" },
    { id: "b", username: "林" },
    { id: "c", username: null },
  ];
  const html = renderToStaticMarkup(
    <NewContentPill authors={authors} count={18} onPress={mock()} />
  );
  expect(html).toContain(">A<");
  expect(html).toContain(">林<");
  expect(html).toContain(">Author<");
  expect(html).toContain('aria-label="Show 18 new posts"');
  expect(html).toContain("↑");
});

test("the new posts button keeps a single live Android blur behind the translucent rail while pressed", () => {
  const authors = ["first", "second", "third", "fourth"].map((id) => ({ id }));
  for (const isPressed of [false, true]) {
    pressed = isPressed;
    const html = renderToStaticMarkup(
      <NewContentPill
        authors={authors}
        blurTarget={target}
        count={22}
        onPress={mock()}
      />
    );
    expect(html.match(/data-blur="dimezisBlurViewSdk31Plus"/g)).toHaveLength(1);
    expect(html).toContain('data-target="true"');
    expect(html).toContain(
      isPressed ? "rgba(40, 44, 54, 0.6)" : "rgba(18, 20, 24, 0.45)"
    );
    expect(html).toContain('aria-label="Show 22 new posts"');
    expect(html.match(/data-avatar="[^"]+"/g)).toEqual([
      'data-avatar="first"',
      'data-avatar="second"',
      'data-avatar="third"',
    ]);
  }
});

const renderWithoutAuthors = (count: number) =>
  renderToStaticMarkup(
    <NewContentPill authors={[]} count={count} onPress={mock()} />
  );

test("the button handles missing authors and disappears when caught up", () => {
  expect(renderWithoutAuthors(1)).not.toContain("data-blur");
  expect(renderWithoutAuthors(1)).toContain("Show 1 new post");
  expect(renderWithoutAuthors(1)).not.toContain("data-avatar");
  expect(renderWithoutAuthors(0)).toBe("");
});

test("the native viewport provides the only backdrop, then releases it at zero", () => {
  mock.module("./feed-viewport", () => ({
    FeedGlass: () => <span data-sample="viewport" />,
  }));
  try {
    const render = (count: number) =>
      renderToStaticMarkup(
        <NewContentPill
          authors={[]}
          count={count}
          blurTarget={target}
          onPress={mock()}
        />
      );
    expect(render(5).match(/data-sample="viewport"/g)).toHaveLength(1);
    expect(render(5)).not.toContain("data-blur");
    expect(render(0)).toBe("");
  } finally {
    mock.module("./feed-viewport", () => ({ FeedGlass: null }));
  }
});
