import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import { getWebLogger } from "@/lib/otel";

import { installSegment } from "./semantic-retrieval";
import type { PublicDocument, SemanticSource } from "./semantic-retrieval";

async function encoder() {
  const [{ Tokenizer }, ort] = await Promise.all([
    import("@huggingface/tokenizers"),
    import("onnxruntime-node"),
  ]);
  const folder = path.join(process.cwd(), "models", "discovery");
  const tokenizer = new Tokenizer(
    JSON.parse(await readFile(path.join(folder, "tokenizer.json"), "utf-8")),
    JSON.parse(
      await readFile(path.join(folder, "tokenizer_config.json"), "utf-8")
    )
  );
  const session = await ort.InferenceSession.create(
    path.join(folder, "model.onnx"),
    { intraOpNumThreads: 1, interOpNumThreads: 1, executionProviders: ["cpu"] }
  );
  return async (texts: string[]) => {
    const tokens = texts.map((text) => {
      const { ids } = tokenizer.encode(text.slice(0, 512));
      return ids.length <= 64 ? ids : [...ids.slice(0, 63), ...ids.slice(-1)];
    });
    const width = Math.max(...tokens.map((row) => row.length));
    const length = tokens.length * width;
    const ids = new BigInt64Array(length);
    const mask = new BigInt64Array(length);
    for (const [i, row] of tokens.entries()) {
      for (const [j, id] of row.entries()) {
        ids[i * width + j] = BigInt(id);
        mask[i * width + j] = 1n;
      }
    }
    const tensor = (data: BigInt64Array) =>
      new ort.Tensor("int64", data, [texts.length, width]);
    const outputs = await session.run({
      input_ids: tensor(ids),
      attention_mask: tensor(mask),
      token_type_ids: tensor(new BigInt64Array(length)),
    });
    const output = outputs[session.outputNames[0]];
    const { data } = output;
    if (
      !(data instanceof Float32Array) ||
      output.dims.length !== 3 ||
      output.dims[2] !== 384
    ) {
      throw new Error("Unexpected embedding shape");
    }
    return tokens.map((row, i) => {
      const vector = new Float32Array(384);
      for (let j = 0; j < row.length; j += 1) {
        const offset = (i * width + j) * vector.length;
        for (let k = 0; k < vector.length; k += 1) {
          vector[k] += data[offset + k];
        }
      }
      const norm = Math.hypot(...vector);
      if (!Number.isFinite(norm) || !norm) {
        throw new Error("Invalid embedding");
      }
      return vector.map((value) => value / norm);
    });
  };
}

// Next can load instrumentation and route handlers in separate bundles.
interface ModelState {
  engine?: ReturnType<typeof encoder>;
  running: Set<string>;
  cache: Map<string, Float32Array>;
  retry: number;
}
const shared = globalThis as typeof globalThis & {
  asmPublicEncoder?: ModelState;
};
shared.asmPublicEncoder ??= { running: new Set(), cache: new Map(), retry: 0 };
const state = shared.asmPublicEncoder;
const { running, cache } = state;
const digest = (text: string) =>
  createHash("sha256").update(text).digest("base64url");
export async function updateSemanticIndex(
  source: SemanticSource,
  documents: PublicDocument[],
  externalTerms: string[] = []
) {
  if (
    process.env.ASM_SEMANTIC_READS === "0" ||
    running.has(source) ||
    Date.now() < state.retry
  ) {
    return;
  }
  const start = Date.now();
  running.add(source);
  try {
    const embed = await (state.engine ??= encoder());
    const rows = documents.slice(0, 3072);
    const groups = new Map<string, Set<string>>();
    for (const row of rows) {
      for (const tag of row.tags.slice(0, 8)) {
        const term = tag.toLowerCase().trim().replace(/^#/u, "");
        if (!/^[\p{L}\p{N} _-]{3,48}$/u.test(term)) {
          continue;
        }
        const authors = groups.get(term) ?? new Set<string>();
        groups.set(term, authors.add(row.author));
      }
    }
    const anchors = [
      ...new Set([
        ...externalTerms,
        ...[...groups]
          .filter(([, authors]) => authors.size >= 2)
          .toSorted((a, b) => b[1].size - a[1].size)
          .map(([term]) => term),
      ]),
    ].slice(0, 512);
    const wanted = [
      ...new Set([...anchors, ...rows.map((row) => row.text)]),
    ].filter((text) => text.trim() && !cache.has(digest(text)));
    for (let i = 0; i < wanted.length; i += 16) {
      const batch = wanted.slice(i, i + 16);
      // oxlint-disable-next-line no-await-in-loop -- only one inference per source at a time
      const vectors = await embed(batch);
      for (const [j, vector] of vectors.entries()) {
        cache.set(digest(batch[j]), vector);
      }
      // oxlint-disable-next-line no-await-in-loop -- yield CPU to interactive requests between batches
      await pause(15);
    }
    const vectors = new Map<string, Float32Array>();
    for (const row of rows) {
      const vector = cache.get(digest(row.text));
      if (vector) {
        vectors.set(row.key, vector);
      }
    }
    const labels = new Map<string, Float32Array>();
    for (const term of anchors) {
      const vector = cache.get(digest(term));
      if (vector) {
        labels.set(term, vector);
      }
    }
    installSegment(
      source,
      vectors,
      labels,
      Date.now(),
      source === "mastodon" ? [] : rows
    );
    while (cache.size > 8192) {
      cache.delete(cache.keys().next().value ?? "");
    }
    getWebLogger()?.info(
      {
        event: "discovery.semantic",
        source,
        documents: vectors.size,
        anchors: labels.size,
        encoded: wanted.length,
        durationMs: Date.now() - start,
      },
      "Semantic snapshot ready"
    );
    return { vectors, labels };
  } catch (error) {
    state.engine = undefined;
    state.retry = Date.now() + 60_000;
    getWebLogger()?.warn(
      {
        event: "discovery.semantic.failed",
        source,
        reason: error instanceof Error ? error.name : "unavailable",
        code:
          error instanceof Error &&
          "code" in error &&
          typeof error.code === "string"
            ? error.code.slice(0, 64)
            : "inference",
      },
      "Semantic snapshot deferred"
    );
  } finally {
    running.delete(source);
  }
}
