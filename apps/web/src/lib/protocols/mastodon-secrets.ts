import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

function key() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) {
    throw new Error("OAuth storage unavailable");
  }
  return createHash("sha256")
    .update(`asm:mastodon:oauth:v1:${secret}`)
    .digest();
}

// Bind each ciphertext to its intended app, one-time flow or account.
export function sealMastodon(context: string, data: unknown) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), nonce);
  cipher.setAAD(Buffer.from(context));
  const bytes = Buffer.concat([
    cipher.update(JSON.stringify(data)),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, cipher.getAuthTag(), bytes]).toString(
    "base64url"
  );
}
export function openMastodon(context: string, encoded: string): unknown {
  const bytes = Buffer.from(encoded, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([
      cipher.update(bytes.subarray(28)),
      cipher.final(),
    ]).toString()
  );
}
