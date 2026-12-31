import type { ProfileFeedPage } from "./profile-api";

export type ProfileWindow = ProfileFeedPage & {
  seenCursors: readonly string[];
};

function uniqueRows<T extends { id: string }>(rows: T[]) {
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}

// Some pages contain only pinned repeats. Continue automatically if the
// cursor advances, and stop altogether when the server repeats a cursor.
export function appendProfilePage(
  current: ProfileWindow | null,
  page: ProfileFeedPage
): ProfileWindow {
  if (current && current.kind !== page.kind) {
    throw new Error("Profile page does not match the active tab");
  }
  const seen = current?.seenCursors ?? [];
  const nextCursor =
    page.nextCursor && !seen.includes(page.nextCursor) ? page.nextCursor : null;
  const cursor = {
    nextCursor,
    nextCursorAt: page.nextCursorAt,
    seenCursors: nextCursor ? [...seen, nextCursor] : seen,
  };
  if (page.kind === "media") {
    const items = uniqueRows([
      ...(current?.kind === "media" ? current.items : []),
      ...page.items,
    ]);
    return {
      ...cursor,
      kind: page.kind,
      items,
    };
  }
  if (page.kind === "replies") {
    const items = uniqueRows([
      ...(current?.kind === "replies" ? current.items : []),
      ...page.items,
    ]);
    return {
      ...cursor,
      kind: page.kind,
      items,
    };
  }
  const items = uniqueRows([
    ...(current?.kind === "posts" ? current.items : []),
    ...page.items,
  ]);
  return {
    ...cursor,
    kind: page.kind,
    items,
  };
}
