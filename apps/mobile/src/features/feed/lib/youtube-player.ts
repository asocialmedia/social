import { isSafeYoutubeId } from "./link-embeds";

// Only a validated video ID enters the player URL. YouTube requires the native
// app's HTTPS identity as Referer when the WebView loads the embed directly.
export function youtubePlayerSource(
  videoId: string,
  applicationId: string | null
) {
  if (!isSafeYoutubeId(videoId)) {
    return null;
  }
  return {
    headers: {
      Referer: `https://${applicationId ?? "cc.asocialmedia.mobile"}/`,
    },
    uri: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&playsinline=1&controls=1&rel=0`,
  };
}
