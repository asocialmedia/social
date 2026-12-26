import { IDENTITY_STORE, MESSAGES_DB_NAME } from "../message-db";

async function erase(
  database: string,
  table: string,
  scope: IDBValidKey | IDBKeyRange
) {
  const ready = Promise.withResolvers<IDBDatabase | null>();
  const open = indexedDB.open(database);
  // Never create an empty v1 database that would prevent normal initialization.
  open.addEventListener("upgradeneeded", () => {
    open.transaction?.abort();
    ready.resolve(null);
  });
  open.addEventListener("success", () => ready.resolve(open.result));
  open.addEventListener("error", () => ready.reject(open.error));
  const db = await ready.promise;
  if (!db) {
    return;
  }
  try {
    const done = Promise.withResolvers<null>();
    const tx = db.transaction(table, "readwrite", { durability: "strict" });
    tx.addEventListener("complete", () => done.resolve(null));
    tx.addEventListener("abort", () => done.reject(tx.error));
    tx.objectStore(table).delete(scope);
    await done.promise;
  } finally {
    db.close();
  }
}

export async function forgetAccountMessages(actor: string) {
  if (!actor) {
    throw new Error("Missing account");
  }
  const prefix = `${JSON.stringify([actor]).slice(0, -1)},`;
  const results = await Promise.allSettled([
    erase(MESSAGES_DB_NAME, IDENTITY_STORE, actor),
    erase(MESSAGES_DB_NAME, IDENTITY_STORE, [actor, "verifier"]),
    erase("asm-transfer-keys", "archive-receivers", actor),
    erase("asm-secure-devices-v1", "devices", actor),
    erase(
      "asm-secure-local-history-v1",
      "lines",
      IDBKeyRange.bound([actor], [actor, []], false, true)
    ),
    erase(
      "asm-secure-delivery-v1",
      "pending",
      IDBKeyRange.bound(prefix, `${prefix}\uFFFF`)
    ),
  ]);
  return results.every((result) => result.status === "fulfilled");
}
