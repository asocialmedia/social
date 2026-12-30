import { mastodonAuthorId } from "@asm/protocols/discovery";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import Skeleton from "@/components/layouts/skeletons/profile-skeleton";
import { ExternalProfilePage } from "@/components/protocols/external-profile-page";
import { socialPreview } from "@/lib/seo/social-preview";

export const metadata = {
  ...socialPreview("mastodon-profile"),
  title: "Mastodon profile",
};

async function Resource({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  if (!mastodonAuthorId.safeParse(params.actor).success) {
    notFound();
  }
  return <ExternalProfilePage />;
}

export default function Page(props: Parameters<typeof Resource>[0]) {
  return (
    <Suspense fallback={<Skeleton />}>
      <Resource {...props} />
    </Suspense>
  );
}
