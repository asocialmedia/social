import { describe, expect, test } from "bun:test";

import {
  AVATAR_CENTER,
  COMMENT_INSET,
  COMMENT_AVATAR_SIZE,
  computeEddieRailGeometry,
  RAIL_LEFT,
  RAIL_STROKE,
  RAIL_X,
  REPLY_INDENT,
} from "./eddie-rail";

describe("computeEddieRailGeometry", () => {
  test("stops vertical run at curve start for last sibling", () => {
    const geometry = computeEddieRailGeometry(AVATAR_CENTER, true);
    expect(geometry.verticalHeight).toBe(18);
    expect(geometry.runHeight).toBe(18);
    // The curve's starting y-coordinate matches the end of the vertical line
    const curveStartY = geometry.curveTop + geometry.railStroke / 2;
    expect(curveStartY).toBe(geometry.runHeight);
  });

  test("runs through to bottom for non-last sibling", () => {
    const geometry = computeEddieRailGeometry(AVATAR_CENTER, false);
    // null signifies bottom: 0 in Yoga style
    expect(geometry.verticalHeight).toBeNull();
    expect(geometry.runHeight).toBe(18);
  });

  test("aligns rail horizontally with the stub channel", () => {
    const geometry = computeEddieRailGeometry(AVATAR_CENTER, true);
    expect(geometry.railLeft).toBe(RAIL_LEFT);
    expect(geometry.railStroke).toBe(RAIL_STROKE);
    expect(geometry.railLeft + geometry.railStroke / 2).toBe(RAIL_X);
  });

  test("connects the parent center to the reply edge at every indent", () => {
    for (const depth of [0, 1, 5]) {
      const origin = depth * REPLY_INDENT;
      const parentCenter = origin + COMMENT_INSET + COMMENT_AVATAR_SIZE / 2;
      const childEdge = origin + REPLY_INDENT + COMMENT_INSET;
      const geometry = computeEddieRailGeometry(AVATAR_CENTER, true);
      const axis = origin + geometry.railLeft + geometry.railStroke / 2;
      expect(axis).toBe(parentCenter);
      expect(axis + geometry.curveRadius).toBe(childEdge);
      expect(origin + geometry.tailLeft).toBeLessThan(childEdge);
      expect(origin + geometry.tailLeft + geometry.tailWidth).toBeGreaterThan(
        childEdge
      );
      expect(geometry.tailTop + geometry.railStroke / 2).toBe(AVATAR_CENTER);
    }
  });

  test("clamps runHeight to zero when avatar sits higher than curve radius", () => {
    const geometry = computeEddieRailGeometry(10, true);
    expect(geometry.runHeight).toBe(0);
    expect(geometry.verticalHeight).toBe(0);
  });
});
