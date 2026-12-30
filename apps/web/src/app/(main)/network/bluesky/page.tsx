import { externalUriSchema } from "@asm/protocols/discovery";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import PostDetailSkeleton from "@/components/layouts/skeletons/post-detail-skeleton";
import { ExternalPostPage } from "@/components/protocols/external-post-page";
import JsonLd from "@/components/seo/json-ld";
import {
  blueskyPostJsonLd,
  blueskyPostMetadata,
} from "@/lib/seo/bluesky-metadata";
import { getPublicBlueskyPost } from "@/lib/seo/public-bluesky-post";
import { socialPreview } from "@/lib/seo/social-preview";

interface PageProps {
  searchParams: Promise<{ uri?: string }>;
}

export async function generateMetadata({
  searchParams,
}: PageProps): Promise<Metadata> {
  const { uri } = await searchParams;
  // The page owns the 404. Metadata can also be evaluated in the fallback
  // render without the original query, where a second throw aborts metadata.
  const parsed = externalUriSchema.safeParse(uri);
  const post = parsed.success ? await getPublicBlueskyPost(parsed.data) : null;
  if (!post) {
    return {
      ...socialPreview("bluesky"),
      robots: { follow: true, index: false },
      title: "Bluesky post and discussion",
    };
  }
  return blueskyPostMetadata(post);
}

async function PublicBlueskyPost({ searchParams }: PageProps) {
  const { uri } = await searchParams;
  if (!externalUriSchema.safeParse(uri).success) {
    notFound();
  }
  // Client navigations can render the viewer's feed copy immediately. Full
  // document requests still include the public preview and structured data.
  const requestHeaders = await headers();
  if (requestHeaders.get("rsc") === "1") {
    return <ExternalPostPage />;
  }
  const post = await getPublicBlueskyPost(uri);
  if (!post) {
    // Keep local discussions and opted-in reads available when the public source is absent or restricted.
    return <ExternalPostPage />;
  }
  return (
    <>
      <JsonLd data={blueskyPostJsonLd(post)} />
      <ExternalPostPage initialPost={post} />
    </>
  );
}

export default function Page(props: PageProps) {
  return (
    <Suspense fallback={<PostDetailSkeleton />}>
      <PublicBlueskyPost {...props} />
    </Suspense>
  );
}
