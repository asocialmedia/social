// Index current public material only. Keys are checked against the live
// edition on every read, and language, promotion and safety policy still run.
export interface PublicDocument {
  key: string;
  text: string;
  author: string;
  tags: string[];
}
type Source = "world" | "mastodon";
type Vector = Float32Array;
interface Segment {
  until: number;
  rows: Map<string, Vector>;
  anchors: Map<string, Vector>;
}
const shared = globalThis as typeof globalThis & {
  asmSegments?: Map<Source, Segment>;
};
shared.asmSegments ??= new Map<Source, Segment>();
const segments = shared.asmSegments;
const queries = new Map<string, Set<string>>();
const canonical = (term: string) =>
  term.normalize("NFKC").toLowerCase().trim().replace(/^#/u, "");
export function installSegment(
  source: Source,
  rows: Map<string, Vector>,
  anchors: Map<string, Vector>,
  now: number
) {
  segments.set(source, { rows, anchors, until: now + 150_000 });
  queries.clear();
}
export function semanticMatches(
  source: Source,
  interests: readonly string[],
  now = Date.now()
) {
  const result = new Set<string>();
  const segment = segments.get(source);
  if (!segment || segment.until <= now || segment.rows.size < 32) {
    return result;
  }
  for (const value of interests.slice(0, 8)) {
    const term = canonical(value);
    const anchor = segment.anchors.get(term);
    if (!anchor) {
      continue;
    }
    const cacheKey = JSON.stringify([source, term, segment.until]);
    let matches = queries.get(cacheKey);
    if (!matches) {
      const scores: { key: string; score: number }[] = [];
      let squares = 0;
      let sum = 0;
      for (const [key, vector] of segment.rows) {
        let score = 0;
        for (let i = 0; i < vector.length; i += 1) {
          score += vector[i] * anchor[i];
        }
        sum += score;
        squares += score * score;
        scores.push({ key, score });
      }
      const mean = sum / scores.length;
      const deviation = Math.sqrt(
        Math.max(0, squares / scores.length - mean ** 2)
      );
      // Require both positive similarity and separation from this edition's
      // background. Leave the related pool empty for flat or weak distributions.
      const floor = Math.max(0.4, mean + 2.5 * deviation);
      matches = new Set(
        scores
          .filter((item) => item.score > floor)
          .toSorted((a, b) => b.score - a.score)
          .slice(0, Math.ceil(Math.sqrt(scores.length)))
          .map((item) => item.key)
      );
      if (queries.size >= 256) {
        queries.clear();
      }
      queries.set(cacheKey, matches);
    }
    for (const id of matches) {
      result.add(id);
    }
  }
  return result;
}
