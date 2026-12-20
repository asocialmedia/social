import { expect, mock, test } from "bun:test";

import { registerViewerCache } from "./logout";

const deleted = new Set<string>();
class FakeFile {
  readonly name: string;
  constructor(name: string) {
    this.name = name;
  }
  delete() {
    deleted.add(this.name);
  }
}
mock.module("expo-file-system", () => ({
  Paths: { cache: "test" },
  File: FakeFile,
  Directory: function Directory() {
    return {
      list: () =>
        [
          "asm-feed-cache-v1.json",
          "asm-messages-ciphertext-v1-ff.json",
          "other.json",
        ].map((name) => new FakeFile(name)),
    };
  },
}));
const disk = new Map<string, string>();
mock.module("expo-secure-store", () => ({
  getItem: (key: string) => disk.get(key) ?? null,
  setItem: (key: string, value: string) => disk.set(key, value),
  deleteItemAsync: (key: string) => Promise.resolve(disk.delete(key)),
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://example.test",
}));
test("logout deletes all indexed drafts and invalidates pre-index drafts without deleting identity", async () => {
  const { saveDraft, readDraft, clearDrafts } =
    await import("@/features/messages/state/draft-storage");
  disk.set("identity", "preserved");
  saveDraft("alice:one", "first");
  disk.delete("asm.draft.keys.v1");
  saveDraft("alice:two", "second");
  expect(readDraft("alice:one")).toBe("first");
  expect(readDraft("alice:two")).toBe("second");
  await clearDrafts();
  expect(readDraft("alice:one")).toBe("");
  expect(readDraft("alice:two")).toBe("");
  expect([...disk.values()].some((value) => value.includes("second"))).toBe(
    false
  );
  expect(disk.get("identity")).toBe("preserved");
});
mock.module("expo-image", () => ({
  Image: {
    clearMemoryCache: () => deleted.add("images"),
    clearDiskCache: () => deleted.add("disk"),
  },
}));
mock.module("expo-video", () => ({
  clearVideoCacheAsync: () => Promise.reject(new Error("busy")),
}));
mock.module("../lifecycle/app-resume", () => ({
  RESUME_KEY: "route",
  clearMemoryResume: () => deleted.add("resume"),
}));
mock.module("./pages", () => ({ clearPages: () => deleted.add("pages") }));
mock.module("./queue", () => ({
  forgetPending: (owner: string) => deleted.add(owner),
}));
test("logout removes private files and account state even when the player is busy", async () => {
  registerViewerCache(() => {
    deleted.add("bookmarks");
  });
  const { purgeOfflineViewer } = await import("./purge");
  const { saveDraft, readDraft } =
    await import("@/features/messages/state/draft-storage");
  disk.clear();
  saveDraft("alice:thread", "unsent");
  disk.set("route", "route");
  await purgeOfflineViewer("alice");
  expect(readDraft("alice:thread")).toBe("");
  expect(disk.has("route")).toBe(false);
  expect(deleted).toEqual(
    new Set([
      "asm-feed-cache-v1.json",
      "asm-messages-ciphertext-v1-ff.json",

      "resume",

      "alice",
      "pages",
      "bookmarks",
      "images",
      "disk",
    ])
  );
});
