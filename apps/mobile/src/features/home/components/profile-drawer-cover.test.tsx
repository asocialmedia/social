import { expect, mock, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { ORANGE_GRADIENT } from "@/components/surface/recipes";

mock.module("react-native", () => ({ StyleSheet: { absoluteFill: {} } }));
mock.module("expo-linear-gradient", () => ({
  LinearGradient: ({ colors }: { colors: readonly string[] }) =>
    colors.join(","),
}));
mock.module("expo-image", () => ({
  Image: ({ source }: { source: { uri: string } }) => source.uri,
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://example.com",
}));

const { ProfileDrawerCover } = await import("./profile-drawer-cover");

test("the drawer loads the user's banner through the app image proxy", () => {
  expect(
    renderToStaticMarkup(
      <ProfileDrawerCover bannerUrl="https://storage.example/banners/sam/cover.jpg" />
    )
  ).toBe("https://example.com/api/users/banner/sam/image?v=cover.jpg");
});

test("missing or invalid drawer banners use the brand orange gradient", () => {
  for (const bannerUrl of [null, " ", "file:///missing.jpg"]) {
    expect(
      renderToStaticMarkup(<ProfileDrawerCover bannerUrl={bannerUrl} />)
    ).toBe(ORANGE_GRADIENT.join(","));
  }
});
