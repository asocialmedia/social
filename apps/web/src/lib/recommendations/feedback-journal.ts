import { z } from "zod";

import type { FeedbackEvent } from "./feedback-delivery";

type Lock = (name: string) => Promise<(() => void) | undefined>;
const database = "asm-feedback-v1";
const storeName = "pending";
const row = z.strictObject({
  at: z.int().nonnegative(),
  event: z.strictObject({
    eventType: z.enum([
      "IMPRESSION",
      "VIEW_START",
      "VIEW_COMPLETE",
      "DWELL",
      "SKIP",
      "BUFFER",
      "PLAYBACK_STARTUP",
      "PLAYBACK_ERROR",
    ]),
    eventId: z.string().min(1).max(80),
    postId: z.string().min(1).max(2500),
    requestId: z.string().max(128).optional(),
    durationMs: z.number().finite().nonnegative().max(1_800_000).optional(),
    networkSource: z.string().max(32).optional(),
    networkToken: z.string().min(1).max(8000).optional(),
  }),
});
const saved = z.strictObject({
  native: z.array(row).max(500),
  network: z.array(row).max(500),
});
interface Entry {
  event: FeedbackEvent;
  at: number;
}
interface Snapshot {
  native: Entry[];
  network: Entry[];
}
const empty = (): Snapshot => ({ native: [], network: [] });

function open(factory: IDBFactory) {
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const request = factory.open(database, 1);
  request.addEventListener("upgradeneeded", () =>
    request.result.createObjectStore(storeName)
  );
  request.addEventListener("error", () => reject(request.error));
  request.addEventListener("success", () => {
    const db = request.result;
    db.addEventListener("versionchange", () => db.close());
    resolve(db);
  });
  return promise;
}

function transaction<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => { readonly result: T }
) {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const tx = db.transaction(storeName, mode);
  tx.addEventListener("abort", () => reject(tx.error));
  try {
    const result = action(tx.objectStore(storeName));
    tx.addEventListener("complete", () => resolve(result.result));
  } catch (error) {
    tx.abort();
    reject(error);
  }
  return promise;
}

function passive(items: Entry[]) {
  return items.slice(-500).filter((item) => row.safeParse(item).success);
}

function browserLock(name: string) {
  const claimed = Promise.withResolvers<(() => void) | undefined>();
  const lifetime = Promise.withResolvers<undefined>();
  void navigator.locks
    .request(database + name, { ifAvailable: true }, (lock) => {
      claimed.resolve(lock ? () => lifetime.resolve(undefined) : undefined);
      return lock ? lifetime.promise : Promise.resolve();
    })
    .catch(() => claimed.resolve(undefined));
  return claimed.promise;
}

// A live tab holds its own random slot. Only a released slot can be recovered.
// The old slots are removed in the transaction that commits their replacement.
export function createBrowserJournal(
  binding: string,
  factory: IDBFactory = indexedDB,
  lock: Lock = browserLock
) {
  const slot = crypto.randomUUID();
  const encoder = new TextEncoder();
  const additionalData = encoder.encode(binding);
  const held = new Map<string, () => void>();
  let db: IDBDatabase | undefined;
  let key: CryptoKey | undefined;
  let version = 0;
  let stopped = false;
  let disabled = false;
  let writes = Promise.resolve();
  function release(oldOnly: boolean) {
    for (const [id, unlock] of held) {
      if (oldOnly && id === slot) {
        continue;
      }
      unlock();
      held.delete(id);
    }
  }
  async function read() {
    const rows = empty();
    const acquire = await lock(slot);
    if (!acquire) {
      return rows;
    }
    held.set(slot, acquire);
    db = await open(factory);
    const connection = db;
    const keys = await transaction(connection, "readonly", (store) =>
      store.getAllKeys(undefined, 32)
    );
    const candidates = await Promise.all(
      keys.map(async (id) => {
        if (typeof id !== "string" || id === slot) {
          return;
        }
        const claim = await lock(id);
        if (!claim) {
          return;
        }
        held.set(id, claim);
        const data: unknown = await transaction(
          connection,
          "readonly",
          (store) => store.get(id)
        );
        if (
          !data ||
          typeof data !== "object" ||
          !("key" in data) ||
          !("iv" in data) ||
          !("body" in data) ||
          !(data.key instanceof CryptoKey) ||
          !(data.iv instanceof Uint8Array) ||
          !(data.body instanceof ArrayBuffer)
        ) {
          return;
        }
        try {
          const opened = await crypto.subtle.decrypt(
            { name: "AES-GCM", iv: new Uint8Array(data.iv), additionalData },
            data.key,
            data.body
          );
          return saved.parse(JSON.parse(new TextDecoder().decode(opened)));
        } catch {
          // A different login, a corrupt record or a schema mismatch cannot resume.
        }
      })
    );
    for (const previous of candidates) {
      if (!previous) {
        continue;
      }
      rows.native.push(...previous.native);
      rows.network.push(...previous.network);
    }
    return rows;
  }
  function save(snapshot: Snapshot) {
    if (stopped) {
      return;
    }
    version += 1;
    const requested = version;
    writes = writes
      .then(async () => {
        if (disabled || !db || !held.has(slot) || version !== requested) {
          return;
        }
        // Never replay an older explicit action over a later undo from another tab.
        const pending = {
          native: passive(snapshot.native).map(({ at, event }) => ({
            at,
            event: { ...event, networkToken: undefined },
          })),
          network: passive(snapshot.network),
        };
        let record:
          | { key: CryptoKey; iv: Uint8Array; body: ArrayBuffer }
          | undefined;
        if (pending.native.length || pending.network.length) {
          key ??= await crypto.subtle.generateKey(
            { name: "AES-GCM", length: 256 },
            false,
            ["encrypt", "decrypt"]
          );
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const body = await crypto.subtle.encrypt(
            { name: "AES-GCM", iv, additionalData },
            key,
            encoder.encode(JSON.stringify(pending))
          );
          record = { key, iv, body };
        }
        if (version !== requested) {
          return;
        }
        await transaction(db, "readwrite", (store) => {
          for (const id of held.keys()) {
            if (id !== slot) {
              store.delete(id);
            }
          }
          return record ? store.put(record, slot) : store.delete(slot);
        });
        return release(true);
      })
      .catch(() => {
        // Unavailable storage or quota pressure must not block live delivery.
      });
  }
  function restore() {
    const timeout = Promise.withResolvers<Snapshot>();
    const timer = setTimeout(() => {
      disabled = true;
      timeout.resolve(empty());
    }, 1500);
    const work = read()
      .catch(() => {
        disabled = true;
        return empty();
      })
      .finally(() => {
        clearTimeout(timer);
        if (disabled) {
          db?.close();
          release(false);
        }
      });
    return Promise.race([work, timeout.promise]);
  }
  let reading: Promise<Snapshot> | undefined;
  return {
    read() {
      reading ??= restore();
      return reading;
    },
    save,
    settled: () => writes,
    async close(discard = false) {
      if (stopped) {
        return;
      }
      if (discard) {
        save(empty());
      }
      stopped = true;
      await reading;
      await writes;
      db?.close();
      release(false);
    },
  };
}
export type BrowserJournal = ReturnType<typeof createBrowserJournal>;

export async function eraseBrowserFeedback() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("asm:feedback-stop"));
    try {
      window.localStorage.setItem("asm:feedback-stop", crypto.randomUUID());
    } catch {
      // Storage may be unavailable in a private browser.
    }
  }
  if (typeof indexedDB === "undefined") {
    return;
  }
  const db = await open(indexedDB);
  try {
    await transaction(db, "readwrite", (store) => store.clear());
  } finally {
    db.close();
  }
}
