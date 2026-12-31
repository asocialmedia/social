import { expect, test } from "bun:test";

import { parseProfileFeedPage } from "./profile-api";
import { appendProfilePage } from "./profile-pagination";

const page = (
  kind: "posts" | "media" | "replies",
  ids: string[],
  nextCursor: string | null
) =>
  parseProfileFeedPage(
    {
      [kind]: ids.map((id) =>
        kind === "replies" ? { id, post: { id: "post" } } : { id }
      ),
      nextCursor,
    },
    kind
  );

for (const kind of ["posts", "media", "replies"] as const) {
  test(`${kind} pages retain rows, ignore duplicates, and stop on a cursor cycle`, () => {
    const first = appendProfilePage(null, page(kind, ["1", "1"], "a"));
    expect(first.items.map((item) => item.id)).toEqual(["1"]);
    const repeat = appendProfilePage(first, page(kind, ["1"], "b"));
    expect(repeat.items.map((item) => item.id)).toEqual(["1"]);
    expect(repeat.nextCursor).toBe("b");
    const last = appendProfilePage(repeat, page(kind, ["2", "3", "2"], "a"));
    expect(last.items.map((item) => item.id)).toEqual(["1", "2", "3"]);
    expect(last.nextCursor).toBeNull();
    expect(first.items).toHaveLength(1);
  });
}
