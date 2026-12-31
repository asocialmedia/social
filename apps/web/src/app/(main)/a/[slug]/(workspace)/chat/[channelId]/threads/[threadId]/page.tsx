import { getCommunityChatRoomAccess } from "@asm/db";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import CommunityChatLoading from "@/components/communities/page/community-chat-loading";
import CommunityDensView from "@/components/communities/page/community-dens-view";
import { communityChatAvailabilityResponse } from "@/lib/communities/chat-api";
import { communityChatUiEnabled } from "@/lib/communities/chat-features";
import { readCommunityChatSeed } from "@/lib/communities/chat-seed";
import { getCommunityWorkspaceAccess } from "@/lib/communities/workspace-access";
import { socialPreview } from "@/lib/seo/social-preview";

interface PageProps {
  searchParams: Promise<{ message?: string | string[] }>;
  params: Promise<{ channelId: string; slug: string; threadId: string }>;
}

export const metadata: Metadata = {
  ...socialPreview("thread"),
  robots: { follow: false, index: false },
  title: "Community thread",
};

export default function Page(props: PageProps) {
  return (
    <Suspense fallback={<CommunityChatLoading />}>
      <CommunityChatThreadPage {...props} />
    </Suspense>
  );
}

async function CommunityChatThreadPage({ params, searchParams }: PageProps) {
  await connection();
  if (!communityChatUiEnabled || communityChatAvailabilityResponse()) {
    notFound();
  }
  const { channelId, slug, threadId } = await params;
  const { canRead, community, userId } =
    await getCommunityWorkspaceAccess(slug);
  if (!canRead) {
    redirect(`/a/${slug}`);
  }

  let channelAccess: Awaited<ReturnType<typeof getCommunityChatRoomAccess>>;
  let threadAccess: Awaited<ReturnType<typeof getCommunityChatRoomAccess>>;
  try {
    [channelAccess, threadAccess] = await Promise.all([
      getCommunityChatRoomAccess(channelId, userId),
      getCommunityChatRoomAccess(threadId, userId),
    ]);
  } catch {
    notFound();
  }
  if (
    channelAccess.communityId !== community.id ||
    channelAccess.room.kind !== "CHANNEL" ||
    threadAccess.communityId !== community.id ||
    threadAccess.room.kind !== "THREAD" ||
    threadAccess.room.parentRoomId !== channelId
  ) {
    notFound();
  }

  const { message: anchor } = await searchParams;
  const initial = await readCommunityChatSeed(
    threadAccess,
    userId,
    (Array.isArray(anchor) ? anchor[0] : anchor) || null
  );
  return (
    <CommunityDensView
      initial={initial}
      channelId={channelId}
      threadId={threadId}
    />
  );
}
