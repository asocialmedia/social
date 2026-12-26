import { expect, test } from "bun:test";

import { storageCredentials } from "./storage-credentials";

test("storage clients prefer a complete scoped pair and never mix credentials", () => {
  const legacy = { ASMOB_ROOT_USER: "admin", ASMOB_ROOT_PASSWORD: "old" };
  expect(storageCredentials(legacy).accessKeyId).toBe("admin");
  const scoped = {
    ...legacy,
    ASMOB_ACCESS_KEY_ID: "worker",
    ASMOB_SECRET_ACCESS_KEY: "new",
  };
  expect(storageCredentials(scoped)).toEqual({
    accessKeyId: "worker",
    secretAccessKey: "new",
  });
  expect(() =>
    storageCredentials({ ...scoped, ASMOB_SECRET_ACCESS_KEY: "" })
  ).toThrow();
  expect(() =>
    storageCredentials({ ...legacy, ASMOB_REQUIRE_SCOPED_CREDENTIALS: "true" })
  ).toThrow();
});
