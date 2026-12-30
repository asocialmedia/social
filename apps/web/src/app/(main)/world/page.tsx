import { Suspense } from "react";

import WorldPageSkeleton from "@/components/layouts/skeletons/world-page-skeleton";
import { socialPreview } from "@/lib/seo/social-preview";

import ClientWorld from "./client-world";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ source?: string }>;
}) {
  const { source } = await searchParams;
  const hackerNews = source === "hackernews";
  return {
    ...socialPreview(hackerNews ? "hackernews" : "world"),
    description:
      "Discover news, science, technology and culture in one feed. Save stories or share them with friends.",
    title: hackerNews ? "Hacker News" : "World",
  };
}

export default function WorldPage() {
  return (
    <Suspense fallback={<WorldPageSkeleton />}>
      <ClientWorld />
    </Suspense>
  );
}
