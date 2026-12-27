import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";

function pinOutput(pin: string) {
  return spawnSync(
    process.execPath,
    [`${import.meta.dir}/web-directory-pin.cjs`],
    {
      encoding: "utf8",
      env: { NEXT_PUBLIC_ASM_DIRECTORY_KEY: pin },
    }
  );
}

test("ordinary releases have no delivery build output", () => {
  expect(pinOutput("")).toMatchObject({ status: 0, stdout: "" });
});

test("only a canonical public directory key reaches the image builder", () => {
  const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const publicKey = pair.publicKey.export({ format: "jwk" });
  const result = pinOutput(JSON.stringify(publicKey, null, 2));
  expect(result.status).toBe(0);
  expect(result.stdout).toMatch(/^pin=[a-zA-Z0-9+/]+=*\n$/u);
  expect(
    JSON.parse(Buffer.from(result.stdout.slice(4), "base64").toString())
  ).toEqual(publicKey);
  const privateKey = pair.privateKey.export({ format: "jwk" });
  for (const pin of [JSON.stringify(privateKey), "bad\nother=oops"]) {
    const rejected = pinOutput(pin);
    expect(rejected.status).not.toBe(0);
    expect(rejected.stdout).toBe("");
    expect(rejected.stderr).not.toContain(pin);
  }
});
