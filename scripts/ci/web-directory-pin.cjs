const {
  assertDirectoryPin,
} = require("../../packages/config/directory-pin.cjs");

const pin = process.env.NEXT_PUBLIC_ASM_DIRECTORY_KEY;
if (pin) {
  assertDirectoryPin(pin, true);
  const { crv, kty, x, y } = JSON.parse(pin);
  const encoded = Buffer.from(JSON.stringify({ crv, kty, x, y })).toString(
    "base64"
  );
  process.stdout.write(`pin=${encoded}\n`);
}
