const storeName = "archive-receivers";

function openDatabase(factory: IDBFactory) {
  // oxlint-disable-next-line promise/avoid-new -- IndexedDB delivers results through events.
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open("asm-transfer-keys", 1);
    request.addEventListener("upgradeneeded", () =>
      request.result.createObjectStore(storeName)
    );
    request.addEventListener("error", () => reject(request.error));
    request.addEventListener("success", () => resolve(request.result));
  });
}

export async function deviceTransferKey(userId: string, factory = indexedDB) {
  if (!userId) {
    throw new Error("Missing account");
  }
  const pair = await crypto.subtle.generateKey({ name: "X25519" }, false, [
    "deriveBits",
  ]);
  const db = await openDatabase(factory);
  // A single read/write transaction serializes first use across browser tabs.
  // oxlint-disable-next-line promise/avoid-new -- Await the transaction commit before displaying a recipient.
  return new Promise<CryptoKey>((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    db.close();
    const store = tx.objectStore(storeName);
    const request = store.get(userId);
    tx.addEventListener("abort", () =>
      reject(tx.error ?? new Error("Transfer key unavailable"))
    );
    request.addEventListener("success", () => {
      if (request.result !== undefined) {
        return;
      }
      try {
        store.add(pair.privateKey, userId);
      } catch {
        tx.abort();
      }
    });
    tx.addEventListener("complete", () => {
      const key: unknown =
        request.result === undefined ? pair.privateKey : request.result;
      if (
        !(key instanceof CryptoKey) ||
        key.type !== "private" ||
        key.extractable ||
        key.algorithm.name !== "X25519"
      ) {
        reject(new Error("Invalid transfer key"));
        return;
      }
      resolve(key);
    });
  });
}

export async function forgetDeviceTransferKey(
  userId: string,
  factory = indexedDB
) {
  const db = await openDatabase(factory);
  // oxlint-disable-next-line promise/avoid-new -- Wait for IndexedDB to finish deletion.
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    db.close();
    tx.addEventListener("abort", () => reject(tx.error));
    tx.addEventListener("complete", () => resolve());
    tx.objectStore(storeName).delete(userId);
  });
}
