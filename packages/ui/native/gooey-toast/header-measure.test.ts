import { describe, expect, test } from "bun:test";

import { toastFrame, toastOutline } from "./layout";
import { CONTENT_REVEAL_RATIO } from "./theme";

describe("the measured title and description share one outline", () => {
  test("Posted has a curved inner join and a straight right edge", () => {
    const path = toastOutline(280, 108, "right", toastFrame(1, 51, 48), 1, 12);
    expect(path).toContain("M12 0 H268 Q280 0 280 12");
    expect(path).toContain("V73 Q172 61 160 61");
    expect(path).toContain("H12 Q0 61 0 49");
    expect(path).toContain("Q280 99 268 99");
    expect(path.match(/M/g)).toHaveLength(1);
    expect(path.match(/Z/g)).toHaveLength(1);
  });

  test("a collapsed pill occupies only the measured title width", () => {
    const frame = toastFrame(0, 51, 48);
    expect(toastOutline(280, 108, "right", frame, 0, 12)).toStartWith(
      "M184 0 H268"
    );
    expect(toastOutline(280, 108, "center", frame, 0, 12)).toStartWith(
      "M98 0 H182"
    );
    expect(toastOutline(280, 108, "left", frame, 0, 12)).toStartWith(
      "M12 0 H96"
    );
  });

  test("the body reaches full width before the description fades in", () => {
    const progress = CONTENT_REVEAL_RATIO;
    const frame = toastFrame(progress, 51, 48);
    for (const align of ["left", "center", "right"] as const) {
      expect(toastOutline(280, 108, align, frame, progress, 12)).toStartWith(
        "M12 0 H268"
      );
    }
  });

  test("a title wider than the viewport uses the full width without a notch", () => {
    const frame = toastFrame(1, 90, 48);
    expect(toastOutline(230, 490, "center", frame, 1, 12)).toBe(
      toastOutline(230, 230, "right", frame, 1, 12)
    );
  });

  test("short ledges split the available width between both turns", () => {
    expect(
      toastOutline(280, 270, "right", toastFrame(1, 51, 48), 1, 12)
    ).toContain("V66 Q10 61 5 61 H5 Q0 61 0 56");
  });

  test("the whole animation stays inside the measured bounds", () => {
    for (const align of ["left", "center", "right"] as const) {
      for (const header of [0, 48, 108, 274, 280, 310]) {
        for (const progress of [0, 0.1, 0.5, 0.95, 1]) {
          const frame = toastFrame(progress, 73, 48);
          const path = toastOutline(280, header, align, frame, progress, 12);
          expect(path).not.toMatch(/NaN|Infinity|-/);
          expect(path).toEndWith("Z");
          for (const point of path.matchAll(/Q[\d.]+ [\d.]+ [\d.]+ [\d.]+/g)) {
            const [cx, cy, x, y] = point[0].slice(1).split(" ").map(Number);
            expect(Math.max(cx, x)).toBeLessThanOrEqual(280);
            expect(Math.max(cy, y)).toBeLessThanOrEqual(frame.height);
          }
        }
      }
    }
  });
});
