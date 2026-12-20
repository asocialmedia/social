import type { FeedPost } from "./feed-types";
import {
  embedImageUrl,
  parseStoredEmbeds,
  youtubeEmbedThumbnail,
} from "./link-embeds";
import {
  isAudioMedia,
  isVideoMedia,
  mediaGridImageUrl,
  mediaPosterUrl,
} from "./media-url";

export function shareThumbnail(
  apiBase: string,
  post:
    | Pick<
        FeedPost,
        "moderated" | "explicitContent" | "attachments" | "external" | "embeds"
      >
    | null
    | undefined,
  override?: string | null
) {
  if (post?.moderated || post?.explicitContent) {
    return null;
  }
  if (override) {
    return override;
  }
  const media = post?.attachments?.find((item) => !isAudioMedia(item));
  if (media) {
    if (!isVideoMedia(media)) {
      return mediaGridImageUrl(apiBase, media);
    }
    if (media.id.startsWith("https://") && !media.thumbnailKey) {
      return null;
    }
    return mediaPosterUrl(apiBase, media.id, media.thumbnailKey);
  }
  const [embed] = parseStoredEmbeds(post?.embeds);
  const image =
    post?.external?.externalLink?.thumbnailUrl ||
    embed?.imageUrl ||
    youtubeEmbedThumbnail(embed?.videoId);
  return image ? embedImageUrl(apiBase, image) : null;
}
