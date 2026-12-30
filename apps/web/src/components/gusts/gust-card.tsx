"use client";

import type { UserData } from "@asm/db";
import { watchMastodonClip } from "@asm/protocols/discovery";
import { isRapidGustTap } from "@asm/ui/lib/aura-burst";
import { DropdownMenuItem } from "@asm/ui/shadui/dropdown-menu";
import {
  Eye,
  MessageSquare,
  Pause,
  Play,
  Speech,
  Volume2,
  VolumeX,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useSession } from "@/app/(main)/session-provider";
import ShareButton from "@/components/home/feedview/share-button";
import Spinner3D from "@/components/layouts/feedback/spinner-3d";
import FollowButton from "@/components/layouts/user/follow-button";
import UserAvatar from "@/components/layouts/user/user-avatar";
import UserBadge from "@/components/layouts/user/user-badge";
import UserTooltip from "@/components/layouts/user/user-tooltip";
import { AiGeneratedBadge } from "@/components/media/ai-generated-badge";
import {
  parseWebVttCues,
  VideoTranscriptDrawer,
} from "@/components/media/video-transcript-drawer";
import type { TranscriptCue } from "@/components/media/video-transcript-drawer";
import BookmarkButton from "@/components/posts/actions/bookmark-button";
import PostMoreButton from "@/components/posts/actions/post-more-button";
import ExplicitContentGate from "@/components/posts/content/explicit-content-gate";
import ModeratedNotice from "@/components/posts/content/moderated-notice";
import PostLinkedContent from "@/components/posts/content/post-linked-content";
import ViewTracker, {
  usePostViewCount,
} from "@/components/posts/effects/view-counter";
import { ExternalAuthorTooltip } from "@/components/protocols/external-author-tooltip";
import {
  ExternalBookmarkButton,
  ExternalPostMenu,
} from "@/components/protocols/external-post-controls";
import { ExternalSourceIcon } from "@/components/protocols/mastodon-icon";
import { PostMeta } from "@/components/tags/post-meta";
import { useVideoDelivery } from "@/lib/media/use-video-delivery";
import { getPostAttachments } from "@/lib/posts/post-normalize";
import type { PresentedPost } from "@/lib/posts/presentation";
import { blueskyProfilePath } from "@/lib/protocols/paths";
import { readProtocolResource } from "@/lib/protocols/read-resource";
import { toggleAltReveal, useAltRevealed } from "@/lib/stores/alt-reveal-store";
import { useExplicitRevealed } from "@/lib/stores/explicit-reveal-store";
import { useVideoCaptionsStore } from "@/lib/stores/video-captions-store";
import { getUserCount } from "@/lib/types";
import { profilePath } from "@/lib/users/profile-path";
import { cn, formatNumber } from "@/lib/utils";
import { getMediaVideoUrl, getMediaProxyUrl } from "@/lib/utils/image-url";

import { AuraBurstLayer } from "./aura-burst-layer";
import type { AuraBurstHandle } from "./aura-burst-layer";
import GustVoteButton from "./gust-vote-button";
import { useGustPinchZoom } from "./use-gust-pinch-zoom";
import { useGustSpeedHold } from "./use-gust-speed-hold";
import { useGustVote } from "./use-gust-vote";

interface GustCardProps {
  interactive?: boolean;
  commentsOpen?: boolean;
  isActive: boolean;
  onUnavailable?: (postId: string) => void;
  isMuted: boolean;
  onOpenComments: () => void;
  onToggleMute: () => void;
  post: PresentedPost;
  shouldMountVideo?: boolean;
}

export function GustCard(props: GustCardProps) {
  const { external } = props.post;
  if (external?.source !== "mastodon") {
    return <GustPlayer {...props} />;
  }
  return (
    <MastodonGust
      key={JSON.stringify([external.id, external.revision])}
      {...props}
      uri={external.id}
      revision={external.revision}
    />
  );
}
function MastodonGust({
  uri,
  revision,
  ...props
}: GustCardProps & { uri: string; revision: string }) {
  const [withdrawn, setWithdrawn] = useState(false);
  const active = props.isActive && props.shouldMountVideo !== false;
  useEffect(() => {
    if (!active || withdrawn) {
      return;
    }
    const params = new URLSearchParams({ kind: "post", uri });
    const watch = watchMastodonClip(
      uri,
      revision,
      (signal) =>
        readProtocolResource(
          `/api/protocols/mastodon/interactions?${params}`,
          signal
        ),
      () => setWithdrawn(true)
    );
    function resume() {
      if (!document.hidden) {
        void watch.check();
      }
    }
    document.addEventListener("visibilitychange", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      watch.stop();
    };
  }, [active, withdrawn, uri, revision]);
  if (withdrawn) {
    return (
      <div className="flex size-full items-center justify-center bg-black text-white">
        This post is unavailable.
      </div>
    );
  }
  return <GustPlayer {...props} />;
}
const GustPlayer: React.FC<GustCardProps> = ({
  post,
  isActive,
  onUnavailable,
  isMuted,
  onToggleMute,
  onOpenComments,
  commentsOpen = false,
  interactive = true,
  shouldMountVideo = true,
}) => {
  const { user } = useSession();
  const { external } = post;
  const views = usePostViewCount(
    external ? null : post.id,
    post.viewCount ?? 0
  );
  const sourceVideo = external?.media.find((media) => media.type === "video");
  const attachments = getPostAttachments(post);
  const videoMedia = attachments.find((m) => m.type === "VIDEO");

  const videoRef = useRef<HTMLVideoElement>(null);
  const playbackIntent = useRef(false);
  const speedTargetRef = useRef<HTMLButtonElement>(null);
  const [progress, setProgress] = useState(0);
  const [videoAspectRatio, setVideoAspectRatio] = useState(9 / 16);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [showPlayPauseIcon, setShowPlayPauseIcon] = useState<
    "play" | "pause" | null
  >(null);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  // Tracks whether the explicit-content gate has been dismissed so the video
  // only starts once the viewer chooses to continue.
  const [explicitRevealed, setExplicitRevealed] = useState(false);
  const sharedExplicitRevealed = useExplicitRevealed(post.id);
  // True while the clip is stalled waiting for more data (network delay /
  // buffering), so a spinner can float over the video. Not the initial load.
  const [isBuffering, setIsBuffering] = useState(false);
  // Uploader-provided alt description (gusts carry a single video), toggled
  // inline below the caption - the same reveal store the fleet card's
  // "Show alt" menu entry drives.
  const altRevealed = useAltRevealed(post.id);
  const gustAltText = attachments.find((a) => a.altText)?.altText;
  const captionsEnabled = useVideoCaptionsStore((state) => state.showCaptions);
  const [cues, setCues] = useState<TranscriptCue[]>([]);
  const videoMediaId = videoMedia?.id;

  useEffect(() => {
    // Captions are only fetched when the card can actually show them: the
    // preference is on, the video is mounted, and the card is the active
    // feed item. VideoTranscriptDrawer loads its own cues independently
    // when opened.
    if (
      external ||
      !captionsEnabled ||
      !isActive ||
      !shouldMountVideo ||
      !videoMediaId ||
      post.moderated
    ) {
      // oxlint-disable-next-line react/set-state-in-effect
      setCues([]);
      return;
    }
    // Clear before fetching so stale cues from another gust never render
    // while this one's captions load or after a failed request.
    // oxlint-disable-next-line react/set-state-in-effect
    setCues([]);
    let cancelled = false;
    async function loadCues() {
      try {
        const res = await fetch(`/api/media/${videoMediaId}?captions=1`);
        if (res.ok) {
          const vtt = await res.text();
          if (!cancelled && vtt) {
            setCues(parseWebVttCues(vtt));
          }
        }
      } catch {
        // Ignore fetch errors
      }
    }
    void loadCues();
    return () => {
      cancelled = true;
    };
  }, [
    external,
    captionsEnabled,
    isActive,
    post.moderated,
    shouldMountVideo,
    videoMediaId,
  ]);

  useEffect(() => {
    const video = videoRef.current;
    if (video?.textTracks) {
      for (const track of video.textTracks) {
        if (track) {
          track.mode = "hidden";
        }
      }
    }
  });

  const activeCue = useMemo(() => {
    if (!captionsEnabled || cues.length === 0) {
      return null;
    }
    return (
      cues.find((c) => currentTime >= c.start && currentTime <= c.end) ?? null
    );
  }, [captionsEnabled, cues, currentTime]);

  const [showTranscript, setShowTranscript] = useState(false);

  const toggleTranscript = useCallback(
    (e?: React.MouseEvent) => {
      e?.stopPropagation();
      setShowTranscript((prev) => !prev);
    },
    [setShowTranscript]
  );

  const frameRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({
    height: 0,
    topInset: 0,
    width: 0,
  });
  useEffect(() => {
    const element = frameRef.current;
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setViewport({
          height: entry.contentRect.height,
          topInset:
            Number(
              getComputedStyle(element)
                .getPropertyValue("--gust-safe-top")
                .replace(/px$/, "")
            ) || 0,
          width: entry.contentRect.width,
        });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const lastTapRef = useRef<number | null>(null);
  const auraLayer = useRef<AuraBurstHandle>(null);
  const iconTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelTapForPinch = useCallback(() => {
    lastTapRef.current = null;
    if (singleTapTimerRef.current) {
      clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
  }, []);
  const { style: zoomStyle, suppressTapUntil } = useGustPinchZoom({
    enabled:
      isActive &&
      interactive &&
      !commentsOpen &&
      !post.moderated &&
      (!post.explicitContent || explicitRevealed || sharedExplicitRevealed),
    onPinchStart: cancelTapForPinch,
    targetRef: frameRef,
    videoAspectRatio,
    viewportHeight: viewport.height,
    viewportWidth: viewport.width,
  });
  const consumeSpeedHoldTap = useCallback(() => {
    cancelTapForPinch();
    // oxlint-disable-next-line react/immutability -- shared gesture ref deliberately suppresses the click generated by releasing a hold
    suppressTapUntil.current = Date.now() + 280;
  }, [cancelTapForPinch, suppressTapUntil]);
  const speedBoosted = useGustSpeedHold({
    enabled:
      isActive &&
      interactive &&
      !commentsOpen &&
      !post.moderated &&
      (!post.explicitContent || explicitRevealed || sharedExplicitRevealed),
    onConsumeTap: consumeSpeedHoldTap,
    targetRef: speedTargetRef,
    videoRef,
  });
  // Tracks the previous active flag so leaving playback resets the progress
  // bar and buffering spinner during render instead of from a cascading effect.
  const [prevIsActive, setPrevIsActive] = useState(isActive);

  if (prevIsActive !== isActive) {
    setPrevIsActive(isActive);
    if (!isActive) {
      setProgress(0);
      setIsBuffering(false);
    }
  }

  const authorUsername = post.user?.username || "unknown";
  const authorName =
    post.user?.displayName || post.user?.username || "Anonymous";
  let authorProfileHref = post.user?.username
    ? profilePath(post.user.username)
    : "#";
  if (external) {
    authorProfileHref = blueskyProfilePath(external.author.id);
  }

  // Shared vote state so the rail button and the double-tap gesture stay in
  // sync (same ["vote-info", postId] cache entry).
  const { amplify } = useGustVote({
    authorName,
    external,
    initialState: {
      aura: post.aura,
      userVote: post.vote?.[0]?.value ?? 0,
    },
    postId: post.id,
  });

  // Ensure DOM video.muted matches React state across browsers
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = isMuted;
    }
  }, [isMuted]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    if (isActive) {
      if (
        post.explicitContent &&
        !explicitRevealed &&
        !sharedExplicitRevealed
      ) {
        // Keep the clip paused behind the blur until the viewer taps Continue.
        playbackIntent.current = false;
        video.pause();
        return;
      }
      playbackIntent.current = true;
      void (async () => {
        try {
          await video.play();
        } catch {
          // Play request might be interrupted
        }
      })();
    } else {
      playbackIntent.current = false;
      video.pause();
      // Reset the clip to the start so it never resumes mid-way when it
      // becomes active again. The progress bar and buffering spinner are
      // cleared by the render-phase adjustment above.
      video.currentTime = 0;
    }

    return () => {
      playbackIntent.current = false;
      try {
        video.pause();
      } catch {
        // Ignore aborts
      }
    };
  }, [
    explicitRevealed,
    isActive,
    post.explicitContent,
    sharedExplicitRevealed,
  ]);

  const wasPlayingBeforeHideRef = useRef(false);

  // Pause video if user switches tabs or browser is backgrounded,
  // restoring playback on return only if the clip was playing when hidden.
  useEffect(() => {
    const handleVisibilityChange = () => {
      const video = videoRef.current;
      if (!video) {
        return;
      }
      if (document.hidden) {
        wasPlayingBeforeHideRef.current = playbackIntent.current;
        playbackIntent.current = false;
        video.pause();
      } else if (isActive && wasPlayingBeforeHideRef.current) {
        playbackIntent.current = true;
        void (async () => {
          try {
            await video.play();
          } catch {
            // Play request might be interrupted
          }
        })();
        wasPlayingBeforeHideRef.current = false;
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [isActive]);

  useEffect(
    () => () => {
      const video = videoRef.current;
      if (video) {
        try {
          video.pause();
          video.src = "";
          video.load();
        } catch {
          // Ignore cleanup errors
        }
      }
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
      }
      if (iconTimerRef.current) {
        clearTimeout(iconTimerRef.current);
      }
    },
    []
  );

  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current;
    if (video && video.duration) {
      setCurrentTime(video.currentTime);
      setProgress((video.currentTime / video.duration) * 100);
    }
  }, []);

  // Buffering indicators: `waiting` fires when playback stalls for data,
  // `playing`/`canplay` when it resumes. No-op on the initial load state.
  const handleWaiting = useCallback(() => setIsBuffering(true), []);
  const handleCanPlay = useCallback(() => setIsBuffering(false), []);
  const handlePlaying = useCallback(() => setIsBuffering(false), []);

  const handleProgressBarChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const video = videoRef.current;
      if (!video || !video.duration) {
        return;
      }
      const val = Number(e.target.value);
      video.currentTime = (val / 100) * video.duration;
      setProgress(val);
    },
    []
  );

  const triggerPlayPauseIcon = useCallback((type: "play" | "pause") => {
    setShowPlayPauseIcon(type);
    if (iconTimerRef.current) {
      clearTimeout(iconTimerRef.current);
    }
    iconTimerRef.current = setTimeout(() => {
      setShowPlayPauseIcon(null);
    }, 600);
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    if (video.paused) {
      playbackIntent.current = true;
      void (async () => {
        try {
          await video.play();
          triggerPlayPauseIcon("play");
        } catch {
          // Play interrupted
        }
      })();
    } else {
      playbackIntent.current = false;
      video.pause();
      triggerPlayPauseIcon("pause");
    }
  }, [triggerPlayPauseIcon]);

  const handleCardClick = useCallback(
    (e: React.MouseEvent) => {
      // The duplicate feed copy is a pixel mirror for the infinite wrap; it
      // must not fire mutations that fight the first copy's vote cache.
      if (!interactive) {
        return;
      }
      // A moderated gust has no video mounted, so play/pause and double-tap
      // amplify would be no-ops or feel broken - swallow the tap entirely.
      if (post.moderated) {
        return;
      }
      const now = Date.now();
      if (now < suppressTapUntil.current) {
        return;
      }
      const DOUBLE_TAP_DELAY = 280;

      if (isRapidGustTap(now, lastTapRef.current)) {
        // Double tap -> cancel pending single tap togglePlay and amplify
        if (singleTapTimerRef.current) {
          clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = null;
        }
        amplify();
        const rect = e.currentTarget.getBoundingClientRect();
        auraLayer.current?.spawn(e.clientX - rect.left, e.clientY - rect.top);
        lastTapRef.current = now;
      } else {
        lastTapRef.current = now;
        if (singleTapTimerRef.current) {
          clearTimeout(singleTapTimerRef.current);
        }
        singleTapTimerRef.current = setTimeout(() => {
          togglePlay();
          singleTapTimerRef.current = null;
        }, DOUBLE_TAP_DELAY);
      }
    },
    [amplify, interactive, post.moderated, togglePlay, suppressTapUntil]
  );

  useVideoDelivery(
    videoRef,
    videoMedia?.id,
    shouldMountVideo &&
      (!post.explicitContent || explicitRevealed || sharedExplicitRevealed),
    videoMedia?.hasHls,
    playbackIntent,
    external?.source === "mastodon" ? undefined : sourceVideo?.url
  );

  if (!videoMedia) {
    return null;
  }

  const clip = external?.source === "mastodon" ? sourceVideo?.url : undefined;
  const label = external?.source === "mastodon" ? "Mastodon" : "Bluesky";
  const poster = clip ? `${clip}&poster=1` : sourceVideo?.thumbnailUrl;
  const thumbUrl = external ? poster : getMediaProxyUrl(videoMedia);
  const videoUrl = external ? clip : getMediaVideoUrl(videoMedia.id);
  const canFollow = Boolean(
    !external &&
    user &&
    post.user &&
    user.id !== post.user.id &&
    !post.user.followers?.some((f) => f.followerId === user.id)
  );

  const isFollowedByUser = Boolean(
    post.user?.followers?.some((f) => f.followerId === user?.id)
  );
  const isBookmarked = Boolean(post.bookmarks?.length);

  // A moderated gust hides the clip behind a notice but keeps the full gust UI
  // (author header, caption, follow button, action rail) so it still reads as
  // the author's gust, not a thrown-in box. The notice replaces just the video.
  // The row is never deleted, so an admin or the author can reverse it at any
  // time via the more-button.
  let preloadMode: "auto" | "metadata" | "none" = "none";
  if (isActive) {
    preloadMode = "auto";
  } else if (shouldMountVideo) {
    preloadMode = "metadata";
  }

  const fittedWidth = Math.min(
    viewport.width,
    viewport.height * videoAspectRatio
  );
  const fittedHeight = fittedWidth / videoAspectRatio;
  const availableHeight = Math.max(
    0,
    viewport.height / 2 - viewport.topInset - 16
  );
  const previewWidth = Math.min(
    Math.max(0, viewport.width - 16),
    availableHeight * videoAspectRatio
  );
  const previewHeight = previewWidth / videoAspectRatio;
  const previewTop =
    viewport.topInset + 8 + (availableHeight - previewHeight) / 2;
  const previewScale =
    fittedWidth > 0 ? Math.max(0.001, previewWidth / fittedWidth) : 1;

  return (
    <div
      data-view-surface
      className="relative flex h-full w-full items-start justify-center"
    >
      <div
        data-eddies-open={commentsOpen}
        ref={frameRef}
        className="group relative h-full w-full overflow-hidden bg-black select-none [--gust-safe-top:env(safe-area-inset-top)] sm:aspect-9/16 sm:max-h-[calc(100dvh-2.5rem)] sm:w-auto sm:max-w-full sm:rounded-2xl sm:shadow-[0_0_0_1px_rgba(0,0,0,0.15),0_1px_2px_rgba(0,0,0,0.12),0_8px_20px_-8px_rgba(0,0,0,0.3)] lg:rounded-3xl"
      >
        <motion.div
          className="absolute inset-0"
          data-gust-zoom
          style={{
            ...zoomStyle,
            zIndex:
              post.explicitContent &&
              !explicitRevealed &&
              !sharedExplicitRevealed
                ? 1
                : 0,
          }}
        >
          <div
            className="absolute overflow-hidden transition-[transform,border-radius] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
            data-gust-preview
            style={
              viewport.width > 0
                ? {
                    borderRadius: commentsOpen ? 20 / previewScale : 0,
                    height: fittedHeight,
                    left: (viewport.width - fittedWidth) / 2,
                    top: (viewport.height - fittedHeight) / 2,
                    transform: commentsOpen
                      ? `translateY(${previewTop + previewHeight / 2 - viewport.height / 2}px) scale(${previewScale})`
                      : "translateY(0px) scale(1)",
                    width: fittedWidth,
                    zIndex:
                      post.explicitContent &&
                      !explicitRevealed &&
                      !sharedExplicitRevealed
                        ? 1
                        : 0,
                  }
                : { height: "100%", width: "100%" }
            }
          >
            {/* oxlint-disable jsx-a11y/media-has-caption -- short-form user clips don't carry captions yet */}
            {(() => {
              if (post.moderated) {
                return (
                  <div className="flex h-full w-full items-center justify-center bg-black/40">
                    <ModeratedNotice className="mx-4 max-w-xs" kind="gust" />
                  </div>
                );
              }
              // One shared video element; wrapped with the explicit-content gate
              // only when the gust is flagged explicit.
              const video = (
                <video
                  className="h-full w-full object-contain"
                  loop
                  muted={isMuted}
                  onLoadedMetadata={(event) => {
                    const loadedVideo = event.currentTarget;
                    setDuration(loadedVideo.duration);
                    if (
                      loadedVideo.videoWidth > 0 &&
                      loadedVideo.videoHeight > 0
                    ) {
                      setVideoAspectRatio(
                        loadedVideo.videoWidth / loadedVideo.videoHeight
                      );
                    }
                  }}
                  onError={(event) => {
                    const code = event.currentTarget.error?.code;
                    if (
                      !external &&
                      !videoMedia.hasHls &&
                      (code === 3 || code === 4)
                    ) {
                      onUnavailable?.(post.id);
                    }
                  }}
                  onCanPlay={handleCanPlay}
                  onPlaying={handlePlaying}
                  onTimeUpdate={handleTimeUpdate}
                  onWaiting={handleWaiting}
                  playsInline
                  poster={shouldMountVideo ? thumbUrl : undefined}
                  preload={preloadMode}
                  ref={videoRef}
                  src={shouldMountVideo ? videoUrl : undefined}
                >
                  {shouldMountVideo && !external ? (
                    <track
                      default={captionsEnabled}
                      kind="subtitles"
                      label="Captions"
                      src={`/api/media/${videoMedia.id}?captions=1`}
                      srcLang="en"
                    />
                  ) : null}
                </video>
              );
              return post.explicitContent ? (
                <ExplicitContentGate
                  revealKey={post.id}
                  blurClassName="rounded-2xl lg:rounded-3xl"
                  className="h-full w-full"
                  label="This gust has explicit media."
                  onReveal={() => setExplicitRevealed(true)}
                >
                  {video}
                </ExplicitContentGate>
              ) : (
                video
              );
            })()}
            {/* oxlint-enable jsx-a11y/media-has-caption */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-300"
              style={{
                boxShadow: `inset 0 0 0 ${1 / previewScale}px rgba(255,255,255,0.2), inset 0 0 0 ${2 / previewScale}px rgba(0,0,0,0.55), inset 0 ${2 / previewScale}px 0 ${2 / previewScale}px rgba(255,255,255,0.18)`,
                opacity: commentsOpen ? 1 : 0,
              }}
            />
          </div>
        </motion.div>

        {/* Clickable transparent backdrop for play/pause & double tap. Not
            mounted on moderated gusts (no clip to control). */}
        {post.moderated ? null : (
          <button
            aria-label="Toggle play or pause"
            className="absolute inset-0 z-0 h-full w-full cursor-pointer border-0 bg-transparent"
            onClick={handleCardClick}
            ref={speedTargetRef}
            title="Hold while playing for 2× speed"
            type="button"
          />
        )}

        {speedBoosted ? (
          <div
            className="pointer-events-none absolute inset-x-0 top-28 z-20 flex justify-center"
            data-gust-speed-boost
          >
            <span className="chip-3d rounded-full! bg-black/70 px-4 py-2 text-sm font-semibold text-white">
              2× speed
            </span>
          </div>
        ) : null}

        {/* Play/Pause Pulse Overlay */}
        <AnimatePresence>
          {showPlayPauseIcon ? (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
              <motion.div
                animate={{ opacity: 1, scale: 1 }}
                className="flex h-16 w-16 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md"
                exit={{ opacity: 0, scale: 0.8 }}
                initial={{ opacity: 0, scale: 0.5 }}
                transition={{ duration: 0.2 }}
              >
                {showPlayPauseIcon === "play" ? (
                  <Play className="ml-1 size-8 fill-white text-white" />
                ) : (
                  <Pause className="size-8 fill-white text-white" />
                )}
              </motion.div>
            </div>
          ) : null}
        </AnimatePresence>

        {/* Buffering spinner over the clip while playback stalls for data
            (network delay), not during the initial load */}
        {isBuffering ? (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
            <Spinner3D className="size-12" />
          </div>
        ) : null}

        {/* Repeated-tap Aura Bursts: TikTok-style floating flames that tilt by sequence id */}
        <AuraBurstLayer ref={auraLayer} />

        {/* Floating captions banner positioned cleanly in center-lower zone above author stack */}
        <AnimatePresence>
          {captionsEnabled && activeCue && !commentsOpen ? (
            <motion.div
              animate={{ opacity: 1, scale: 1, y: 0 }}
              className="pointer-events-none absolute inset-x-4 bottom-52 z-25 flex justify-center text-center group-data-[eddies-open=true]:bottom-12 sm:bottom-56"
              exit={{ opacity: 0, scale: 0.96, y: 2 }}
              initial={{ opacity: 0, scale: 0.96, y: 4 }}
              key={`${activeCue.start}-${activeCue.text}`}
              transition={{ duration: 0.12 }}
            >
              <span className="inline-block max-w-[90%] rounded-lg border border-white/15 bg-black/85 px-3.5 py-1.5 text-xs leading-snug font-semibold tracking-wide text-white shadow-2xl backdrop-blur-md select-none sm:text-sm">
                {activeCue.text}
              </span>
            </motion.div>
          ) : null}
        </AnimatePresence>

        {/* Bottom scrim so the overlay text stays readable */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-56 bg-linear-to-t from-black/85 via-black/35 to-transparent group-data-[eddies-open=true]:hidden" />

        {/* Bottom-left: author info + follow (like the post card) + caption */}
        <div className="absolute inset-x-0 bottom-0 z-20 flex flex-col gap-3 px-4 pr-24 pb-16 group-data-[eddies-open=true]:hidden">
          {/* First row of the info stack: sits bottom-left above the author
              block, where every other surface shows the provenance badge. */}
          <div>
            <AiGeneratedBadge className="w-fit" media={videoMedia} />
          </div>
          <div className="flex items-center gap-3">
            {external ? (
              <ExternalAuthorTooltip author={external.author}>
                <Link href={authorProfileHref}>
                  <UserAvatar
                    avatarUrl={external.author.avatarUrl}
                    className="size-10 shrink-0 rounded-xl ring-2 ring-white/60"
                  />
                </Link>
              </ExternalAuthorTooltip>
            ) : (
              <UserTooltip user={post.user}>
                <Link href={authorProfileHref}>
                  <UserAvatar
                    avatarUrl={post.user?.avatarUrl}
                    className="size-10 shrink-0 rounded-xl ring-2 ring-white/60"
                  />
                </Link>
              </UserTooltip>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Link
                  className="truncate text-sm font-bold text-white drop-shadow-md hover:underline"
                  href={authorProfileHref}
                >
                  {authorName}
                </Link>
                {external ? (
                  <ExternalSourceIcon source={external.source} />
                ) : (
                  <UserBadge
                    badge={post.user?.badge}
                    badges={post.user?.badges}
                    communityRoles={post.user?.communityMemberships}
                  />
                )}
                {canFollow && post.user ? (
                  <FollowButton
                    className="h-7 shrink-0 rounded-full px-3 text-xs"
                    initialState={{
                      followers: getUserCount(post.user, "followers"),
                      isFollowedByUser,
                    }}
                    userId={post.user.id}
                  />
                ) : null}
              </div>
              <Link
                className="block truncate text-xs text-white/80 drop-shadow-md hover:underline"
                href={authorProfileHref}
              >
                @{authorUsername}
              </Link>
            </div>
          </div>

          {post.content ? (
            <div className="max-w-[78%]">
              <PostLinkedContent
                className={cn(
                  "text-xs leading-relaxed text-white/95 drop-shadow-md",
                  !captionExpanded && "line-clamp-3"
                )}
                content={post.content}
                sourceSegments={external?.segments}
              />
              {post.content.length > 80 ? (
                <button
                  className="mt-0.5 text-xs font-semibold text-white/80 drop-shadow-md hover:text-white"
                  onClick={() => setCaptionExpanded((prev) => !prev)}
                  type="button"
                >
                  {captionExpanded ? "Show less" : "More"}
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Tags + mentions, mirrored from the fleet post card; inline
              entries already render in the caption above. */}
          {post.tags?.length || post.mentions?.length ? (
            <PostMeta
              content={post.content}
              mentions={post.mentions.map(
                (m) => (m as unknown as { user: UserData }).user
              )}
              tags={post.tags}
            />
          ) : null}

          {/* Uploader's alt description on demand, styled for the scrim. */}
          {gustAltText ? (
            <div className="max-w-[78%]">
              <button
                className="text-xs font-semibold text-white/80 drop-shadow-md transition-colors hover:text-white"
                onClick={() => toggleAltReveal(post.id)}
                type="button"
              >
                {altRevealed ? "Hide alt" : "Show alt"}
              </button>
              {altRevealed ? (
                <div className="mt-1.5 rounded-lg bg-white/10 px-3 py-2 backdrop-blur-sm">
                  <p className="text-xs leading-snug wrap-break-word text-white/90">
                    {gustAltText}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          {external ? null : (
            <div className="flex items-center gap-1.5 text-xs font-semibold text-white/85 drop-shadow">
              <Eye className="size-4" />
              <span className="tabular-nums">{formatNumber(views)}</span>
              <span className="text-white/60">views</span>
            </div>
          )}
        </div>

        {/* Right action rail */}
        <div className="absolute right-3 bottom-24 z-20 flex flex-col items-center gap-4 group-data-[eddies-open=true]:hidden">
          {/* Amplify (upvote) */}
          <GustVoteButton
            authorName={authorName}
            external={external}
            direction="up"
            initialState={{
              aura: post.aura,
              userVote: post.vote?.[0]?.value ?? 0,
            }}
            interactive={interactive}
            postId={post.id}
          />

          {/* Mute author (downvote) */}
          <GustVoteButton
            authorName={authorName}
            external={external}
            direction="down"
            initialState={{
              aura: post.aura,
              userVote: post.vote?.[0]?.value ?? 0,
            }}
            interactive={interactive}
            postId={post.id}
          />

          {/* Eddie (comments) */}
          <div className="flex flex-col items-center gap-1">
            <button
              aria-label="View comments"
              className="rail-3d-btn flex h-11 w-11 items-center justify-center rounded-full transition-transform hover:scale-105 active:scale-95"
              onClick={(event) => {
                event.stopPropagation();
                onOpenComments();
              }}
              type="button"
            >
              <MessageSquare
                className={cn(
                  "size-5",
                  post._count.comments > 0 && "fill-current"
                )}
              />
            </button>
            <span className="text-[11px] font-semibold text-white/90 tabular-nums drop-shadow">
              {formatNumber(post._count.comments)}
            </span>
          </div>

          {/* Share */}
          {/* The Share/Bookmark/More components default to a 28/30px trigger
              with a 16/18px glyph, and those defaults are `sm:`-prefixed, so a
              plain h-11 override loses the cascade from sm upward. The `!` is
              what keeps every button in this rail the same 44px/20px. */}
          <ShareButton
            author={{
              name: external?.author.displayName || authorName,
              handle: external?.author.handle || authorUsername,
              avatarUrl: external
                ? external.author.avatarUrl
                : post.user?.avatarUrl,
              network: external ? label : "ASM",
            }}
            externalPost={Boolean(external)}
            className="rail-3d-btn flex h-11! w-11! items-center justify-center rounded-full p-0 transition-transform hover:scale-105 active:scale-95"
            defaultTab="link"
            description={
              post.content || `Watch ${authorName}'s gust on asocialmedia`
            }
            dialogDescription="Share this gust with your network"
            dialogTitle="Share Gust"
            iconClassName="size-5!"
            postId={external ? undefined : post.id}
            shareUrl={`${typeof window === "undefined" ? "" : window.location.origin}/gusts?id=${encodeURIComponent(post.id)}`}
            thumbnail={post.explicitContent ? undefined : thumbUrl}
            title={`${authorName} (@${authorUsername})'s Gust on asocialmedia`}
          />

          {/* Bookmark */}
          {external ? (
            <ExternalBookmarkButton
              post={external}
              kind="gust"
              iconClassName="size-5!"
              className="rail-3d-btn flex h-11! w-11! items-center justify-center rounded-full p-0 transition-transform hover:scale-105 active:scale-95"
            />
          ) : (
            <BookmarkButton
              className={cn(
                "rail-3d-btn flex h-11! w-11! items-center justify-center rounded-full p-0 transition-transform hover:scale-105 active:scale-95",
                isBookmarked && "rail-3d-btn-gold"
              )}
              iconClassName="size-5!"
              initialState={{
                isBookmarkedByUser: isBookmarked,
              }}
              kind="gust"
              postId={post.id}
            />
          )}

          {external ? (
            <ExternalPostMenu
              post={external}
              iconClassName="size-5!"
              className="rail-3d-btn flex h-11! w-11! items-center justify-center rounded-full p-0 transition-transform hover:scale-105 active:scale-95"
            />
          ) : (
            <PostMoreButton
              className="rail-3d-btn flex h-11! w-11! items-center justify-center rounded-full p-0 transition-transform hover:scale-105 active:scale-95"
              extraItems={
                !post.moderated && videoMedia ? (
                  <DropdownMenuItem
                    className="pill-3d-hover rounded-md px-2 py-2"
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleTranscript();
                    }}
                  >
                    <span className="flex items-center gap-3">
                      <Speech className="size-4" />
                      {showTranscript ? "Hide transcript" : "View transcript"}
                    </span>
                  </DropdownMenuItem>
                ) : null
              }
              iconClassName="size-5!"
              post={post}
            />
          )}

          {/* Mute / unmute (aligned below the More button); no video to mute on
              a moderated gust */}
          {post.moderated ? null : (
            <button
              aria-label={isMuted ? "Unmute video" : "Mute video"}
              className="rail-3d-btn flex h-11 w-11 items-center justify-center rounded-full transition-transform hover:scale-105 active:scale-95"
              onClick={onToggleMute}
              type="button"
            >
              {isMuted ? (
                <VolumeX className="size-5" />
              ) : (
                <Volume2 className="size-5" />
              )}
            </button>
          )}
        </div>

        {/* Seek bar - hidden native thumb, click or drag anywhere to seek. Not
            shown for moderated gusts (no clip to seek). */}
        {post.moderated || commentsOpen ? null : (
          <div className="absolute inset-x-0 bottom-3 z-30 px-3 pb-[env(safe-area-inset-bottom)]">
            <div className="group relative h-1 w-full rounded-full bg-white/20 transition-all has-[:active]:h-2 has-[:focus-visible]:h-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-white motion-reduce:transition-none">
              <div
                className="h-full rounded-full bg-linear-to-r from-[#ff9500] to-[#e65500]"
                style={{ width: `${progress}%` }}
              />
              <input
                aria-label="Seek video progress"
                className="seek-slider absolute -top-5 right-0 bottom-0 left-0 h-11 w-full cursor-pointer touch-none opacity-0"
                max="100"
                min="0"
                onChange={handleProgressBarChange}
                type="range"
                value={progress}
              />
            </div>
          </div>
        )}

        {!external && !post.moderated && videoMedia ? (
          <VideoTranscriptDrawer
            duration={duration}
            currentTime={currentTime}
            isOpen={showTranscript}
            mediaId={videoMedia.id}
            onClose={() => setShowTranscript(false)}
            onSeek={(seconds) => {
              const video = videoRef.current;
              if (video) {
                video.currentTime = seconds;
                void video.play();
              }
            }}
            rawTranscript={videoMedia.transcript}
          />
        ) : null}
      </div>

      {isActive && !external && user?.id ? (
        <ViewTracker postId={post.id} viewerId={user.id} />
      ) : null}
    </div>
  );
};
