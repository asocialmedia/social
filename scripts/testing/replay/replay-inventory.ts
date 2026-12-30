import { z } from "zod";

const token = z.string().regex(/^[a-z0-9_-]{1,48}$/u);
const timestamp = z.int().nonnegative();
const source = z.enum([
  "asm",
  "bluesky",
  "mastodon",
  "lemmy",
  "community",
  "rss",
  "video",
]);
const assessment = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("none") }),
  z.strictObject({
    state: z.literal("safe"),
    revision: token,
    until: timestamp,
    at: timestamp,
  }),
  z.strictObject({
    state: z.enum([
      "pending",
      "denied",
      "unknown",
      "not-admitted",
      "transient",
      "permanent",
    ]),
  }),
]);

// Restricted offline inputs. No account IDs, text, credentials or provider URLs.
export const inventoryRow = z.strictObject({
  source,
  id: token,
  revision: token,
  sequence: z.int().nonnegative(),
  actor: token,
  story: token,
  published: timestamp,
  discovered: timestamp,
  verified: timestamp.nullable(),
  expires: timestamp,
  scope: z.enum(["public", "restricted"]),
  withdrawn: z.boolean(),
  language: z.enum(["en", "fr"]),
  format: z.enum(["text", "image", "video"]),
  topic: z.enum(["astronomy", "gardening", "history"]),
  media: assessment,
  evidence: z.enum(["origin", "native", "publisher"]),
  edition: token,
  observations: z
    .array(z.strictObject({ at: timestamp, likes: z.int().nonnegative() }))
    .max(8),
});
export type InventoryRow = z.infer<typeof inventoryRow>;
export const identity = (row: InventoryRow) => [row.source, row.id].join(":");
export const revisionKey = (row: InventoryRow) =>
  [identity(row), row.revision].join(":");

// Keep the newest fence even if it cannot be served. At equal sequence a
// withdrawal wins. Conflicting live revisions at one sequence fail closed.
export function reconcile(rows: readonly InventoryRow[], now: number) {
  const latest = new Map<string, InventoryRow>();
  const conflict = new Set<string>();
  for (const row of rows) {
    if (row.discovered > now) continue;
    const key = identity(row);
    const previous = latest.get(key);
    if (!previous || previous.sequence < row.sequence) {
      latest.set(key, row);
      conflict.delete(key);
    } else if (previous.sequence === row.sequence) {
      if (row.withdrawn) latest.set(key, row);
      else if (
        !previous.withdrawn &&
        JSON.stringify(row) !== JSON.stringify(previous)
      )
        conflict.add(key);
    }
  }
  for (const key of conflict) latest.delete(key);
  return latest;
}

export function readiness(row: InventoryRow, now: number) {
  if (row.withdrawn) return "withdrawn";
  if (row.scope !== "public") return "restricted";
  if (row.discovered > now || row.verified === null || row.verified > now)
    return "unverified";
  if (row.expires <= now) return "expired";
  if (row.published > now) return "future";
  return null;
}

export function mediaLoss(row: InventoryRow, now: number) {
  const verdict = row.media;
  if (verdict.state === "none") return row.format === "text" ? null : "unknown";
  if (verdict.state !== "safe") return verdict.state;
  if (verdict.revision !== row.revision) return "mismatch";
  if (verdict.at > now) return "pending";
  if (verdict.until <= now) return "expired-verdict";
  return null;
}

export function currentWindow(
  keys: readonly string[],
  rows: readonly InventoryRow[],
  now: number,
  allowed: (row: InventoryRow) => boolean
) {
  const current = Array.from(reconcile(rows, now).values());
  const index = new Map(current.map((row) => [revisionKey(row), row]));
  return Array.from(new Set(keys)).flatMap((key) => {
    const row = index.get(key);
    return row && !readiness(row, now) && !mediaLoss(row, now) && allowed(row)
      ? [row]
      : [];
  });
}
