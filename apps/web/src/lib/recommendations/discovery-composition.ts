interface CompositionRow {
  story: string;
  actor: string;
  source: string;
}

// Stable ties retain the ranker's order. A topic alone never identifies a story.
export function diversify<T extends CompositionRow>(
  rows: readonly T[],
  penalty: number
) {
  const remaining = rows.map((row, index) => ({
    row,
    utility: 1 - index / rows.length,
    similarity: 0,
  }));
  const result: T[] = [];
  while (remaining.length) {
    let best = 0;
    const marginal = (item: (typeof remaining)[number]) =>
      item.utility - penalty * item.similarity;
    for (let i = 1; i < remaining.length; i += 1) {
      if (marginal(remaining[i]) > marginal(remaining[best])) {
        best = i;
      }
    }
    const [chosen] = remaining.splice(best, 1);
    result.push(chosen.row);
    for (const item of remaining) {
      const sameActor =
        item.row.source === chosen.row.source &&
        item.row.actor === chosen.row.actor;
      const similarity =
        item.row.story === chosen.row.story ? 1 : Number(sameActor) / 2;
      item.similarity = Math.max(item.similarity, similarity);
    }
  }
  return result;
}
