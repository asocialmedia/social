"use client";
import { useEffect } from "react";
import type { RefObject } from "react";

import {
  observeVideo,
  provisionalMaster,
  watchMasterRevision,
} from "@/lib/media/video-observation";
import { getMediaVariantUrl, getMediaVideoUrl } from "@/lib/utils/image-url";

import {
  guardAdaptiveRamp,
  protectAdaptiveDownloads,
  retryAdaptiveSegment,
  hlsPlaybackMode,
  watchAdaptiveStall,
} from "./hls-playback";

async function resumeVideo(video: HTMLVideoElement) {
  try {
    await video.play();
  } catch {
    // Playback waits for the next user gesture when the browser requires it.
  }
}

async function loadHls() {
  return await import("hls.js");
}

export async function preloadVideoDelivery() {
  await loadHls().catch(() => null);
}

// Codec probing happens after hydration. Browsers without AV1 decoding keep
// the compatible source; the proxy also falls back while modern work is queued.
export function useVideoDelivery(
  videoRef: RefObject<HTMLVideoElement | null>,
  mediaId: string | undefined,
  enabled: boolean,
  hasHls = false,
  playbackIntent?: RefObject<boolean>,
  externalPlaylist?: string
) {
  useEffect(() => {
    const video = videoRef.current;
    if (!video || (!mediaId && !externalPlaylist) || !enabled) {
      return;
    }
    // Reassigning the same progressive URL after play() interrupts autoplay on Chromium.
    if (mediaId?.startsWith("/api/protocols/mastodon/attachment?")) {
      return;
    }
    const localId =
      !externalPlaylist && mediaId && /^[A-Za-z0-9_-]+$/.test(mediaId)
        ? mediaId
        : undefined;
    const compatible = localId ? getMediaVideoUrl(localId) : undefined;
    const ownsSource = localId && !video.hasAttribute("src");
    const playlist =
      externalPlaylist ?? getMediaVariantUrl(mediaId ?? "", "hls/master.m3u8");
    let destroyed = false;
    let switched = false;
    const observation = observeVideo(video, "inline");
    let stopAdaptive: (() => void) | undefined;
    let stopRevision: (() => void) | undefined;
    let hls: { destroy: () => void } | undefined;
    const shouldResume = () =>
      !destroyed && (playbackIntent ? playbackIntent.current : !video.paused);
    const switchToCompatible = () => {
      if (destroyed || switched) {
        return;
      }
      switched = true;
      stopAdaptive?.();
      stopRevision?.();
      const position = video.currentTime;
      const resume = shouldResume();
      hls?.destroy();
      hls = undefined;
      if (!compatible) {
        return;
      }
      video.src = compatible;
      if (position > 0) {
        video.currentTime = position;
      }
      if (resume) {
        void resumeVideo(video);
      }
    };
    const recover = (event: Event) => {
      if (
        event.target !== video ||
        !localId ||
        destroyed ||
        video.error?.code === 1
      ) {
        return;
      }
      const src = video.getAttribute("src");
      if (src === compatible) {
        event.stopImmediatePropagation();
        const resume = shouldResume();
        video.src = `/api/media/${localId}`;
        if (resume) {
          void resumeVideo(video);
        }
      } else if (!switched && src && src !== `/api/media/${localId}`) {
        event.stopImmediatePropagation();
        switchToCompatible();
      }
    };
    video.addEventListener("error", recover, true);
    if (hasHls || externalPlaylist) {
      void (async () => {
        try {
          const { default: Hls } = await loadHls();
          if (destroyed || switched) {
            return;
          }
          const mode = hlsPlaybackMode(
            Hls.isSupported(),
            Boolean(video.canPlayType("application/vnd.apple.mpegurl"))
          );
          if (compatible && mode === "native") {
            stopAdaptive = watchAdaptiveStall(video, switchToCompatible);
          }
          if (mode === "native") {
            video.src = playlist;
            if (shouldResume()) {
              void resumeVideo(video);
            }
            return;
          }
          if (mode === "unsupported") {
            switchToCompatible();
            return;
          }
          const instance = new Hls({
            capLevelToPlayerSize: true,
            enableWorker: true,
            maxBufferLength: 4,
            maxBufferSize: 4 * 1024 * 1024,
            maxMaxBufferLength: 8,
            startFragPrefetch: true,
            startLevel: 0,
            abrMaxWithRealBitrate: true,
            abrBandWidthUpFactor: 0.6,
          });
          hls = instance;
          if (compatible) {
            protectAdaptiveDownloads(
              instance,
              Hls.Events,
              video,
              observation.aborted
            );
            stopAdaptive = watchAdaptiveStall(
              video,
              switchToCompatible,
              4500,
              () => retryAdaptiveSegment(instance, video.currentTime)
            );
            instance.on(Hls.Events.FRAG_BUFFERED, (_event, { frag }) => {
              if (frag.type === "main" && frag.sn !== "initSegment") {
                guardAdaptiveRamp(instance, video, frag.duration);
              }
            });
          }
          instance.on(
            Hls.Events.FRAG_LOAD_EMERGENCY_ABORTED,
            observation.aborted
          );
          instance.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
            if (compatible && instance.levels?.length > 1) {
              instance.loadLevel = 0;
            }
            if (localId && data?.sessionData?.[provisionalMaster]) {
              stopRevision?.();
              stopRevision = watchMasterRevision(video, playlist, () =>
                instance.loadSource(playlist)
              );
            }
            if (shouldResume()) {
              void resumeVideo(video);
            }
          });
          instance.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal) {
              switchToCompatible();
            }
          });
          instance.loadSource(playlist);
          instance.attachMedia(video);
        } catch {
          switchToCompatible();
        }
      })();
    } else if (
      localId &&
      video.canPlayType('video/webm; codecs="av01.0.08M.08,opus"')
    ) {
      video.src = getMediaVariantUrl(localId, "webm-av1");
    } else if (compatible && video.getAttribute("src") !== compatible) {
      video.src = compatible;
    }
    return () => {
      destroyed = true;
      stopAdaptive?.();
      stopRevision?.();
      observation.stop();
      video.removeEventListener("error", recover, true);
      hls?.destroy();
      if (ownsSource && video.hasAttribute("src")) {
        video.removeAttribute("src");
        video.load();
      }
    };
  }, [enabled, externalPlaylist, hasHls, mediaId, playbackIntent, videoRef]);
}
