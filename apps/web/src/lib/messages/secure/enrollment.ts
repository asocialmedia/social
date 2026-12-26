import { deliveryClient } from "./delivery";
import { openDevice } from "./device";
import { createSigningKey } from "./device-proof";
import { localHistory } from "./history";

const storeName = "devices";
interface Enrollment {
  id: string;
  seed: CryptoKey;
  signing?: CryptoKeyPair;
  fingerprint: string;
}

function database() {
  // oxlint-disable-next-line promise/avoid-new -- IndexedDB reports open through events.
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("asm-secure-devices-v1", 1);
    request.addEventListener("upgradeneeded", () =>
      request.result.createObjectStore(storeName)
    );
    request.addEventListener("error", () => reject(request.error));
    request.addEventListener("success", () => resolve(request.result));
  });
}

async function record(userId: string, create?: Enrollment) {
  const db = await database();
  // oxlint-disable-next-line promise/avoid-new -- Publish a device only after add commits.
  return new Promise<Enrollment | undefined>((resolve, reject) => {
    const tx = db.transaction(storeName, create ? "readwrite" : "readonly");
    db.close();
    const store = tx.objectStore(storeName);
    if (create) {
      store.add(create, userId);
    }
    const read = store.get(userId);
    tx.addEventListener("complete", () => resolve(read.result));
    tx.addEventListener("abort", () => reject(tx.error));
  });
}

// Reading saved text must not create an identity, enroll, or open a protocol session.
export async function existingBrowserHistory(userId: string) {
  const saved = await record(userId);
  if (!saved) {
    return null;
  }
  return {
    id: saved.id,
    history: await localHistory(userId, saved.id, saved.seed),
  };
}

async function unlock(
  userId: string,
  entry: Pick<Enrollment, "id" | "seed">,
  onFatal: (error: Error) => Promise<void>
) {
  const encoder = new TextEncoder();
  const key = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: encoder.encode(entry.id),
        info: encoder.encode(JSON.stringify(["asm-corecrypto", 1, userId])),
      },
      entry.seed,
      256
    )
  );
  try {
    return await openDevice(`asm-device-${entry.id}`, key, onFatal);
  } finally {
    key.fill(0);
  }
}

// Enrollment is explicit. Never silently replace an existing or missing device.
async function enroll(
  userId: string,
  onFatal: (error: Error) => Promise<void>
) {
  if (!userId || (await record(userId))) {
    throw new Error("Device already enrolled or account missing");
  }
  const id = crypto.randomUUID();
  const seed = await crypto.subtle.importKey(
    "raw",
    crypto.getRandomValues(new Uint8Array(32)),
    "HKDF",
    false,
    ["deriveBits"]
  );
  const device = await unlock(userId, { id, seed }, onFatal);
  const signing = await createSigningKey();
  await record(userId, { id, seed, signing, fingerprint: device.fingerprint });
  return {
    device,
    id,
    history: await localHistory(userId, id, seed),
    delivery: deliveryClient(userId, id, device.fingerprint, signing),
  };
}

async function resume(
  userId: string,
  expectedId: string,
  onFatal: (error: Error) => Promise<void>
) {
  const saved = await record(userId);
  if (
    !saved ||
    saved.id !== expectedId ||
    !saved.fingerprint ||
    saved.seed.extractable
  ) {
    throw new Error("Device unavailable");
  }
  const device = await unlock(userId, saved, onFatal);
  if (device.fingerprint !== saved.fingerprint) {
    throw new Error("Device identity changed");
  }
  const { signing } = saved;
  // Previously enrolled test stores remain readable without inventing a replacement key.
  const delivery =
    signing && !signing.privateKey.extractable
      ? deliveryClient(userId, saved.id, device.fingerprint, signing)
      : undefined;
  return {
    device,
    id: saved.id,
    delivery,
    history: await localHistory(userId, saved.id, saved.seed),
  };
}

// CoreCrypto holds state in a worker. Keep the lock until the document and
// worker go away so another tab cannot advance a stale copy of the ratchet.
function singleWriter<T>(userId: string, open: () => Promise<T>): Promise<T> {
  const ready = Promise.withResolvers<T>();
  const lifetime = Promise.withResolvers<never>();
  navigator.locks
    .request(
      `asm-secure-device:${userId}`,
      { ifAvailable: true },
      async (lock) => {
        if (!lock) {
          throw new Error("Device open in another context");
        }
        ready.resolve(await open());
        await lifetime.promise;
      }
    )
    .catch(ready.reject);
  return ready.promise;
}

export function enrollBrowser(
  userId: string,
  onFatal: (error: Error) => Promise<void>
) {
  return singleWriter(userId, () => enroll(userId, onFatal));
}

export function resumeBrowser(
  userId: string,
  expectedId: string,
  onFatal: (error: Error) => Promise<void>
) {
  return singleWriter(userId, () => resume(userId, expectedId, onFatal));
}

// A document retains its writer lock across dialog closes and thread switches.
const opened = new Map<string, Promise<Awaited<ReturnType<typeof resume>>>>();
export function currentBrowser(userId: string) {
  const active = opened.get(userId);
  if (active) {
    return active;
  }
  const pending = singleWriter(userId, async () => {
    const saved = await record(userId);
    const onFatal = () => {
      opened.delete(userId);
      return Promise.resolve();
    };
    return saved ? resume(userId, saved.id, onFatal) : enroll(userId, onFatal);
  });
  opened.set(userId, pending);
  void pending.catch(() => opened.delete(userId));
  return pending;
}
