import { expect, test } from "bun:test";

import { decodeJwt, exportJWK, SignJWT } from "jose";

import { createSigningKey, signCommand } from "./device-proof";
import { directoryLabel, verifyDirectory } from "./directory";

test("directory pin rejects missing, expired, malformed and untrusted evidence", async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const pin = JSON.stringify(await exportJWK(pair.publicKey));
  const signed = await signCommand(
    await createSigningKey(),
    "me",
    "test",
    "room",
    { op: "devices", owner: "me" }
  );
  const now = Math.floor(Date.now() / 1000);
  const subject = await directoryLabel("me");
  const make = (iat: number) =>
    new SignJWT({
      epoch: 1,
      version: 1,
      root: "a".repeat(64),
      roster:
        "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
    })
      .setProtectedHeader({ typ: "asm-directory+jwt", alg: "ES256" })
      .setSubject(subject)
      .setIssuer("asm-directory-v1")
      .setAudience("asm:directory")
      .setJti(decodeJwt(signed).jti ?? "")
      .setIssuedAt(iat)
      .setExpirationTime(iat + 60)
      .sign(pair.privateKey);
  const proof = await make(now);
  await verifyDirectory(undefined, null, signed, "me", []);
  await verifyDirectory(pin, proof, signed, "me", []);
  const wrong = await createSigningKey();
  await Promise.all(
    (
      [
        [pin, null],
        [undefined, proof],
        [pin, "bad"],
        [pin, await make(now - 90)],
        [JSON.stringify(await exportJWK(wrong.publicKey)), proof],
      ] as const
    ).map(async ([key, token]) => {
      await expect(
        verifyDirectory(key, token, signed, "me", [])
      ).rejects.toThrow();
    })
  );
});
