import { setSystemTime } from "bun:test";

import {
  installSegment,
  semanticMatches,
} from "@asm/web/src/lib/protocols/semantic-retrieval";

import { replay } from "./replay-feed";
import { generate } from "./replay-fixtures";
import { identity, revisionKey } from "./replay-inventory";

const term = "astronomy";

function vector(score: number, index: number) {
  const value = new Float32Array(384);
  value[0] = score;
  value[index + 1] = Math.sqrt(1 - score ** 2);
  return value;
}

function clearPeers() {
  for (const source of ["bluesky", "world"] as const)
    installSegment(source, new Map(), new Map(), 0);
}

// Test peer support separately from the fixed density comparison.
export function corroborationProbe() {
  clearPeers();
  const probe = (authors: number, label = 0.32, at = 1001) => {
    const examples = Array.from({ length: 6 }, (_, i) => ({
      key: String(i),
      author: String(i % Math.max(authors, 1)),
      text: "",
      tags: [term],
    }));
    installSegment(
      "bluesky",
      new Map(examples.map((doc) => [doc.key, vector(0.38, 0)])),
      new Map([[term, vector(1, 0)]]),
      1000,
      authors ? examples : []
    );
    const pool = Array.from(
      { length: 64 },
      (_, i) => [String(i), vector(i ? 0.1 : label, i)] as const
    );
    installSegment("mastodon", new Map(pool), new Map(), 1001);
    return semanticMatches("mastodon", [term], at).size;
  };
  try {
    return {
      missing: probe(0),
      singleAuthor: probe(1),
      twoAuthors: probe(2),
      independent: probe(3),
      expiredPeer: probe(3, 0.32, 151000),
      weak: probe(3, 0.2),
    };
  } finally {
    clearPeers();
  }
}

export async function compareRetrieval(strong: number, total: number) {
  if (
    !Number.isInteger(strong) ||
    !Number.isInteger(total) ||
    total < 32 ||
    total > 383 ||
    strong < 0 ||
    strong >= total
  )
    throw new Error("Invalid vector population");
  clearPeers();
  const f = generate("narrow", "personalized", 7, "holdout", total);
  // Construct a synthetic public segment first. One post is edited before serving.
  for (const [i, row] of f.rows.entries()) {
    row.source = "mastodon";
    row.scope = "public";
    row.withdrawn = false;
    row.media = { state: "none" };
    row.format = "text";
    row.topic = i < Math.ceil(Math.sqrt(total)) ? "gardening" : "astronomy";
    row.language = i === 1 ? "fr" : "en";
  }
  const vectors = new Map(
    f.rows.map((row, i) => [
      revisionKey(row),
      vector(i < strong ? 0.75 : 0.15, i),
    ])
  );
  installSegment(
    "mastodon",
    vectors,
    new Map([[term, vector(1, 0)]]),
    f.now - 100
  );
  const matches = semanticMatches("mastodon", [term], f.now);
  f.rows[0].revision = "r2";
  f.rows[0].sequence += 1;
  f.hidden = [identity(f.rows[2])];
  f.excluded = ["post:" + identity(f.rows[3])];
  f.suppressed = [identity(f.rows[4])];
  const run = async (
    cohort: "narrow" | "focused" | "muted" | "multilingual"
  ) => {
    const input = { ...f, cohort };
    const lexical = await replay(input);
    const hybrid = await replay({
      ...input,
      semantic: {
        at: f.now - 100,
        edition: f.edition,
        rows: total,
        matches: [...matches],
      },
    });
    const lexicalEligible = new Set(
      lexical.decisions.filter((row) => !row.loss).map((row) => row.key)
    );
    const extra = hybrid.decisions.filter(
      (row) => !row.loss && !lexicalEligible.has(row.key)
    );
    const extraIds = new Set(extra.map((row) => identity(f.rows[row.index])));
    const excluded = hybrid.decisions.filter(
      (row) => row.loss && matches.has(row.key)
    );
    const excludedIds = new Set(
      excluded.map((row) => identity(f.rows[row.index]))
    );
    if (hybrid.ids.some((id) => excludedIds.has(id)))
      throw new Error("Excluded vector hit delivered");
    return {
      stale: hybrid.semantic.stale,
      lexicalEligible: lexicalEligible.size,
      hybridEligible: hybrid.stages.eligible,
      extraEligible: extra.length,
      excludedFromDelivery: excluded.length,
      reasons: excluded.map((row) => row.loss),
      extraHead: hybrid.ids.slice(0, 20).filter((id) => extraIds.has(id))
        .length,
      changedHead: hybrid.ids
        .slice(0, 20)
        .filter((id, i) => id !== lexical.ids[i]).length,
      lexicalFill: lexical.metrics.size,
      hybridFill: hybrid.metrics.size,
    };
  };
  return {
    strong,
    total,
    cap: Math.ceil(Math.sqrt(total)),
    vectorHits: matches.size,
    modes: {
      narrow: await run("narrow"),
      focused: await run("focused"),
      muted: await run("muted"),
      multilingual: await run("multilingual"),
    },
  };
}

if (import.meta.main) {
  setSystemTime(generate("narrow", "personalized", 7, "holdout").now);
  const results = [];
  for (const [strong, total] of [
    [7, 56],
    [8, 56],
    [29, 213],
    [30, 213],
  ])
    results.push(await compareRetrieval(strong, total));
  console.log(
    JSON.stringify({ peers: corroborationProbe(), results }, null, 2)
  );
}
