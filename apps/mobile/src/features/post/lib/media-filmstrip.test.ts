import { describe, expect, test } from "bun:test";

import {
  filmstripOffset,
  scrubPage,
  THUMBNAIL_STEP,
  thumbnailUrl,
} from "./media-filmstrip";

const api = "https://example.org";

describe("media filmstrip", () => {
  test("the active tile is centered even at either end of the strip", () => {
    for (const index of [0, 1, 2, 6]) {
      const center = (index + 0.5) * THUMBNAIL_STEP;
      expect(filmstripOffset(index) + center).toBe(0);
    }
  });
  test("a partial swipe tracks the page and dragging back reverses it", () => {
    const page = scrubPage(1, -THUMBNAIL_STEP * 1.5, 5);
    expect(page).toBe(2.5);
    expect(filmstripOffset(page)).toBe(
      (filmstripOffset(2) + filmstripOffset(3)) / 2
    );
    expect(scrubPage(page, THUMBNAIL_STEP * 1.5, 5)).toBe(1);
  });
  test("scrubbing past an edge stops at the first or last attachment", () => {
    expect(scrubPage(1, 600, 4)).toBe(0);
    expect(scrubPage(1, -600, 4)).toBe(3);
  });
  test("use image thumbnails and video posters without opening media streams", () => {
    const remote = {
      id: "https://cdn.example.org/original",
      thumbnailKey: "https://cdn.example.org/thumb",
    };
    expect(thumbnailUrl(api, remote)).toBe(remote.thumbnailKey);
    expect(thumbnailUrl(api, { ...remote, type: "VIDEO" })).toBe(
      remote.thumbnailKey
    );
    expect(thumbnailUrl(api, { id: remote.id, type: "VIDEO" })).toBeNull();
    expect(thumbnailUrl(api, { id: "voice", type: "AUDIO" })).toBeNull();
    expect(thumbnailUrl(api, { id: "clip", type: "VIDEO" })).toBe(
      `${api}/api/media/clip?thumb=1`
    );
    expect(
      thumbnailUrl(api, {
        id: "/api/protocols/mastodon/attachment?id=4",
        type: "VIDEO",
      })
    ).toBe(`${api}/api/protocols/mastodon/attachment?id=4&poster=1`);
  });
});
