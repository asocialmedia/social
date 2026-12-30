import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import BookmarksSkeleton from "@/components/layouts/skeletons/bookmarks-skeleton";
import { getSessionFromApi } from "@/lib/auth/session";
import { getBookmarkCounts } from "@/lib/posts/bookmark-counts";
import { socialPreview } from "@/lib/seo/social-preview";

import Bookmarks from "./bookmarks";

export const metadata: Metadata = {
  ...socialPreview("bookmarks"),
  robots: { follow: false, index: false },
  title: "Bookmarks",
};

export default function Page() {
  return (
    <Suspense fallback={<BookmarksSkeleton />}>
      <BookmarksContent />
    </Suspense>
  );
}

async function BookmarksContent() {
  // Claims the request before the first read. Prisma 8 stamps every query with
  // a crypto.randomUUID() plan id, and Cache Components fails a prerender that
  // touches an uncached value, so an unclaimed database read aborts the
  // prerender. headers() alone does not claim it: partial prefetching serves
  // runtime data during the shell render.
  await connection();

  const session = await getSessionFromApi();

  if (!session?.user) {
    redirect("/login");
  }

  const counts = await getBookmarkCounts(session.user.id);

  return (
    <Bookmarks
      gustBookmarkCount={counts.gustCount}
      lemmyBookmarkCount={counts.lemmyCount}
      hnBookmarkCount={counts.hnCount}
      postBookmarkCount={counts.postCount}
      viewerId={session.user.id}
    />
  );
}
