import { expect, test } from "bun:test";

import { expo } from "../../app.json";
import listing from "../../store/en-US/listing.json";

test("the store listing fits Play fields and links to account controls", () => {
  for (const [value, limit] of [
    [listing.title, 30],
    [listing.shortDescription, 80],
    [listing.fullDescription, 4000],
    [listing.releaseNotes, 500],
  ] as const) {
    expect(value.trim().length).toBeGreaterThan(0);
    expect(value.length).toBeLessThanOrEqual(limit);
  }
  expect(listing.title).toBe(expo.name);
  expect(listing.privacyUrl).toBe("https://asocialmedia.cc/privacy");
  expect(listing.accountDeletionUrl).toBe(
    `${listing.privacyUrl}#data-retention`
  );
});

test("release manifests block the development overlay permission", () => {
  expect(expo.android.blockedPermissions).toContain(
    "android.permission.SYSTEM_ALERT_WINDOW"
  );
});
