import {
  argon2,
  randomBytes,
  scrypt as nodeScrypt,
  timingSafeEqual,
} from "node:crypto";
import type { BinaryLike, ScryptOptions } from "node:crypto";
import { promisify } from "node:util";

// `promisify` cannot infer the options overload or the Buffer return of
// node:crypto's scrypt, so the result is typed explicitly.
const scryptAsync = promisify(nodeScrypt) as (
  password: BinaryLike,
  salt: BinaryLike,
  keylen: number,
  options: ScryptOptions
) => Promise<Buffer>;

const SCRYPT_DEFAULTS: ScryptOptions = {
  N: 16_384,
  p: 1,
  r: 8,
};

const deriveArgon2 = promisify(argon2);
const argonPrefix = "$argon2id$v=19$m=19456,t=2,p=1$";

function derivePasswordKey(password: string, nonce: Buffer) {
  return deriveArgon2("argon2id", {
    memory: 19_456,
    message: Buffer.from(password),
    nonce,
    parallelism: 1,
    passes: 2,
    tagLength: 32,
  });
}

function encode(value: Buffer) {
  return value.toString("base64").split("=", 1)[0] ?? "";
}

// Deploy dual readers everywhere before enabling writes on either runtime.
export async function hashPassword(password: string): Promise<string> {
  if (process.env.AUTH_ARGON2ID_WRITES !== "true") {
    return hashPasswordWithScrypt(password);
  }
  const salt = randomBytes(16);
  return `${argonPrefix + encode(salt)}$${encode(
    await derivePasswordKey(password, salt)
  )}`;
}

async function verifyArgonPassword(password: string, stored: string) {
  const fields = stored.slice(argonPrefix.length).split("$");
  const [salt, digest] = fields;
  if (fields.length !== 2 || salt.length !== 22 || digest.length !== 43) {
    return false;
  }
  const nonce = Buffer.from(salt, "base64");
  const expected = Buffer.from(digest, "base64");
  if (encode(nonce) !== salt || encode(expected) !== digest) {
    return false;
  }
  return timingSafeEqual(await derivePasswordKey(password, nonce), expected);
}

export async function hashPasswordWithScrypt(
  password: string
): Promise<string> {
  const salt = randomBytes(16);
  const derivedKey = await scryptAsync(password, salt, 64, SCRYPT_DEFAULTS);
  const saltB64 = salt.toString("base64");
  const keyB64 = derivedKey.toString("base64");
  return `scrypt$16384$8$1$${saltB64}$${keyB64}`;
}

export async function verifyPasswordWithScrypt(
  password: string,
  stored: string
): Promise<boolean> {
  // Expected format: scrypt$N$r$p$<saltB64>$<keyB64>
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") {
    return false;
  }
  const [, nStr, rStr, pStr, saltB64, keyB64] = parts;
  const N = Math.trunc(Number(nStr));
  const r = Math.trunc(Number(rStr));
  const p = Math.trunc(Number(pStr));
  if (!(Number.isFinite(N) && Number.isFinite(r) && Number.isFinite(p))) {
    return false;
  }
  const salt = Buffer.from(saltB64, "base64");
  const expected = Buffer.from(keyB64, "base64");
  if (!salt.length || expected.length !== 64) {
    return false;
  }
  const derivedKey = await scryptAsync(password, salt, expected.length, {
    N,
    p,
    r,
  });
  if (derivedKey.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(derivedKey, expected);
}

// Normalize a stored password hash that may be either a raw password string
// or a JSON-wrapped `{"hash": "..."}` value (the legacy representation).
// Returns the raw password hash to verify against, or undefined when the
// stored value is not a recognizable string.
export function normalizePasswordHash(stored: unknown): string | undefined {
  if (typeof stored !== "string") {
    return;
  }
  try {
    const parsed = JSON.parse(stored);
    if (
      parsed &&
      typeof parsed === "object" &&
      "hash" in (parsed as Record<string, unknown>) &&
      typeof (parsed as Record<string, unknown>).hash === "string"
    ) {
      return (parsed as Record<string, string>).hash;
    }
  } catch {
    // Not JSON; fall through to the raw string.
  }
  return stored;
}

// Verify a plain password against a stored hash that may be a raw password
// string or a JSON-wrapped `{"hash": "..."}` value.
export function verifyPasswordHash(
  password: string,
  stored?: unknown
): Promise<boolean> {
  const normalized = normalizePasswordHash(stored);
  if (typeof normalized !== "string") {
    return Promise.resolve(false);
  }
  if (normalized.startsWith(argonPrefix)) {
    return verifyArgonPassword(password, normalized);
  }
  return verifyPasswordWithScrypt(password, normalized);
}
