// These slugs also identify the packaged artwork on the delivery server.
const artwork = [
  "01-wave",
  "02-love",
  "03-laugh",
  "04-nice",
  "05-please",
  "06-sob",
  "07-mad",
  "08-yikes",
  "09-hmm",
  "10-side-eye",
  "11-oops",
  "12-peek",
  "13-party",
  "14-fire",
  "15-win",
  "16-stars",
  "17-sleep",
  "18-coffee",
  "19-snack",
  "20-music",
  "21-hug",
  "22-kiss",
  "23-rain",
  "24-typing",
];

export const ZEPH_STICKERS = artwork.map((slug) => ({
  id: `zeph:${slug}`,
  name: `Zeph ${slug.slice(3).replaceAll("-", " ")}`,
  path: `/zeph-stickers/${slug}.webp`,
}));

export type ZephSticker = (typeof ZEPH_STICKERS)[number];

export function zephSticker(id: string) {
  return ZEPH_STICKERS.find((item) => item.id === id);
}
