// oxlint-disable eslint/no-nested-ternary, unicorn/no-nested-ternary
"use client";

import { useMastodonPhotoRetry } from "@asm/ui/hooks/use-mastodon-photo-retry";
import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@asm/ui/shadui/dialog";
import { Drawer, DrawerContent, DrawerTitle } from "@asm/ui/shadui/drawer";
import { VisuallyHidden } from "@radix-ui/react-visually-hidden";
import { AlignLeft, ChevronLeft, Download, MessageSquare } from "lucide-react";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMediaQuery } from "usehooks-ts";

import { useSession } from "@/app/(main)/session-provider";
import { FeedErrorState } from "@/components/feeds/feed-error-state";
import Spinner3D from "@/components/layouts/feedback/spinner-3d";
import CommentsSkeleton from "@/components/layouts/skeletons/comments-skeleton";
import UserAvatar from "@/components/layouts/user/user-avatar";
import UserBadge from "@/components/layouts/user/user-badge";
import { AiGeneratedBadge } from "@/components/media/ai-generated-badge";
import { downloadAttachment } from "@/components/media/download-attachment";
import { MediaFilmstrip } from "@/components/media/media-filmstrip";
import { MediaPlaybackDock } from "@/components/media/media-playback-dock";
import {
  MobileMediaActions,
  MOBILE_MEDIA_ICON,
} from "@/components/media/mobile-media-actions";
import { VideoTranscriptDrawer } from "@/components/media/video-transcript-drawer";
import { VideoTranscriptSidebar } from "@/components/media/video-transcript-sidebar";
import AuraVoteButton from "@/components/posts/actions/aura-vote-button";
import BookmarkButton from "@/components/posts/actions/bookmark-button";
import PostMoreButton from "@/components/posts/actions/post-more-button";
import ExplicitContentGate from "@/components/posts/content/explicit-content-gate";
import ModeratedNotice from "@/components/posts/content/moderated-notice";
import PostLinkedContent from "@/components/posts/content/post-linked-content";
import { usePostViewCount } from "@/components/posts/effects/view-counter";
import {
  ExternalBookmarkButton,
  ExternalShareButton,
  ExternalVoteButton,
} from "@/components/protocols/external-post-controls";
import { ExternalSourceIcon } from "@/components/protocols/mastodon-icon";
import { PostMeta } from "@/components/tags/post-meta";
import { useMediaQuery as useViewport } from "@/hooks/use-media-query";
import { formatFileName } from "@/lib/format-file-name";
import { useToast } from "@/lib/gooey-toast";
import {
  getPostAttachments,
  isBookmarkedByUser,
} from "@/lib/posts/post-normalize";
import type { PresentedPost as PostData } from "@/lib/posts/presentation";
import { blueskyProfilePath } from "@/lib/protocols/paths";
import { getPostMediaPath, getPostPath } from "@/lib/seo/seo";
import { useExplicitRevealed } from "@/lib/stores/explicit-reveal-store";
import { useVideoCaptionsStore } from "@/lib/stores/video-captions-store";
import type { Media } from "@/lib/types";
import { profilePath } from "@/lib/users/profile-path";
import { cn, formatNumber, isEditableTarget } from "@/lib/utils";
import {
  getMediaImageUrl,
  getMediaProxyUrl,
  getMediaVariantUrl,
  getMediaVideoUrl,
} from "@/lib/utils/image-url";

import { AudioPreview } from "./audio-preview";
import type { VideoPlaybackState } from "./custom-video-player";
import { MediaSidebarFooter } from "./media-sidebar-footer";
import ShareButton from "./share-button";
import { isClickInVideoContent } from "./video-content";

// The player and decoder travel together, only for video. Keep server rendering
// so Next can preload them with the initial clip on a direct visit.
const CustomVideoPlayer = dynamic(() =>
  import("./custom-video-player").then((module) => module.CustomVideoPlayer)
);
const SVGViewer = dynamic(() =>
  import("./svg-viewer").then((module) => module.SVGViewer)
);
const RelatedPosts = dynamic(() => import("./related-posts"));
const Comments = dynamic(
  () => import("@/components/comments/thread/comments"),
  {
    loading: () => <CommentsSkeleton />,
  }
);
const ExternalDiscussion = dynamic(
  () =>
    import("@/components/protocols/external-discussion").then(
      (module) => module.ExternalDiscussion
    ),
  { loading: () => <CommentsSkeleton showComposer={false} /> }
);
const GustsCommentsDrawer = dynamic(
  () =>
    import("@/components/gusts/gusts-comments-drawer").then(
      (module) => module.GustsCommentsDrawer
    ),
  { loading: () => <CommentsSkeleton /> }
);

const getMediaUrl = (mediaId: string, download = false) =>
  mediaId.startsWith("https://") ||
  mediaId.startsWith("/api/protocols/mastodon/attachment?")
    ? mediaId
    : `/api/media/${mediaId}${download ? "?download=true" : ""}`;

function ViewerPhoto({
  item,
  index,
  hidden,
  onError,
  onLoad,
}: {
  item: Media;
  index: number;
  hidden: boolean;
  onError: () => void;
  onLoad: () => void;
}) {
  const retry = useMastodonPhotoRetry(item.id, onError);
  return (
    <Image
      key={retry.attempt}
      alt={item.altText || `Media item ${index + 1}`}
      className={cn(
        "object-contain transition-opacity duration-200",
        hidden ? "opacity-0" : "opacity-100"
      )}
      fill
      onError={retry.handleError}
      onLoad={() => {
        retry.handleLoad();
        onLoad();
      }}
      priority
      sizes="95vw"
      src={getMediaImageUrl(item, "orig-img-webp.webp")}
      unoptimized
    />
  );
}

// If async media (image/video/svg) hasn't fired its load event within this
// window, the viewer gives up waiting and shows the retry state instead of
// spinning forever.
const MEDIA_LOAD_TIMEOUT_MS = 12_000;

// Only IMAGE / SVG / VIDEO gate rendering on an async onLoad/onLoadedData event.
// AUDIO renders immediately with no load callback, so it must never be left
// in a loading state or the skeleton would stay forever.
function hasAsyncLoad(media: Media | undefined): boolean {
  return (
    !!media &&
    (media.type === "IMAGE" ||
      media.type === "VIDEO" ||
      media.mimeType === "image/svg+xml")
  );
}

interface MediaViewerProps {
  initialIndex?: number;
  isOpen: boolean;
  media: Media[];
  onClose: () => void;
  onNavigate?: (index: number) => void;
  post?: PostData;
  // When true, render the media screen as a standalone page (full-viewport, no
  // Radix dialog/overlay/portal). Used by the /posts/[id]/media/... route so the
  // viewer reads as its own page instead of an overlay on the post page.
  standalone?: boolean;
}

function getShareThumbnail(
  post: PostData | null | undefined,
  currentMedia: Media | undefined
): string | undefined {
  if (currentMedia) {
    if (currentMedia.mimeType === "image/gif") {
      return getMediaProxyUrl(currentMedia);
    }
    return getMediaVariantUrl(currentMedia.id, "lg-webp.webp");
  }
  if (post && getPostAttachments(post)[0]) {
    return getMediaProxyUrl(getPostAttachments(post)[0]);
  }
  if (post) {
    return `/posts/${post.id}/opengraph-image`;
  }
  return undefined;
}

const MediaViewer = ({
  media,
  initialIndex = 0,
  isOpen,
  onClose,
  onNavigate,
  post,
  standalone = false,
}: MediaViewerProps) => {
  const { toast } = useToast();
  const { user: sessionUser } = useSession();
  const views = usePostViewCount(
    post?.external ? null : (post?.id ?? null),
    post?.viewCount ?? 0
  );
  const router = useRouter();
  // defaultValue: false + initializeWithValue: false keep the server render
  // and the first client render identical (the media query is only evaluated
  // after mount), so the hideControls DOM branches never cause a hydration
  // mismatch.
  const isMobileView = useMediaQuery("(max-width: 1023px)", {
    defaultValue: false,
    initializeWithValue: false,
  });
  const desktopSidebar = useViewport("(min-width: 64rem)");
  const [showMobileEddies, setShowMobileEddies] = useState(false);
  const [uiVisible, setUiVisible] = useState(true);
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  if (currentIndex >= media.length && currentIndex > 0) {
    setCurrentIndex(Math.max(0, media.length - 1));
  }
  const [isDownloading, setIsDownloading] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  const currentMedia = media[currentIndex];
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const description =
    currentMedia?.altText?.trim() || currentMedia?.generatedAltText?.trim();
  const repost = description?.startsWith("originally from @");
  let moreContentHref = "/";
  if (post?.external) {
    moreContentHref = post.external.author.id
      ? blueskyProfilePath(post.external.author.id)
      : "/network/bluesky";
  }

  // The bottom panel drives the video directly (the built-in player controls
  // are hidden on every size; the panel's control rows take over on both
  // mobile and desktop): the video element plus a mirror of its state.
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoState, setVideoState] = useState<VideoPlaybackState>({
    currentTime: 0,
    duration: 0,
    isMuted: false,
    isPlaying: false,
    playbackRate: 1,
    volume: 1,
  });
  const handleExternalVideoState = useCallback(
    (state: VideoPlaybackState) => setVideoState(state),
    []
  );
  const handleVideoPlayPause = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (video.paused) {
      void video.play();
    } else {
      video.pause();
    }
  }, []);
  const handleVideoToggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (video.volume === 0) {
      video.volume = 1;
      video.muted = false;
    } else {
      video.muted = !video.muted;
    }
  }, []);
  // Speed cycles 1x -> 1.25x -> 1.5x -> 2x -> back to 1x.
  const handleVideoCycleSpeed = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    const speeds = [1, 1.25, 1.5, 2];
    const nextIndex = (speeds.indexOf(video.playbackRate) + 1) % speeds.length;
    video.playbackRate = speeds[nextIndex] ?? 1;
  }, []);
  // Seek slider: scrub the element directly and mirror the time in
  // state so the slider tracks instantly (timeupdate keeps it in sync anyway).
  const handleVideoSeek = useCallback((value: number[]) => {
    const [newTime] = value;
    if (newTime === undefined) {
      return;
    }
    const video = videoRef.current;
    if (video) {
      video.currentTime = newTime;
    }
    setVideoState((prev) => ({ ...prev, currentTime: newTime }));
  }, []);
  const captionsEnabled = useVideoCaptionsStore((state) => state.showCaptions);
  const toggleGlobalCaptions = useVideoCaptionsStore(
    (state) => state.toggleCaptions
  );

  const handleVideoToggleCaptions = useCallback(() => {
    toggleGlobalCaptions();
  }, [toggleGlobalCaptions]);

  const [showTranscript, setShowTranscript] = useState(false);

  const handleVideoToggleTranscript = useCallback(() => {
    setShowTranscript((prev) => !prev);
  }, []);

  const handleTranscriptSeek = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (video) {
      video.currentTime = seconds;
      void video.play();
    }
  }, []);

  const handleVideoFullscreen = useCallback(async () => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    // Fullscreening the video element lets the browser rotate the phone to
    // landscape for playback.
    await video.requestFullscreen();
  }, []);

  // Tapping the blank area (letterbox/background) toggles the UI (bottom
  // panel on mobile, bottom chrome on desktop, plus the top bar) instead of
  // pausing the video. Clicks on the visible picture keep their play/pause
  // behavior (the video element's own handler runs first), and buttons always
  // work. The letterbox check is needed because the video element fills the
  // whole media area: its box covers the blank bars too, so only the
  // picture's rect distinguishes "video" from "blank".
  const handleMediaAreaClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if ((event.target as HTMLElement).closest("button")) {
        return;
      }
      const video = videoRef.current;
      if (video && isClickInVideoContent(event.clientX, event.clientY, video)) {
        return;
      }
      setUiVisible((visible) => !visible);
    },
    []
  );

  // An external post refresh rebuilds the attachments array. The browser
  // fires no new load event for an unchanged src, so track the resource itself.
  const sourceId =
    isOpen && !post?.moderated && hasAsyncLoad(currentMedia)
      ? currentMedia?.id
      : undefined;
  const [previousSource, setPreviousSource] = useState(sourceId);
  const [isLoading, setIsLoading] = useState(Boolean(sourceId));
  const [mediaError, setMediaError] = useState(false);
  const explicitRevealed = useExplicitRevealed(post?.id);
  const revealed =
    !post?.moderated && (!post?.explicitContent || explicitRevealed);
  const gallery = media.length > 1 && revealed;
  const playable = currentMedia?.type === "VIDEO" && revealed;
  if (previousSource !== sourceId) {
    setPreviousSource(sourceId);
    setShowTranscript(false);
    setIsLoading(Boolean(sourceId));
    setMediaError(false);
  }

  // Bumped on every video timeupdate so the load deadline below resets while
  // bytes keep flowing; a stalled clip stops bumping it and times out. Updates
  // are ignored once loading has finished so the timeout effect is not
  // needlessly recreated for the lifetime of the clip.
  const isLoadingRef = useRef(isLoading);
  useEffect(() => {
    isLoadingRef.current = isLoading;
  }, [isLoading]);
  const [mediaProgressTick, setMediaProgressTick] = useState(0);
  const handleMediaProgress = useCallback(() => {
    if (!isLoadingRef.current) {
      return;
    }
    setMediaProgressTick((tick) => tick + 1);
  }, []);

  // Fail-safe: if an async media item never fires its load event (e.g. the
  // storage range request stalls), surface the error state instead of leaving
  // the viewer stuck on a spinner forever. The timer resets on each progress
  // tick so a slow-but-active download is not treated as a failure.
  useEffect(() => {
    if (!isOpen || !isLoading || post?.moderated) {
      return;
    }
    const timeout = setTimeout(() => {
      setIsLoading(false);
      setMediaError(true);
    }, MEDIA_LOAD_TIMEOUT_MS);
    return () => clearTimeout(timeout);
  }, [
    isOpen,
    isLoading,
    // oxlint-disable react/exhaustive-effect-dependencies -- these inputs
    // intentionally restart the load deadline; they are timer-reset triggers,
    // not values read inside the effect body.
    sourceId,
    loadAttempt,
    mediaProgressTick,
    // oxlint-enable react/exhaustive-effect-dependencies
    post?.moderated,
  ]);

  const handlePrevious = useCallback(() => {
    if (media.length < 2) {
      return;
    }
    const next = currentIndex > 0 ? currentIndex - 1 : media.length - 1;
    onNavigate?.(next);
    setCurrentIndex(next);
  }, [currentIndex, media, onNavigate]);

  const handleNext = useCallback(() => {
    if (media.length < 2) {
      return;
    }
    const next = currentIndex < media.length - 1 ? currentIndex + 1 : 0;
    onNavigate?.(next);
    setCurrentIndex(next);
  }, [currentIndex, media, onNavigate]);

  const handleSelectThumb = useCallback(
    (index: number) => {
      if (index === currentIndex) {
        return;
      }
      onNavigate?.(index);
      setCurrentIndex(index);
    },
    [currentIndex, onNavigate]
  );

  const handleMediaLoaded = useCallback(() => {
    setIsLoading(false);
    setMediaError(false);
  }, []);

  const handleMediaError = useCallback(() => {
    setIsLoading(false);
    setMediaError(true);
  }, []);

  // Videos frequently fire a transient `error` (e.g. a range request hiccup)
  // and then recover and play. Immediately showing the fatal retry overlay
  // over a playing video is worse than waiting, so for video an `error` is
  // deliberately ignored here: if the clip genuinely never loads, the
  // load-timeout flips to the retry state; if it recovers, onLoadedData or
  // onPlaying clears the loading state instead.
  // (Intentionally empty.)
  const handleVideoError = useCallback(() => {
    /* empty */
  }, []);

  const handleRetry = useCallback(() => {
    setLoadAttempt((attempt) => attempt + 1);
    setIsLoading(true);
    setMediaError(false);
  }, []);

  const handleDownload = async () => {
    if (!currentMedia || isDownloading) {
      return;
    }
    setIsDownloading(true);
    try {
      if (await downloadAttachment(currentMedia.id, post?.external)) {
        toast({
          title: "Download started",
          description: "Check your browser’s downloads for progress.",
        });
      }
    } catch (error) {
      toast({
        title: "Download failed",
        description:
          error instanceof Error ? error.message : "Try again later.",
        variant: "destructive",
      });
    }
    setIsDownloading(false);
  };

  // eslint-disable-next-line react/no-unstable-nested-components -- DownloadButton uses parent component state and functions, making it reasonable to keep nested
  const DownloadButton = () => (
    <Button
      className="flex items-center gap-2"
      disabled={isDownloading}
      onClick={handleDownload}
      variant="secondary"
    >
      {isDownloading ? (
        <>
          <span className="bg-primary/10 h-4 w-4 animate-pulse rounded-md" />
          Fetching file...
        </>
      ) : (
        <>
          <Download className="h-4 w-4" />
          Download {currentMedia ? formatFileName(currentMedia.key) : ""}
        </>
      )}
    </Button>
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) {
        return;
      }
      if (
        playable &&
        !post?.external &&
        !showMobileEddies &&
        e.key.toLowerCase() === "t" &&
        !isEditableTarget(e.target)
      ) {
        e.preventDefault();
        handleVideoToggleTranscript();
        return;
      }
      if (showTranscript && e.key === "Escape") {
        e.preventDefault();
        setShowTranscript(false);
        return;
      }
      if (
        isEditableTarget(e.target) ||
        showTranscript ||
        showMobileEddies ||
        (e.target instanceof window.Element &&
          e.target.closest(
            '[role="slider"], [role="menu"], [data-media-description]'
          ))
      ) {
        return;
      }

      if (gallery && e.key === "ArrowLeft") {
        e.preventDefault();
        handlePrevious();
      }
      if (gallery && e.key === "ArrowRight") {
        e.preventDefault();
        handleNext();
      }
      // In dialog mode Escape is handled by Radix Dialog (onOpenChange -> onClose),
      // so we only handle it ourselves in standalone (page) mode.
      if (standalone && e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    isOpen,
    handlePrevious,
    handleNext,
    standalone,
    onClose,
    gallery,
    playable,
    post?.external,
    handleVideoToggleTranscript,
    showTranscript,
    showMobileEddies,
  ]);

  const renderImageMedia = (item: Media) => {
    if (item.mimeType === "image/svg+xml") {
      return (
        <div className="relative flex h-full w-full items-center justify-center">
          <SVGViewer
            key={`${item.id}-${loadAttempt}`}
            className={cn(
              "flex h-full w-full items-center justify-center",
              isLoading && "opacity-0"
            )}
            onDownload={handleDownload}
            onLoad={handleMediaLoaded}
            url={getMediaUrl(item.id)}
          />
        </div>
      );
    }

    return (
      <div className="relative flex h-full max-h-full w-full items-center justify-center">
        <ViewerPhoto
          key={`${item.id}-${loadAttempt}`}
          item={item}
          index={currentIndex}
          hidden={isLoading || mediaError}
          onError={handleMediaError}
          onLoad={handleMediaLoaded}
        />
      </div>
    );
  };

  const renderVideoMedia = (item: Media) => (
    <div className="relative flex h-full max-h-full w-full items-center justify-center focus-within:outline-none">
      <CustomVideoPlayer
        autoPlay
        captions={
          post?.external || item.id.startsWith("https://")
            ? []
            : [
                {
                  label: "Captions",
                  src: `/api/media/${item.id}?captions=1`,
                  srclang: "en",
                },
              ]
        }
        className={cn(
          // The box fills the media area; object-contain letterboxes the
          // video inside, centered for any orientation and screen size.
          "h-full max-h-full w-full outline-hidden focus:outline-hidden focus-visible:outline-none",
          "shadow-lg",
          // Fade in on load via opacity instead of display:none: a display:none
          // <video> with preload=metadata may never fire onLoadedData, which
          // would leave the media viewer stuck on its skeleton forever.
          isLoading && "opacity-0"
        )}
        hlsSrc={
          item.hasHls
            ? getMediaVariantUrl(item.id, "hls/master.m3u8")
            : undefined
        }
        // The built-in on-video overlay is suppressed on every size; the
        // bottom panel's control rows drive playback instead (on desktop the
        // seek slider + chips live in the bottom chrome). Desktop keeps the
        // keyboard shortcuts and double-click skip zones.
        hideControls
        desktopGestures={!isMobileView}
        key={`${item.id}-${loadAttempt}`}
        mediaId={item.id.startsWith("https://") ? undefined : item.id}
        onError={handleVideoError}
        onExternalState={handleExternalVideoState}
        onLoadedData={handleMediaLoaded}
        onPlaying={handleMediaLoaded}
        onProgress={handleMediaProgress}
        poster={getMediaProxyUrl(item)}
        rawTranscript={item.transcript}
        src={getMediaVideoUrl(item.id)}
        videoRef={videoRef}
      />
    </div>
  );

  const renderMedia = () => {
    if (!currentMedia) {
      return <p className="text-destructive">No media available</p>;
    }

    switch (currentMedia.type) {
      case "IMAGE": {
        return renderImageMedia(currentMedia);
      }
      case "VIDEO": {
        return renderVideoMedia(currentMedia);
      }
      case "AUDIO": {
        return (
          <div className="flex w-full max-w-xl flex-col items-center gap-6 p-4">
            <AudioPreview
              className="w-full shadow-2xl"
              fill
              media={currentMedia}
            />
            <DownloadButton />
          </div>
        );
      }
      default: {
        return <p className="text-destructive">Unsupported media type</p>;
      }
    }
  };

  const renderActionBar = () => {
    if (!post) {
      return null;
    }
    return (
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <div className="flex items-center gap-2">
          <button
            aria-label="View eddies"
            className="flex h-10 min-w-11 items-center gap-1.5 rounded-full px-1.5 text-white hover:bg-white/10 active:translate-y-px"
            onClick={() => router.push(getPostPath(post))}
            type="button"
          >
            <MessageSquare className="size-4.5" />
            <span className="text-sm font-semibold tabular-nums">
              {post._count.comments}
            </span>
          </button>
          {post.external ? (
            <ExternalVoteButton post={post.external} />
          ) : (
            <AuraVoteButton
              authorName={post.user?.displayName || post.user?.username}
              initialState={{
                aura: post.aura ?? 0,
                userVote: post.vote?.[0]?.value ?? 0,
              }}
              postId={post.id}
            />
          )}
        </div>
        <div className="flex items-center gap-2">
          {post.external ? (
            <ExternalShareButton post={post.external} className="h-9! w-9!" />
          ) : (
            <ShareButton
              className="h-9! w-9!"
              description={post.content}
              dialogDescription="Share this media with your network"
              dialogTitle="Share Media"
              postId={post.id}
              shareUrl={`${typeof window === "undefined" ? "" : window.location.origin}${getPostMediaPath(post, currentIndex)}`}
              thumbnail={getShareThumbnail(post, currentMedia)}
              title={`${post.user?.displayName || post.user?.username || "Post"} (@${post.user?.username || "unknown"}) on asocialmedia`}
            />
          )}
          {post.external ? (
            <ExternalBookmarkButton
              post={post.external}
              className="h-9! w-9!"
            />
          ) : (
            <BookmarkButton
              className="h-9! w-9!"
              initialState={{
                isBookmarkedByUser: isBookmarkedByUser(post, sessionUser?.id),
              }}
              postId={post.id}
            />
          )}
        </div>
        {post.external ? null : (
          <span className="text-muted-foreground pr-2 text-sm lg:hidden">
            {formatNumber(views)} views
          </span>
        )}
      </div>
    );
  };

  // The more-button is shown to the author and to admins so moderation is
  // reachable from the full-screen viewer too.

  const body = (
    <div className="flex h-full w-full overflow-hidden">
      <div className="relative flex h-full min-w-0 flex-1 flex-col bg-black">
        {/* oxlint-disable jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- a blank-area tap toggles the UI; every real control inside is an actual button */}
        <div
          className={cn(
            // Media centers on the full screen; the mobile panel and the
            // desktop chrome float over it with their scrim, exactly like the
            // mobile layout.
            "relative flex h-full min-h-0 flex-1 items-center justify-center overflow-hidden",
            gallery && "touch-pan-y touch-pinch-zoom"
          )}
          onClick={handleMediaAreaClick}
          data-media-gallery={gallery || undefined}
          onTouchStart={(event) => {
            const touch = event.touches.item(0);
            touchStart.current =
              gallery &&
              touch &&
              event.touches.length === 1 &&
              !(event.target as Element).closest(
                "button, a, input, [role=slider]"
              )
                ? { x: touch.clientX, y: touch.clientY }
                : null;
          }}
          onTouchCancel={() => {
            touchStart.current = null;
          }}
          onTouchEnd={(event) => {
            const start = touchStart.current;
            touchStart.current = null;
            const touch = event.changedTouches.item(0);
            if (!gallery || !start || !touch) {
              return;
            }
            const dx = touch.clientX - start.x;
            if (
              Math.abs(dx) >
              Math.max(44, Math.abs(touch.clientY - start.y) * 1.25)
            ) {
              if (event.cancelable) {
                event.preventDefault();
              }
              handleSelectThumb(
                Math.max(
                  0,
                  Math.min(media.length - 1, currentIndex + (dx < 0 ? 1 : -1))
                )
              );
            }
          }}
        >
          {/* Dialog galleries keep the overlay badge; the standalone page
              shows it in the attribution row below the media instead. */}
          {!standalone && currentMedia ? (
            <AiGeneratedBadge
              className="absolute bottom-4 left-4 z-50"
              media={currentMedia}
            />
          ) : null}
          {(() => {
            if (post?.moderated) {
              return (
                <div className="flex h-full w-full items-center justify-center bg-black/60">
                  <ModeratedNotice className="mx-4 max-w-sm" kind="post" />
                </div>
              );
            }
            if (post?.explicitContent) {
              return (
                <ExplicitContentGate
                  className="h-full w-full"
                  revealKey={post?.id}
                >
                  {renderMedia()}
                </ExplicitContentGate>
              );
            }
            return renderMedia();
          })()}

          {/* Loading spinner over the content area. The media element stays
              mounted (hidden behind this) so its load event can still fire.
              Not shown for moderated posts (the notice is the content) or
              while the explicit-content gate is unrevealed (the Continue
              prompt is the content). pointer-events-none so it can never
              intercept the gate's Continue button. */}
          {isLoading &&
          !post?.moderated &&
          !(post?.explicitContent && !explicitRevealed) ? (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
              <Spinner3D />
            </div>
          ) : null}

          {/* Fail-safe: the media errored or timed out, so offer a retry
              instead of leaving the user staring at a spinner. */}
          {mediaError &&
          !post?.moderated &&
          !(post?.explicitContent && !explicitRevealed) ? (
            <div className="absolute inset-0 z-20 flex flex-col items-center gap-4 overflow-y-auto bg-black/60 px-6 text-center">
              <div className="panel-3d my-auto w-full max-w-xs shrink-0 rounded-3xl p-2">
                <FeedErrorState
                  compact
                  title="Media didn’t load"
                  message="Check your connection and try again."
                  onRetry={handleRetry}
                />
              </div>
            </div>
          ) : null}

          <button
            aria-label="Close viewer"
            className={cn(
              "rail-3d-btn absolute top-3 left-3 z-50 grid size-10 place-items-center active:scale-95",
              !uiVisible && "pointer-events-none invisible opacity-0"
            )}
            onClick={onClose}
            type="button"
          >
            <ChevronLeft className="size-5" />
          </button>

          <div
            className={cn(
              "absolute top-3 right-3 z-50 flex items-center gap-3 transition-[opacity,visibility] duration-300",
              !uiVisible && "pointer-events-none invisible opacity-0"
            )}
          >
            {sessionUser &&
            currentMedia &&
            !post?.moderated &&
            !(post?.explicitContent && !explicitRevealed) &&
            currentMedia.type !== "AUDIO" ? (
              <button
                type="button"
                aria-label="Download media"
                title="Download media"
                disabled={isDownloading}
                onClick={handleDownload}
                className="rail-3d-btn grid size-10 place-items-center active:scale-95 disabled:opacity-50"
              >
                <Download className="size-5" />
              </button>
            ) : null}
            {post ? (
              <PostMoreButton
                className="shrink-0 lg:hidden"
                post={post}
                iconClassName="size-5!"
                variant="media-page"
              />
            ) : null}
          </div>
        </div>
        {/* oxlint-enable jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}

        <div
          data-media-controls
          className={cn(
            "pointer-events-none absolute inset-x-0 bottom-0 z-30 max-h-[85dvh] overflow-y-auto overscroll-contain bg-linear-to-t from-black via-black/80 to-transparent px-3 pt-12 pb-[max(0.75rem,env(safe-area-inset-bottom))] transition-[opacity,visibility] duration-200 motion-reduce:transition-none",
            !uiVisible && "invisible opacity-0"
          )}
        >
          {gallery ? (
            <MediaFilmstrip
              media={media}
              currentIndex={currentIndex}
              onSelect={handleSelectThumb}
            />
          ) : null}
          <div className="lg:hidden">
            {post ? (
              <div className="pointer-events-auto flex items-center gap-3">
                <Link
                  aria-label="View profile"
                  className="shrink-0 rounded-full outline-hidden focus-visible:ring-2 focus-visible:ring-white/80"
                  href={
                    (post.external
                      ? blueskyProfilePath(post.external.author.id)
                      : undefined) ??
                    (post.user?.username
                      ? profilePath(post.user.username)
                      : "#")
                  }
                >
                  <UserAvatar
                    avatarUrl={post.user?.avatarUrl}
                    className="size-10 rounded-full!"
                  />
                </Link>
                <div className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <Link
                      className="block truncate text-[15px] font-semibold text-white hover:underline"
                      href={
                        (post.external
                          ? blueskyProfilePath(post.external.author.id)
                          : undefined) ??
                        (post.user?.username
                          ? profilePath(post.user.username)
                          : "#")
                      }
                    >
                      {post.user?.displayName ||
                        post.user?.username ||
                        "Anonymous"}
                    </Link>
                    {post.external ? (
                      <ExternalSourceIcon source={post.external?.source} />
                    ) : (
                      <UserBadge
                        badge={post.user?.badge}
                        badges={post.user?.badges}
                        communityRoles={post.user?.communityMemberships}
                      />
                    )}
                  </span>
                  <Link
                    className="block truncate text-[13px] text-white/70 hover:underline"
                    href={
                      (post.external
                        ? blueskyProfilePath(post.external.author.id)
                        : undefined) ??
                      (post.user?.username
                        ? profilePath(post.user.username)
                        : "#")
                    }
                  >
                    @{post.user?.username || "unknown"}
                  </Link>
                </div>
              </div>
            ) : null}

            {post?.content ? (
              <div className="pointer-events-auto mt-2.5 max-h-[min(14dvh,6.5rem)] overflow-y-auto overscroll-contain">
                <PostLinkedContent
                  source={post.external?.source}
                  sourceSegments={post.external?.segments}
                  className="text-[15px] text-white/90"
                  content={post.content}
                />
              </div>
            ) : null}
          </div>
          {standalone &&
          revealed &&
          currentMedia &&
          (currentMedia.aiGenerated || description) ? (
            <div className="pointer-events-auto mt-2 flex items-center gap-2">
              <AiGeneratedBadge media={currentMedia} />
              {description ? (
                <Dialog>
                  <DialogTrigger asChild>
                    <button
                      type="button"
                      className="rail-3d-btn flex h-8 items-center gap-1.5 px-3 text-xs font-semibold"
                      aria-label={
                        repost ? "View repost credit" : "View media description"
                      }
                    >
                      <AlignLeft className="size-3.5" />
                      {repost ? "REPOST" : "ALT"}
                    </button>
                  </DialogTrigger>
                  <DialogContent data-media-description>
                    <DialogTitle>
                      {repost ? "Repost credit" : "Media description"}
                    </DialogTitle>
                    <DialogDescription className="max-h-[55dvh] overflow-y-auto break-words whitespace-pre-wrap">
                      {description}
                    </DialogDescription>
                  </DialogContent>
                </Dialog>
              ) : null}
            </div>
          ) : null}
          <div className="lg:hidden">
            {post ? (
              <MobileMediaActions
                comments={post._count?.comments ?? 0}
                onOpenEddies={() => setShowMobileEddies(true)}
                vote={
                  post.external ? (
                    <ExternalVoteButton post={post.external} />
                  ) : (
                    <AuraVoteButton
                      authorName={post.user?.displayName || post.user?.username}
                      initialState={{
                        aura: post.aura ?? 0,
                        userVote: post.vote?.[0]?.value ?? 0,
                      }}
                      postId={post.id}
                    />
                  )
                }
                share={
                  post.external ? (
                    <ExternalShareButton
                      post={post.external}
                      className={MOBILE_MEDIA_ICON}
                    />
                  ) : (
                    <ShareButton
                      className={MOBILE_MEDIA_ICON}
                      description={post.content}
                      dialogDescription="Share this media with your network"
                      dialogTitle="Share Media"
                      postId={post.id}
                      shareUrl={`${typeof window === "undefined" ? "" : window.location.origin}${getPostMediaPath(post, currentIndex)}`}
                      thumbnail={getShareThumbnail(post, currentMedia)}
                      title={`${post.user?.displayName || post.user?.username || "Post"} (@${post.user?.username || "unknown"}) on asocialmedia`}
                    />
                  )
                }
                bookmark={
                  post.external ? (
                    <ExternalBookmarkButton
                      post={post.external}
                      className={MOBILE_MEDIA_ICON}
                    />
                  ) : (
                    <BookmarkButton
                      className={MOBILE_MEDIA_ICON}
                      initialState={{
                        isBookmarkedByUser: isBookmarkedByUser(
                          post,
                          sessionUser?.id
                        ),
                      }}
                      postId={post.id}
                    />
                  )
                }
              />
            ) : null}
          </div>
          {post ? (
            <div className="pointer-events-auto hidden lg:block">
              {renderActionBar()}
            </div>
          ) : null}
          {playable ? (
            <MediaPlaybackDock
              captions={captionsEnabled}
              external={Boolean(post?.external)}
              onCaptions={handleVideoToggleCaptions}
              onFullscreen={handleVideoFullscreen}
              onMute={handleVideoToggleMute}
              onPlay={handleVideoPlayPause}
              onSeek={handleVideoSeek}
              onSpeed={handleVideoCycleSpeed}
              onTranscript={handleVideoToggleTranscript}
              state={videoState}
              transcript={showTranscript}
            />
          ) : null}
        </div>

        {/* Video Transcript Drawer (Mobile & Modal) */}
        {playable && !post?.external ? (
          <VideoTranscriptDrawer
            duration={videoState.duration}
            currentTime={videoState.currentTime}
            isOpen={showTranscript}
            mediaId={currentMedia.id}
            onClose={() => setShowTranscript(false)}
            onSeek={handleTranscriptSeek}
            rawTranscript={currentMedia.transcript}
          />
        ) : null}
      </div>

      {post ? (
        <Drawer
          open={showMobileEddies && isMobileView}
          onOpenChange={setShowMobileEddies}
          shouldScaleBackground={false}
        >
          <DrawerContent
            aria-describedby={undefined}
            className="h-[75dvh] max-h-[calc(100dvh-env(safe-area-inset-top))] pb-[env(safe-area-inset-bottom)]"
          >
            <DrawerTitle className="sr-only">Eddies</DrawerTitle>
            <GustsCommentsDrawer
              post={post}
              onClose={() => setShowMobileEddies(false)}
            />
          </DrawerContent>
        </Drawer>
      ) : null}

      {post && desktopSidebar ? (
        <aside className="hidden h-full w-[420px] flex-col border-l border-white/10 bg-[hsl(var(--background))] lg:flex">
          <div className="hide-native-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
            <section className="sidebar-subcard rounded-2xl p-3">
              <div className="flex items-center gap-3">
                <Link
                  aria-label="View profile"
                  className="focus-visible:ring-ring shrink-0 rounded-xl outline-hidden focus-visible:ring-2 focus-visible:ring-offset-2"
                  href={
                    (post.external
                      ? blueskyProfilePath(post.external.author.id)
                      : undefined) ??
                    (post.user?.username
                      ? profilePath(post.user.username)
                      : "#")
                  }
                >
                  <UserAvatar
                    avatarUrl={post.user?.avatarUrl}
                    className="h-10 w-10"
                  />
                </Link>
                <div className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <Link
                      className="text-foreground block truncate font-semibold hover:underline"
                      href={
                        (post.external
                          ? blueskyProfilePath(post.external.author.id)
                          : undefined) ??
                        (post.user?.username
                          ? profilePath(post.user.username)
                          : "#")
                      }
                    >
                      {post.user?.displayName ||
                        post.user?.username ||
                        "Anonymous"}
                    </Link>
                    {post.external ? (
                      <ExternalSourceIcon source={post.external?.source} />
                    ) : (
                      <UserBadge
                        badge={post.user?.badge}
                        badges={post.user?.badges}
                        communityRoles={post.user?.communityMemberships}
                      />
                    )}
                  </span>
                  <Link
                    className="text-muted-foreground block truncate hover:underline"
                    href={
                      (post.external
                        ? blueskyProfilePath(post.external.author.id)
                        : undefined) ??
                      (post.user?.username
                        ? profilePath(post.user.username)
                        : "#")
                    }
                  >
                    @{post.user?.username || "unknown"}
                  </Link>
                </div>
                <PostMoreButton
                  className="shrink-0"
                  post={post}
                  iconClassName="size-5!"
                  variant="media-page"
                />
              </div>

              <div className="mt-2.5">
                <PostLinkedContent
                  source={post.external?.source}
                  sourceSegments={post.external?.segments}
                  content={post.content}
                />
                {post.tags?.length || post.mentions?.length ? (
                  <div className="mt-3">
                    <PostMeta
                      content={post.content}
                      mentions={post.mentions.map(
                        (m) => (m as unknown as { user: PostData["user"] }).user
                      )}
                      tags={post.tags}
                    />
                  </div>
                ) : null}
              </div>
              <MediaSidebarFooter
                post={post}
                media={media}
                currentIndex={currentIndex}
                onSelect={handleSelectThumb}
                viewerId={sessionUser?.id}
                shareThumbnail={getShareThumbnail(post, currentMedia)}
              />
            </section>

            {/* Desktop Video Transcript Card */}
            {playable && !post.external ? (
              <VideoTranscriptSidebar
                duration={videoState.duration}
                currentTime={videoState.currentTime}
                mediaId={currentMedia.id}
                onSeek={handleTranscriptSeek}
                rawTranscript={currentMedia.transcript}
              />
            ) : null}

            {/* The eddie thread on its own subcard. */}
            <section className="sidebar-subcard rounded-2xl p-3">
              {post.external ? (
                <ExternalDiscussion post={post.external} />
              ) : (
                <Comments post={post} />
              )}
            </section>

            {/* Related content on the same surface as every other sidebar
                list (post-author sidebar, trending, ...). */}
            <section className="sidebar-subcard rounded-2xl p-2">
              <div className="flex items-center justify-between px-2 py-1.5">
                <span className="text-sm font-semibold">View more content</span>
                <Link
                  aria-label="View all posts on the global feed"
                  className="text-primary shrink-0 text-sm font-medium hover:underline"
                  href={moreContentHref}
                >
                  View all posts
                </Link>
              </div>
              <RelatedPosts
                authorActor={
                  post.external?.author.id || post.external?.author.handle
                }
                excludePostId={post.id}
                external={Boolean(post.external)}
              />
            </section>
          </div>
        </aside>
      ) : null}
    </div>
  );

  return standalone ? (
    <div
      className="flex h-full w-full overflow-hidden overscroll-none bg-black"
      style={{ viewTransitionName: "media-viewer" }}
    >
      {body}
    </div>
  ) : (
    <Dialog onOpenChange={onClose} open={isOpen}>
      {/* The named view transition makes the post <-> media route swap a smooth
          crossfade into/out of the fullscreen viewer instead of an instant pop. */}
      <DialogContent
        onEscapeKeyDown={(event) => {
          if (showTranscript) {
            event.preventDefault();
            setShowTranscript(false);
          }
        }}
        className="h-dvh max-h-dvh w-screen max-w-none rounded-none! border-none bg-black p-0 [&>button:last-child]:hidden"
        style={{ viewTransitionName: "media-viewer" }}
      >
        <DialogTitle asChild>
          <VisuallyHidden>
            Media Viewer - {currentIndex + 1} of {media.length}
          </VisuallyHidden>
        </DialogTitle>

        {body}
      </DialogContent>
    </Dialog>
  );
};

export default MediaViewer;
