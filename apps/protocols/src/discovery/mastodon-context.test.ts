import { expect, test } from "bun:test";

import { mastodonResourceSchema } from "@asm/protocols/discovery";

import { mastodonFixture as status } from "./mastodon-fixture";
import { createMastodonResource } from "./mastodon-resource";
import {
  normalizeMastodonStatus,
  mastodonAttachmentSources,
} from "./mastodon-status";

const original = {
  ...status,
  content: "<p>Origin text</p>",
  uri: status.uri.replace(".social", ".online"),
  url: status.url.replace(".social", ".online"),
  account: {
    ...status.account,
    uri: status.account.uri.replace(".social", ".online"),
    url: status.account.url.replace(".social", ".online"),
  },
};
const copy = {
  ...original,
  id: "9988",
  content: "<p>Stale copy</p>",
  account: { ...original.account, acct: "team@mastodon.online" },
};
function fixture(respond: (url: URL) => Response) {
  const resource = createMastodonResource(
    {
      eval: (script, keys) =>
        Promise.resolve(
          script.includes("local snapshots")
            ? Array.from({ length: keys / 5 }).fill(1)
            : Number(!script.startsWith("return redis.call"))
        ),
    },
    (url) => Promise.resolve(respond(new URL(url)))
  );
  return async (params: Record<string, string>) =>
    mastodonResourceSchema.parse(
      await resource(
        new Request(
          `https://coordinator.test/v1/mastodon?${new URLSearchParams(params)}`
        )
      )
    );
}
test("a warned body, tags and media stay out of snapshots, detail and thread until a separate reveal", async () => {
  const row = {
    ...status,
    spoiler_text: "Episode spoilers",
    sensitive: true,
    media_attachments: [
      {
        type: "image",
        description: null,
        id: "111222333",
        url: "https://files.mastodon.social/media_attachments/files/111/222/333/original/abc.jpeg",
        meta: { original: { width: 800, height: 600 } },
      },
    ],
  };
  const read = fixture(() => Response.json(row));
  expect(normalizeMastodonStatus(row, Date.now())).toBeNull();
  expect(mastodonAttachmentSources(row)).toEqual([]);
  const detail = await read({ kind: "status", uri: row.uri });
  expect(detail.post).toMatchObject({
    text: "Episode spoilers",
    warning: { sensitive: true, hasText: true },
    media: [],
    tags: [],
  });
  expect(JSON.stringify(detail)).not.toContain("Building");
  const reveal = await read({ kind: "reveal", uri: row.uri });
  expect(reveal.revealedText).toBe("Building & debugging\n#software");
});
test("quote references need receiving-server approval and never embed stale originals", () => {
  for (const [state, quoted_status, ok] of [
    ["accepted", copy, true],
    ["pending", copy, false],
    ["revoked", copy, false],
    ["accepted", status, false],
    ["accepted", { ...copy, visibility: "private" }, false],
    [
      "accepted",
      { ...copy, account: { ...copy.account, locked: true } },
      false,
    ],
  ] as const) {
    const row = normalizeMastodonStatus(
      {
        ...status,
        content: '<p>Comment</p><p class="quote-inline">Private fallback</p>',
        quote: { state, quoted_status },
      },
      Date.now()
    );
    expect(row?.text).toBe("Comment");
    expect(row?.quotedUri).toBe(ok ? original.uri : undefined);
    expect(Boolean(row?.unavailableQuote)).toBe(!ok);
    expect(JSON.stringify(row)).not.toContain("Stale copy");
  }
});
test.each(["valid", "deleted", "private", "timeout"])(
  "boost resolves a unique authoritative original on profiles only (%s)",
  async (mode) => {
    const wrapper = { ...status, reblog: copy };
    const urls: URL[] = [];
    const read = fixture((url) => {
      urls.push(url);
      if (url.hostname === "mastodon.online") {
        if (mode === "deleted") {
          return new Response(null, { status: 410 });
        }
        if (mode === "timeout") {
          return new Response(null, { status: 503 });
        }
        return Response.json(
          mode === "private" ? { ...original, visibility: "private" } : original
        );
      }
      return Response.json(
        url.pathname.endsWith("/statuses") ? [wrapper, wrapper] : status.account
      );
    });
    const query = { kind: "feed", actor: status.account.uri, tab: "posts" };
    const following = await read(query);
    expect(following.items).toEqual([]);
    const feed = await read({ ...query, boosts: "1" });
    expect(
      urls
        .filter((url) => url.hostname === "mastodon.online")
        .map((url) => url.pathname)
    ).toEqual(["/api/v1/statuses/123"]);
    expect(
      urls
        .filter((url) => url.pathname.endsWith("/statuses"))
        .map((url) => url.searchParams.get("exclude_reblogs"))
    ).toEqual(["true", "false"]);
    expect(feed.items).toHaveLength(mode === "valid" ? 1 : 0);
    if (mode === "valid") {
      expect(feed.items[0]).toMatchObject({
        id: original.uri,
        text: "Origin text",
        boostedBy: { id: status.account.uri, handle: "team@mastodon.social" },
      });
    }
  }
);
