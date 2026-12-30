import { expect, test } from "bun:test";

import { parseApiJson } from "./parse-api-json";

test("bookmark timestamps revive without changing nested Bluesky records", () => {
  const createdAt = "2026-10-18T10:00:00.000Z";
  const external = {
    author: { createdAt },
    createdAt,
    indexedAt: createdAt,
    source: "bluesky",
  };
  expect(
    parseApiJson(
      JSON.stringify({ checkedAt: null, posts: [{ createdAt, external }] })
    )
  ).toEqual({
    checkedAt: null,
    posts: [{ createdAt: new Date(createdAt), external }],
  });
});

test("does not corrupt arbitrary At fields or already parsed Dates", () => {
  expect(parseApiJson('{"captionAt":"hello","deletedAt":null}')).toEqual({
    captionAt: "hello",
    deletedAt: null,
  });
});

test("cached Mastodon revisions and dates retain their wire types beside native rows", () => {
  const createdAt = "2026-12-30T05:00:00Z";
  const external = {
    source: "mastodon",
    createdAt,
    author: { createdAt },
    quote: { createdAt },
  };
  expect(
    parseApiJson(JSON.stringify([{ createdAt, external }, external]))
  ).toEqual([{ createdAt: new Date(createdAt), external }, external]);
});
