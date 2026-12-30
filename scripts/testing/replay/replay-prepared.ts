import { z } from "zod";

import { generate, modes } from "./replay-fixtures";
import {
  identity,
  mediaLoss,
  readiness,
  reconcile,
  revisionKey,
} from "./replay-inventory";
import type { InventoryRow } from "./replay-inventory";

const clock = z.int().nonnegative();
const token = z.string().regex(/^[a-z0-9_-]{1,48}$/u);
const scopeSchema = z.strictObject({
  audience: token,
  mode: z.enum(modes),
  edition: token,
  profile: clock,
  permission: clock,
  policy: clock,
  experiment: token,
  surface: z.enum(["home", "explore", "gusts"]),
});
type Scope = z.infer<typeof scopeSchema>;
const windowSchema = z.strictObject({
  version: z.literal(1),
  scope: scopeSchema,
  at: clock,
  keys: z
    .array(
      z.string().regex(/^[a-z0-9_-]{1,48}:[a-z0-9_-]{1,48}:[a-z0-9_-]{1,48}$/u)
    )
    .max(512),
});
const scopeKey = (scope: Scope) => JSON.stringify(scopeSchema.parse(scope));
const maxLifetime = 15 * 60_000;
const maxBytes = 131072;

// This local checksum detects accidental damage. The fixture is never a bearer credential.
function checksum(value: string) {
  return Bun.hash(value).toString(16).padStart(16, "0");
}
export function prepareOrder(
  scope: Scope,
  keys: readonly string[],
  at: number
) {
  const revisions = new Map<string, string>();
  for (const key of keys) {
    const id = key.slice(0, key.lastIndexOf(":"));
    if (revisions.has(id) && revisions.get(id) !== key)
      throw new Error("Multiple revisions for the same identity");
    revisions.set(id, key);
  }
  const snapshot = windowSchema.parse({
    version: 1,
    scope,
    at,
    keys: [...revisions.values()],
  });
  const body = JSON.stringify(snapshot);
  return checksum(body) + body;
}
function decode(encoded: string | null) {
  if (!encoded || encoded.length > maxBytes || encoded.length < 17) return null;
  const body = encoded.slice(16);
  if (checksum(body) !== encoded.slice(0, 16)) return null;
  try {
    const parsed = windowSchema.safeParse(JSON.parse(body));
    return parsed.success
      ? { ...parsed.data, order: encoded.slice(0, 16) }
      : null;
  } catch {
    return null;
  }
}
interface Cursor {
  order: string;
  offset: number;
}
interface ReadOptions {
  encoded: string | null;
  scope: Scope;
  now: number;
  rows: readonly InventoryRow[];
  allowed: (row: InventoryRow) => boolean;
  cursor?: Cursor | null;
}
type Status = "corrupt" | "missing" | "scope" | "expired" | "cursor" | "ok";
interface Result {
  status: Status;
  items: InventoryRow[];
  cursor: Cursor | null;
  examined: number;
}
function empty(status: Status): Result {
  return { status, items: [], cursor: null, examined: 0 };
}
export function readOrder({
  encoded,
  scope,
  now,
  rows,
  allowed,
  cursor,
}: ReadOptions): Result {
  const snapshot = decode(encoded);
  if (!snapshot) return empty(encoded === null ? "missing" : "corrupt");
  if (scopeKey(snapshot.scope) !== scopeKey(scope)) return empty("scope");
  if (
    !Number.isSafeInteger(now) ||
    snapshot.at > now ||
    now - snapshot.at >= maxLifetime
  )
    return empty("expired");
  const { keys, order } = snapshot;
  if (
    cursor &&
    (cursor.order !== order ||
      !Number.isSafeInteger(cursor.offset) ||
      cursor.offset < 1 ||
      cursor.offset >= keys.length)
  )
    return empty("cursor");
  const current = reconcile(rows, now);
  const items: InventoryRow[] = [];
  const start = cursor?.offset ?? 0;
  let offset = start;
  while (offset < keys.length && items.length < 20) {
    const key = keys[offset++];
    const row = current.get(key.slice(0, key.lastIndexOf(":")));
    if (
      !row ||
      row.edition !== scope.edition ||
      revisionKey(row) !== key ||
      readiness(row, now) ||
      mediaLoss(row, now) ||
      !allowed(row)
    )
      continue;
    items.push(row);
  }
  return {
    status: "ok",
    items,
    cursor: offset < keys.length ? { order, offset } : null,
    examined: offset - start,
  };
}

type Admission = "busy" | "stored" | "discarded" | "failed";
export class PreparationPool {
  private readonly pending = new Map<string, Promise<Admission>>();
  private readonly saved = new Map<string, string>();
  private epoch = 0;
  private readonly concurrency: number;
  private readonly capacity: number;

  constructor(concurrency: number, capacity: number) {
    if (
      ![concurrency, capacity].every(
        (value) => Number.isSafeInteger(value) && value > 0 && value <= 512
      )
    ) {
      throw new RangeError("Invalid preparation limits");
    }
    this.concurrency = concurrency;
    this.capacity = capacity;
  }
  invalidate() {
    this.epoch += 1;
    this.saved.clear();
  }
  get(scope: Scope) {
    return this.saved.get(scopeKey(scope)) ?? null;
  }
  prepare(scope: Scope, build: () => Promise<string>): Promise<Admission> {
    const key = scopeKey(scope);
    const prior = this.pending.get(key);
    if (prior) return prior;
    if (this.pending.size >= this.concurrency) return Promise.resolve("busy");
    const epoch = this.epoch;
    const task = Promise.resolve()
      .then(build)
      .then((value): Admission => {
        const order = decode(value);
        if (epoch !== this.epoch || !order || scopeKey(order.scope) !== key)
          return "discarded";
        this.saved.delete(key);
        const oldest = this.saved.keys().next();
        if (this.saved.size >= this.capacity && !oldest.done)
          this.saved.delete(oldest.value);
        this.saved.set(key, value);
        return "stored";
      })
      .catch((): Admission => "failed")
      .finally(() => this.pending.delete(key));
    this.pending.set(key, task);
    return task;
  }
}

// Freeze inventory for ten minutes. Moderation and reader exclusions keep changing.
export function replayOutage() {
  const f = generate("multi", "latest", 7, "holdout");
  const scope: Scope = {
    audience: "example",
    mode: f.mode,
    profile: 1,
    permission: 1,
    edition: f.edition,
    policy: 1,
    experiment: "control",
    surface: "home",
  };
  const start = f.now;
  const rows = f.rows.map((row, i) => ({
    ...row,
    expires: i % 3 === 0 ? start + 180000 : row.expires,
  }));
  const encoded = prepareOrder(scope, rows.map(revisionKey), start);
  const policy = (row: InventoryRow) =>
    !f.hidden.includes(identity(row)) &&
    !f.excluded.includes("post:" + identity(row)) &&
    !f.suppressed.includes(identity(row));
  const stats = {
    samples: 0,
    invalid: 0,
    expiredMedia: 0,
    duplicateIds: 0,
    withheld: 0,
    full: 0,
    empty: 0,
    returned: 0,
    recovered: false,
  };
  const latency: number[] = [];
  for (let tick = 0; tick <= 60; tick++) {
    const now = start + tick * 10000;
    const allowed = (row: InventoryRow) =>
      policy(row) && (tick < 12 || row.actor !== "a2");
    const inventory =
      tick < 6 ? rows : [...rows, { ...rows[1], sequence: 2, withdrawn: true }];
    const before = performance.now();
    const result = readOrder({ encoded, scope, now, rows: inventory, allowed });
    latency.push(performance.now() - before);
    stats.samples += 1;
    stats.returned += result.items.length;
    stats.full += Number(result.items.length === 20);
    stats.empty += Number(!result.items.length);
    stats.withheld += result.examined - result.items.length;
    stats.duplicateIds +=
      result.items.length - new Set(result.items.map(identity)).size;
    for (const row of result.items) {
      if (
        row.withdrawn ||
        row.scope !== "public" ||
        row.expires <= now ||
        (tick >= 6 && row.id === rows[1].id) ||
        !allowed(row)
      )
        stats.invalid += 1;
      if (
        row.format !== "text" &&
        (row.media.state !== "safe" ||
          row.media.until <= now ||
          row.media.revision !== row.revision)
      )
        stats.expiredMedia += 1;
    }
  }
  const now = start + 610000;
  const next = {
    ...rows[6],
    id: "recovered",
    expires: now + 900000,
    story: "recovered",
    observations: [],
    sequence: 1,
    revision: "new",
    published: now - 2000,
    verified: now,
    discovered: now - 1000,
  };
  const resumed = readOrder({
    encoded: prepareOrder(
      scope,
      [revisionKey(next), ...rows.map(revisionKey)],
      now
    ),
    scope,
    now,
    rows: [...rows, { ...rows[1], sequence: 2, withdrawn: true }, next],
    allowed: (row) => policy(row) && row.actor !== "a2",
  });
  stats.recovered =
    resumed.items[0]?.revision === next.revision &&
    resumed.items[0]?.id === next.id;
  const times = latency.toSorted((a, b) => a - b);
  return {
    ...stats,
    p50Ms: times[Math.ceil(times.length * 0.5) - 1],
    p95Ms: times[Math.ceil(times.length * 0.95) - 1],
  };
}
if (import.meta.main) console.log(JSON.stringify(replayOutage()));
