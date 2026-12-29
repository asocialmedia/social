import type { ExternalPost } from "@asm/protocols/contracts";
import type { MastodonInstance } from "@asm/protocols/discovery";
import {
  isFeedPromotion,
  mastodonPostSchema,
  mastodonAuthorSchema,
  mastodonImageSource,
  mastodonImagePath,
  mastodonAttachmentSource,
  mastodonAttachmentAllowed,
  mastodonAttachmentPath,
  mastodonPostId,
  mastodonInstance,
  mastodonMediaHost,
  mastodonLocalId,
  mastodonLink,
} from "@asm/protocols/discovery";
import { z } from "zod";

const timestamp = z.iso.datetime({ offset: true });
const accountSchema = z.object({
  created_at: timestamp.optional(),
  avatar_static: z.string().optional(),
  header_static: z.string().optional(),
  id: mastodonLocalId,
  note: z.string().max(24_000).optional(),
  followers_count: z.number().optional(),
  following_count: z.number().optional(),
  statuses_count: z.number().optional(),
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
});
const attachment = z.object({
  type: z
    .enum(["image", "video", "gifv"])
    .transform((type) => (type === "gifv" ? "video" : type)),
  id: mastodonLocalId,
  url: mastodonAttachmentSource,
  preview_url: z.string().max(512).nullish(),
  description: z.string().max(2000).nullable(),
  remote_url: z.null().optional(),
  meta: z.object({
    ai_generated: z.literal(true).optional().catch(undefined),
    original: z.object({
      width: z.number(),
      height: z.number(),
      duration: z.number().positive().optional(),
      bitrate: z.number().nonnegative().optional(),
    }),
  }),
});
// Inspect only the receiving server's eligibility and identity. Never embed its
// copy of an original. The origin must still independently authorize display.
const reference = z.object({
  uri: mastodonPostId,
  account: accountSchema,
  visibility: z.literal("public"),
  local_only: z.literal(false).optional(),
  reblog: z.null(),
  sensitive: z.literal(false),
  spoiler_text: z.literal(""),
  url: z.string(),
});
export function acceptedReference(input: unknown, reader: MastodonInstance) {
  const row = reference.safeParse(input).data;
  if (!row) {
    return;
  }
  const origin = mastodonInstance.parse(new URL(row.uri).hostname);
  const id = mastodonLocalId.parse(row.uri.split("/").at(-1));
  const { account } = row;
  if (
    account.acct !==
      (origin === reader
        ? account.username
        : `${account.username}@${origin}`) ||
    row.uri !== `${account.uri}/statuses/${id}` ||
    account.url !== `https://${origin}/@${account.username}` ||
    row.url !== `${account.url}/${id}` ||
    (!account.uri.includes("/ap/users/") &&
      !account.uri.endsWith(`/users/${account.username}`))
  ) {
    return;
  }
  return { origin, id, uri: row.uri, actor: account.uri };
}
const status = z.object({
  ai_generated: z.literal(true).optional().catch(undefined),
  id: mastodonLocalId,
  account: accountSchema,
  visibility: z.literal("public"),
  local_only: z.literal(false).optional(),
  sensitive: z.boolean(),
  spoiler_text: z.string().max(500),
  in_reply_to_id: z.null(),
  in_reply_to_account_id: z.null(),
  media_attachments: z.array(attachment).max(4),
  reblog: z.null(),
  quote: z
    .object({
      state: z.string().min(1).max(64),
      quoted_status: z.unknown().optional(),
    })
    .nullish(),
  poll: z
    .object({
      expired: z.boolean(),
      multiple: z.boolean(),
      expires_at: timestamp.nullable(),
      options: z
        .array(
          z.object({
            title: z
              .string()
              .trim()
              .min(1)
              .max(100)
              .regex(/^[^\r\n]+$/u),
            votes_count: z.number().int().nonnegative().nullable(),
          })
        )
        .min(2)
        .max(8),
    })
    .nullable(),
  content: z.string().max(12_000),
  created_at: timestamp,
  edited_at: timestamp.nullable(),
  language: z.string().max(16).nullable(),
  tags: z.array(z.object({ name: z.string().max(80) })).max(8),
  uri: z.string(),
  url: z.string(),
  replies_count: z.number(),
  reblogs_count: z.number(),
  favourites_count: z.number(),
  quotes_count: z.number().default(0),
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
  return richText(html).text;
}
function richText(html: string) {
  const links: { start: number; end: number; href: string }[] = [];
  let active = false;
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
        if (element.tagName === "a" && !active) {
          active = true;
          const start = text.length;
          const raw = element.getAttribute("href") ?? "";
          const href = mastodonLink.safeParse(
            URL.parse(decodeText(raw))?.href
          ).data;
          element.onEndTag(() => {
            active = false;
            const label = text.slice(start);
            if (
              !href ||
              links.length >= 16 ||
              !label.trim() ||
              label.trimStart().startsWith("#")
            ) {
              return;
            }
            const first = start + label.length - label.trimStart().length;
            const end = start + label.trimEnd().length;
            links.push({ start: first, end, href });
          });
        }
        if (["br", "p", "blockquote", "pre"].includes(element.tagName)) {
          text += "\n";
        }
      },
    })
    .onDocument({
      text(chunk) {
        text += decodeText(chunk.text);
      },
    })
    .transform(html);
  if (unsupported) {
    return { text: "", links: [] };
  }
  const leading = text.length - text.trimStart().length;
  return {
    text: text.trim(),
    links: links.map((link) => ({
      ...link,
      start: link.start - leading,
      end: link.end - leading,
    })),
  };
}

function decodeText(text: string) {
  return text.replaceAll(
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
  );
}

function profileImages(
  account: z.infer<typeof accountSchema>,
  instance: MastodonInstance
) {
  const asset = (url: string | undefined, type: "avatars" | "headers") =>
    url?.startsWith(`https://${mastodonMediaHost(instance)}/accounts/${type}/`)
      ? mastodonImageSource.safeParse(url).data
      : undefined;
  const avatar = asset(account.avatar_static, "avatars");
  const banner = asset(account.header_static, "headers");
  return {
    images: { avatar, banner },
    paths: {
      ...(avatar
        ? { avatarUrl: mastodonImagePath(account.uri, "avatar") }
        : {}),
      ...(banner
        ? { bannerUrl: mastodonImagePath(account.uri, "banner") }
        : {}),
    },
  };
}
export function normalizeMastodonAccount(
  input: unknown,
  instance: MastodonInstance
) {
  const parsed = accountSchema.safeParse(input);
  if (!parsed.success) {
    return null;
  }
  const account = parsed.data;
  if (
    account.username !== account.acct ||
    (account.uri !== `https://${instance}/users/${account.username}` &&
      account.uri !== `https://${instance}/ap/users/${account.id}`)
  ) {
    return null;
  }
  const { images, paths } = profileImages(account, instance);
  const author = mastodonAuthorSchema.safeParse({
    ...paths,
    source: "mastodon",
    id: account.uri,
    createdAt: account.created_at,
    url: account.url,
    handle: `${account.username}@${instance}`,
    displayName: account.display_name.trim() || account.username,
    description: plainText(account.note ?? "").slice(0, 3000),
    upstreamCounts: {
      followers: account.followers_count,
      following: account.following_count,
      posts: account.statuses_count,
    },
    labels: [],
  });
  return author.success
    ? { author: author.data, localId: account.id, images }
    : null;
}

function confirmedAttachment(
  instance: MastodonInstance,
  image: z.infer<typeof attachment>
) {
  if (!mastodonAttachmentAllowed(instance, image.url)) {
    return false;
  }
  const url = new URL(image.url);
  const path = url.pathname.split("/").slice(3, -2);
  if (path.join("") !== image.id) {
    return false;
  }
  if (url.hostname === mastodonMediaHost(instance)) {
    return true;
  }
  // A newly observed subdomain needs a second matching path in the
  // authoritative response. No preview is fetched or sent to the client.
  const prefix = `${url.origin}/media_attachments/files/${path.join("/")}/small/`;
  return Boolean(
    image.preview_url?.startsWith(prefix) &&
    /^[A-Za-z0-9_-]+\.(?:png|jpe?g|webp)$/u.test(
      image.preview_url.slice(prefix.length)
    )
  );
}

// Discovery accepts originals only. Account images always use the guarded proxy.
export function normalizeMastodonStatus(
  input: unknown,
  observedAt: number,
  instance: MastodonInstance = "mastodon.social",
  surface: "discovery" | "detail" = "discovery"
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
    (account.uri !== `https://${instance}/users/${account.username}` &&
      account.uri !== `https://${instance}/ap/users/${account.id}`) ||
    row.uri !== `${account.uri}/statuses/${row.id}` ||
    Date.parse(revision) < Date.parse(row.created_at) ||
    Date.parse(revision) > observedAt + 5000
  ) {
    return null;
  }
  const warned = row.sensitive || Boolean(row.spoiler_text.trim());
  if (warned && surface === "discovery") {
    return null;
  }
  const quoted =
    row.quote?.state === "accepted"
      ? acceptedReference(row.quote.quoted_status, instance)
      : undefined;
  const quotedUri = quoted?.uri === row.uri ? undefined : quoted?.uri;
  const { text: body, links } = richText(
    row.quote
      ? row.content.replaceAll(/<p class="quote-inline">[\s\S]*?<\/p>/gu, "")
      : row.content
  );
  // The same plain-text representation reaches older cards and safety checks.
  // Never read own_votes or infer unpublished totals from the number of voters.
  const { poll } = row;
  const text = poll
    ? [
        body,
        [
          [
            poll.expired ? "Closed poll" : "Mastodon poll",
            poll.multiple ? "multiple choices" : "single choice",
            "read-only",
          ].join(" · "),
          ...poll.options.map((option) =>
            option.votes_count === null
              ? `• ${option.title}`
              : `• ${option.title} (${option.votes_count})`
          ),
          ...(!poll.expired && poll.expires_at
            ? [
                `Closes ${new Date(poll.expires_at).toISOString().slice(0, 16).replace("T", " ")} UTC`,
              ]
            : []),
        ].join("\n"),
      ]
        .filter(Boolean)
        .join("\n\n")
    : body;
  if (
    (!body && row.content.trim()) ||
    (surface === "discovery" &&
      row.media_attachments.some((asset) => {
        const { width, height, duration, bitrate } = asset.meta.original;
        if (asset.type === "image") {
          return width * height > 16_000_000;
        }
        return (
          Math.max(width, height) > 1920 ||
          (duration !== undefined &&
            (duration > 30 ||
              (bitrate !== undefined &&
                duration * bitrate > 4 * 1024 * 1024 * 8)))
        );
      })) ||
    row.media_attachments.some(
      (image) =>
        (image.type === "video") !== image.url.endsWith(".mp4") ||
        !confirmedAttachment(instance, image)
    )
  ) {
    return null;
  }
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
      ...profileImages(account, instance).paths,
      source: "mastodon",
      id: account.uri,
      createdAt: account.created_at,
      url: account.url,
      handle: `${account.username}@${instance}`,
      displayName: account.display_name.trim() || account.username,
      upstreamCounts: {
        followers: account.followers_count,
        following: account.following_count,
        posts: account.statuses_count,
      },
      labels: [],
    },
    quotedUri,
    unavailableQuote: row.quote && !quotedUri ? true : undefined,
    text,
    segments: [{ text, ...(links.length ? { links } : {}) }],
    createdAt: row.created_at,
    indexedAt: new Date(observedAt).toISOString(),
    countersObservedAt: observedAt,
    languages: row.language ? [row.language] : [],
    tags: row.tags.map((tag) => tag.name),
    ...(!warned &&
    (row.ai_generated ||
      row.media_attachments.some((asset) => asset.meta.ai_generated))
      ? { aiGenerated: true }
      : {}),
    media: row.media_attachments.map((image, index) => ({
      type: image.type,
      url: mastodonAttachmentPath(row.uri, revision, index),
      alt: image.description ?? "",
      width: image.meta.original.width,
      height: image.meta.original.height,
    })),
    labels: [],
    upstreamCounts: {
      likes: row.favourites_count,
      reposts: row.reblogs_count,
      replies: row.replies_count,
      quotes: row.quotes_count,
    },
  });
  if (!post.success || isFeedPromotion(post.data)) {
    return null;
  }
  if (!warned) {
    return post.data;
  }
  if (!text) {
    return null;
  }
  const label = row.spoiler_text.trim() || "Sensitive content";
  const {
    quotedUri: _quoted,
    unavailableQuote: _unavailable,
    ...safe
  } = post.data;
  return {
    ...safe,
    text: label,
    segments: [{ text: label }],
    tags: [],
    media: [],
    warning: { sensitive: row.sensitive, hasText: Boolean(text) },
  };
}
export function mastodonWarningText(
  input: unknown,
  instance: MastodonInstance
) {
  if (!input || typeof input !== "object") {
    return;
  }
  const visible = normalizeMastodonStatus(
    { ...input, sensitive: false, spoiler_text: "" },
    Date.now(),
    instance,
    "detail"
  );
  return visible?.text || undefined;
}
const boost = z.object({
  account: accountSchema,
  id: mastodonLocalId,
  visibility: z.literal("public"),
  local_only: z.literal(false).optional(),
  uri: mastodonPostId,
  created_at: timestamp,
  sensitive: z.literal(false),
  spoiler_text: z.literal(""),
  reblog: reference,
});
export function mastodonBoostReference(
  input: unknown,
  reader: MastodonInstance,
  actor: string,
  accountId: string
) {
  const wrapper = boost.safeParse(input).data;
  if (
    !wrapper ||
    wrapper.account.id !== accountId ||
    wrapper.account.uri !== actor ||
    wrapper.account.acct !== wrapper.account.username ||
    wrapper.uri !== `${actor}/statuses/${wrapper.id}` ||
    Date.parse(wrapper.created_at) > Date.now() + 5000
  ) {
    return;
  }
  const original = acceptedReference(wrapper.reblog, reader);
  if (!original || original.uri === wrapper.uri) {
    return;
  }
  return {
    ...original,
    boostedBy: {
      id: actor,
      handle: `${wrapper.account.username}@${reader}`,
      statusId: wrapper.id,
      createdAt: wrapper.created_at,
    },
  };
}

export function mastodonAttachmentSources(input: unknown) {
  const row = status
    .omit({ in_reply_to_id: true, in_reply_to_account_id: true })
    .safeParse(input).data;
  return row && !row.sensitive && !row.spoiler_text.trim()
    ? row.media_attachments.map((image) => image.url)
    : [];
}
const parentSchema = z.object({
  in_reply_to_id: mastodonLocalId,
  in_reply_to_account_id: mastodonLocalId,
});
export function normalizeMastodonReply(
  input: unknown,
  instance: MastodonInstance
) {
  const parent = parentSchema.safeParse(input);
  if (!parent.success || !input || typeof input !== "object") {
    return null;
  }
  const post = normalizeMastodonStatus(
    { ...input, in_reply_to_id: null, in_reply_to_account_id: null },
    Date.now(),
    instance
  );
  return post
    ? {
        post,
        parent: parent.data.in_reply_to_id,
        parentAccount: parent.data.in_reply_to_account_id,
      }
    : null;
}

// A receiving server can attest to local moderation and parent IDs, never to
// the current body, author metadata, counts or availability at the origin.
const remoteReply = status.extend({
  sensitive: z.literal(false),
  spoiler_text: z.literal(""),
  media_attachments: z.array(z.never()).max(0),
  ...parentSchema.shape,
  uri: mastodonPostId,
});
export function remoteReplyReference(
  input: unknown,
  receiving: MastodonInstance
) {
  const row = remoteReply.safeParse(input).data;
  if (!row) {
    return null;
  }
  const origin = mastodonInstance.parse(new URL(row.uri).hostname);
  const { account } = row;
  const id = mastodonLocalId.parse(row.uri.split("/").at(-1));
  if (
    origin === receiving ||
    account.acct !== `${account.username}@${origin}` ||
    row.uri !== `${account.uri}/statuses/${id}` ||
    account.url !== `https://${origin}/@${account.username}` ||
    row.url !== `${account.url}/${id}`
  ) {
    return null;
  }
  return {
    origin,
    id,
    uri: row.uri,
    actor: account.uri,
    reading: { instance: receiving, statusId: row.id, accountId: account.id },
    parent: row.in_reply_to_id,
    parentAccount: row.in_reply_to_account_id,
  };
}
