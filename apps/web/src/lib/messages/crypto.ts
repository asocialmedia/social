import {
  encryptWithMasterKey,
  decryptWithMasterKey,
} from "@asm/messages/crypto";

import {
  closeOnVersionChange,
  ensureMessagesSchema,
  IDENTITY_STORE,
  MESSAGES_DB_NAME,
  MESSAGES_DB_VERSION,
} from "./message-db";

export * from "@asm/messages/crypto";
// ---- device-scoped key storage (IndexedDB) -----------------------------------

// The unwrapped identity private key is cached per device so the user does not
// have to re-enter their secret every session. It never leaves this origin.
const IDB_STORE = IDENTITY_STORE;
const LS_KEY_PREFIX = "asm_msg_key_";

function openStore(): Promise<IDBDatabase> {
  // eslint-disable-next-line promise/avoid-new -- IndexedDB callback API must be wrapped in Promise
  return new Promise((resolve, reject) => {
    // The SHARED version, not a private one. Requesting a lower version than the
    // database already has throws VersionError, so opening this at 1 while the
    // search index had created the database at a higher version made identity
    // key storage fail outright.
    const request = indexedDB.open(MESSAGES_DB_NAME, MESSAGES_DB_VERSION);
    request.addEventListener("upgradeneeded", (event) => {
      // The shared schema builder, so this owner's store exists even when the
      // search index created the database first. It is idempotent and only resets
      // search stores on a version whose keying cannot be migrated, so an
      // identity upgrade never costs a rebuilt index.
      ensureMessagesSchema(request.result, event.oldVersion);
    });
    request.addEventListener("success", () => {
      closeOnVersionChange(request.result);
      resolve(request.result);
    });
    request.addEventListener("error", () => reject(request.error));
  });
}

export async function getStoredPrivateKey(
  userId: string
): Promise<JsonWebKey | null> {
  if (typeof window === "undefined") {
    return null;
  }
  // Try localStorage first for instant 0ms key retrieval
  try {
    const raw = localStorage.getItem(`${LS_KEY_PREFIX}${userId}`);
    if (raw) {
      return JSON.parse(raw) as JsonWebKey;
    }
  } catch {
    // localStorage might be unavailable in restricted webviews
  }

  // Fallback to IndexedDB
  if (typeof indexedDB !== "undefined") {
    try {
      const db = await openStore();
      // eslint-disable-next-line promise/avoid-new -- IndexedDB callback API must be wrapped in Promise
      const jwk = await new Promise<JsonWebKey | null>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readonly");
        const request = tx.objectStore(IDB_STORE).get(userId);
        request.addEventListener("success", () => {
          resolve((request.result as JsonWebKey) ?? null);
        });
        request.addEventListener("error", () => reject(request.error));
      });
      if (jwk) {
        try {
          localStorage.setItem(
            `${LS_KEY_PREFIX}${userId}`,
            JSON.stringify(jwk)
          );
        } catch {
          // ignore
        }
        return jwk;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export async function setStoredPrivateKey(
  userId: string,
  jwk: JsonWebKey
): Promise<void> {
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(`${LS_KEY_PREFIX}${userId}`, JSON.stringify(jwk));
    } catch {
      // ignore
    }
  }
  if (typeof indexedDB !== "undefined") {
    try {
      const db = await openStore();
      // eslint-disable-next-line promise/avoid-new -- IndexedDB callback API must be wrapped in Promise
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).put(jwk, userId);
        tx.addEventListener("complete", () => resolve());
        tx.addEventListener("error", () => reject(tx.error));
      });
    } catch (error) {
      console.error("Failed to store identity key in IDB:", error);
    }
  }
}

export async function clearStoredPrivateKey(userId: string): Promise<void> {
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem(`${LS_KEY_PREFIX}${userId}`);
    } catch {
      // ignore
    }
    try {
      localStorage.removeItem(`${LS_SECRET_PREFIX}${userId}`);
    } catch {
      // ignore
    }
  }
  if (typeof indexedDB !== "undefined") {
    try {
      const db = await openStore();
      // eslint-disable-next-line promise/avoid-new -- IndexedDB callback API must be wrapped in Promise
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).delete(userId);
        tx.objectStore(IDB_STORE).delete([userId, "verifier"]);
        tx.addEventListener("complete", () => resolve());
        tx.addEventListener("error", () => reject(tx.error));
      });
    } catch (error) {
      console.error("Failed to clear identity key from IDB:", error);
    }
  }
}

// ---- device-scoped legacy backup-secret storage ------------------------------

// Storage for the raw secret of the short-lived "verifier" scheme. It is only
// READ now: current identities derive their backup key from the stored hash, so
// nothing writes this key anymore. Keeping the reader lets a device that still
// holds a verifier-row secret unlock it instead of needing a reset.
const LS_SECRET_PREFIX = "asm_msg_secret_";

interface LegacyRecord {
  key: CryptoKey;
  blob: { iv: string; ciphertext: string };
}

async function verifierRecord(actor: string, change?: LegacyRecord | null) {
  const db = await openStore();
  try {
    const done = Promise.withResolvers<LegacyRecord | undefined>();
    const tx = db.transaction(
      IDB_STORE,
      change === undefined ? "readonly" : "readwrite",
      { durability: "strict" }
    );
    const store = tx.objectStore(IDB_STORE);
    const index = [actor, "verifier"];
    if (change === null) {
      store.delete(index);
    } else if (change) {
      store.put(change, index);
    }
    const read = store.get(index);
    tx.addEventListener("complete", () => done.resolve(read.result));
    tx.addEventListener("abort", () => done.reject(tx.error));
    return await done.promise;
  } finally {
    db.close();
  }
}

async function unseal(actor: string, record: LegacyRecord) {
  const value: unknown = JSON.parse(
    await decryptWithMasterKey(record.key, record.blob)
  );
  if (
    !Array.isArray(value) ||
    value[0] !== actor ||
    typeof value[1] !== "string"
  ) {
    throw new Error("Invalid verifier scope");
  }
  return value[1];
}

// Only move verifier-era secrets that already exist. Modern identities never create one.
export async function preserveLegacyVerifier(actor: string, secret: string) {
  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  const blob = await encryptWithMasterKey(key, JSON.stringify([actor, secret]));
  const saved = await verifierRecord(actor, { key, blob });
  if (!saved || (await unseal(actor, saved)) !== secret) {
    throw new Error("Unable to save recovery material");
  }
  const name = LS_SECRET_PREFIX + actor;
  if (localStorage.getItem(name) === secret) {
    localStorage.removeItem(name);
  }
}

export async function discardLegacyVerifier(actor: string) {
  try {
    localStorage.removeItem(LS_SECRET_PREFIX + actor);
  } catch {
    // The IndexedDB copy can still be removed.
  }
  await verifierRecord(actor, null).catch(() => null);
}

export async function getStoredAccountSecret(
  userId: string
): Promise<string | null> {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const secret = localStorage.getItem(LS_SECRET_PREFIX + userId);
    if (secret) {
      return secret;
    }
  } catch {
    // Restricted browsers may still support IndexedDB.
  }
  try {
    const saved = await verifierRecord(userId);
    return saved ? await unseal(userId, saved) : null;
  } catch {
    return null;
  }
}
