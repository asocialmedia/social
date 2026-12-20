// Older servers only return the ranked labels. Never invent scores for them.
export function topicChartRows(topics: string[], strengths?: number[]) {
  const scored =
    strengths?.length === topics.length &&
    strengths.every(
      (value) => Number.isInteger(value) && value >= 0 && value <= 100
    ) &&
    strengths.some((value) => value > 0);
  return topics.map((topic, index) => ({
    topic,
    strength: scored ? strengths[index] : undefined,
  }));
}
