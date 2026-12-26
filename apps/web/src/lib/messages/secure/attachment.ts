import {
  Decrypter,
  Encrypter,
  generateIdentity,
  identityToRecipient,
} from "age-encryption";

const format = "asm-attachment-age-v1";
const maxBytes = 32 * 1024 * 1024;
const encoder = new TextEncoder();

async function digest(data: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest("SHA-256", data);
  return btoa(String.fromCodePoint(...new Uint8Array(hash)));
}

async function seal(blob: Blob) {
  if (!blob.size || blob.size > maxBytes) {
    throw new Error("Unsupported attachment size");
  }
  const identity = await generateIdentity();
  const writer = new Encrypter();
  writer.addRecipient(await identityToRecipient(identity));
  const encrypted = new Uint8Array(
    await writer.encrypt(new Uint8Array(await blob.arrayBuffer()))
  );
  return {
    ciphertext: new Blob([encrypted], { type: "application/octet-stream" }),
    descriptor: { identity, hash: await digest(encrypted) },
  };
}

// Only the protected message contains the age identities and content bindings.
// Do not pass the plaintext descriptor to an upload or analytics callback.
export async function sealAttachment(
  file: Blob,
  thumbnail: Blob | null,
  protect: (plaintext: Uint8Array) => Promise<Uint8Array>
) {
  if (thumbnail && thumbnail.size > 1024 * 1024) {
    throw new Error("Thumbnail too large");
  }
  const original = await seal(file);
  const preview = thumbnail ? await seal(thumbnail) : null;
  const message = await protect(
    encoder.encode(
      JSON.stringify({
        format,
        file: original.descriptor,
        thumbnail: preview?.descriptor ?? null,
      })
    )
  );
  return {
    message,
    file: original.ciphertext,
    thumbnail: preview?.ciphertext ?? null,
  };
}

export async function openAttachment(
  verifiedMessage: Uint8Array,
  kind: "file" | "thumbnail",
  ciphertext: Blob
) {
  const limit = kind === "thumbnail" ? 1024 * 1024 : maxBytes;
  if (verifiedMessage.length > 4096 || ciphertext.size > limit + 65_536) {
    throw new Error("Attachment exceeds limit");
  }
  const data: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(verifiedMessage)
  );
  if (
    !data ||
    typeof data !== "object" ||
    !("format" in data) ||
    data.format !== format ||
    !("thumbnail" in data) ||
    !("file" in data)
  ) {
    throw new Error("Invalid attachment descriptor");
  }
  const entry = data[kind];
  if (
    !entry ||
    typeof entry !== "object" ||
    !("identity" in entry) ||
    typeof entry.identity !== "string" ||
    !("hash" in entry)
  ) {
    throw new Error("Missing attachment key");
  }
  const encrypted = new Uint8Array(await ciphertext.arrayBuffer());
  if (entry.hash !== (await digest(encrypted))) {
    throw new Error("Attachment mismatch");
  }
  const reader = new Decrypter();
  reader.addIdentity(entry.identity);
  const bytes = await reader.decrypt(encrypted);
  if (!bytes.length || bytes.length > limit) {
    throw new Error("Unexpected file size");
  }
  return new Blob([new Uint8Array(bytes)], {
    type: "application/octet-stream",
  });
}
