// An inverted index of distinct authors prevents a single prolific account
// from manufacturing a connection. Only consider links for exploration.
export class PublicTopicIndex {
  private readonly authors = new Map<string, Set<string>>();
  private readonly edges = new Map<string, Map<string, Set<string>>>();
  add(author: string, topics: readonly string[]) {
    const terms = [
      ...new Set(
        topics
          .map((t) => t.toLowerCase().trim().replace(/^#/u, ""))
          .filter((t) => /^[\p{L}\p{N} _-]{3,48}$/u.test(t))
      ),
    ];
    if (!author || terms.length > 8) {
      return;
    }
    for (const term of terms) {
      const group = this.authors.get(term) ?? new Set<string>();
      this.authors.set(term, group.add(author));
      const edges = this.edges.get(term) ?? new Map<string, Set<string>>();
      for (const other of terms) {
        if (other !== term) {
          edges.set(other, (edges.get(other) ?? new Set<string>()).add(author));
        }
      }
      this.edges.set(term, edges);
    }
  }
  // Export only corroborated relationships. Keep author sets process-local.
  links() {
    return [...this.edges.keys()]
      .flatMap((term) => {
        const related = this.neighbors([term]);
        return related.length
          ? [{ term, related, support: this.authors.get(term)?.size ?? 0 }]
          : [];
      })
      .toSorted((a, b) => b.support - a.support)
      .slice(0, 512);
  }
  neighbors(roots: readonly string[]) {
    const scores = new Map<string, number>();
    for (const root of roots) {
      const key = root.toLowerCase();
      const count = this.authors.get(key)?.size ?? 0;
      for (const [term, group] of this.edges.get(key) ?? []) {
        if (group.size < 3 || roots.includes(term)) {
          continue;
        }
        const similarity =
          group.size / Math.sqrt(count * (this.authors.get(term)?.size ?? 1));
        if (similarity >= 0.25) {
          scores.set(term, Math.max(scores.get(term) ?? 0, similarity));
        }
      }
    }
    return [...scores]
      .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 6)
      .map(([term]) => term);
  }
}

// A bounded sample spanning high, middle and low support. Report ranks and
// counts rather than publishing tags, account IDs or selected interests.
export function measureTopicSupply(
  rows: readonly {
    author: string;
    topics: readonly string[];
    at: number;
    ready: boolean;
  }[],
  now: number
) {
  const groups = new Map<
    string,
    {
      authors: Set<string>;
      items: number;
      ready: number;
      fresh: number;
      newest: number;
    }
  >();
  const index = new PublicTopicIndex();
  for (const row of rows) {
    const terms = [
      ...new Set(
        row.topics
          .map((t) => t.trim().toLowerCase().replace(/^#/u, ""))
          .filter((t) => /^[\p{L}\p{N} _-]{3,48}$/u.test(t))
      ),
    ];
    if (terms.length > 8 || row.at > now || !Number.isFinite(row.at)) {
      continue;
    }
    if (row.ready) {
      index.add(row.author, terms);
    }
    for (const term of terms) {
      const group = groups.get(term) ?? {
        authors: new Set<string>(),
        items: 0,
        ready: 0,
        fresh: 0,
        newest: 0,
      };
      group.authors.add(row.author);
      group.items += 1;
      group.ready += Number(row.ready);
      group.newest = Math.max(group.newest, row.at);
      group.fresh += Number(row.ready && now - row.at <= 3_600_000);
      groups.set(term, group);
    }
  }
  const ordered = [...groups]
    .filter(([, group]) => group.authors.size >= 2)
    .toSorted(
      (a, b) =>
        b[1].authors.size - a[1].authors.size || a[0].localeCompare(b[0])
    );
  const count = Math.min(20, ordered.length);
  const samples = Array.from({ length: count }, (_, i) => {
    const rank = Math.round(
      (i * (ordered.length - 1)) / Math.max(count - 1, 1)
    );
    const entry = ordered[rank];
    if (!entry) {
      throw new Error("Missing supply sample");
    }
    const [term, group] = entry;
    return {
      rank: rank + 1,
      authors: group.authors.size,
      items: group.items,
      ready: group.ready,
      fresh: group.fresh,
      newestMs: now - group.newest,
      neighbors: index.neighbors([term]).length,
    };
  });
  return { index, samples, topics: ordered.length };
}

export const publicAssociationKey = "asm:discovery:public-links:v1";

export const editionSignalsKey = "asm:discovery:edition-signals:v1";

// Choose current editorial subjects without leaking follows, viewer interests
// or interaction histories. Limit repeated contributions from one publisher.
export function editionSignals(
  stories: readonly {
    source: string;
    tags: readonly string[];
    published: number;
  }[],
  now: number
) {
  const evidence = new Map<string, Map<string, number>>();
  for (const story of stories) {
    const hours = (now - story.published) / 3_600_000;
    if (!(hours >= 0 && hours <= 168)) {
      continue;
    }
    for (const tag of new Set(
      story.tags.slice(0, 12).map((name) => name.trim().toLowerCase())
    )) {
      if (!/^[\p{L}\p{N}_]{3,48}$/u.test(tag)) {
        continue;
      }
      const group = evidence.get(tag) ?? new Map<string, number>();
      group.set(
        story.source,
        (group.get(story.source) ?? 0) + 1 / (1 + hours / 24)
      );
      evidence.set(tag, group);
    }
  }
  return [...evidence]
    .map(([term, sources]) => ({
      term,
      support: [...sources.values()].reduce((sum, n) => sum + Math.log1p(n), 0),
    }))
    .filter((row) => row.support >= 1)
    .toSorted((a, b) => b.support - a.support || a.term.localeCompare(b.term))
    .slice(0, 128)
    .map((row) => row.term);
}

// Some public clients omit structured facets. Extract only standalone hashtags for
// aggregate evidence, without promoting incidental text to editorial metadata.
export function publicEvidence(tags: readonly string[], text: string) {
  const body = text
    .slice(0, 2048)
    .normalize("NFKC")
    .replaceAll(/https?:\/\/\S+|@\S+/giu, " ");
  const inferred = [
    ...body.matchAll(/(?:^|\s)#(?<tag>[\p{L}\p{N}_]{3,48})(?![\p{L}\p{N}_])/gu),
  ].map((match) => match.groups?.tag ?? "");
  return [
    ...new Set(
      [...tags, ...inferred].map((name) =>
        name.trim().toLowerCase().replace(/^#/u, "")
      )
    ),
  ];
}
