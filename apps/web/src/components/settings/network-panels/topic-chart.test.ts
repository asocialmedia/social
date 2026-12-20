import { expect, test } from "bun:test";

import { topicChartRows } from "@asm/ui/lib/topic-chart";

test("only plot a complete matching series and preserve zero scores", () => {
  expect(topicChartRows(["A", "B"], [100, 0])).toEqual([
    { topic: "A", strength: 100 },
    { topic: "B", strength: 0 },
  ]);
  for (const scores of [undefined, [10], [0, 0], [101, 3], [90, -1]]) {
    expect(
      topicChartRows(["A", "B"], scores).map((row) => row.strength)
    ).toEqual([undefined, undefined]);
  }
});
