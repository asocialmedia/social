import { describe, expect, test } from "bun:test";

import {
  formatCombinedSearch,
  parseCombinedSearch,
} from "./community-post-filters";

describe("combined community post search", () => {
  test("parses plain text, @username, and both combined", () => {
    expect(parseCombinedSearch("")).toEqual({ author: "", query: "" });
    expect(parseCombinedSearch("  weekend sketches  ")).toEqual({
      author: "",
      query: "weekend sketches",
    });
    expect(parseCombinedSearch("@anny")).toEqual({ author: "anny", query: "" });
    expect(parseCombinedSearch("@anny weekend sketches")).toEqual({
      author: "anny",
      query: "weekend sketches",
    });
    expect(parseCombinedSearch("weekend @anny.bsky sketches")).toEqual({
      author: "anny.bsky",
      query: "weekend sketches",
    });
    expect(parseCombinedSearch("weekend sketches @anny")).toEqual({
      author: "anny",
      query: "weekend sketches",
    });
  });

  test("keeps email addresses and lone @ symbols as plain query text", () => {
    expect(parseCombinedSearch("reach me at foo@bar.com")).toEqual({
      author: "",
      query: "reach me at foo@bar.com",
    });
    expect(parseCombinedSearch("@")).toEqual({ author: "", query: "@" });
  });

  test("formats existing query and author filters back into one input", () => {
    expect(formatCombinedSearch("", "")).toBe("");
    expect(formatCombinedSearch("sketches", "")).toBe("sketches");
    expect(formatCombinedSearch("", "anny")).toBe("@anny");
    expect(formatCombinedSearch("sketches", "anny")).toBe("@anny sketches");
  });
});
