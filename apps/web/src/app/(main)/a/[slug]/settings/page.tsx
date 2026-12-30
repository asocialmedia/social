import { getMembership, isCommunityModerator } from "@asm/db";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import CommunitySettings from "@/components/communities/page/community-settings";
import { CommunitySettingsSkeleton } from "@/components/communities/page/community-settings-skeleton";
import { getCommunityWorkspaceAccess } from "@/lib/communities/workspace-access";
import { socialPreview } from "@/lib/seo/social-preview";

export const metadata = {
  ...socialPreview("community-settings"),
  title: "Community settings",
  robots: { index: false, follow: false },
};

async function Settings({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const { slug } = await params;
  const { community, userId, canRead } =
    await getCommunityWorkspaceAccess(slug);
  if (
    !canRead ||
    !userId ||
    !(await isCommunityModerator(community.id, userId))
  ) {
    notFound();
  }
  const membership = await getMembership(community.id, userId);
  return (
    <CommunitySettings
      community={community}
      owner={membership?.role === "OWNER"}
    />
  );
}
export default function Page(props: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<CommunitySettingsSkeleton />}>
      <Settings {...props} />
    </Suspense>
  );
}
