import { mastodonPostId } from "@asm/protocols/discovery";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import Skeleton from "@/components/layouts/skeletons/post-detail-skeleton";
import { ExternalPostPage } from "@/components/protocols/external-post-page";
import { socialPreview } from "@/lib/seo/social-preview";

export const metadata = { ...socialPreview("mastodon"), title: "Mastodon" };

async function Resource({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  if (!mastodonPostId.safeParse(params.uri).success) {
    notFound();
  }
  return <ExternalPostPage />;
}

export default function Page(props: Parameters<typeof Resource>[0]) {
  return (
    <Suspense fallback={<Skeleton />}>
      <Resource {...props} />
    </Suspense>
  );
}
