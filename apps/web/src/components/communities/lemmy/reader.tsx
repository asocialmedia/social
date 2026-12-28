"use client";

import type { LemmySort } from "@asm/protocols/contracts";
import { Button } from "@asm/ui/shadui/button";
import { Card } from "@asm/ui/shadui/card";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import MobileBottomNav from "@/components/layouts/navigation/mobile/mobile-bottom-nav";
import { lemmyTarget } from "@/lib/communities/lemmy-path";

import {
  CommunitySegments,
  LemmyIdentity,
  CommunityNotice,
  LemmyStats,
} from "./community";
import {
  LemmyMarkdown,
  LemmyPostCard,
  LemmyThread,
  MatureNotice,
  SourceLink,
} from "./content";
import { LemmyReadError, useLemmyDiscussion, useLemmyFeed } from "./queries";

function isWithdrawn(error: Error | null) {
  return error instanceof LemmyReadError && [400, 404].includes(error.status);
}

function NoContent({
  error,
  retry,
}: {
  error: Error | null;
  retry: () => void;
}) {
  if (!error || isWithdrawn(error)) {
    return (
      <CommunityNotice>
        This content is unavailable or hidden by your settings.
      </CommunityNotice>
    );
  }
  return (
    <CommunityNotice retry={retry}>
      Lemmy is temporarily unavailable. Try again in a moment.
    </CommunityNotice>
  );
}

function Discussion({ post }: { post: string }) {
  const query = useLemmyDiscussion(post);
  if (query.isPending) {
    return <CommunityNotice>Loading discussion…</CommunityNotice>;
  }
  const { discussion } = query;
  const retry = () => query.refetch();
  if (query.isError || !discussion) {
    return <NoContent error={query.error} retry={retry} />;
  }
  return (
    <MatureNotice
      key={query.scope}
      mature={discussion.community.nsfw || discussion.post.nsfw}
    >
      <LemmyThread discussion={discussion} retry={retry} />
    </MatureNotice>
  );
}

const sorts = ["active", "hot", "new", "top"] as const;

function CommunityFeed({ reference }: { reference: string }) {
  const [sort, setSort] = useState<LemmySort>("active");
  const query = useLemmyFeed(reference, sort);
  const { community } = query;
  if (query.isPending) {
    return <CommunityNotice>Loading community…</CommunityNotice>;
  }
  if (
    !community ||
    isWithdrawn(query.error) ||
    (query.isError && !query.isFetchNextPageError)
  ) {
    return <NoContent error={query.error} retry={() => query.refetch()} />;
  }

  return (
    <MatureNotice key={query.scope} mature={community.nsfw}>
      <Card className="overflow-hidden rounded-2xl!">
        <LemmyIdentity community={community} />
        <LemmyStats community={community} />
        <div className="space-y-3 px-4 pb-4 sm:px-5">
          {community.description ? (
            <details>
              <summary className="text-foreground mb-2 cursor-pointer text-sm font-semibold">
                About &amp; rules
              </summary>
              <LemmyMarkdown text={community.description} />
            </details>
          ) : null}
          <SourceLink href={community.id} />
        </div>
      </Card>
      <CommunitySegments
        className="sm:w-fit"
        label="Sort posts"
        value={sort}
        options={sorts}
        onChange={setSort}
      />
      {query.posts.length === 0 ? (
        <CommunityNotice>No public posts in this selection.</CommunityNotice>
      ) : null}
      {query.posts.map((post) => (
        <MatureNotice key={post.id} mature={post.nsfw && !community.nsfw}>
          <LemmyPostCard post={post} />
        </MatureNotice>
      ))}
      {query.truncated ? (
        <CommunityNotice>
          For older posts, continue on the original server.{" "}
          <SourceLink href={community.id} />
        </CommunityNotice>
      ) : null}
      {query.isFetchNextPageError ? (
        <CommunityNotice retry={() => query.fetchNextPage()}>
          Couldn’t load more posts.
        </CommunityNotice>
      ) : null}
      {query.hasNextPage && !query.isFetchNextPageError ? (
        <Button
          variant="premium-neutral"
          disabled={query.isFetching}
          type="button"
          onClick={() => query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? "Loading…" : "Load more posts"}
        </Button>
      ) : null}
    </MatureNotice>
  );
}

export default function LemmyReader() {
  const params = useSearchParams();
  const target = lemmyTarget(params);
  return (
    <>
      <div
        className="hide-native-scrollbar min-w-0 flex-1 overflow-y-auto overscroll-y-contain"
        key={params.toString()}
      >
        <div className="mx-auto max-w-3xl space-y-4 px-4 pt-4 pb-32 sm:px-6 sm:pt-6">
          <Link
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 text-sm font-semibold"
            href="/communities"
          >
            <ArrowLeft aria-hidden className="size-4" />
            Communities
          </Link>
          {target?.kind === "post" ? <Discussion post={target.ref} /> : null}
          {target?.kind === "community" ? (
            <CommunityFeed reference={target.ref} />
          ) : null}
          {target ? null : (
            <CommunityNotice>
              This link is missing its community or post.
            </CommunityNotice>
          )}
        </div>
      </div>
      <MobileBottomNav />
    </>
  );
}
