import { describe, expect, test } from "bun:test";

import { newContentLabel } from "./new-content-label";

describe("newContentLabel", () => {
  test("singular and plural", () => {
    expect(newContentLabel(1)).toBe("1 new post");
    expect(newContentLabel(2)).toBe("2 new posts");
  });

  test("each revealed post changes the label even above twenty", () => {
    expect(newContentLabel(20)).toBe("20 new posts");
    expect(newContentLabel(21)).toBe("21 new posts");
  });
});

test("ranked arrivals are unseen, Latest is chronological", () => {
  expect(newContentLabel(1, "post", true)).toBe("1 unseen post");
  expect(newContentLabel(22, "post", true)).toBe("22 unseen posts");
});
