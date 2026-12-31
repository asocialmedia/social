import { describe, expect, test } from "bun:test";

import {
  BADGE_ICON_SIZE,
  BADGE_SIZE,
  BADGE_TOP_COLOR,
  CONTENT_REVEAL_RATIO,
  DEFAULT_FILL,
  DEFAULT_ROUNDNESS,
  DESCRIPTION_COLOR,
  GOOEY_DURATION_MS,
  GOOEY_EASE,
  GOOEY_JOIN,
  OUTER_SHADOW,
  STATE_TONES,
  TITLE_COLOR,
  TOAST_HEIGHT,
  TOAST_WIDTH,
  toneAlpha,
  TRACK_TINT_RATIO,
} from "./theme";
import { TOAST_POSITIONS } from "./types";
import type { ToastState } from "./types";

const STATES: ToastState[] = [
  "success",
  "loading",
  "error",
  "warning",
  "info",
  "action",
];

// Local mirror of `toneAlpha`'s channel split, written out independently so the
// test would notice if the two ever disagreed about which byte is which. It
// divides rather than bit-shifts precisely because the shifting version is what
// it is checking against, so spelling it differently is the point.
function toneChannels(tone: string): {
  blue: number;
  green: number;
  red: number;
} {
  const value = Number.parseInt(tone.slice(1), 16);
  return {
    blue: value % 256,
    green: Math.floor(value / 256) % 256,
    red: Math.floor(value / 65_536) % 256,
  };
}

describe("STATE_TONES", () => {
  test("covers every state the type declares, and nothing more", () => {
    expect(Object.keys(STATE_TONES).toSorted()).toEqual(STATES.toSorted());
  });

  test("every tone is a six-digit hex colour", () => {
    // `toneAlpha` slices off the leading `#` and parses the rest as hex, so a
    // short form or an `rgb()` here would silently produce nonsense channels.
    for (const state of STATES) {
      expect(STATE_TONES[state]).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  test("no two states share a tone, so a tone always names its state", () => {
    expect(new Set(Object.values(STATE_TONES)).size).toBe(STATES.length);
  });

  test("the tones are legible against the white fill", () => {
    // The surface is opaque white, so a tone close to it would vanish.
    for (const state of STATES) {
      const { red, green, blue } = toneChannels(STATE_TONES[state]);
      expect(0.299 * red + 0.587 * green + 0.114 * blue).toBeLessThan(200);
    }
  });
});

describe("toneAlpha", () => {
  test("splits the hex into red, green and blue channels", () => {
    expect(toneAlpha("#ff0000", 0.5)).toBe("rgba(255, 0, 0, 0.5)");
    expect(toneAlpha("#00ff00", 1)).toBe("rgba(0, 255, 0, 1)");
    expect(toneAlpha("#0000ff", 0)).toBe("rgba(0, 0, 255, 0)");
  });

  test("places the channels in r, g, b order", () => {
    expect(toneAlpha("#3ac530", 0.5)).toBe("rgba(58, 197, 48, 0.5)");
    expect(toneAlpha("#2b7fff", 0.25)).toBe("rgba(43, 127, 255, 0.25)");
    expect(toneAlpha("#f0b100", 0.18)).toBe("rgba(240, 177, 0, 0.18)");
  });

  test("the alpha is passed through verbatim, ratio and all", () => {
    for (const ratio of [0, 0.15, 0.18, 0.5, 0.72, 1]) {
      expect(toneAlpha("#3ac530", ratio)).toBe(`rgba(58, 197, 48, ${ratio})`);
    }
  });

  test("accepts uppercase hex as well as lowercase", () => {
    expect(toneAlpha("#FF0000", 0.5)).toBe("rgba(255, 0, 0, 0.5)");
  });

  test("works for every declared state tone", () => {
    for (const state of STATES) {
      expect(toneAlpha(STATE_TONES[state], TRACK_TINT_RATIO)).toMatch(
        /^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, 0\.18\)$/
      );
    }
  });

  test("reads back exactly what the independent channel split writes", () => {
    for (const state of STATES) {
      const tone = STATE_TONES[state];
      const { red, green, blue } = toneChannels(tone);
      expect(toneAlpha(tone, 0.42)).toBe(
        `rgba(${red}, ${green}, ${blue}, 0.42)`
      );
    }
  });

  test("the tint ratios stay inside the alpha range", () => {
    expect(TRACK_TINT_RATIO).toBeGreaterThan(0);
    expect(TRACK_TINT_RATIO).toBeLessThan(1);
  });
});
describe("geometry constants", () => {
  test("match the upstream :root values", () => {
    expect(TOAST_WIDTH).toBe(350);
    expect(TOAST_HEIGHT).toBe(44);
    expect(DEFAULT_ROUNDNESS).toBe(18);
    expect(GOOEY_JOIN).toBe(10);
  });

  test("the pill is wide enough for a short title and flatter than it is round", () => {
    expect(TOAST_WIDTH).toBeGreaterThan(TOAST_HEIGHT);
    // The header width clamps to `TOAST_HEIGHT` at minimum, so a height at or
    // below the roundness would render a circle rather than a pill.
    expect(TOAST_HEIGHT).toBeGreaterThan(DEFAULT_ROUNDNESS * 2);
  });

  test("the gooey overlap is a fraction of the pill, not the whole thing", () => {
    expect(GOOEY_JOIN).toBeGreaterThan(0);
    expect(GOOEY_JOIN).toBeLessThan(TOAST_HEIGHT);
  });
});

describe("animation constants", () => {
  test("the native morph fits the web shell's animation window", () => {
    expect(GOOEY_DURATION_MS).toBe(240);
    expect(CONTENT_REVEAL_RATIO).toBeGreaterThan(0);
    expect(CONTENT_REVEAL_RATIO).toBeLessThan(1);
  });

  test("the easing is the four upstream cubic-bezier control values", () => {
    expect(GOOEY_EASE).toEqual([0.22, 1, 0.36, 1]);
    expect(GOOEY_EASE).toHaveLength(4);
    for (const value of GOOEY_EASE) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });
});

describe("badge constants", () => {
  test("the icon sits inside the badge", () => {
    expect(BADGE_ICON_SIZE).toBeGreaterThan(0);
    expect(BADGE_ICON_SIZE).toBeLessThan(BADGE_SIZE);
  });

  test("the reference uses a solid orange disc", () => {
    expect(BADGE_TOP_COLOR).toBe("#ff9500");
    expect(BADGE_SIZE).toBe(22.4);
  });
});

describe("shadow and text colours", () => {
  test("both shadow layers follow the outline", () => {
    expect(OUTER_SHADOW.match(/drop-shadow/g)).toHaveLength(2);
    expect(OUTER_SHADOW).not.toContain("inset");
  });

  test("the title is opaque and the description is translucent", () => {
    expect(TITLE_COLOR).toMatch(/^#[0-9a-f]{6}$/);
    expect(DESCRIPTION_COLOR).toMatch(
      /^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, [\d.]+\)$/
    );
    const alpha = Number(
      DESCRIPTION_COLOR.match(/,\s*(?<alpha>[\d.]+)\)$/)?.groups?.alpha
    );
    expect(alpha).toBeGreaterThan(0);
    expect(alpha).toBeLessThan(1);
  });

  test("the default fill is the opaque white the upstream stylesheet declares", () => {
    expect(DEFAULT_FILL).toBe("#FFFFFF");
  });
});

describe("tones render for every position and state pair", () => {
  test("no combination falls through to a missing tone", () => {
    for (const _position of TOAST_POSITIONS) {
      for (const state of STATES) {
        expect(toneAlpha(STATE_TONES[state], TRACK_TINT_RATIO)).toContain(
          "rgba("
        );
      }
    }
  });
});
