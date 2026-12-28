import { expect, test } from "bun:test";

import { searchSettings, SETTINGS_CATALOG } from "@asm/ui/lib/settings-search";

test("settings destinations have unique identifiers and normalized search", () => {
  expect(new Set(SETTINGS_CATALOG.map((item) => item.id)).size).toBe(
    SETTINGS_CATALOG.length
  );
  expect(searchSettings("   ")).toEqual([]);
  expect(searchSettings("  NSFW ")[0]?.sectionId).toBe(
    "settings-network-explicit"
  );
  expect(searchSettings("active profile")[0]?.sectionId).toBe(
    "settings-network-profiles"
  );
  expect(searchSettings("locale")[0]?.sectionId).toBe(
    "settings-network-region"
  );
  expect(searchSettings("a").length).toBe(8);
});

test("direct connection and learning shortcuts remain searchable", () => {
  for (const [query, section] of [
    ["bluesky", "settings-bluesky-connection"],
    ["mastodon", "settings-mastodon-connection"],
    ["labeler", "settings-network-bluesky-labels"],
    ["reset", "settings-network-activity"],
    ["avoid", "settings-network-avoid"],
  ] as const) {
    expect(
      searchSettings(query).some((item) => item.sectionId === section)
    ).toBe(true);
  }
});

test("mobile explicit content aliases still lead to moderation", () => {
  for (const query of ["explicit content", "adult"]) {
    expect(searchSettings(query)[0]?.sectionId).toBe(
      "settings-network-explicit"
    );
  }
});
