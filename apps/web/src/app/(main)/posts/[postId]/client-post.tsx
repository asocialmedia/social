"use client";

import type { UserData } from "@asm/db";
import { recordNativeCommunityPost } from "@asm/ui/lib/community-history";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { CommentsRealtimeProvider } from "@/components/comments/thread/comments-realtime-context";
import PostCard from "@/components/home/feedview/post-card";
import HomeFeed from "@/components/home/home-feed";
import { FeedScrollbar } from "@/components/layouts/feed/feed-scrollbar";
import { PostAuthorFollow } from "@/components/posts/actions/post-author-follow";
import PostAuthorSidebar from "@/components/posts/views/post-author-sidebar";
import { useBlueskyProfile } from "@/components/protocols/use-bluesky-profile";
import { useFeedScrollMemory } from "@/hooks/feed/use-feed-scroll-memory";
import { useFeedSwipeNavigation } from "@/hooks/feed/use-feed-swipe-navigation";
import kyInstance from "@/lib/ky";
import { normalizePostData } from "@/lib/posts/post-normalize";
import type { PresentedPost as PostData } from "@/lib/posts/presentation";
import { blueskyProfilePath } from "@/lib/protocols/paths";
import { profilePath } from "@/lib/users/profile-path";
import { cn } from "@/lib/utils";
import { getSecureImageUrl } from "@/lib/utils/image-url";
import { withViewTransition } from "@/lib/view-transition";

interface ClientPostProps {
  ancestors?: PostData[];
  initialMediaIndex?: number;
  post: PostData;
  userData: UserData | null;
}

const EMPTY_ANCESTORS: PostData[] = [];

function getHeaderTitles(
  post: PostData,
  externalAuthor?: {
    displayName?: string | null;
    handle?: string | null;
  } | null
): {
  subtitle: string | null;
  title: string;
} {
  const authorName =
    externalAuthor?.displayName ||
    post.external?.author.displayName ||
    post.user?.displayName ||
    externalAuthor?.handle ||
    post.external?.author.handle ||
    post.user?.username;

  if (post.community) {
    return {
      subtitle: authorName
        ? `Posted by @${post.user?.username || authorName}`
        : "Community Post",
      title: post.community.name,
    };
  }

  let subtitle: string | null = null;
  if (
    post.user?.username &&
    post.user?.displayName &&
    post.user.displayName !== post.user.username
  ) {
    subtitle = `@${post.user.username}`;
  } else if (post.external) {
    const handle = externalAuthor?.handle || post.external.author.handle;
    subtitle = handle ? `@${handle}` : "Bluesky";
  }

  const title = authorName ? `${authorName}'s Post` : "Post";
  return { subtitle, title };
}

export function HeaderBannerWash({
  bannerUrl,
  className,
}: {
  bannerUrl?: string | null;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (!bannerUrl || failed) {
    return null;
  }
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 overflow-hidden",
        className
      )}
    >
      <div className="absolute inset-0">
        <Image
          alt=""
          className="scale-105 object-cover object-left-top blur-[2px]"
          fill
          onError={() => setFailed(true)}
          sizes="(max-width: 768px) 100vw, 420px"
          src={getSecureImageUrl(bannerUrl)}
          unoptimized
        />
      </div>
      {/* Right-to-left: panel surface on the right where the text sits, image
          pinned to the top-left corner by the bottom-up wash. */}
      <div className="absolute inset-0 bg-linear-to-l from-[hsl(var(--background-alt))] via-[hsl(var(--background-alt)/0.8)] to-transparent" />
      {/* Bottom-up wash: stacking it over the right-to-left gradient
          pins the visible image to the top-left corner alone. */}
      <div className="absolute inset-0 bg-gradient-to-t from-[hsl(var(--background-alt))] via-[hsl(var(--background-alt)/0.55)] to-transparent" />
      {/* A short fade at the very bottom so the band dissolves rather than
          ending on the image's own crop line. */}
      <div className="absolute inset-x-0 bottom-0 h-2 bg-gradient-to-b from-transparent to-[hsl(var(--background-alt))]" />
    </div>
  );
}

const ClientPost: React.FC<ClientPostProps> = ({
  post: initialPost,
  ancestors: initialAncestors = EMPTY_ANCESTORS,
  // userData was only consumed by LeftSidebar, which now lives in the shared
  // layout; it is kept on the props contract so page parents can keep passing
  // it and reuse it for auth guards.
  userData: _userData,
  initialMediaIndex,
}) => {
  const [isAncestorsExpanded, setIsAncestorsExpanded] = useState(false);

  const { data: postResult } = useQuery<{
    ancestors: PostData[];
    post: PostData;
  }>({
    enabled: !initialPost.external,
    initialData: {
      ancestors: initialAncestors,
      post: initialPost,
    },
    queryFn: async () => {
      const json = await kyInstance
        .get(`/api/posts/${initialPost.id}`)
        .json<{ ancestors?: PostData[]; post: PostData } | PostData>();
      if ("post" in json && json.post) {
        return {
          ancestors: (json.ancestors ?? []).map(normalizePostData),
          post: normalizePostData(json.post),
        };
      }
      return {
        ancestors: initialAncestors.map(normalizePostData),
        post: normalizePostData(json as PostData),
      };
    },
    queryKey: ["post", initialPost.id],
    staleTime: 30_000,
  });

  const post = normalizePostData(
    initialPost.external ? initialPost : (postResult?.post ?? initialPost)
  );
  const ancestors = (postResult?.ancestors ?? initialAncestors).map(
    normalizePostData
  );

  const { data: externalAuthor } = useBlueskyProfile(
    post.external?.author.id ?? "",
    post.external?.author
  );

  const rawBannerUrl =
    externalAuthor?.bannerUrl ||
    post.external?.author.bannerUrl ||
    post.user?.bannerUrl ||
    externalAuthor?.avatarUrl ||
    post.external?.author.avatarUrl ||
    post.user?.avatarUrl ||
    null;
  const headerImageUrl = rawBannerUrl ? getSecureImageUrl(rawBannerUrl) : null;
  const { title: headerTitle, subtitle: headerSubtitle } = getHeaderTitles(
    post,
    externalAuthor
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  // Returning from the fullscreen media viewer restores the exact scroll
  // position (e.g. where you were reading eddies) instead of the top.
  useFeedScrollMemory({
    containerRef: scrollRef,
    memoryKey: `post:${initialPost.id}`,
  });
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useSession();
  const isLoggedIn = Boolean(user);
  const searchParams = useSearchParams();

  // Deep link from a notification (?comment=<id>): scroll to the eddie once it
  // is rendered. Comments load asynchronously (and may be paginated), so retry
  // briefly and give up silently if it never appears.
  useEffect(() => {
    const commentId = searchParams.get("comment");
    if (!commentId) {
      return;
    }
    let attempts = 0;
    const interval = window.setInterval(() => {
      const target = document.querySelector(`#comment-${commentId}`);
      if (target) {
        window.clearInterval(interval);
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      attempts += 1;
      if (attempts >= 40) {
        window.clearInterval(interval);
      }
    }, 250);
    return () => window.clearInterval(interval);
  }, [searchParams]);

  useEffect(() => {
    if (user?.id && initialPost.community) {
      recordNativeCommunityPost(user.id, initialPost);
    }
  }, [user?.id, initialPost]);

  // Record the visit so the recents card surfaces recently viewed posts, and
  // refresh it right away so the list updates without a manual reload. Guests
  // don't have visit history, so skip the request entirely.
  useEffect(() => {
    if (!isLoggedIn || post.external?.source === "mastodon") {
      return;
    }
    const recordVisit = async () => {
      try {
        await kyInstance.post("/api/posts/visit", {
          json: {
            externalPost: post.external ?? undefined,
            postId: post.id,
            uri: post.external?.id,
          },
        });
        await queryClient.invalidateQueries({ queryKey: ["post-history"] });
      } catch {
        // Best-effort visit tracking; ignore failures
      }
    };

    void recordVisit();
  }, [post.id, post.external, queryClient, isLoggedIn]);

  const handleGoBack = useCallback(() => {
    // Go back in history when there's a prior entry, otherwise land on the
    // home feed (e.g. the post was opened directly via URL).
    if (window.history.length > 1) {
      withViewTransition(() => router.back());
    } else {
      withViewTransition(() => router.push("/"));
    }
  }, [router]);

  const authorUsername = post.user?.username;
  const externalAuthorId = post.external?.author.id;
  // Mobile swipes: a right-to-left slide opens the author's profile. The
  // fullscreen media viewer is a Radix dialog portaled outside this scroll
  // container, so swiping inside an open viewer never reaches this handler.
  const handleSwipeNavigate = useCallback(
    (direction: -1 | 1) => {
      if (direction === 1 && externalAuthorId) {
        router.push(blueskyProfilePath(externalAuthorId));
        return;
      }
      if (direction === 1 && authorUsername) {
        withViewTransition(() => router.push(profilePath(authorUsername)));
      }
    },
    [authorUsername, router, externalAuthorId]
  );
  useFeedSwipeNavigation(scrollRef, handleSwipeNavigate);

  return (
    <PostDiscussionProvider post={post}>
      <div className="border-border/60 mx-auto flex min-w-0 flex-1 flex-col bg-[hsl(var(--background-alt))] sm:border-x lg:max-w-5xl">
        <div className="relative min-h-0 flex-1">
          <div
            className={`hide-native-scrollbar h-full touch-pan-y overflow-x-hidden overflow-y-auto ${
              isLoggedIn ? "pb-24 lg:pb-0" : "pb-44 lg:pb-20"
            }`}
            ref={scrollRef}
          >
            <div className="border-border/60 relative flex shrink-0 items-center gap-2.5 overflow-hidden border-b bg-[hsl(var(--background-alt))] px-3 py-2">
              {headerImageUrl ? (
                <HeaderBannerWash
                  bannerUrl={headerImageUrl}
                  key={headerImageUrl}
                />
              ) : null}

              <button
                aria-label="Go back"
                className="icon-btn-3d relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full transition-all! duration-300! ease-out! hover:scale-105 active:scale-95"
                onClick={handleGoBack}
                type="button"
              >
                <ArrowLeft className="size-4" />
              </button>

              <div className="relative z-10 min-w-0 flex-1">
                <h1 className="truncate text-base leading-tight font-semibold sm:text-lg">
                  {headerTitle}
                </h1>
                {headerSubtitle ? (
                  <p className="text-muted-foreground truncate text-xs leading-tight font-normal">
                    {headerSubtitle}
                  </p>
                ) : null}
              </div>
              <PostAuthorFollow post={post} />
            </div>
            <div className="flex flex-col">
              {(() => {
                if (ancestors.length === 0) {
                  return (
                    <PostCard
                      detail
                      initialMediaIndex={initialMediaIndex}
                      post={post}
                    />
                  );
                }

                // If more than 3 ancestors, collapse the middle until expanded
                const shouldCollapse =
                  ancestors.length > 3 && !isAncestorsExpanded;
                const hiddenCount = ancestors.length - 2;

                if (shouldCollapse) {
                  const [rootAncestor] = ancestors;
                  const directParent = ancestors.at(-1);

                  if (!rootAncestor || !directParent) {
                    return null;
                  }

                  return (
                    <>
                      <PostCard
                        hasThreadChild={true}
                        hasThreadParent={false}
                        isJoined={true}
                        post={rootAncestor}
                      />
                      <div className="hover:bg-muted/30 relative flex cursor-pointer items-center gap-3 px-4 py-2 transition-colors">
                        <div className="relative flex w-9 shrink-0 flex-col items-center self-stretch sm:w-10">
                          <span
                            aria-hidden="true"
                            className="border-border pointer-events-none absolute -top-3 -bottom-3 left-1/2 w-0.5 -translate-x-1/2 border-l-2 border-dashed"
                          />
                        </div>
                        <button
                          className="text-primary hover:text-primary/80 relative z-10 flex items-center gap-1.5 py-1 text-xs font-medium hover:underline sm:text-sm"
                          onClick={() => setIsAncestorsExpanded(true)}
                          type="button"
                        >
                          Show {hiddenCount} earlier{" "}
                          {hiddenCount === 1 ? "reply" : "replies"}
                        </button>
                      </div>
                      <PostCard
                        hasThreadChild={true}
                        hasThreadParent={true}
                        isJoined={true}
                        post={directParent}
                      />
                      <PostCard
                        detail
                        hasThreadParent={true}
                        initialMediaIndex={initialMediaIndex}
                        isJoined={true}
                        post={post}
                      />
                    </>
                  );
                }

                return (
                  <>
                    {ancestors.map((ancestor, index) => (
                      <PostCard
                        hasThreadChild={true}
                        hasThreadParent={index > 0}
                        isJoined={true}
                        key={ancestor.id}
                        post={ancestor}
                      />
                    ))}
                    <PostCard
                      detail
                      hasThreadParent={true}
                      initialMediaIndex={initialMediaIndex}
                      isJoined={true}
                      post={post}
                    />
                  </>
                );
              })()}
            </div>
            <div>
              <div className="flex items-center justify-between px-4 py-2">
                <span className="text-sm font-semibold">View more content</span>
                <Link
                  aria-label="View all posts on the global feed"
                  className="text-primary shrink-0 text-sm font-medium hover:underline"
                  href="/"
                >
                  View all posts
                </Link>
              </div>
              {/* On a community post, the related feed leads with that
                  community's own posts before opening up to the platform. */}
              <HomeFeed
                communitySlug={post.community?.slug}
                excludePostId={post.id}
                excludeExternalUri={post.externalParent?.uri}
                relatedExternal={Boolean(post.external || post.externalParent)}
                variant={post.externalParent ? "latest" : "global"}
              />
              <div className="border-border/60 mt-4 border-t" />
            </div>
          </div>
          <FeedScrollbar containerRef={scrollRef} />
        </div>
      </div>

      <PostAuthorSidebar post={post} />
    </PostDiscussionProvider>
  );
};

export default ClientPost;

function PostDiscussionProvider({
  post,
  children,
}: {
  post: PostData;
  children: React.ReactNode;
}) {
  return post.external ? (
    children
  ) : (
    <CommentsRealtimeProvider postId={post.id}>
      {children}
    </CommentsRealtimeProvider>
  );
}
