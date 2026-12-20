// Record one cutoff per viewer, without storing who they blocked. Both feed
// writers timestamp their data before the delayed disk write.
export function privacyKey(viewer: string) {
  return `feed-privacy-v1.${viewer}`;
}

export async function afterBlockCutoff<T extends { fetchedAt: number }>(
  entries: Record<string, T>,
  read: (key: string) => Promise<string | null>
) {
  const cutoffs = new Map<string, Promise<string | null>>();
  const safe: Record<string, T> = {};
  await Promise.all(
    Object.entries(entries).map(async ([key, entry]) => {
      const [, viewer] = key.split(":");
      if (!viewer || !entry) {
        return;
      }
      if (viewer === "guest") {
        safe[key] = entry;
        return;
      }
      const request = cutoffs.get(viewer) ?? read(privacyKey(viewer));
      cutoffs.set(viewer, request);
      const cutoff = await request;
      if (cutoff === null || entry.fetchedAt > Number(cutoff)) {
        safe[key] = entry;
      }
    })
  );
  return safe;
}

export async function safeFeedEntries<T extends { fetchedAt: number }>(
  entries: Record<string, T>
) {
  try {
    const storage = await import("expo-secure-store");
    return await afterBlockCutoff(entries, storage.getItemAsync);
  } catch {
    // A failed privacy read must fall back to a fresh authorized request.
    return {};
  }
}
