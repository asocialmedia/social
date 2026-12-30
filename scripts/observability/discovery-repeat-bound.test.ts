import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import query from "./sql/discovery-repeat-bound.sql" with { type: "text" };
import schema from "./sql/fixtures/discovery-logs.sql" with { type: "text" };
import insert from "./sql/fixtures/discovery-row.sql" with { type: "text" };

function measure(rows: (string | number | null)[][]) {
  const db = new Database(":memory:");
  try {
    db.run(schema);
    const write = db.query(insert);
    for (const row of rows) write.run(...row);
    return db.query(query).all();
  } finally {
    db.close();
  }
}

test("spare slots on another request cannot repair an exhausted head", () => {
  const results = measure([
    ["feed.discovery.coverage", "trending", "video", "1", "0", 20, 20, 19],
    ["feed.discovery.coverage", "trending", "video", "1", "0", 50, 20, 3],
    ["feed.discovery.coverage", "trending", "video", "1", "0", 23, 20, 7],
    ["feed.discovery.coverage", "trending", "video", "1", "0", 0, 0, 0],
    ["other", "trending", "video", "1", "0", 5, 5, 5],
  ]);
  expect(results).toEqual([
    {
      mode: "trending",
      content: "video",
      refresh: "1",
      expanded_window: "0",
      heads: 4,
      invalid_heads: 0,
      empty_heads: 1,
      exhausted_heads: 1,
      delivered_slots: 60,
      repeated_slots: 29,
      minimum_repeated_slots: 23,
    },
  ]);
});

test("missing and inconsistent counts stay out of the slot totals", () => {
  const [row] = measure([
    ["feed.discovery.coverage", "latest", "all", "0", "1", null, 2, 1],
    ["feed.discovery.coverage", "latest", "all", "0", "1", 4, null, 1],
    ["feed.discovery.coverage", "latest", "all", "0", "1", 4, 2, null],
    ["feed.discovery.coverage", "latest", "all", "0", "1", 1, 2, 0],
    ["feed.discovery.coverage", "latest", "all", "0", "1", 4, 2, 3],
    ["feed.discovery.coverage", "latest", "all", "0", "1", 4, 2, -1],
  ]);
  expect(row).toMatchObject({
    heads: 6,
    invalid_heads: 6,
    delivered_slots: null,
    repeated_slots: null,
    minimum_repeated_slots: null,
  });
});

test("group refreshes and expanded windows separately from ordinary reads", () => {
  const rows = measure([
    ["feed.discovery.coverage", "latest", "all", "0", "0", 20, 20, 1],
    ["feed.discovery.coverage", "latest", "all", "1", "0", 20, 20, 2],
    ["feed.discovery.coverage", "latest", "all", "1", "1", 20, 20, 3],
    ["feed.discovery.coverage", "latest", "video", "1", "1", 20, 20, 4],
    ["feed.discovery.coverage", "trending", "video", "1", "1", 20, 20, 5],
  ]);
  expect(rows).toHaveLength(5);
});
