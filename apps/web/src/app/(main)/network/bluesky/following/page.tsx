import { connection } from "next/server";
import { Suspense } from "react";

import { FeedPageHeader } from "@/components/layouts/feed-page-header";
import { BlueskyIcon } from "@/components/protocols/bluesky-icon";
import { ExternalFollowingList } from "@/components/protocols/external-following-list";
import SettingsSidebar from "@/components/settings/settings-sidebar";
import { getUserData } from "@/hooks/users/use-user-data";
import { getSessionFromApi } from "@/lib/auth/session";
import { socialPreview } from "@/lib/seo/social-preview";

export const metadata = {
  ...socialPreview("bluesky-following"),
  title: "Bluesky follows",
  robots: { index: false },
};

async function FollowingSettingsSidebar() {
  await connection();
  const session = await getSessionFromApi();
  if (!session?.user) {
    return null;
  }
  const user = await getUserData(session.user.id);
  if (!user) {
    return null;
  }
  return <SettingsSidebar user={user} />;
}

export default function FollowingPage() {
  return (
    <>
      <div className="border-border/60 mx-auto flex min-w-0 flex-1 flex-col bg-[hsl(var(--background-alt))] sm:border-x lg:max-w-5xl">
        <div className="border-border/60 sticky top-0 z-20 shrink-0 border-b bg-[hsl(var(--background-alt))]/90 pt-2 backdrop-blur-md">
          <FeedPageHeader
            title="Bluesky follows"
            fallbackHref="/settings?tab=account"
            icon={<BlueskyIcon tooltip={false} className="size-5 shrink-0" />}
          />
        </div>
        <div className="p-4 sm:p-6">
          <Suspense fallback={<p>Loading followed accounts…</p>}>
            <ExternalFollowingList />
          </Suspense>
        </div>
      </div>
      <Suspense fallback={null}>
        <FollowingSettingsSidebar />
      </Suspense>
    </>
  );
}
