import { expect, test } from "bun:test";

import { refreshDiscussionHead } from "./discussion-head";

test("a detail refresh keeps loaded Eddies and cursors, including windows without the head", () => {
  const cursor = { id: "last", createdAt: "2026-10-23T12:00:00Z" };
  const first = { items: [], cursor };
  const second = { items: [], cursor: null };
  const current = { pages: [first, second], pageParams: [null, cursor] };
  const updated = { ...first, partial: true };
  const refresh = refreshDiscussionHead(updated, true);
  expect(refresh()).toEqual({ pages: [updated], pageParams: [null] });
  expect(refresh(current)).toEqual({
    pages: [updated, second],
    pageParams: current.pageParams,
  });
  const windowed = { pages: [second], pageParams: [cursor] };
  expect(refresh(windowed)).toBe(windowed);
  expect(refreshDiscussionHead(updated, false)(current)).toBe(current);
});
