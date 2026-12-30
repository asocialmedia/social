"use client";

import { externalProfilePath } from "@asm/protocols/discovery";
import { useRouter } from "next/navigation";
import { useCallback, useRef } from "react";

import MediaViewer from "@/components/home/feedview/media-viewer";
import { useFeedSwipeNavigation } from "@/hooks/feed/use-feed-swipe-navigation";
import { getPostMediaPath, getPostPath } from "@/lib/posts/post-url";
import type { PresentedPost } from "@/lib/posts/presentation";
import { profilePath } from "@/lib/users/profile-path";

// Renders the media viewer as the media page itself (not an overlay on the post
// page). Navigating here jumps straight to a fullscreen media screen; closing
// returns to the post. Prev/next update the URL index in place.
interface MediaPageProps {
  initialMediaIndex: number;
  post: PresentedPost;
}

export default function MediaPage({ initialMediaIndex, post }: MediaPageProps) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);

  const handleClose = useCallback(() => {
    // The media page is reached either by pushing from the post page or by a
    // direct URL. Go back when there's a prior entry (post page), otherwise
    // replace with the post page so closing never strands the viewer.
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      router.replace(getPostPath(post));
    }
  }, [post, router]);

  const handleNavigate = useCallback(
    (index: number) => {
      // Update the URL for shareability without triggering a Next.js
      // server navigation — the viewer already manages currentIndex
      // locally, so a router.replace would remount the page and look
      // like a full refresh.
      window.history.replaceState(null, "", getPostMediaPath(post, index));
    },
    [post]
  );

  const authorUsername = post.user?.username;
  const externalActor = post.external?.author.id;
  // Galleries own horizontal swipes. Single attachments retain the profile shortcut.
  const handleSwipeNavigate = useCallback(
    (direction: -1 | 1) => {
      if (direction !== 1 || post.attachments.length > 1) {
        return;
      }
      if (externalActor) {
        router.push(externalProfilePath(externalActor));
      } else if (authorUsername) {
        router.push(profilePath(authorUsername));
      }
    },
    [authorUsername, externalActor, post.attachments.length, router]
  );
  useFeedSwipeNavigation(containerRef, handleSwipeNavigate, {
    ignoreSelector:
      "[data-media-gallery], [data-media-controls], [aria-label=Transcript], [role=slider]",
  });

  return (
    <div
      ref={containerRef}
      className="h-full w-full overflow-hidden overscroll-none"
    >
      <MediaViewer
        initialIndex={initialMediaIndex}
        isOpen
        media={post.attachments}
        onClose={handleClose}
        onNavigate={handleNavigate}
        post={post}
        standalone
      />
    </div>
  );
}
