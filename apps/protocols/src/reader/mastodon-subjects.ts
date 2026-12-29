// The coordinator grants a short-lived depth capability only to sampled
// public names. A worker can receive it on an authenticated legacy request.
const approved = new Map<string, number>();
export function approvePublicSubjects(subjects: readonly string[]) {
  const now = Date.now();
  for (const [name, expires] of approved) {
    if (expires <= now) {
      approved.delete(name);
    }
  }
  for (const name of subjects.slice(0, 8)) {
    if (/^[\p{L}\p{N}_]{1,64}$/u.test(name) && approved.size < 256) {
      approved.set(encodeURIComponent(name), now + 120_000);
    }
  }
}
export function scheduledSubject(encoded: string) {
  return (approved.get(encoded) ?? 0) > Date.now();
}
export const subjectDepthHeader = "x-asm-mastodon-depth";

// Only scheduled local subjects on the largest seed can use the deeper page.
// Validate the whole URL so a hint never changes a cursor or an interactive
// request, or enables another origin, filter, credential or extra parameter.
export function mastodonSubjectPages(target: URL) {
  if (target.hostname !== "mastodon.social") {
    return;
  }
  const name = target.pathname.split("/").at(-1);
  if (!name || !scheduledSubject(name)) {
    return;
  }
  const base = `https://mastodon.social/api/v1/timelines/tag/${name}?local=true&limit=`;
  const legacy = `${base}20`;
  const full = `${base}40`;
  return target.href === legacy || target.href === full
    ? { legacy, full }
    : undefined;
}
