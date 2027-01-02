import { expect, test } from "bun:test";

import { normalizeKlipyGifs } from "./klipy";

test("use a small animated preview but attach the original GIF", () => {
  const gifs = normalizeKlipyGifs({
    data: {
      data: [
        {
          id: 1,
          file: {
            hd: { gif: { url: "full.gif" } },
            sm: { gif: { url: "small.gif" }, webp: { url: "small.webp" } },
          },
        },
        {
          id: 2,
          file: {
            md: { gif: { url: "medium.gif" } },
            xs: { gif: { url: "tiny.gif" } },
          },
        },
        { id: 3, file: { sm: { gif: { url: "small.gif" } } } },
        { id: 4, file: { sm: { webp: { url: "only.webp" } } } },
        {},
      ],
    },
  });
  expect(gifs.map(({ url, preview }) => [url, preview])).toEqual([
    ["full.gif", "small.webp"],
    ["medium.gif", "tiny.gif"],
    ["small.gif", "small.gif"],
  ]);
});
