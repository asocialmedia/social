import { expect, test } from "bun:test";

import type { FeedComment } from "@/features/feed/lib/feed-api";

import {
  createEddiePageRefresh,
  refreshEddieMedia,
} from "./eddie-page-refresh";
import { withDeletedEddie } from "./eddie-tree";

function reply(id: string, status: string, rootId?: string): FeedComment {
  return {
    attachments: [{ id: `${id}-image`, status }],
    createdAt: "2026-01-01T00:00:00Z",
    id,
    rootId,
  };
}

test("live nested replies refresh with their root page, even after reaching the end", () => {
  const refresh = createEddiePageRefresh();
  const root = reply("root", "READY");
  refresh.record("older", { comments: [root], previousCursor: null });
  const live = {
    ...reply("live", "PROCESSING", "root"),
    parentId: "intermediate",
  };
  const comments = [root, live];
  expect(refresh.next(comments)).toBe("older");
  const ready = refreshEddieMedia(comments, [
    root,
    reply("live", "READY", "root"),
  ]);
  expect(ready[1]?.attachments?.[0]?.status).toBe("READY");
  expect(refresh.next(ready)).toBeUndefined();
});

test("one affected page per tick, skipping the head, finished pages and duplicates", () => {
  const refresh = createEddiePageRefresh();
  const head = reply("head", "PROCESSING");
  const older = [reply("a", "SCANNING"), reply("b", "PROCESSING")];
  const oldest = reply("c", "QUARANTINED");
  refresh.record(null, { comments: [head], previousCursor: "page-2" });
  refresh.record("page-2", { comments: older, previousCursor: "page-3" });
  refresh.record("page-3", { comments: [oldest], previousCursor: null });
  const comments = [head, ...older, oldest];
  expect(refresh.next(comments)).toBe("page-2");
  expect(refresh.next(comments)).toBe("page-3");
  expect(refresh.next(comments)).toBe("page-2");
  expect(refresh.next([head, reply("a", "READY")])).toBeUndefined();
});

test("a displaced head row refreshes without undoing an in-flight delete or vote", () => {
  const refresh = createEddiePageRefresh();
  const displaced = reply("old", "PROCESSING");
  refresh.record(null, { comments: [displaced], previousCursor: null });
  expect(refresh.next([displaced])).toBeUndefined();
  const fresh = reply("new", "READY");
  refresh.record(null, { comments: [fresh], previousCursor: "shifted" });
  expect(refresh.next([displaced, fresh])).toBe("shifted");
  const updated = [reply("old", "READY")];
  const deleted = withDeletedEddie([displaced, fresh], "old");
  expect(refreshEddieMedia(deleted, updated)).toEqual(deleted);
  expect(refresh.next(deleted)).toBeUndefined();
  const voted = refreshEddieMedia(
    [{ ...displaced, userVote: 1 }, fresh],
    updated
  );
  expect(voted[0]?.userVote).toBe(1);
  expect(voted[1]).toBe(fresh);
});
