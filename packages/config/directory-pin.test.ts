import { expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";

import { assertDirectoryPin } from "./directory-pin.cjs";

test("public configuration rejects private keys, unexpected fields and invalid points before bundling", () => {
  const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = pair.publicKey.export({ format: "jwk" });
  expect(() => assertDirectoryPin(undefined, false)).not.toThrow();
  expect(() => assertDirectoryPin(JSON.stringify(jwk), true)).not.toThrow();
  for (const value of [
    undefined,
    "",
    "invalid",
    JSON.stringify(pair.privateKey.export({ format: "jwk" })),
    JSON.stringify({ ...jwk, token: "unexpected" }),
    JSON.stringify({ ...jwk, y: "a".repeat(43) }),
    JSON.stringify({ ...jwk, x: `${jwk.x}=` }),
  ]) {
    expect(() => assertDirectoryPin(value, true)).toThrow(
      "Set the directory pin to a public P-256 JWK with only kty, crv, x and y."
    );
  }
});
