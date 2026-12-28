import { expect, test } from "bun:test";

import { resolveSigningFiles } from "./signing-files";

test("discover a complete worker mount only when neither override is set", () => {
  const certPath = "/run/secrets/asm-media/chain.pem";
  const keyPath = "/run/secrets/asm-media/key.pem";
  const files = new Set([certPath, keyPath]);
  const mounted = () =>
    resolveSigningFiles(undefined, undefined, (file) => files.has(file));
  expect(mounted()).toEqual({ certPath, keyPath });
  expect(resolveSigningFiles("a", "b", () => true)).toEqual({
    certPath: "a",
    keyPath: "b",
  });
  expect(resolveSigningFiles("a", undefined, () => true)).toEqual({
    certPath: "a",
    keyPath: undefined,
  });
  expect(resolveSigningFiles(undefined, "b", () => true)).toEqual({
    certPath: undefined,
    keyPath: "b",
  });
  files.delete(keyPath);
  expect(mounted()).toEqual({ certPath: undefined, keyPath: undefined });
  files.clear();
  expect(mounted()).toEqual({ certPath: undefined, keyPath: undefined });
});
