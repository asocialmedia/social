import { isExplicitTagOrTopic } from "@asm/protocols/discovery";

export function isPublicSubject(name: string) {
  return /^[\p{L}\p{N}_]{3,48}$/u.test(name) && !isExplicitTagOrTopic(name);
}

// Learn from the public stream before watch matching. A viewer cannot turn a
// private interest into a remote hashtag request. Do not persist DIDs or text.
export class PublicSampling {
  private readonly buckets = new Map<number, Map<string, Set<string>>>();
  observe(author: string, text: string, tags: readonly string[], now: number) {
    const minute = Math.floor(now / 60_000);
    const bucket = this.buckets.get(minute) ?? new Map<string, Set<string>>();
    this.buckets.set(minute, bucket);
    for (const key of this.buckets.keys()) {
      if (key <= minute - 10) {
        this.buckets.delete(key);
      }
    }
    const names = new Set(
      [
        ...tags,
        ...(text.slice(0, 2048).match(/(?:^|\s)#[\p{L}\p{N}_]+/gu) ?? []),
      ].map((name) => name.trim().replace(/^#/u, "").toLowerCase())
    );
    if (names.size > 6) {
      return;
    }
    for (const name of names) {
      if (!/^[\p{L}\p{N}_]{3,64}$/u.test(name)) {
        continue;
      }
      const group = bucket.get(name);
      if (group && group.size < 16) {
        group.add(author);
      } else if (!group && bucket.size < 4096) {
        bucket.set(name, new Set([author]));
      }
    }
  }
  subjects(now: number) {
    const minute = Math.floor(now / 60_000);
    const counts = new Map<string, Set<string>>();
    for (const [timestamp, bucket] of this.buckets) {
      if (timestamp <= minute - 10 || timestamp > minute) {
        continue;
      }
      for (const [name, authors] of bucket) {
        const group = counts.get(name) ?? new Set<string>();
        for (const author of authors) {
          if (group.size < 64) {
            group.add(author);
          }
        }
        counts.set(name, group);
      }
    }
    return [...counts]
      .filter(([, group]) => group.size >= 4)
      .toSorted((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))
      .slice(0, 128)
      .map(([name]) => name);
  }
}

// Give a productive local subject another turn while exploring the wider
// public stream. Rotating start positions keep independent origins apart.
export function scheduledTags(
  local: readonly string[],
  global: readonly string[],
  minute: number,
  position: number
) {
  const choose = (pool: readonly string[], limit: number) => {
    const names = [
      ...new Set(
        pool
          .map((name) => name.toLowerCase())
          .filter((name) => /^[\p{L}\p{N}_]{1,64}$/u.test(name))
      ),
    ];
    const start = ((minute + position) * limit) % Math.max(1, names.length);
    return [...names.slice(start), ...names.slice(0, start)].slice(0, limit);
  };
  return [...new Set([...choose(local, 1), ...choose(global, 2)])];
}

// Schedule agreement across independent public sources. Rotate within
// a depth that grows with the available overlap and retain an open slot.
export function crossNetworkSubjects(
  local: readonly string[],
  stream: readonly string[],
  editorial: readonly string[],
  minute: number,
  position: number,
  verified: readonly string[] = []
) {
  const active = new Set(stream);
  const domestic = new Set([
    ...local,
    ...verified.map((name) => name.toLowerCase()),
  ]);
  const shared = editorial.filter(
    (name) => active.has(name) || domestic.has(name)
  );
  if (!shared.length) {
    return { focus: [], tags: scheduledTags(local, stream, minute, position) };
  }
  const depth = Math.ceil(Math.sqrt(shared.length));
  const focus = shared.slice(0, depth);
  const selected = focus[(minute + position) % depth];
  const tags = scheduledTags(local, stream, minute, position);
  const rare = shared[(minute + position) % shared.length];
  const next = minute % 2 === 0 ? rare : tags.at(-1);
  return {
    focus,
    tags: [
      ...new Set(
        [selected, tags[0], next, ...tags].filter((name): name is string =>
          Boolean(name)
        )
      ),
    ].slice(0, 3),
  };
}
