import {
  communityFeedSearchParams,
  readCommunityFeedSelection,
} from "@asm/db/communities";
import { siteConfig } from "@asm/ui/meta/site";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { CommunityPostsView } from "@/components/communities/page/community-posts-view";
import { CommunityPostContentSkeleton } from "@/components/layouts/skeletons/community-page-skeleton";
import JsonLd from "@/components/seo/json-ld";
import { readCommunityPostsPage } from "@/lib/communities/read-posts-page";
import { getCommunityWorkspaceAccess } from "@/lib/communities/workspace-access";
import { getCommunityPostsForCrawl } from "@/lib/posts/server-feed";
import { absoluteUrl, excerpt, getPostPath } from "@/lib/seo/seo";
import { socialImage, socialPreview } from "@/lib/seo/social-preview";

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  // Reuse the current request's access check so a change to private takes effect immediately.
  await connection();
  const { slug } = await props.params;
  const { community } = await getCommunityWorkspaceAccess(slug);

  // A PRIVATE community's name, description and avatar are members-only, but
  // metadata is shared by every viewer and crawler. Emit nothing identifying
  // and mark the page noindex; the page body enforces membership access.
  if (community.mature || community.type === "PRIVATE") {
    return {
      ...socialPreview("community"),
      description: "A private community on Asocial.",
      robots: { follow: false, index: false },
      title: "Private community",
    };
  }

  // Use "a/<slug> - <short description>" for the browser titlebar, using an
  // absolute title so the root "%s | site" template does not append twice.
  const shortDescription = excerpt(community.description, 80);
  const title = shortDescription
    ? `a/${community.slug} - ${shortDescription}`
    : `a/${community.slug}`;
  const communityDescription = excerpt(community.description, 160);
  const description = communityDescription
    ? `${communityDescription} Read it as a guest, no account needed.`
    : `Join ${community.name} on ${siteConfig.name}, the social network that knows you back. Read it as a guest, no account needed.`;
  const url = absoluteUrl(`/a/${community.slug}`);
  // Prefer the community's own mark for the card; fall back to the banner so a
  // community with only one upload still previews an image.
  let image: string | null = null;
  if (community.avatarUrl) {
    image = absoluteUrl(`/api/communities/avatar/${community.id}/image`);
  } else if (community.bannerUrl) {
    image = absoluteUrl(`/api/communities/banner/${community.id}/image`);
  }

  return {
    alternates: { canonical: `/a/${community.slug}` },
    description,
    keywords: [
      community.name.toLowerCase(),
      `${community.name} community`,
      ...(community.topics ?? []),
    ],
    openGraph: {
      description,
      images: image ? [{ alt: title, url: image }] : [socialImage("community")],
      locale: siteConfig.locale,
      siteName: siteConfig.name,
      title,
      type: "website",
      url,
    },
    // Public communities are indexable; the private branch above noindexes.
    robots: { follow: true, index: true },
    title: { absolute: title },
    twitter: {
      // `summary` holds for both the square avatar and an arbitrary banner; a
      // large card would letterbox a non-1200x630 upload.
      card: image ? "summary" : "summary_large_image",
      description,
      images: image ? [image] : [socialImage("community")],
      title,
    },
  };
}

export default function Page(props: PageProps) {
  return (
    <Suspense fallback={<CommunityPostContentSkeleton />}>
      <CommunityContent {...props} />
    </Suspense>
  );
}

async function CommunityContent({ params, searchParams }: PageProps) {
  // Claims the request before the first read. Prisma 8 stamps every query with
  // a crypto.randomUUID() plan id, and Cache Components fails a prerender that
  // touches an uncached value, so an unclaimed database read aborts the
  // prerender. headers() alone does not claim it: partial prefetching serves
  // runtime data during the shell render.
  await connection();

  const { slug } = await params;
  const { canRead, community, userId } =
    await getCommunityWorkspaceAccess(slug);
  if (!canRead) {
    return null;
  }

  const communityUrl = absoluteUrl(`/a/${community.slug}`);
  const avatar = community.avatarUrl
    ? absoluteUrl(`/api/communities/avatar/${community.id}/image`)
    : null;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    dateCreated: community.createdAt.toISOString(),
    description: community.description,
    image: avatar ?? undefined,
    inLanguage: "en",
    isPartOf: {
      "@type": "WebSite",
      name: siteConfig.name,
      url: siteConfig.url,
    },
    // Topics double as the page's subject matter for richer entity extraction.
    keywords: (community.topics ?? []).join(", ") || undefined,
    name: community.name,
    // Posts published into the community, so the page's content is countable.
    numberOfItems: community._count.posts,
    url: communityUrl,
  };

  // Home > Communities > a/<slug>, mirroring the app's own navigation depth.
  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        item: siteConfig.url,
        name: "Home",
        position: 1,
      },
      {
        "@type": "ListItem",
        item: absoluteUrl("/communities"),
        name: "Communities",
        position: 2,
      },
      {
        "@type": "ListItem",
        item: communityUrl,
        name: community.name,
        position: 3,
      },
    ],
  };

  const query = await searchParams;
  const selection = readCommunityFeedSelection({
    get(key) {
      const value = query[key];
      return (Array.isArray(value) ? value[0] : value) ?? null;
    },
  });
  const page =
    community.type !== "PUBLIC" ||
    community.mature ||
    process.env.COMMUNITY_SERVER_PREFETCH === "false"
      ? null
      : await readCommunityPostsPage(community.id, userId, selection).catch(
          () => null
        );

  return (
    <>
      <JsonLd data={[jsonLd, breadcrumbJsonLd]} />
      <CommunityPostsView
        initial={
          page
            ? {
                page,
                userId,
                filters: communityFeedSearchParams(selection).toString(),
              }
            : undefined
        }
      />
      {community.type === "PRIVATE" ? null : (
        <Suspense fallback={null}>
          <CommunityCrawlLinks
            communityId={community.id}
            slug={community.slug}
          />
        </Suspense>
      )}
    </>
  );
}

async function CommunityCrawlLinks({
  communityId,
  slug,
}: {
  communityId: string;
  slug: string;
}) {
  const crawlPosts = await getCommunityPostsForCrawl(
    { id: communityId, slug },
    20
  );
  return crawlPosts.length > 0 ? (
    <nav aria-label={`Posts in a/${slug}`} className="sr-only">
      <ul>
        {crawlPosts.map((post) => (
          <li key={post.id}>
            <a href={getPostPath(post)} tabIndex={-1}>
              {post.content || post.id}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  ) : null;
}
