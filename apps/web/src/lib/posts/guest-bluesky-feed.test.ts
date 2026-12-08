import { expect, test } from "bun:test";

import { guestDiscoveryLocale } from "./guest-discovery-locale";

test("server locale respects the requested language and known edge country", () => {
  expect(guestDiscoveryLocale("fr-CA,fr;q=0.9", "CA")).toBe("fr-CA");
  expect(guestDiscoveryLocale("en-US,en;q=0.9", "IN")).toBe("en-IN");
  expect(guestDiscoveryLocale("en-US", "XX")).toBe("en-US");
  expect(guestDiscoveryLocale("invalid/header", null)).toBe("en");
});
