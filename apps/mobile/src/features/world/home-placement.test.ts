import { expect, test } from "bun:test";

import { homeSlots, worldLeadSlot } from "@asm/ui/lib/world-stories";
import type { WorldEntry } from "@asm/ui/lib/world-stories";

const story: WorldEntry = {
  key: "a".repeat(64),
  source: "bbc",
  title: "Launch",
  published: 20,
  summary: "A rocket",
  url: "https://example.org/launch",
  author: "Alex",
  tags: [],
};

function placement(
  rows: string[],
  anchor?: string,
  linked?: string,
  latest = false
) {
  return homeSlots(
    rows,
    [story],
    (id) => id,
    (id) => (id === linked ? [story.url] : []),
    (id) => id !== "root",
    latest ? () => new Date(10).toISOString() : undefined,
    () => "bluesky",
    anchor
  );
}

test("repeated pulls keep the RSS boundary behind the same complete thread", () => {
  const previous = ["a", "root", "reply", "b"];
  const original = placement(previous);
  expect([...original.slots.keys()]).toEqual(["reply"]);
  expect(placement(["x", ...previous], "a")).toEqual(original);
  expect(placement(["y", "x", ...previous], "a")).toEqual(original);
  expect([...placement(["y", "x", ...previous]).slots.keys()]).toEqual(["x"]);
});

test("a pulled post can supersede a news link even above the spacing origin", () => {
  expect(placement(["x", "a", "b"], "a", "x")).toEqual({
    slots: new Map(),
    tail: [],
  });
});

test("evicted origins fall back to ordinary placement and Latest keeps its date ordering", () => {
  const rows = ["x", "a", "b"];
  expect(placement(rows, "gone")).toEqual(placement(rows));
  expect(
    placement(rows, "b", undefined, true).slots.get(worldLeadSlot)
  ).toEqual(story);
});
