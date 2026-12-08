export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a || !b || a.length === 0 || b.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let nA = 0;
  let nB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const vA = a[i] ?? 0;
    const vB = b[i] ?? 0;
    dot += vA * vB;
    nA += vA * vA;
    nB += vB * vB;
  }
  if (nA === 0 || nB === 0) {
    return 0;
  }
  return dot / (Math.sqrt(nA) * Math.sqrt(nB));
}
