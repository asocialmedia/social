import { mastodonExclusion } from "@asm/protocols/discovery";

// Keep explicit mutes independent so unblocking never unmutes an author.
export function effectiveExclusions(
  excluded: ReadonlySet<string>
): ReadonlySet<string> {
  let result: Set<string> | undefined;
  for (const key of excluded) {
    if (key.startsWith("blocked:did:") || key.startsWith("blocked:https://")) {
      result ??= new Set(excluded);
      result.add(`author:${key.slice("blocked:".length)}`);
    }
  }
  return result ?? excluded;
}

export function restoredMastodonVisibility(
  previous: ReadonlySet<string> | undefined,
  next: ReadonlySet<string> | undefined
) {
  if (!previous || previous === next) {
    return false;
  }
  for (const key of previous) {
    if (mastodonExclusion(key) && !next?.has(key)) {
      return true;
    }
  }
  return false;
}
