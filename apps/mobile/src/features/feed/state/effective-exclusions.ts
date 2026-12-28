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
