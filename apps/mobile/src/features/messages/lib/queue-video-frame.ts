import { createVideoPlayer } from "expo-video";
import type { VideoThumbnail } from "expo-video";

// A multi-select can contain several large clips. Extract one small frame at a
// time and release the decoder before starting the next one.
let extraction = Promise.resolve();

async function extractFrame(
  uri: string,
  active: () => boolean,
  display: (frame: VideoThumbnail) => void
) {
  if (!active()) {
    return;
  }
  const player = createVideoPlayer(null);
  try {
    await player.replaceAsync({ uri, useCaching: false });
    if (active()) {
      const [thumbnail] = await player.generateThumbnailsAsync(0, {
        maxWidth: 320,
        maxHeight: 240,
      });
      if (active() && thumbnail) {
        display(thumbnail);
      }
    }
  } finally {
    player.release();
  }
}

export function queueVideoFrame(
  uri: string,
  active: () => boolean,
  display: (frame: VideoThumbnail) => void
) {
  extraction = extraction
    .then(() => extractFrame(uri, active, display))
    .catch(() => {
      // An unsupported codec still has a labeled tile and must not block later clips.
    });
  return extraction;
}
