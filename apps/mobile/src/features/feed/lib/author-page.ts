// Filtered author pages can contain only a pinned repeat or no visible posts.
// Return the first useful page promptly and keep a manual continuation after a bounded window.
export async function readVisibleAuthorPage<T extends { id: string }>(
  read: (
    cursor: string | null
  ) => Promise<{ items: T[]; cursor: string | null }>,
  start: string | null,
  previous: readonly { items: readonly T[]; cursor: string | null }[],
  maxReads: 1 | 3 = 3
) {
  const known = new Set(
    previous.flatMap((page) => page.items.map((item) => item.id))
  );
  const visited = new Set(previous.map((page) => page.cursor));
  let cursor = start;
  for (let attempt = 0; attempt < maxReads; attempt += 1) {
    visited.add(cursor);
    // oxlint-disable-next-line no-await-in-loop -- each page supplies the next cursor.
    const page = await read(cursor);
    const items = page.items.filter((item) => {
      if (known.has(item.id)) {
        return false;
      }
      known.add(item.id);
      return true;
    });
    cursor = page.cursor && !visited.has(page.cursor) ? page.cursor : null;
    if (items.length || !cursor) {
      return { items, cursor };
    }
  }
  return { items: [], cursor };
}
