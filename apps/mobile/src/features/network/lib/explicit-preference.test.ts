import { expect, test } from "bun:test";

import { explicitPreferenceAction } from "./explicit-preference";

test("iOS can hide explicit content but cannot enable it even after confirmation", () => {
  expect(explicitPreferenceAction("ios", true, false)).toBe("hide");
  expect(explicitPreferenceAction("ios", false, true)).toBe("ignore");
  expect(explicitPreferenceAction("ios", false, true, true)).toBe("ignore");
});
test("Android enabling requires a second affirmative action", () => {
  expect(explicitPreferenceAction("android", false, true)).toBe("confirm");
  expect(explicitPreferenceAction("android", false, true, true)).toBe("show");
  expect(explicitPreferenceAction("android", true, false)).toBe("hide");
});
