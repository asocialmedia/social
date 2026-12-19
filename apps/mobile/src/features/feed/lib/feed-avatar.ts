import {
  bskyAvatarForSize,
  resolveAvatarWithFallback,
} from "../../home/components/profile-utils";
import type { FeedUser } from "./feed-types";

export function feedAvatar(user: FeedUser | undefined, apiBase: string) {
  const original = resolveAvatarWithFallback(
    user?.avatarUrl,
    apiBase,
    user?.username || user?.id || null
  );
  return { original, thumbnail: bskyAvatarForSize(original, 36) };
}
