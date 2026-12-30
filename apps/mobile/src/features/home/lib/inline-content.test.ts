import { expect, test } from "bun:test";

import { externalInlineSegments } from "@/features/network/lib/source-text";

import { segmentBioContent } from "../components/profile-utils";
import { inlineContentRows } from "./inline-content";

const url = "https://example.org/";
const first = { type: "tag", tag: "news" } as const;
const second = { type: "tag", tag: "world" } as const;

test("ASM, Bluesky and Mastodon all use layout gaps between links and tags", () => {
  const asm = segmentBioContent(`${url}   #news #world`);
  const bluesky = externalInlineSegments(
    [
      { text: "example.org", href: url },
      { text: "#news", href: "https://bsky.app/hashtag/news" },
      { text: "  " },
      { text: "\t#world" },
    ],
    "bluesky"
  );
  const mastodon = externalInlineSegments(
    [
      {
        text: "example.org#news #world",
        links: [{ start: 0, end: 11, href: url }],
      },
    ],
    "mastodon"
  );
  for (const segments of [asm, bluesky, mastodon]) {
    expect(inlineContentRows(segments)).toEqual([
      [expect.objectContaining({ type: "url", url }), first, second],
    ]);
  }
});

test("a newline separates pill rows without leaving a whitespace item behind", () => {
  const segments = segmentBioContent(
    "Read  the news\n#news\r\n #world  @alice"
  );
  expect(inlineContentRows(segments)).toEqual([
    [{ type: "text", text: "Read  the news" }],
    [first],
    [second, { type: "mention", username: "alice" }],
  ]);
});

test("source text fragments stay together and retain the original actor and link", () => {
  const segments = externalInlineSegments(
    [
      { text: "Hello " },
      { text: "there " },
      { text: "@amy.test", href: "https://bsky.app/profile/did:plc:amy" },
      { text: " " },
      { text: "read more", href: url },
    ],
    "bluesky"
  );
  expect(inlineContentRows(segments)).toEqual([
    [
      { type: "text", text: "Hello there" },
      { type: "mention", username: "amy.test", actor: "did:plc:amy" },
      { type: "url", label: "read more", url },
    ],
  ]);
  expect(segments[0]).toEqual({ type: "text", text: "Hello " });
});

test("prose between pills keeps its own line height, indentation and blank lines", () => {
  const segments = segmentBioContent(
    "#news   today\n  Line one\n\nLine two\nMore   #world"
  );
  expect(inlineContentRows(segments)).toEqual([
    [first, { type: "text", text: "today" }],
    [{ type: "text", text: "  Line one\n\nLine two" }],
    [{ type: "text", text: "More" }, second],
  ]);
});
