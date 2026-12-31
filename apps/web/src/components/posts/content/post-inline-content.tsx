"use client";

import { expandMastodonLinks } from "@asm/protocols/contracts";
import type { TextSegment } from "@asm/protocols/contracts";
import { LinkifyIt } from "linkify-it";
import { Hash } from "lucide-react";
import Link from "next/link";
import type { ReactNode, Ref } from "react";
import { useInView } from "react-intersection-observer";

import UserAvatar from "@/components/layouts/user/user-avatar";
import { useBlueskyProfile } from "@/components/protocols/use-bluesky-profile";
import type { LinkEmbed } from "@/lib/link-embeds/shared";
import { INLINE_TOKEN_PATTERN } from "@/lib/posts/inline-meta";
import { blueskyProfilePath } from "@/lib/protocols/paths";
import { profilePath } from "@/lib/users/profile-path";
import { cn } from "@/lib/utils";

import { LinkBadge, findEmbedForUrl, hostLabel } from "../embeds/link-badge";

// The shared inline renderer for authored text: URLs become link badges,
// @mentions and #hashtags become the same chips the feed's meta row uses, and
// everything else renders verbatim (whitespace-pre-wrap keeps the author's line
// breaks, so their words are never rewritten - only how the tokens they typed
// are presented).
//
// Lives apart from PostLinkedContent so it carries NO dependency on
// UserTooltip. PostLinkedContent wraps mentions in a hover card, and the
// tooltip's own bio needs this renderer - keeping them in one file created an
// import cycle (post-linked-content -> user-tooltip -> post-linked-content).
// Callers that want enriched mentions pass `renderMention`.

const linkify = new LinkifyIt({ fuzzyLink: true });
const EXTERNAL_INLINE_TOKEN_PATTERN =
  /@[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+|#[\p{L}\p{N}_-]+/gu;
const BLANK_LINE_PATTERN = /\r?\n(?:[\t ]*\r?\n)+/;
const COMPACT_INLINE_TOKEN_PATTERN = new RegExp(
  `${INLINE_TOKEN_PATTERN.source}|${BLANK_LINE_PATTERN.source}`,
  "gu"
);
const COMPACT_EXTERNAL_INLINE_TOKEN_PATTERN = new RegExp(
  `${EXTERNAL_INLINE_TOKEN_PATTERN.source}|${BLANK_LINE_PATTERN.source}`,
  "gu"
);

interface ContentSegment {
  text?: string;
  url?: string;
}

function segmentContent(content: string): ContentSegment[] {
  const matches = linkify.match(content) ?? [];
  const segments: ContentSegment[] = [];
  let cursor = 0;
  for (const match of matches) {
    if (match.index > cursor) {
      segments.push({ text: content.slice(cursor, match.index) });
    }
    segments.push({ url: match.url });
    cursor = match.lastIndex;
  }
  if (cursor < content.length) {
    segments.push({ text: content.slice(cursor) });
  }
  return segments;
}

// The plain @mention chip: the feed's meta-chip treatment with an avatar. No
// hover card and no lookup - callers that have the user (or want a tooltip)
// wrap this themselves via `renderMention`.
export function InlineMentionChip({
  anchorRef,
  avatarUrl,
  href,
  user,
  username,
}: {
  anchorRef?: Ref<HTMLAnchorElement>;
  avatarUrl?: string | null;
  href?: string;
  // Mirrors UserAvatar's own `user` prop shape (avatarUrl required when
  // present) so a resolved UserData passes through without a cast.
  user?: {
    avatarUrl: string | null;
    id?: string;
    username?: string;
  } | null;
  username: string;
}) {
  return (
    <Link
      className="meta-chip meta-chip-mention inline-flex max-w-full items-center gap-1.5 align-middle text-xs"
      href={href ?? profilePath(username)}
      ref={anchorRef}
      onClick={(event) => event.stopPropagation()}
    >
      <UserAvatar
        avatarUrl={avatarUrl}
        className="h-4 w-4"
        size={16}
        user={user}
      />
      <span className="truncate">@{username}</span>
    </Link>
  );
}

function BlueskyMention({
  actor,
  username,
}: {
  actor: string;
  username: string;
}) {
  const { ref, inView } = useInView({ rootMargin: "300px", triggerOnce: true });
  const profile = useBlueskyProfile(actor, undefined, inView);
  return (
    <InlineMentionChip
      anchorRef={ref}
      avatarUrl={profile.data?.avatarUrl}
      href={blueskyProfilePath(actor)}
      username={username}
    />
  );
}

// Inline #hashtag chip, mirroring the feed's tag chip.
export function InlineHashtagChip({ tag }: { tag: string }) {
  return (
    <Link
      className="meta-chip meta-chip-tag inline-flex max-w-full items-center gap-1.5 align-middle text-xs"
      href={`/hashtag/${tag}`}
      onClick={(event) => event.stopPropagation()}
    >
      <Hash className="meta-chip-accent h-3.5 w-3.5" />
      <span className="truncate">{tag}</span>
    </Link>
  );
}

export function PostInlineContent({
  className,
  compactBlankLines = false,
  content,
  embeds,
  linkBadge = "preview",
  renderMention,
  sourceSegments,
  source,
}: {
  sourceSegments?: TextSegment[];
  source?: "asm" | "bluesky" | "mastodon";
  className?: string;
  compactBlankLines?: boolean;
  content: string;
  embeds?: LinkEmbed[];
  // "preview" resolves the embed title (post cards); "chip" renders the badge
  // with just the host label and never fetches (profile bios).
  linkBadge?: "chip" | "preview";
  // Replaces the plain mention chip, e.g. to attach a hover card. Receives the
  // username and returns the node to render in its place.
  renderMention?: (username: string) => ReactNode;
}) {
  const provider = source ?? (sourceSegments ? "bluesky" : "asm");
  const parts =
    source === "mastodon" && sourceSegments
      ? expandMastodonLinks(sourceSegments)
      : sourceSegments;
  const segments = parts
    ? parts.flatMap((segment): ContentSegment[] => {
        if (segment.href) {
          return [{ text: segment.text, url: segment.href }];
        }
        return source === "mastodon"
          ? [{ text: segment.text }]
          : segmentContent(segment.text);
      })
    : segmentContent(content);
  if (segments.length === 0) {
    segments.push({ text: content });
  }
  return (
    <p
      className={cn(
        "post-prose text-foreground max-w-full text-[15px] leading-relaxed wrap-break-word whitespace-pre-wrap",
        className
      )}
    >
      {inlineParts(segments, provider, compactBlankLines).map(
        (segment, index) => {
          switch (segment.type) {
            case "text": {
              return segment.text;
            }
            case "break": {
              return (
                <span className="block h-2 whitespace-normal" key={index}>
                  {segment.text}
                </span>
              );
            }
            case "gap": {
              // A collapsible space disappears at a wrap, keeping the new line flush.
              return (
                <span
                  className="text-[0px] whitespace-normal [word-spacing:4px]"
                  key={index}
                >
                  {segment.text || " "}
                </span>
              );
            }
            case "tag": {
              return (
                <InlineHashtagChip key={index} tag={segment.text.slice(1)} />
              );
            }
            case "mention": {
              const username = segment.text.slice(1);
              return provider === "bluesky" ? (
                <BlueskyMention
                  key={index}
                  actor={username}
                  username={username}
                />
              ) : (
                <InlineMention
                  key={index}
                  renderMention={renderMention}
                  username={username}
                />
              );
            }
            default: {
              break;
            }
          }
          if (
            source !== "mastodon" &&
            sourceSegments &&
            segment.text?.startsWith("@")
          ) {
            const destination = new URL(segment.url);
            if (
              destination.hostname === "bsky.app" &&
              destination.pathname.startsWith("/profile/")
            ) {
              const actor = decodeURIComponent(
                destination.pathname.slice("/profile/".length)
              );
              return (
                <BlueskyMention
                  key={`mention-${index}`}
                  actor={actor}
                  username={segment.text.slice(1)}
                />
              );
            }
          }
          let title = findEmbedForUrl(segment.url, embeds)?.title;
          if (source === "mastodon" || linkBadge === "chip") {
            title = hostLabel(segment.url);
          }
          return (
            <LinkBadge
              index={segment.index}
              fallbackTitle={sourceSegments ? segment.text : undefined}
              key={`${segment.url}-${index}`}
              title={title}
              url={segment.url}
            />
          );
        }
      )}
    </p>
  );
}

// One @mention token. A component rather than a plain node so the loop above
// can key it directly; that keeps the chip's exact DOM (no wrapper element to
// disturb the baseline alignment the meta-chip relies on) and avoids
// cloneElement, which lint rightly discourages.
function InlineMention({
  renderMention,
  username,
}: {
  renderMention?: (username: string) => ReactNode;
  username: string;
}) {
  if (renderMention) {
    return renderMention(username);
  }
  return <InlineMentionChip username={username} />;
}

type Pill =
  | { type: "link"; url: string; text?: string; index: number }
  | { type: "tag" | "mention"; text: string };

type InlinePart = Pill | { type: "text" | "break" | "gap"; text: string };

// Facets can abut, contain their own whitespace or be separated by several
// fragments. Only horizontal whitespace between two pills is a layout gap.
function inlineParts(
  segments: ContentSegment[],
  provider: "asm" | "bluesky" | "mastodon",
  compactBlankLines: boolean
) {
  const external = provider !== "asm";
  let pattern = external ? EXTERNAL_INLINE_TOKEN_PATTERN : INLINE_TOKEN_PATTERN;
  if (compactBlankLines) {
    pattern = external
      ? COMPACT_EXTERNAL_INLINE_TOKEN_PATTERN
      : COMPACT_INLINE_TOKEN_PATTERN;
  }
  const parts: InlinePart[] = [];
  let text = "";
  let linkIndex = 0;
  const appendPill = (pill: Pill) => {
    const previous = parts.at(-1);
    if (previous && previous.type !== "break" && /^[ \t]*$/u.test(text)) {
      parts.push({ type: "gap", text });
    } else if (text) {
      parts.push({ type: "text", text });
    }
    text = "";
    parts.push(pill);
  };

  for (const segment of segments) {
    if (segment.url !== undefined) {
      appendPill({
        type: "link",
        url: segment.url,
        text: segment.text,
        index: linkIndex,
      });
      if (!segment.text?.startsWith("@")) {
        linkIndex += 1;
      }
      continue;
    }
    const value = segment.text ?? "";
    let cursor = 0;
    for (const match of value.matchAll(pattern)) {
      const [token] = match;
      text += value.slice(cursor, match.index);
      if (token.startsWith("\n") || token.startsWith("\r")) {
        if (text) {
          parts.push({ type: "text", text });
          text = "";
        }
        parts.push({ type: "break", text: token });
      } else if (provider === "mastodon" && token.startsWith("@")) {
        text += token;
      } else {
        appendPill({
          type: token.startsWith("@") ? "mention" : "tag",
          text: token,
        });
      }
      cursor = match.index + token.length;
    }
    text += value.slice(cursor);
  }
  if (text) {
    parts.push({ type: "text", text });
  }
  return parts;
}
