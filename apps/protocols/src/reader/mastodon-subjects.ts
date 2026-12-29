import { mastodonDiscoveryInstances } from "@asm/protocols/discovery";

// Never share a scheduled term or its page depth across origins.
const approved = new Map<string, { expires: number; deep: boolean }>();
export function approvePublicSubjects(
  origin: string,
  subjects: readonly string[],
  deep: readonly string[] = []
) {
  if (!mastodonDiscoveryInstances.some((seed) => seed === origin)) {
    return;
  }
  const now = Date.now();
  for (const [key, grant] of approved) {
    if (grant.expires <= now) {
      approved.delete(key);
    }
  }
  for (const name of subjects.slice(0, 8)) {
    const key = `${origin}/${encodeURIComponent(name)}`;
    if (
      /^[\p{L}\p{N}_]{1,64}$/u.test(name) &&
      (approved.size < 256 || approved.has(key))
    ) {
      approved.set(key, { expires: now + 120_000, deep: deep.includes(name) });
    }
  }
}
export function scheduledSubject(origin: string, encoded: string) {
  const grant = approved.get(`${origin}/${encoded}`);
  return grant && grant.expires > Date.now() ? grant : undefined;
}
export const subjectDepthHeader = "x-asm-mastodon-depth";

// Reconstruct the canonical local page after authentication and URL validation.
// The hint cannot change a cursor, filter, credential or extra parameter.
export function acceptDepthHint(target: URL) {
  const name = target.pathname.split("/").at(-1);
  if (
    !name ||
    target.href !==
      `https://${target.hostname}/api/v1/timelines/tag/${name}?local=true&limit=20`
  ) {
    return;
  }
  const term = decodeURIComponent(name);
  approvePublicSubjects(target.hostname, [term], [term]);
}
export function mastodonSubjectPages(target: URL) {
  const name = target.pathname.split("/").at(-1);
  if (!name || !scheduledSubject(target.hostname, name)?.deep) {
    return;
  }
  const base = `https://${target.hostname}/api/v1/timelines/tag/${name}?local=true&limit=`;
  const legacy = `${base}20`;
  const full = `${base}40`;
  return target.href === legacy || target.href === full
    ? { legacy, full }
    : undefined;
}
