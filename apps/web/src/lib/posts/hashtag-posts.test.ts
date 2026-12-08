import { describe, expect, test } from "bun:test";

import { paginateHashtagWindow } from "./hashtag-posts";

describe("paginateHashtagWindow", () => {
  test("returns null nextCursor when filtered rows sit after the 20th visible post within 60 rows", () => {
    const visible = Array.from({ length: 20 }, (_, index) => ({
      id: `safe-${index}`,
    }));
    const rows = [...visible, { id: "hidden-1" }, { id: "hidden-2" }];
    expect(paginateHashtagWindow(rows, visible)).toEqual({
      nextCursor: null,
      posts: visible,
    });
  });

  test("preserves nextCursor when more than 20 visible posts or more than 60 candidate rows exist", () => {
    const visible = Array.from({ length: 21 }, (_, index) => ({
      id: `safe-${index}`,
    }));
    expect(paginateHashtagWindow(visible, visible).nextCursor).toBe("safe-19");

    const sixtyOneRows = Array.from({ length: 61 }, (_, index) => ({
      id: `row-${index}`,
    }));
    expect(paginateHashtagWindow(sixtyOneRows, []).nextCursor).toBe("row-59");
  });
});
