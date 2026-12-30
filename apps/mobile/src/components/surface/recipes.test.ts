import { expect, test } from "bun:test";

import { btnGray, insetIconButton } from "./recipes";

test("neutral buttons keep a raised lip and a subtle outer edge in both themes", () => {
  for (const dark of [false, true]) {
    const { resting, pressed } = btnGray(dark);
    expect(resting.shadows).toContain("inset 0 0 0 1px");
    expect(resting.shadows).toContain(
      dark
        ? "0 0 0 1px rgba(255, 255, 255, 0.12)"
        : "0 0 0 1px rgba(0, 0, 0, 0.12)"
    );
    expect(resting.shadows).not.toContain("0 0 0 1px rgba(0, 0, 0, 0.7)");
    expect(pressed.colors).not.toEqual(resting.colors);
  }
});

test("inset icon buttons show the banner through a recessed edge in both themes", () => {
  for (const dark of [false, true]) {
    const inset = insetIconButton(dark);
    expect(inset.background).toMatch(/^rgba\(.+, 0\.\d+\)$/);
    expect(inset.shadows).toContain("inset 0 2px");
    expect(inset.shadows).toContain("0 1px 0 rgba(255, 255, 255");
  }
});
