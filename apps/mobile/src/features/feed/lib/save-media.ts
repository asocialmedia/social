import { Directory, File, Paths } from "expo-file-system";
import * as MediaLibrary from "expo-media-library";
import { Platform } from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";

import type { FeedMedia, FeedPost } from "./feed-types";
import {
  mediaDownloadDescriptor,
  DownloadRateLimitedError,
  isRateLimitedDownload,
} from "./media-download";

let busy = false;
export async function downloadMedia(post: FeedPost, media: FeedMedia) {
  if (busy) {
    throw new DownloadRateLimitedError();
  }
  busy = true;
  try {
    const descriptor = mediaDownloadDescriptor(
      getApiBaseUrl(),
      media,
      post.external
    );
    const directory = new Directory(Paths.cache, "media-actions");
    directory.create({ idempotent: true, intermediates: true });
    for (const old of directory.list()) {
      if (
        old instanceof File &&
        Date.now() - (old.modificationTime ?? 0) > 86_400_000
      ) {
        old.delete();
      }
    }
    const file = new File(directory, `${Date.now()}-${descriptor.fileName}`);
    try {
      await File.downloadFileAsync(descriptor.url, file, {
        headers: withAuthHeaders({}, await authClient.getCookie()),
      });
      return { file, descriptor };
    } catch (error) {
      if (file.exists) {
        file.delete();
      }
      if (isRateLimitedDownload(error)) {
        throw new DownloadRateLimitedError();
      }
      throw new Error("Couldn’t download this media. Try again later.", {
        cause: error,
      });
    }
  } finally {
    busy = false;
  }
}

export async function saveMedia(post: FeedPost, media: FeedMedia) {
  if (Platform.OS !== "android" || Number(Platform.Version) < 29) {
    const permission = await MediaLibrary.requestPermissionsAsync(true);
    if (!permission.granted) {
      throw new Error("Allow saving photos in system settings and try again.");
    }
  }
  const { file } = await downloadMedia(post, media);
  try {
    await MediaLibrary.Asset.create(file.uri);
    void announceSave(media.type === "VIDEO");
  } finally {
    try {
      if (file.exists) {
        file.delete();
      }
    } catch {
      // The gallery write already succeeded. The next download prunes old files.
    }
  }
}

async function announceSave(video: boolean) {
  try {
    const { notifyGallerySave } =
      await import("@/features/notifications/lib/push");
    await notifyGallerySave(video);
  } catch {
    // A disabled channel or unavailable notification service cannot undo a save.
  }
}
