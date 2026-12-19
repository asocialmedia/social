// A reconnect can arrive before the offline request fails. Let that request
// settle first, then recheck the active account and whether it still needs data.
export async function recoverPreferences(
  pending: Promise<void> | undefined,
  needsRead: () => boolean,
  refresh: () => Promise<void>
) {
  await pending;
  if (needsRead()) {
    await refresh();
  }
}
