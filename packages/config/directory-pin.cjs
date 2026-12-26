const { createPublicKey } = require("node:crypto");

// Public environment variables are copied into client bundles before runtime validation.
function assertDirectoryPin(value, required) {
  if (value === undefined && !required) {
    return;
  }
  try {
    if (!value || value.length > 512) {
      throw new Error("Invalid public directory key");
    }
    const jwk = JSON.parse(value);
    if (
      Object.keys(jwk).toSorted().join(",") !== "crv,kty,x,y" ||
      jwk.kty !== "EC" ||
      jwk.crv !== "P-256"
    ) {
      throw new Error("Invalid public directory key");
    }
    const publicKey = createPublicKey({ key: jwk, format: "jwk" }).export({
      format: "jwk",
    });
    if (publicKey.x === jwk.x && publicKey.y === jwk.y) {
      return;
    }
  } catch {
    // Parser diagnostics can contain the supplied key.
  }
  throw new Error(
    "Set the directory pin to a public P-256 JWK with only kty, crv, x and y."
  );
}
module.exports = { assertDirectoryPin };
