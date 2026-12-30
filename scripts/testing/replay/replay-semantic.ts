import {
  installSegment,
  semanticMatches,
} from "@asm/web/src/lib/protocols/semantic-retrieval";

// Run only in the dedicated diagnostic process. installSegment replaces
// process-local vectors and invalidates prior lookups.
export function densityProbe(strong: number, varied = false, total = 213) {
  if (total > 383 || strong > total || strong < 0 || total < 1)
    throw new Error("Invalid vector population");
  const term = "fixture";
  const anchor = new Float32Array(384);
  anchor[0] = 1;
  const rows = new Map<string, Float32Array>();
  const scores: number[] = [];
  for (let i = 0; i < total; i += 1) {
    const similarity =
      (i < strong ? 0.75 : 0.15) + (varied ? 0.03 * Math.sin(2.41 * i) : 0);
    const vector = new Float32Array(384);
    vector[0] = similarity;
    vector[i + 1] = Math.sqrt(1 - similarity ** 2);
    scores.push(vector[0]);
    rows.set(String(i), vector);
  }
  const mean = scores.reduce((a, b) => a + b, 0) / total;
  const deviation = Math.sqrt(
    scores.reduce((sum, x) => sum + (x - mean) ** 2, 0) / total
  );
  const floor = Math.max(0.4, mean + 2.5 * deviation);
  installSegment("mastodon", rows, new Map([[term, anchor]]), 1000);
  const matched = semanticMatches("mastodon", [term], 1001);
  const above = scores.filter((score) => score > floor).length;
  return {
    strong,
    total,
    varied,
    floor,
    above,
    matched: matched.size,
    capped: total < 32 ? 0 : above - matched.size,
    absentAnchor: semanticMatches("mastodon", ["missing"], 1001).size,
    omitted: semanticMatches(
      "mastodon",
      [...Array<string>(8).fill("missing"), term],
      1001
    ).size,
    expired: semanticMatches("mastodon", [term], 151000).size,
  };
}

if (import.meta.main)
  console.log(
    JSON.stringify(
      [
        densityProbe(1, false, 31),
        densityProbe(1, false, 32),
        ...[false, true].flatMap((varied) =>
          [0, 29, 30, 40, 213].map((strong) => densityProbe(strong, varied))
        ),
      ],
      null,
      2
    )
  );
