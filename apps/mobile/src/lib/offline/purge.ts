import { Directory, Paths, File } from "expo-file-system";
import { Image } from "expo-image";
import * as secure from "expo-secure-store";
import { clearVideoCacheAsync } from "expo-video";

import { clearDrafts } from "@/features/messages/state/draft-storage";

import { RESUME_KEY, clearMemoryResume } from "../lifecycle/app-resume";
import { isViewerSnapshot, resetViewerCaches } from "./logout";
import { clearPages } from "./pages";
import { forgetPending } from "./queue";

export async function purgeOfflineViewer(user?: string) {
  resetViewerCaches();
  clearMemoryResume();
  const tasks = [
    () => secure.deleteItemAsync(RESUME_KEY),
    () => secure.deleteItemAsync("asm.feedback-native-v1"),
    () => secure.deleteItemAsync("asm.feedback-signed-v1"),
    () => clearPages(),
    () => clearDrafts(),
    () => {
      if (user) {
        forgetPending(user);
      }
    },
    () => Image.clearMemoryCache(),
    () => Image.clearDiskCache(),
    () => clearVideoCacheAsync(),
    () => {
      const folder = new Directory(Paths.cache);
      for (const file of folder.list()) {
        if (file instanceof File && isViewerSnapshot(file.name)) {
          file.delete();
        }
      }
    },
  ];
  await Promise.allSettled(tasks.map(async (task) => await task()));
}
