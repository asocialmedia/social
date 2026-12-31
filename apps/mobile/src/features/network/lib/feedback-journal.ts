import { gcm } from "@noble/ciphers/aes.js";
import {
  bytesToHex,
  bytesToUtf8,
  hexToBytes,
  utf8ToBytes,
} from "@noble/ciphers/utils.js";
import { z } from "zod";

export interface FeedbackDisk {
  read: () => Promise<string | undefined>;
  write: (body?: string) => Promise<void>;
  readKey: () => Promise<string | null>;
  writeKey: (value: string | null) => Promise<void>;
  random: (size: number) => Promise<Uint8Array>;
}

const durationMs = z.number().finite().min(0).max(1_800_000).optional();
const at = z.int().nonnegative();
const native = z.strictObject({
  at,
  event: z.strictObject({
    eventId: z.string().min(1).max(128).optional(),
    requestId: z.string().min(1).max(512).optional(),
    postId: z.string().min(1).max(256),
    durationMs,
    eventType: z.enum([
      "BUFFER",
      "PLAYBACK_ERROR",
      "PLAYBACK_STARTUP",
      "SKIP",
      "DWELL",
      "IMPRESSION",
      "VIEW_COMPLETE",
      "VIEW_START",
    ]),
  }),
});
const signed = z.strictObject({
  at,
  observation: z.strictObject({
    networkToken: z.string().min(1).max(8000),
    eventType: z.string().min(1).max(40),
    durationMs,
  }),
});
export type JournalRow = z.infer<typeof native> | z.infer<typeof signed>;
const snapshot = z.strictObject({
  rows: z.array(z.union([native, signed])).max(550),
  resumeAt: at,
});

// Serialize the old session's cleanup before the next session's first read.
const tails = new WeakMap<FeedbackDisk, Promise<unknown>>();
function run<T>(disk: FeedbackDisk, operation: () => Promise<T>) {
  const prior = tails.get(disk) ?? Promise.resolve();
  const next = prior.then(operation).catch(() => {
    // Disk and keychain failures leave memory delivery active.
  });
  tails.set(disk, next);
  return next;
}

export function createFeedbackJournal(disk: FeedbackDisk, scope: string) {
  const binding = utf8ToBytes(scope);
  let version = 0;
  let stopped = false;
  let cachedKey: Uint8Array | undefined;
  async function getKey(create: boolean) {
    if (cachedKey) {
      return cachedKey;
    }
    const encoded = await disk.readKey();
    if (encoded) {
      cachedKey = hexToBytes(encoded);
    } else if (create) {
      const fresh = await disk.random(32);
      await disk.writeKey(bytesToHex(fresh));
      cachedKey = fresh;
    }
    return cachedKey;
  }
  async function erase() {
    cachedKey = undefined;
    await Promise.allSettled([disk.write(), disk.writeKey(null)]);
  }
  return {
    read: () =>
      run(disk, async () => {
        if (stopped) {
          return;
        }
        const raw = await disk.read();
        if (!raw || raw.length > 2_000_000) {
          return;
        }
        const key = await getKey(false);
        if (!key) {
          return;
        }
        const bytes = hexToBytes(raw);
        const plaintext = gcm(key, bytes.subarray(0, 12), binding).decrypt(
          bytes.subarray(12)
        );
        return snapshot.parse(JSON.parse(bytesToUtf8(plaintext)));
      }),
    save(rows: readonly JournalRow[], resumeAt: number) {
      if (stopped) {
        return;
      }
      version += 1;
      const revision = version;
      void run(disk, async () => {
        if (revision !== version) {
          return;
        }
        if (!rows.length) {
          await disk.write();
          return;
        }
        const key = await getKey(true);
        const nonce = await disk.random(12);
        if (!key || revision !== version) {
          return;
        }
        const body = utf8ToBytes(JSON.stringify({ rows, resumeAt }));
        const ciphertext = gcm(key, nonce, binding).encrypt(body);
        await disk.write(bytesToHex(nonce) + bytesToHex(ciphertext));
      });
    },
    clear() {
      stopped = true;
      version += 1;
      void run(disk, erase);
    },
    settled: () => tails.get(disk) ?? Promise.resolve(),
  };
}
export type FeedbackJournal = ReturnType<typeof createFeedbackJournal>;
