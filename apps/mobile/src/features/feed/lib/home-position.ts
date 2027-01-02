import type { ExternalPost } from "@asm/protocols/contracts";
import {
  blueskyMediaIsExplicit,
  externalPostSchema,
} from "@asm/protocols/discovery";

import { isFreshEntry } from "@/lib/cache/persistent-cache";
import { readSnapshot, writeSnapshot } from "@/lib/cache/persistent-file";

import { safeFeedEntries } from "../state/feed-privacy";
import { receivedAt } from "./bluesky-feed";
import { homeWindowAge } from "./home-window";

const file = "viewed-home-v1-position";
interface Position {
  id: string;
  inset: number;
  preview: ExternalPost[];
  following: string[];
  order?: string[];
}
interface Saved {
  scope: string;
  data: Position;
  fetchedAt: number;
}
let current: Saved | undefined;
let revision = 0;
let writes = Promise.resolve();

function eligible(post: ExternalPost) {
  return post.source === "bluesky" && !blueskyMediaIsExplicit(post);
}

export function positionForHome(scope: string) {
  return current?.scope === scope &&
    isFreshEntry(current, Date.now(), homeWindowAge)
    ? current.data
    : undefined;
}

export async function preloadHomePosition() {
  const start = revision;
  const snapshot = await readSnapshot<Position>(file);
  const entries = await safeFeedEntries(snapshot.entries);
  if (revision !== start) {
    return;
  }
  current = undefined;
  const [first] = Object.entries(entries);
  if (!first) {
    return;
  }
  const [scope, entry] = first;
  const { data } = entry;
  if (
    !isFreshEntry(entry, Date.now(), homeWindowAge) ||
    !data ||
    typeof data.id !== "string" ||
    !/^(?:asm|bluesky):.+/.test(data.id) ||
    !Number.isFinite(data.inset) ||
    Math.abs(data.inset) > 8192 ||
    !Array.isArray(data.preview) ||
    data.preview.length > 4
  ) {
    return;
  }
  const preview: ExternalPost[] = [];
  for (const raw of data.preview) {
    const parsed = externalPostSchema.safeParse(raw);
    if (!parsed.success || !eligible(parsed.data)) {
      return;
    }
    receivedAt.set(parsed.data, entry.fetchedAt);
    preview.push(parsed.data);
  }
  if (preview.length && data.id !== `bluesky:${preview[0]?.id}`) {
    return;
  }
  current = {
    scope,
    fetchedAt: entry.fetchedAt,
    data: {
      id: data.id,
      inset: data.inset,
      preview,
      ...(Array.isArray(data.order) && data.order.length <= 512
        ? { order: data.order.filter((key) => typeof key === "string") }
        : {}),
      following: Array.isArray(data.following)
        ? data.following.slice(0, 5).filter((id) => typeof id === "string")
        : [],
    },
  };
}

function persist(saved?: Saved) {
  current = saved;
  revision += 1;
  const ticket = revision;
  writes = writes
    .then(() => {
      if (ticket !== revision) {
        return;
      }
      const entries = saved
        ? { [saved.scope]: { data: saved.data, fetchedAt: saved.fetchedAt } }
        : {};
      return writeSnapshot(file, { entries, version: 1 });
    })
    .catch(() => {
      // A failed write must never interrupt a gesture.
    });
  return writes;
}

export function clearHomePosition(scope?: string) {
  if (scope && current?.scope !== scope) {
    return writes;
  }
  return persist();
}

// Capture only at rest. Keep the original request time so a block or an
// expired preview cannot be refreshed simply by scrolling through it.
export function rememberHomePosition(
  scope: string,
  id: string,
  inset: number,
  nearby: ExternalPost[],
  following: string[] = [],
  order?: string[]
) {
  if (
    !Number.isFinite(inset) ||
    Math.abs(inset) > 8192 ||
    !/^(?:asm|bluesky):.+/.test(id)
  ) {
    return clearHomePosition(scope);
  }
  const preview: ExternalPost[] = [];
  const now = Date.now();
  let fetchedAt = now;
  for (const post of nearby.slice(0, 4)) {
    const time = receivedAt.get(post);
    if (
      !time ||
      !eligible(post) ||
      !isFreshEntry({ data: post, fetchedAt: time }, now, homeWindowAge)
    ) {
      break;
    }
    if (!preview.length && id !== `bluesky:${post.id}`) {
      break;
    }
    fetchedAt = Math.min(fetchedAt, time);
    preview.push(post);
  }
  return persist({
    scope,
    fetchedAt,
    data: { id, inset, preview, following, order },
  });
}

// The same row may gain an inline story or media after the initial paint.
// Clamp only this layout pass. Retain the requested inset for the next one.
export function homePositionTarget(
  header: number,
  layout: { y: number; height: number },
  inset: number
) {
  return Math.max(0, header + layout.y + Math.min(inset, layout.height - 1));
}

// Measurements above a restored row may settle in several separate commits.
// Re-read the live layout each time. A touch or a change of scope cancels
// the remaining checks, including any already waiting on the event loop.
export function settleHomePosition(
  align: () => boolean,
  complete: () => void,
  schedule: (run: () => void, delay: number) => void = setTimeout
) {
  const intervals = [32, 80, 130, 175, 260, 320];
  const check = (step: number) => {
    if (!align()) {
      return;
    }
    if (step === intervals.length) {
      schedule(complete, 160);
      return;
    }
    schedule(() => check(step + 1), intervals[step]);
  };
  check(0);
}
