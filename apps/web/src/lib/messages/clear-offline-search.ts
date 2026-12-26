export async function clearOfflineSearch() {
  await Promise.allSettled([
    import("@/lib/messages/indexeddb-offline-search-cache").then((module) =>
      module.clearOfflineSearchOnLogout()
    ),
    import("@/lib/messages/indexeddb-search-index").then((module) =>
      module.clearLegacySearchIndexData()
    ),
  ]);
}
