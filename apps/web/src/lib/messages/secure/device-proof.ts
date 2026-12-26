import {
  SignJWT,
  calculateJwkThumbprint,
  decodeProtectedHeader,
  exportJWK,
  importJWK,
  jwtVerify,
} from "jose";
import { z } from "zod";

import type { Roster } from "./roster";

const algorithm = "ES256";
const type = "asm-device-command+jwt";
const coordinate = z.string().regex(/^[a-zA-Z0-9_-]{43}$/u);
const publicKey = z.strictObject({
  kty: z.literal("EC"),
  crv: z.literal("P-256"),
  x: coordinate,
  y: coordinate,
});
const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/u);

export function createSigningKey() {
  return crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signCommand(
  keys: CryptoKeyPair,
  actor: string,
  device: string,
  room: string,
  command: unknown,
  group?: Roster
) {
  const jwk = publicKey.parse(await exportJWK(keys.publicKey));
  return new SignJWT({ command, group })
    .setProtectedHeader({ alg: algorithm, typ: type, jwk })
    .setIssuer(actor)
    .setSubject(device)
    .setAudience(`asm:delivery:${room}`)
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(keys.privateKey);
}

export async function verifyCommand(
  body: unknown,
  actor: string,
  room: string
) {
  if (typeof body !== "string") {
    return null;
  }
  try {
    const jwk = publicKey.parse(decodeProtectedHeader(body).jwk);
    const key = await importJWK(jwk, algorithm);
    const { payload } = await jwtVerify(body, key, {
      algorithms: [algorithm],
      typ: type,
      issuer: actor,
      audience: `asm:delivery:${room}`,
      requiredClaims: ["iat", "exp", "sub", "jti"],
      maxTokenAge: "60s",
      clockTolerance: 5,
    });
    if (payload.aud !== `asm:delivery:${room}`) {
      return null;
    }
    return {
      command: payload.command,
      group: payload.group,
      proof: {
        device: identifier.parse(payload.sub),
        nonce: z.uuid().parse(payload.jti),
        key: await calculateJwkThumbprint(jwk),
      },
    };
  } catch {
    return null;
  }
}
