import { describe, expect, test } from "bun:test";

import {
  hashPassword,
  verifyPasswordHash,
  hashPasswordWithScrypt,
  verifyPasswordWithScrypt,
} from "./password";

describe("password hashing", () => {
  test("hashes and verifies correct password", async () => {
    const password = "mySuperSecretPassword123!";
    const hash = await hashPasswordWithScrypt(password);

    expect(hash).toStartWith("scrypt$");
    expect(await verifyPasswordWithScrypt(password, hash)).toBe(true);
  });

  test("rejects incorrect password", async () => {
    const password = "mySuperSecretPassword123!";
    const hash = await hashPasswordWithScrypt(password);

    expect(await verifyPasswordWithScrypt("wrongpassword", hash)).toBe(false);
  });

  test("rejects invalid hash format", async () => {
    expect(
      await verifyPasswordWithScrypt("password", "invalidhashformat")
    ).toBe(false);
    expect(
      await verifyPasswordWithScrypt("password", "scrypt$16384$8$1$salt")
    ).toBe(false); // missing key
  });

  test("rejects invalid numbers in hash", async () => {
    expect(
      await verifyPasswordWithScrypt("password", "scrypt$NaN$8$1$salt$key")
    ).toBe(false);
  });
});

test("dual readers accept legacy and Argon2id hashes across rollout and rollback", async () => {
  const previous = process.env.AUTH_ARGON2ID_WRITES;
  try {
    const password = "legacy 🔐 passphrase";
    delete process.env.AUTH_ARGON2ID_WRITES;
    const legacy = await hashPassword(password);
    expect(legacy).toStartWith("scrypt$");
    process.env.AUTH_ARGON2ID_WRITES = "true";
    const modern = await hashPassword(password);
    expect(modern).toStartWith("$argon2id$v=19$m=19456,t=2,p=1$");
    expect(await Bun.password.verify(password, modern)).toBe(true);
    expect(await hashPassword(password)).not.toBe(modern);
    delete process.env.AUTH_ARGON2ID_WRITES;
    await Promise.all(
      [legacy, modern].map(async (stored) => {
        expect(
          await verifyPasswordHash(password, JSON.stringify({ hash: stored }))
        ).toBe(true);
        expect(await verifyPasswordHash("incorrect", stored)).toBe(false);
      })
    );
    expect(
      await verifyPasswordHash(password, modern.replace("19456", "99999999"))
    ).toBe(false);
    expect(await verifyPasswordHash(password, `${modern}$`)).toBe(false);
    expect(await verifyPasswordHash(password, "scrypt$16384$8$1$AA==$")).toBe(
      false
    );
  } finally {
    if (previous === undefined) {
      delete process.env.AUTH_ARGON2ID_WRITES;
    } else {
      process.env.AUTH_ARGON2ID_WRITES = previous;
    }
  }
});
