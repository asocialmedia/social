import { Suspense } from "react";

import { FeedPageHeader } from "@/components/layouts/feed-page-header";
import { BlueskyCollections } from "@/components/protocols/bluesky-collections";
import { BlueskyIcon } from "@/components/protocols/bluesky-icon";
import { socialPreview } from "@/lib/seo/social-preview";

export const metadata = {
  ...socialPreview("feeds"),
  title: "Bluesky feeds and Starter Packs",
  robots: { index: false },
};

export default function FeedsPage() {
  return (
    <main className="border-border/60 mx-auto flex w-full max-w-2xl min-w-0 flex-col sm:border-x">
      <FeedPageHeader
        title="Bluesky feeds"
        fallbackHref="/"
        icon={<BlueskyIcon tooltip={false} className="size-5 shrink-0" />}
      />
      <Suspense fallback={<p className="p-4">Loading feeds…</p>}>
        <BlueskyCollections />
      </Suspense>
    </main>
  );
}
