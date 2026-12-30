import { z } from "zod";

import { inventoryRow } from "./replay-inventory";
import type { InventoryRow } from "./replay-inventory";

export const cohorts = [
  "cold",
  "narrow",
  "multi",
  "returning",
  "muted",
  "multilingual",
  "sparse",
  "focused",
] as const;
export const modes = ["personalized", "latest", "trending"] as const;
const tokens = z.array(z.string().regex(/^[a-z0-9_:-]{1,150}$/u)).max(512);
export const fixtureSchema = z.strictObject({
  version: z.literal(1),
  now: z.int().positive(),
  edition: z.enum(["tune", "holdout"]),
  mode: z.enum(modes),
  cohort: z.enum(cohorts),
  model: z.literal("synthetic-384-v1"),
  rows: z.array(inventoryRow).max(512),
  hidden: tokens,
  excluded: tokens,
  suppressed: tokens,
  served: tokens,
  visibleStories: tokens.nullable(),
  followed: tokens,
  semantic: z
    .strictObject({
      edition: z.enum(["holdout", "tune"]),
      at: z.int().nonnegative(),
      rows: z.int().nonnegative(),
      matches: tokens,
    })
    .nullable(),
  cursor: tokens,
  ranker: z.enum(["unavailable", "invalid"]),
  partial: z.boolean(),
});

export type Fixture = z.infer<typeof fixtureSchema>;

export function generate(
  cohort: Fixture["cohort"],
  mode: Fixture["mode"],
  seed: number,
  edition: Fixture["edition"] = "tune",
  size = 84
): Fixture {
  const now = Date.UTC(2026, 0, edition === "tune" ? 1 : 8);
  const topics = ["astronomy", "gardening", "history"] as const;
  const rows = Array.from(
    { length: cohort === "sparse" ? 5 : size },
    (_, i): InventoryRow => {
      const source = i % 5 === 1 ? "mastodon" : "bluesky";
      const published = now - 60000 * (1 + Math.floor(i / 2) * 5);
      const topic = topics[(i + seed + Math.floor(i / 7)) % topics.length];
      const id = edition + "_" + i;
      const likes = (i * (edition === "holdout" ? 23 : 17) + seed) % 37;
      return {
        id,
        source,
        edition,
        actor: "a" + (i % 19),
        story: edition + "_" + Math.floor(i / 2),
        sequence: 1,
        revision: "r1",
        published,
        discovered: published + 1000,
        verified: published + 2000,
        expires: now + 900000,
        scope: i === 17 ? "restricted" : "public",
        withdrawn: i === 23,
        language: i % 7 === 0 ? "fr" : "en",
        topic,
        format: i % 11 === 0 ? "image" : "text",
        evidence: "origin",
        media:
          i % 11 !== 0
            ? { state: "none" }
            : i === 11
              ? { state: "pending" }
              : {
                  state: "safe",
                  at: now - 500,
                  until: now + 600000,
                  revision: i === 22 ? "old" : "r1",
                },
        observations: [
          { at: published + 5000, likes: Math.floor(likes / 2) },
          { at: now - 1000, likes },
        ],
      };
    }
  );
  return {
    version: 1,
    cohort,
    edition,
    mode,
    model: "synthetic-384-v1",
    now,
    rows,
    hidden: ["bluesky:" + edition + "_3"],
    excluded: ["post:bluesky:" + edition + "_4"],
    suppressed: ["bluesky:" + edition + "_5"],
    served:
      cohort === "returning"
        ? rows.slice(0, 16).map((row) => row.source + ":" + row.id)
        : [],
    visibleStories:
      cohort === "returning" ? rows.slice(0, 8).map((row) => row.story) : null,
    followed: cohort === "returning" ? ["bluesky:a2"] : [],
    semantic: null,
    cursor: [],
    ranker: "unavailable",
    partial: false,
  };
}
