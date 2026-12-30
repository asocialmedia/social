import { expect, mock, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

mock.module("react-native", () => ({ StyleSheet: { absoluteFill: {} } }));
mock.module("react-native-svg", () => ({ SvgXml: () => "Default cover" }));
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

test("missing or invalid banners use the default cover", () => {
  for (const bannerUrl of [null, " ", "file:///missing.jpg"]) {
    expect(
      renderToStaticMarkup(<ProfileDrawerCover bannerUrl={bannerUrl} />)
    ).toBe("Default cover");
  }
});
