// Index current public material only. Keys are checked against the live
// edition on every read, and language, promotion and safety policy still run.
export interface PublicDocument {
  key: string;
  text: string;
  author: string;
  tags: string[];
}
export type SemanticSource = "world" | "mastodon" | "bluesky";
type Vector = Float32Array;
interface Segment {
  until: number;
  examples: Map<string, Vector[]>;
  rows: Map<string, Vector>;
  anchors: Map<string, Vector>;
}
const shared = globalThis as typeof globalThis & {
  asmSegments?: Map<SemanticSource, Segment>;
};
shared.asmSegments ??= new Map<SemanticSource, Segment>();
const segments = shared.asmSegments;
const queries = new Map<string, Set<string>>();
const canonical = (term: string) =>
  term.normalize("NFKC").toLowerCase().trim().replace(/^#/u, "");
export function installSegment(
  source: SemanticSource,
  rows: Map<string, Vector>,
  anchors: Map<string, Vector>,
  now: number,
  documents: readonly PublicDocument[] = []
) {
  const groups = new Map<string, Map<string, Vector>>();
  for (const doc of documents) {
    const vector = rows.get(doc.key);
    if (!vector || !doc.author) {
      continue;
    }
    for (const name of doc.tags.slice(0, 8)) {
      const term = canonical(name);
      const anchor = anchors.get(term);
      if (!anchor || similarity(anchor, vector) < 0.35) {
        continue;
      }
      const authors = groups.get(term) ?? new Map<string, Vector>();
      if (authors.size < 12 && !authors.has(doc.author)) {
        authors.set(doc.author, vector);
        groups.set(term, authors);
      }
    }
  }
  const examples = new Map<string, Vector[]>();
  for (const [term, authors] of groups) {
    if (authors.size >= 3) {
      examples.set(term, [...authors.values()]);
    }
  }
  segments.set(source, { rows, anchors, examples, until: now + 150_000 });
  queries.clear();
}
function similarity(a: Vector, b: Vector) {
  if (a.length !== b.length) {
    return 0;
  }
  let total = 0;
  for (let i = 0; i < a.length; i += 1) {
    total += a[i] * b[i];
  }
  return total;
}

// A match to a single publisher or author cannot move an item into exploration.
function corroboratedScore(label: number, vector: Vector, examples: Vector[]) {
  if (label < 0.25 || examples.length < 3) {
    return label;
  }
  const scores = examples
    .map((example) => similarity(example, vector))
    .toSorted((a, b) => b - a);
  return Math.max(label, (label + scores[2]) / 2);
}

export function semanticMatches(
  source: SemanticSource,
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
    const peers =
      source === "mastodon"
        ? [segments.get("bluesky"), segments.get("world")].flatMap((peer) =>
            peer && peer.until > now && peer.examples.has(term) ? [peer] : []
          )
        : [];
    const anchor = segment.anchors.get(term) ?? peers[0]?.anchors.get(term);
    if (!anchor) {
      continue;
    }
    const cacheKey = JSON.stringify([
      source,
      term,
      segment.until,
      peers.map((peer) => peer.until),
    ]);
    let matches = queries.get(cacheKey);
    if (!matches) {
      const scores: { key: string; score: number }[] = [];
      const examples = peers.flatMap((peer) => peer.examples.get(term) ?? []);
      let squares = 0;
      let sum = 0;
      for (const [key, vector] of segment.rows) {
        const score = corroboratedScore(
          similarity(vector, anchor),
          vector,
          examples
        );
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

// Restrict expansion to current, independently supported public labels.
// A generic hub cannot recommend all the labels that happen to be near it.
const neighborhoods = new WeakMap<Segment, Map<string, string[]>>();
function closestLabels(segment: Segment, root: string): string[] {
  const vector = segment.anchors.get(root);
  if (!vector || segment.anchors.size < 32) {
    return [];
  }
  const saved = neighborhoods.get(segment) ?? new Map<string, string[]>();
  neighborhoods.set(segment, saved);
  const cached = saved.get(root);
  if (cached) {
    return cached;
  }
  let sum = 0;
  let squares = 0;
  const scores: { term: string; score: number }[] = [];
  for (const [term, candidate] of segment.anchors) {
    if (term === root) {
      continue;
    }
    let score = 0;
    for (let i = 0; i < vector.length; i += 1) {
      score += vector[i] * candidate[i];
    }
    scores.push({ term, score });
    sum += score;
    squares += score * score;
  }
  const mean = sum / scores.length;
  const sigma = Math.sqrt(Math.max(0, squares / scores.length - mean ** 2));
  const cutoff = Math.max(0.5, mean + 2.5 * sigma);
  const matches = scores
    .filter((row) => row.score > cutoff)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((row) => row.term);
  saved.set(root, matches);
  return matches;
}

export function semanticNeighbors(
  interests: readonly string[],
  now = Date.now()
) {
  const roots = new Set(interests.slice(0, 8).map(canonical));
  const matches = new Set<string>();
  for (const segment of segments.values()) {
    if (segment.until <= now) {
      continue;
    }
    for (const root of roots) {
      for (const term of closestLabels(segment, root)) {
        if (!roots.has(term) && closestLabels(segment, term).includes(root)) {
          matches.add(term);
        }
      }
    }
  }
  return [...matches];
}

// Reorder only the public edition's own subjects. A reciprocal neighbor can
// join the recurring sample early, even if it has fewer publishers. Never
// export a private term, a document, or a label from another vocabulary.
export function prioritizeEditionNeighbors(
  subjects: readonly string[],
  now = Date.now()
) {
  const allowed = new Set(subjects);
  const order = new Set<string>();
  const depth = Math.ceil(Math.sqrt(allowed.size));
  for (const term of subjects.slice(0, depth)) {
    if (order.has(term)) {
      continue;
    }
    order.add(term);
    const neighbor = semanticNeighbors([term], now).find(
      (candidate) => allowed.has(candidate) && !order.has(candidate)
    );
    if (neighbor) {
      order.add(neighbor);
    }
  }
  return [...new Set([...order, ...subjects])];
}
