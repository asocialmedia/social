import type { ExternalPost } from "@asm/protocols/contracts";
import { externalPostSchema } from "@asm/protocols/discovery";

import { isFreshEntry } from "@/lib/cache/persistent-cache";
import { readSnapshot, writeSnapshot } from "@/lib/cache/persistent-file";
import { historyLimit } from "@/lib/offline/preferences";

import { safeFeedEntries } from "../state/feed-privacy";
import { receivedAt } from "./bluesky-feed";
import { homeArrivals } from "./home-arrivals";
import { clearHomePreview } from "./home-preview";

const day = 86_400_000;
interface Seen {
  post: ExternalPost;
  fetchedAt: number;
}
const name = (variant: string) => `viewed-home-v1-${variant}`;
let epoch = 0;
let writes = Promise.resolve();
const pending = new Map<string, ReturnType<typeof setTimeout>>();
const histories = new Map<string, Map<string, Seen>>();
export function clearViewedTimelines() {
  epoch += 1;
  void clearHomePreview();
  void homeArrivals.clear();
  for (const timer of pending.values()) {
    clearTimeout(timer);
  }
  pending.clear();
  histories.clear();
  for (const variant of ["latest", "personalized", "trending", "following"]) {
    writes = writes.then(() =>
      writeSnapshot(name(variant), { entries: {}, version: 1 })
    );
  }
}
export function rememberViewed(scope: string, posts: ExternalPost[]) {
  if (!posts.length) {
    return;
  }
  const variant = scope.split(":")[0] ?? "latest";
  const seen = histories.get(variant) ?? new Map<string, Seen>();
  histories.set(variant, seen);
  for (const post of posts) {
    const fetchedAt = receivedAt.get(post);
    if (!fetchedAt || post.source === "mastodon") {
      continue;
    }
    const key = `${scope}|${post.id}`;
    seen.delete(key);
    seen.set(key, { post, fetchedAt });
  }
  while (seen.size > historyLimit()) {
    const oldest = seen.keys().next();
    if (oldest.done) {
      break;
    }
    seen.delete(oldest.value);
  }
  if (!seen.size || pending.has(variant)) {
    return;
  }
  const generation = epoch;
  pending.set(
    variant,
    setTimeout(() => {
      pending.delete(variant);
      writes = writes
        .then(async () => {
          if (generation !== epoch) {
            return;
          }
          const file = name(variant);
          const snapshot = await readSnapshot<ExternalPost>(file);
          const entries = new Map(
            Object.entries(snapshot.entries).filter(([, entry]) =>
              isFreshEntry(entry, Date.now(), day)
            )
          );
          for (const [key, value] of seen) {
            entries.delete(key);
            entries.set(key, { data: value.post, fetchedAt: value.fetchedAt });
          }
          if (generation !== epoch) {
            return;
          }
          return writeSnapshot(file, {
            entries: Object.fromEntries([...entries].slice(-historyLimit())),
            version: 1,
          });
        })
        .catch(() => {
          // An unavailable disk must not interrupt scrolling.
        });
    }, 650)
  );
}
export async function viewedTimeline(scope: string) {
  const generation = epoch;
  const snapshot = await readSnapshot<ExternalPost>(
    name(scope.split(":")[0] ?? "latest")
  );
  const entries = await safeFeedEntries(snapshot.entries);
  if (epoch !== generation) {
    return [];
  }
  const recent = Object.entries(entries).slice(-historyLimit());
  // oxlint-disable-next-line unicorn/no-array-reverse -- The slice is private and some runtimes lack toReversed.
  return recent.reverse().flatMap(([key, entry]) => {
    if (!key.startsWith(`${scope}|`) || !isFreshEntry(entry, Date.now(), day)) {
      return [];
    }
    const parsed = externalPostSchema.safeParse(entry.data);
    return parsed.success && key === `${scope}|${parsed.data.id}`
      ? [parsed.data]
      : [];
  });
}
