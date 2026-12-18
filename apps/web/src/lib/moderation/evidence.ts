import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { SAFETY_EVIDENCE_LIFETIME } from "@asm/messages";

function evidenceKey() {
  const value = process.env.SAFETY_EVIDENCE_KEY;
  return value && /^[a-f0-9]{64}$/iu.test(value)
    ? Buffer.from(value, "hex")
    : null;
}
export function canSealEvidence() {
  return Boolean(evidenceKey());
}
export function sealEvidence(caseId: string, body: string) {
  const key = evidenceKey();
  if (!key) {
    throw new Error("Evidence storage unavailable");
  }
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(caseId));
  const encrypted = Buffer.concat([
    cipher.update(body, "utf-8"),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString(
    "base64"
  );
}
export function readEvidence(caseId: string, sealed: string, createdAt: Date) {
  const key = evidenceKey();
  if (
    !key ||
    !sealed ||
    Date.now() - createdAt.getTime() >= SAFETY_EVIDENCE_LIFETIME
  ) {
    return null;
  }
  try {
    const bytes = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      bytes.subarray(0, 12)
    );
    decipher.setAAD(Buffer.from(caseId));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([
      decipher.update(bytes.subarray(28)),
      decipher.final(),
    ]).toString("utf-8");
  } catch {
    return null;
  }
}
