import type { ExternalPost } from "@asm/protocols/contracts";
import {
  mastodonLocalId,
  isExternalTrendingPost,
} from "@asm/protocols/discovery";
import { z } from "zod";

const minute = 60_000;
const creator = z.object({
  id: mastodonLocalId,
  recent: mastodonLocalId,
  seen: z.number().finite(),
  publications: z.number().int().min(1).max(32),
  checked: z.number().finite(),
  misses: z.number().int().min(0).max(5),
  topic: z.string().max(80),
  language: z.string().max(16),
  endorsed: z.boolean(),
});
type Creator = z.infer<typeof creator>;

// Only public account IDs and coarse scheduling signals survive a snapshot.
// Never reuse a post body, visibility decision or remote URL from this index.
export function directoryState(raw: string | null, now: number) {
  if (!raw || raw.length > 512_000) {
    return [];
  }
  try {
    return z
      .array(creator)
      .max(1000)
      .parse(JSON.parse(raw))
      .filter((row) => row.seen <= now && now - row.seen < 24 * 60 * minute);
  } catch {
    return [];
  }
}

export function selectCreator(rows: Creator[], now: number) {
  const frequency = new Map<string, number>();
  for (const row of rows) {
    const group = `${row.language}/${row.topic}`;
    frequency.set(group, (frequency.get(group) ?? 0) + 1);
  }
  // Every fourth slot favors the longest wait. Elsewhere favor productive
  // authors and uncommon subjects, backing off after empty account reads.
  const explore = Math.floor(now / minute) % 4 === 0;
  let best: Creator | undefined;
  let priority = -1;
  for (const row of rows) {
    const elapsed = now - row.checked;
    const interval =
      minute * Math.max(5, 30 / Math.sqrt(row.publications)) * 2 ** row.misses;
    if (row.checked && elapsed < interval) {
      continue;
    }
    const diversity = Math.sqrt(
      frequency.get(`${row.language}/${row.topic}`) ?? 1
    );
    const wait = row.checked ? elapsed : 60 * minute + now - row.seen;
    const value = explore
      ? wait
      : (wait * (1 + Number(row.endorsed))) / (interval * diversity);
    if (value > priority) {
      priority = value;
      best = row;
    }
  }
  return best;
}

export function learnCreators(
  rows: Creator[],
  posts: ExternalPost[],
  now: number,
  attempted?: string
) {
  const directory = new Map(rows.map((row) => [row.id, { ...row }]));
  const checked = attempted ? directory.get(attempted) : undefined;
  if (checked) {
    checked.checked = now;
    checked.misses = Math.min(5, checked.misses + 1);
  }
  for (const post of posts) {
    const id = post.reading?.accountId;
    const recent = post.reading?.statusId;
    if (!id || !recent || post.source !== "mastodon") {
      continue;
    }
    const old = directory.get(id);
    if (old && BigInt(old.recent) >= BigInt(recent)) {
      continue;
    }
    directory.set(id, {
      id,
      recent,
      seen: now,
      publications: Math.min(32, (old?.publications ?? 0) + 1),
      checked: old?.checked ?? 0,
      misses: 0,
      topic: (post.tags?.[0] ?? "").toLowerCase().slice(0, 80),
      language: (post.languages[0] ?? "").slice(0, 16),
      endorsed: isExternalTrendingPost(post),
    });
  }
  return [...directory.values()]
    .toSorted((a, b) => b.seen - a.seen)
    .slice(0, 1000);
}
