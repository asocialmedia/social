import {
  Decrypter,
  Encrypter,
  generateIdentity,
  identityToRecipient,
} from "age-encryption";

import { fetchIdentity } from "./client";
import {
  exportPrivateKeyJwk,
  getStoredPrivateKey,
  setStoredPrivateKey,
} from "./crypto";
import { importMatchingPrivateKey, isPrivateKeyJwk } from "./identity-backup";

const format = "asm-message-identity-v1";
const maxBytes = 16_384;

export async function sealIdentity(
  userId: string,
  publicKey: string,
  jwk: JsonWebKey
) {
  const key = await importMatchingPrivateKey(jwk, publicKey);
  const secret = await generateIdentity();
  const writer = new Encrypter();
  writer.addRecipient(await identityToRecipient(secret));
  const encrypted = await writer.encrypt(
    JSON.stringify({ format, userId, key: await exportPrivateKeyJwk(key) })
  );
  return { secret, encrypted };
}

export async function openIdentity(
  userId: string,
  publicKey: string,
  encrypted: Uint8Array,
  secret: string
) {
  if (!encrypted.length || encrypted.length > maxBytes) {
    throw new Error("Invalid backup size");
  }
  const reader = new Decrypter();
  reader.addIdentity(secret.trim());
  const value: unknown = JSON.parse(await reader.decrypt(encrypted, "text"));
  if (
    !value ||
    typeof value !== "object" ||
    !("format" in value) ||
    value.format !== format ||
    !("userId" in value) ||
    value.userId !== userId ||
    !("key" in value) ||
    !isPrivateKeyJwk(value.key)
  ) {
    throw new Error("Invalid message backup");
  }
  const key = await importMatchingPrivateKey(value.key, publicKey);
  return exportPrivateKeyJwk(key);
}

export async function createLocalBackup(userId: string) {
  const [{ identity }, stored] = await Promise.all([
    fetchIdentity(),
    getStoredPrivateKey(userId),
  ]);
  if (!identity || !stored) {
    throw new Error("No unlocked key");
  }
  return sealIdentity(userId, identity.publicKey, stored);
}

export async function restoreLocalBackup(
  userId: string,
  file: File,
  secret: string
) {
  if (file.size > maxBytes) {
    throw new Error("Invalid backup size");
  }
  const encrypted = new Uint8Array(await file.arrayBuffer());
  const { identity, recoveryGeneration } = await fetchIdentity();
  if (!identity) {
    throw new Error("Missing account key");
  }
  const key = await openIdentity(userId, identity.publicKey, encrypted, secret);
  const current = await fetchIdentity();
  if (
    current.identity?.publicKey !== identity.publicKey ||
    current.recoveryGeneration !== recoveryGeneration
  ) {
    throw new Error("Message identity changed");
  }
  await setStoredPrivateKey(userId, key);
  const stored = await getStoredPrivateKey(userId);
  if (!stored) {
    throw new Error("Storage unavailable");
  }
  await importMatchingPrivateKey(stored, identity.publicKey);
}
