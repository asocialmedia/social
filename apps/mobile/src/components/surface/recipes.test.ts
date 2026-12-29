import { expect, test } from "bun:test";

import { btnGray } from "./recipes";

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
