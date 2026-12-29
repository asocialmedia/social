// Run from apps/web with the image's models/discovery directory present.
// Input is a JSON array of public [headline, labels] pairs in edition order.
import { readFile } from "node:fs/promises";

import { z } from "zod";

import { semanticMatches } from "../src/lib/protocols/semantic-retrieval";
import { updateSemanticIndex } from "../src/lib/protocols/semantic-worker";

const filename = process.argv.at(2);
if (!filename) {
  throw new Error("Provide a public headline dataset");
}
const rows = z
  .array(z.tuple([z.string(), z.array(z.string())]))
  .min(32)
  .max(3072)
  .parse(JSON.parse(await readFile(filename, "utf-8")));
const counts = new Map<string, number>();
for (const [, tags] of rows) {
  for (const tag of new Set(tags.map((value) => value.toLowerCase().trim()))) {
    if (tag.length >= 4) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
}
const topics = [...counts]
  .filter(([, n]) => n >= 3)
  .toSorted((a, b) => b[1] - a[1])
  .slice(0, 20)
  .map(([name]) => name);
const start = performance.now();
// Withhold every editorial label from the document encoder. Labels are only
// queries and proxy judgments. They do not determine document similarity.
const documents = rows.map(([text], i) => ({
  key: String(i),
  author: "",
  text,
  tags: [],
}));
await updateSemanticIndex("world", documents, topics);
const elapsed = performance.now() - start;
const encodeWarm = performance.now();
await updateSemanticIndex("world", documents, topics);
const warm = performance.now() - encodeWarm;
const outcomes = topics.map((term) => {
  const related = semanticMatches("world", [term]);
  const judgments = rows.map(([title, tags], i) => ({
    hit: tags.some((tag) => tag.trim().toLowerCase() === term),
    literal: title.toLowerCase().includes(term),
    semantic: related.has(String(i)),
  }));
  const extra = judgments.filter((row) => row.semantic && !row.literal);
  return {
    positives: judgments.filter((row) => row.hit).length,
    literal: judgments.filter((row) => row.hit && row.literal).length,
    additional: extra.filter((row) => row.hit).length,
    selected: extra.length,
  };
});
const total = (field: keyof (typeof outcomes)[number]) =>
  outcomes.reduce((sum, row) => sum + row[field], 0);
if (!outcomes.length || !total("selected")) {
  throw new Error("No additional retrievals. Check the model files and input");
}
process.stdout.write(
  `${JSON.stringify({ headlines: rows.length, topics: topics.length, coldMs: Math.round(elapsed), warmMs: Math.round(warm), positives: total("positives"), literal: total("literal"), additional: total("additional"), selected: total("selected"), outcomes })}\n`
);
