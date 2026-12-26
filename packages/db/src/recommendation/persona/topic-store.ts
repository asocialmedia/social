import { createHash } from "node:crypto";

import { abortable } from "@asm/protocols/discovery";

import { networkContentTopics } from "./network-features";

interface Input {
  id: string;
  text: string;
  declared: readonly string[];
  languages?: readonly string[];
  shared?: boolean;
}
interface Store {
  mget: (...keys: string[]) => Promise<(string | null)[]>;
  pipeline: () => {
    set: (key: string, value: string, mode: "EX", ttl: number) => unknown;
    exec: () => Promise<unknown>;
  };
}

function decode(value: string | null | undefined): string[] | undefined {
  if (!value || value.length > 8192) {
    return;
  }
  try {
    const result: unknown = JSON.parse(value);
    if (
      Array.isArray(result) &&
      result.length <= 20 &&
      result.every(
        (topic) =>
          typeof topic === "string" && topic.length >= 2 && topic.length <= 64
      )
    ) {
      return result;
    }
  } catch {
    return undefined;
  }
}

export async function topicFeatures(inputs: Input[], store: Store) {
  const revisions = inputs.map(
    ({ text, declared, languages = [] }) =>
      `asm:topics:v1:${createHash("sha256")
        .update(JSON.stringify([text, declared, languages]))
        .digest("hex")}`
  );
  const keys = [
    ...new Set(revisions.filter((_, index) => inputs[index].shared === true)),
  ].slice(0, 1200);
  const byRevision = new Map<string, string[]>();
  let writable = false;
  if (keys.length) {
    try {
      const hits = await abortable(
        store.mget(...keys),
        AbortSignal.timeout(15)
      );
      for (const [index, key] of keys.entries()) {
        const topics = decode(hits[index]);
        if (topics) {
          byRevision.set(key, topics);
        }
      }
      writable = true;
    } catch {
      // Local inference remains available during a cache outage.
    }
  }
  const missing = writable ? keys.filter((key) => !byRevision.has(key)) : [];
  const result = new Map<string, string[]>();
  for (const [index, input] of inputs.entries()) {
    const key = revisions[index];
    const topics =
      byRevision.get(key) ??
      networkContentTopics(input.text, input.declared, input.languages);
    byRevision.set(key, topics);
    result.set(input.id, topics);
  }
  if (missing.length) {
    const batch = store.pipeline();
    for (const key of missing) {
      batch.set(key, JSON.stringify(byRevision.get(key)), "EX", 3600);
    }
    void batch.exec().catch(() => {
      /* empty */
    });
  }
  return result;
}
