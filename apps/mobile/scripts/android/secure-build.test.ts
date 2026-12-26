import { expect, test } from "bun:test";

import appConfig from "../../app.config";

const props = (minSdkVersion: number) => [
  "expo-build-properties",
  { android: { minSdkVersion, enableShrinkResourcesInReleaseBuilds: true } },
];

test("only the opt-in Android build requires API 26 for Wire", () => {
  const previous = process.env.ASM_ANDROID_SECURE_DELIVERY;
  const config = { plugins: [props(24), "other"] };
  try {
    delete process.env.ASM_ANDROID_SECURE_DELIVERY;
    expect(appConfig({ config }).plugins).toEqual([props(24), "other"]);
    process.env.ASM_ANDROID_SECURE_DELIVERY = "1";
    expect(appConfig({ config }).plugins).toEqual([props(26), "other"]);
    expect(appConfig({ config: { plugins: [props(29)] } }).plugins).toEqual([
      props(29),
    ]);
    process.env.ASM_ANDROID_SECURE_DELIVERY = "pilot";
    expect(appConfig({ config }).plugins).toEqual([props(26), "other"]);
    process.env.ASM_ANDROID_SECURE_DELIVERY = "true";
    expect(appConfig({ config }).plugins).toEqual([props(24), "other"]);
    expect(config.plugins).toEqual([props(24), "other"]);
  } finally {
    if (previous === undefined) {
      delete process.env.ASM_ANDROID_SECURE_DELIVERY;
    } else {
      process.env.ASM_ANDROID_SECURE_DELIVERY = previous;
    }
  }
});
