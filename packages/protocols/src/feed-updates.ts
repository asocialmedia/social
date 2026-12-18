import type { ExternalPost } from "./contracts";
import type { MixedFeedItem } from "./discovery";

interface NativeUpdate {
  userId: string;
  content?: string | null;
  community?: { id?: string } | null;
  parentPostId?: string | null;
  externalParentId?: string | null;
  attachments?: readonly unknown[];
  external?: ExternalPost;
  moderated?: boolean;
  explicitContent?: boolean;
  communityShare?: unknown;
}

const spanMs = 15 * 60_000;
const fingerprints = new WeakMap<object, string | null>();

// A machine-generated bulletin has a series identifier, multiple labeled
// fields, and a source. Prose similarity or a common domain alone is weak.
function bulletin(post: NativeUpdate | ExternalPost): string | null {
  const remote = "author" in post;
  if (
    remote
      ? post.replyTo ||
        post.replyRoot ||
        post.quote ||
        post.unavailableQuote ||
        post.media.length
      : post.parentPostId ||
        post.externalParentId ||
        post.attachments?.length ||
        post.explicitContent ||
        post.moderated ||
        post.communityShare
  ) {
    return null;
  }
  const text = (remote ? post.text : post.content)
    ?.slice(0, 2048)
    .normalize("NFKC")
    .trim();
  if (!text) {
    return null;
  }
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const first = lines[0] ?? "";
  if (
    lines.length < 3 ||
    first.length > 96 ||
    !/\p{L}/u.test(first) ||
    !/\d{3,}/.test(first)
  ) {
    return null;
  }
  const fields = lines
    .slice(0, 4)
    .map(
      (line) =>
        /^(?:\p{Extended_Pictographic}|[\p{L} ]{2,20}:)/u.exec(line)?.[0]
    );
  if (fields.filter(Boolean).length < 3) {
    return null;
  }
  const link =
    (remote ? post.externalLink?.url : undefined) ??
    text.match(/https?:\/\/[^\s]+/iu)?.[0];
  if (!link) {
    return null;
  }
  let host: string;
  try {
    host = new URL(link).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host) {
    return null;
  }
  const publisher = remote ? post.author.id : post.userId;
  if (!publisher) {
    return null;
  }
  // Display names and avatars are mutable and can be impersonated.
  return JSON.stringify([
    remote ? "bluesky" : "asm",
    publisher,
    remote ? null : post.community?.id,
    host,
    first.toLowerCase().replaceAll(/\d+/g, "#"),
    fields,
  ]);
}

function fingerprint(post: NativeUpdate | ExternalPost) {
  const cached = fingerprints.get(post);
  if (cached !== undefined) {
    return cached;
  }
  const key = bulletin(post);
  fingerprints.set(post, key);
  return key;
}

// Work on the reconciled timeline, including page boundaries. Keep every
// original row in the source, including its own permalink and interactions.
export function groupFeedUpdates<T>(
  rows: MixedFeedItem<T>[],
  native: (item: T) => NativeUpdate | undefined,
  expanded: ReadonlySet<string>
) {
  const groups = new Map<
    string,
    { start: number; last: number; ids: string[] }
  >();
  const runs: string[][] = [];
  for (const [index, row] of rows.entries()) {
    const post = row.kind === "bluesky" ? row.value : native(row.value);
    if (!post) {
      continue;
    }
    const key = fingerprint(post);
    if (!key) {
      continue;
    }
    const time = Date.parse(row.createdAt);
    if (!Number.isFinite(time)) {
      continue;
    }
    const group = groups.get(key);
    if (
      !group ||
      index - group.last > 3 ||
      Math.abs(group.start - time) > spanMs
    ) {
      const ids = [row.id];
      groups.set(key, { start: time, last: index, ids });
      runs.push(ids);
    } else {
      group.ids.push(row.id);
      group.last = index;
    }
  }
  const toggles = new Map<string, UpdateGroup>();
  const hidden = new Set<string>();
  for (const ids of runs) {
    const [first] = ids;
    if (!first || ids.length < 3) {
      continue;
    }
    const open = ids.some((id) => expanded.has(id));
    toggles.set(first, { ids, count: ids.length - 1, expanded: open });
    if (!open) {
      for (const id of ids.slice(1)) {
        hidden.add(id);
      }
    }
  }
  return {
    rows: hidden.size ? rows.filter((row) => !hidden.has(row.id)) : rows,
    toggles,
  };
}

export interface UpdateGroup {
  ids: string[];
  count: number;
  expanded: boolean;
}
export function toggleUpdateGroup(
  open: ReadonlySet<string>,
  group: UpdateGroup
) {
  const next = new Set(open);
  for (const id of group.ids) {
    if (group.expanded) {
      next.delete(id);
    } else {
      next.add(id);
    }
  }
  return next;
}
