// Sample the same public subjects for all readers. The minute and origin are the
// only inputs, so neither the choice nor timing of a tag can reveal a profile.
// The third column uses one of the two rotating trend slots when available.
// Shorter gaps help sparse topics whose authors seldom appear in global trends.
export const publicSubjects = [
  ["photography", "programming", "illustration"],
  ["art", "science", "anime"],
  ["music", "opensource", "manga"],
  ["gaming", "nature", "fanart"],
  ["anime", "technology", "pixelart"],
  ["books", "linux", "manga"],
  ["movies", "space", "indiedev"],
  ["gamedev", "travel", "anime"],
  ["manga", "design", "animation"],
] as const;

// This extra lane is fixed and independent of demand, including on cold start.
export const companionSubjects = [
  "fanart",
  "cosplay",
  "animation",
  "animeart",
  "illustration",
  "indiegames",
  "streetphotography",
  "astronomy",
  "visualnovel",
] as const;
const approved = new Set<string>([
  ...publicSubjects.flat(),
  ...companionSubjects,
]);
export const subjectDepthHeader = "x-asm-mastodon-depth";

// Only scheduled local subjects on the largest seed can use the deeper page.
// Validate the whole URL so a hint never changes a cursor or an interactive
// request, or enables another origin, filter, credential or extra parameter.
export function mastodonSubjectPages(target: URL) {
  if (target.hostname !== "mastodon.social") {
    return;
  }
  const name = target.pathname.split("/").at(-1);
  if (!name || !approved.has(name)) {
    return;
  }
  const base = `https://mastodon.social/api/v1/timelines/tag/${name}?local=true&limit=`;
  const legacy = `${base}20`;
  const full = `${base}40`;
  return target.href === legacy || target.href === full
    ? { legacy, full }
    : undefined;
}
