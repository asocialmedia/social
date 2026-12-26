import { decodeJwt, importJWK, jwtVerify } from "jose";
import { z } from "zod";

const coordinate = z.string().regex(/^[a-zA-Z0-9_-]{43}$/u);
const publicKey = z.strictObject({
  kty: z.literal("EC"),
  crv: z.literal("P-256"),
  x: coordinate,
  y: coordinate,
});
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const evidence = z.object({
  roster: digest,
  root: digest,
  epoch: z.int().positive(),
  version: z.int().positive(),
  iat: z.int(),
  exp: z.int(),
  jti: z.uuid(),
});
async function hash(value: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}
export function directoryLabel(owner: string) {
  return hash(`asm-directory-v1:${owner}`);
}
export function directoryKey(pin: string) {
  return importJWK(publicKey.parse(JSON.parse(pin)), "ES256");
}
export async function verifyDirectory(
  pin: string | undefined,
  token: string | null,
  signed: string,
  owner: string,
  devices: { device: string; key: string; fingerprint: string }[]
) {
  if (pin === undefined && token === null) {
    return;
  }
  if (!pin || !token || token.length > 2048) {
    throw new Error("Directory evidence missing");
  }
  const key = await directoryKey(pin);
  const { payload } = await jwtVerify(token, key, {
    algorithms: ["ES256"],
    issuer: "asm-directory-v1",
    audience: "asm:directory",
    subject: await directoryLabel(owner),
    typ: "asm-directory+jwt",
    maxTokenAge: 60,
  });
  const claims = evidence.parse(payload);
  const rows = devices.map<[string, string, string]>(
    ({ device, key: thumbprint, fingerprint }) => [
      device,
      thumbprint,
      fingerprint,
    ]
  );
  rows.sort(([a], [b]) => (a < b ? -1 : Number(a > b)));
  if (
    new Set(devices.map((row) => row.device)).size !== rows.length ||
    claims.exp - claims.iat !== 60 ||
    claims.version > claims.epoch ||
    claims.jti !== decodeJwt(signed).jti ||
    claims.roster !== (await hash(JSON.stringify(rows)))
  ) {
    throw new Error("Device directory mismatch");
  }
  return `${claims.epoch}:${claims.root}`;
}
export const directory = z.strictObject({
  devices: z.array(
    z.strictObject({
      device: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/u),
      key: z.string().regex(/^[a-zA-Z0-9_-]{43}$/u),
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
    })
  ),
});
