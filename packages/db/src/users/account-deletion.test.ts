import { describe, expect, test } from "bun:test";

import {
  accountDeletionDeadline,
  accountDeletionIdentityDigest,
} from "./account-deletion";

describe("account deletion identity reservations", () => {
  const secret = "account-deletion-test-key";

  test("normalizes local identifiers and keeps claim namespaces distinct", () => {
    const email = accountDeletionIdentityDigest(secret, {
      kind: "email",
      value: " Alice@Example.test ",
    });
    expect(email).toBe(
      accountDeletionIdentityDigest(secret, {
        kind: "email",
        value: "alice@example.test",
      })
    );
    expect(email).not.toBe(
      accountDeletionIdentityDigest(secret, {
        kind: "username",
        value: "alice@example.test",
      })
    );
    expect(email).not.toBe(
      accountDeletionIdentityDigest("different-key", {
        kind: "email",
        value: "alice@example.test",
      })
    );
  });

  test("scopes opaque subjects by provider and issuer without folding case", () => {
    const identity = {
      issuer: "https://issuer.example.test",
      kind: "provider",
      provider: "google",
      value: "Subject",
    } as const;
    const digest = accountDeletionIdentityDigest(secret, identity);
    expect(digest).not.toBe(
      accountDeletionIdentityDigest(secret, { ...identity, value: "subject" })
    );
    expect(digest).not.toBe(
      accountDeletionIdentityDigest(secret, { ...identity, provider: "reddit" })
    );
    expect(digest).not.toBe(
      accountDeletionIdentityDigest(secret, { ...identity, issuer: "" })
    );
  });

  test("uses 30 elapsed days across daylight saving transitions", () => {
    expect(
      accountDeletionDeadline(
        new Date("2026-10-25T09:30:00.000Z")
      ).toISOString()
    ).toBe("2026-11-24T09:30:00.000Z");
  });
});
