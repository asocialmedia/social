import type { ExternalPost } from "@asm/protocols/contracts";
import type { MastodonInstance } from "@asm/protocols/discovery";
import {
  isFeedPromotion,
  mastodonPostSchema,
  mastodonLocalId,
} from "@asm/protocols/discovery";
import { z } from "zod";

const timestamp = z.iso.datetime({ offset: true });
const status = z.object({
  id: mastodonLocalId,
  account: z.object({
    id: mastodonLocalId,
    moved: z.null().optional(),
    username: z.string().regex(/^[A-Za-z0-9_]{1,64}$/),
    acct: z.string(),
    uri: z.string(),
    url: z.string(),
    display_name: z.string().max(120),
    discoverable: z.literal(true),
    indexable: z.literal(true),
    bot: z.literal(false),
    group: z.literal(false),
    locked: z.literal(false),
    suspended: z.literal(false).optional(),
    limited: z.literal(false).optional(),
  }),
  visibility: z.literal("public"),
  sensitive: z.literal(false),
  spoiler_text: z.literal(""),
  in_reply_to_id: z.null(),
  in_reply_to_account_id: z.null(),
  media_attachments: z.array(z.never()).max(0),
  reblog: z.null(),
  quote: z.null(),
  poll: z.null(),
  content: z.string().min(1).max(12_000),
  created_at: timestamp,
  edited_at: timestamp.nullable(),
  language: z.string().max(16).nullable(),
  tags: z.array(z.object({ name: z.string().max(80) })).max(8),
  uri: z.string(),
  url: z.string(),
  replies_count: z.number(),
  reblogs_count: z.number(),
  favourites_count: z.number(),
  quotes_count: z.number(),
});

const entities: Record<string, string> = {
  amp: "&",
  quot: '"',
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
};
function plainText(html: string) {
  let text = "";
  let unsupported = false;
  new HTMLRewriter()
    .on("*", {
      element(element) {
        if (
          ![
            "p",
            "br",
            "a",
            "span",
            "strong",
            "em",
            "b",
            "i",
            "code",
            "pre",
            "del",
            "blockquote",
          ].includes(element.tagName)
        ) {
          unsupported = true;
        }
        if (["br", "p", "blockquote", "pre"].includes(element.tagName)) {
          text += "\n";
        }
      },
    })
    .onDocument({
      text(chunk) {
        text += chunk.text;
      },
    })
    .transform(html);
  if (unsupported) {
    return "";
  }
  return text
    .replaceAll(
      /&(?<entity>#x[\da-f]{1,6}|#\d{1,7}|amp|quot|apos|gt|lt|nbsp);/giu,
      (raw: string, code: string) => {
        if (!code.startsWith("#")) {
          return entities[code] ?? raw;
        }
        const point = Number(code.slice(1).replace(/^x/i, "0x"));
        return point > 0 && point <= 0x10_ff_ff
          ? String.fromCodePoint(point)
          : "";
      }
    )
    .trim();
}

// Only accept an original public status from its own server. No remote lookups
// or account media. The feed renders plain text and a validated permalink.
export function normalizeMastodonStatus(
  input: unknown,
  observedAt: number,
  instance: MastodonInstance = "mastodon.social"
): ExternalPost | null {
  const parsed = status.safeParse(input);
  if (!parsed.success) {
    return null;
  }
  const row = parsed.data;
  const { account } = row;
  const revision = row.edited_at ?? row.created_at;
  if (
    account.username !== account.acct ||
    account.uri !== `https://${instance}/users/${account.username}` ||
    row.uri !== `${account.uri}/statuses/${row.id}` ||
    Date.parse(revision) < Date.parse(row.created_at) ||
    Date.parse(revision) > observedAt + 5000
  ) {
    return null;
  }
  const text = plainText(row.content);
  const post = mastodonPostSchema.safeParse({
    source: "mastodon",
    id: row.uri,
    reading: { instance, accountId: account.id, statusId: row.id },
    visibility: "public",
    capabilities: {
      upstreamWrite: false,
      localDiscussion: true,
      localBookmark: true,
    },
    url: row.url,
    revision,
    author: {
      source: "mastodon",
      id: account.uri,
      url: account.url,
      handle: `${account.username}@${instance}`,
      displayName: account.display_name.trim() || account.username,
      upstreamCounts: {},
      labels: [],
    },
    text,
    segments: [{ text }],
    createdAt: row.created_at,
    indexedAt: new Date(observedAt).toISOString(),
    countersObservedAt: observedAt,
    languages: row.language ? [row.language] : [],
    tags: row.tags.map((tag) => tag.name),
    media: [],
    labels: [],
    upstreamCounts: {
      likes: row.favourites_count,
      reposts: row.reblogs_count,
      replies: row.replies_count,
      quotes: row.quotes_count,
    },
  });
  return post.success && !isFeedPromotion(post.data) ? post.data : null;
}
