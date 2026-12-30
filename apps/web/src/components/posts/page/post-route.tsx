import {
  or,
  and,
  communityVisibilityWhere,
  getPostAncestors,
  getPostDataQuery,
  mapPostData,
  prisma,
} from "@asm/db";
import { siteConfig } from "@asm/ui/meta/site";
import type { Metadata } from "next";
import { cacheLife, cacheTag } from "next/cache";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";

import ClientPost from "@/app/(main)/posts/[postId]/client-post";
import JsonLd from "@/components/seo/json-ld";
import { getSessionFromApi } from "@/lib/auth/session";
import { explicitContentEnabled } from "@/lib/posts/explicit-content-enabled";
import {
  POST_MATCH_CANDIDATE_LIMIT,
  selectPostMatch,
} from "@/lib/posts/post-match";
import type { PostMatchIdentity } from "@/lib/posts/post-match";
import {
  postContentReadable,
  postsForReader,
} from "@/lib/posts/reader-content-policy";
import { withThreadReplyRestrictions } from "@/lib/posts/thread-reply-restrictions";
import { buildSocialPostJsonLd } from "@/lib/seo/post-schema";
import {
  absoluteUrl,
  buildPostRequestPath,
  getPostImage,
  getPostPath,
  getPostUrl,
  postDescription,
  postTitle,
} from "@/lib/seo/seo";
import { socialImage } from "@/lib/seo/social-preview";
import { videoWatchPath } from "@/lib/seo/video";
import { profilePath } from "@/lib/users/profile-path";

// Route params resolved from either the global /posts tree or the nested
// /a/<community>/posts tree. Only the community route supplies communitySlug.
export interface PostRouteParams {
  communitySlug?: string;
  postId: string;
  slug?: string;
}

export const getPost = cache(
  async (
    postId: string,
    loggedInUser: string,
    identity: PostMatchIdentity = {}
  ) => {
    const postQuery = getPostDataQuery(prisma.orm, loggedInUser);
    const visible = communityVisibilityWhere(loggedInUser);
    const postRow = await postQuery
      .where((candidate) =>
        and(
          candidate.id.eq(postId),
          visible(candidate),
          candidate.moderated.eq(false),
          candidate.user.some((author) =>
            or(author.banned.eq(false), author.id.eq("sys-deleted"))
          )
        )
      )
      .first();
    let post = postRow ? mapPostData(postRow) : null;

    if (!post && postId.length >= 8) {
      // The 8-char short id is a cuid timestamp prefix, so two posts created in
      // the same millisecond share it. Fetch the candidates and let the slug
      // (or the requested media row) pick the intended one, instead of 404ing
      // on an ambiguous prefix.
      const matches = await postQuery
        .where((candidate) =>
          and(
            visible(candidate),
            candidate.id.ilike(`${postId}%`),
            candidate.moderated.eq(false),
            candidate.user.some((author) =>
              or(author.banned.eq(false), author.id.eq("sys-deleted"))
            )
          )
        )
        .limit(POST_MATCH_CANDIDATE_LIMIT)
        .all();
      post = selectPostMatch(matches.map(mapPostData), identity);
    }

    const includeExplicit = await explicitContentEnabled(loggedInUser);
    if (!post || !postContentReadable(post, includeExplicit)) {
      notFound();
    }

    return postsForReader([post], includeExplicit)[0];
  }
);

// Resolves the post and enforces the single canonical address. A community
// post must live under its community (`/a/<slug>/posts/...`); a global post or
// reshare must live under `/posts/...`. Anything else - the wrong community
// slug, a stale content slug, the global path for a community post, or the
// full id instead of the short one - permanently redirects to the canonical.
async function resolveCanonicalPost(params: PostRouteParams) {
  const session = await getSessionFromApi();
  if (params.communitySlug) {
    const { getCommunityBySlug, canViewCommunity } = await import("@asm/db");
    const community = await getCommunityBySlug(params.communitySlug);
    if (
      community &&
      !(await canViewCommunity(community, session?.user?.id ?? ""))
    ) {
      redirect(`/a/${community.slug}`);
    }
  }
  const post = await getPost(params.postId, session?.user?.id ?? "", {
    slug: params.slug,
  });

  if (post.isGust) {
    permanentRedirect(`/gusts?id=${post.id}`);
  }

  const canonicalPath = getPostPath(post);
  if (buildPostRequestPath(params) !== canonicalPath) {
    permanentRedirect(canonicalPath);
  }

  return { post, session };
}

// Metadata is emitted once per URL for every viewer and crawler, so it must not
// depend on the session, and generateMetadata cannot be deferred behind a
// Suspense boundary. Its database read therefore lives in a cache scope: a
// Prisma read in the metadata scope trips the sync-IO check (Prisma 8 stamps
// every query with a crypto.randomUUID() plan id) and aborts the prerender.
// The viewer id is passed as "" because no emitted field depends on it, which
// keeps one shared cache entry per post instead of one per account.
export async function getMetadataPost(
  postId: string,
  identity: PostMatchIdentity
) {
  "use cache";
  cacheLife("hours");
  cacheTag("og-post-card");

  return await getPost(postId, "", identity);
}

export async function metadataCommunityIsPrivate(
  slug: string
): Promise<boolean> {
  "use cache";
  cacheLife("hours");
  cacheTag("og-post-card");
  const { getCommunityBySlug } = await import("@asm/db");
  const community = await getCommunityBySlug(slug);
  return community?.type === "PRIVATE";
}

export async function generatePostMetadata(
  params: PostRouteParams
): Promise<Metadata> {
  if (
    params.communitySlug &&
    (await metadataCommunityIsPrivate(params.communitySlug))
  ) {
    return {
      robots: { follow: false, index: false },
      title: "Private community",
    };
  }
  // Only the lookup is guarded: `notFound()` / `permanentRedirect()` throw
  // control-flow errors that must propagate, so the canonical check below runs
  // OUTSIDE this try.
  let post: Awaited<ReturnType<typeof getPost>>;
  try {
    post = await getMetadataPost(params.postId, { slug: params.slug });
  } catch {
    notFound();
  }

  if (post.isGust) {
    permanentRedirect(`/gusts?id=${post.id}`);
  }

  const canonicalPath = getPostPath(post);
  if (buildPostRequestPath(params) !== canonicalPath) {
    permanentRedirect(canonicalPath);
  }
  const title = postTitle(post);
  const description = postDescription(post);
  const url = absoluteUrl(canonicalPath);
  const ogImageUrl = absoluteUrl(`/posts/${post.id}/opengraph-image`);
  const postImage = getPostImage(post);

  return {
    alternates: { canonical: canonicalPath },
    category: post.tags[0]?.name,
    description,
    keywords: post.tags.map((tag) => tag.name),
    openGraph: {
      authors: post.user?.username
        ? [absoluteUrl(profilePath(post.user.username))]
        : [],
      description,
      images: [
        {
          alt: title,
          height: 630,
          url: ogImageUrl,
          width: 1200,
        },
        ...(postImage ? [{ alt: title, url: postImage }] : []),
        socialImage("post"),
      ],
      locale: siteConfig.locale,
      publishedTime: post.createdAt.toISOString(),
      siteName: siteConfig.name,
      tags: post.tags.map((tag) => tag.name),
      title,
      type: "article",
      url,
    },
    robots: {
      follow: true,
      index: true,
    },
    title,
    twitter: {
      card: "summary_large_image",
      creator: post.user?.username ? `@${post.user.username}` : undefined,
      description,
      images: [ogImageUrl],
      title,
    },
  };
}

// The shared post detail render. Pages wrap this in their own Suspense
// boundary with PostDetailSkeleton, so the fallback is skipped when the post
// was already cached during metadata generation.
export async function PostRoute({ params }: { params: PostRouteParams }) {
  // Claims the request before the first read. Prisma 8 stamps every query with
  // a crypto.randomUUID() plan id, and Cache Components fails a prerender that
  // touches an uncached value, so an unclaimed database read aborts the
  // prerender. headers() alone does not claim it: partial prefetching serves
  // runtime data during the shell render.
  await connection();

  const { post, session } = await resolveCanonicalPost(params);

  const viewer = session?.user?.id ?? "";
  const ancestors = post.parentPostId
    ? await Promise.all([
        getPostAncestors(post.parentPostId, viewer),
        explicitContentEnabled(viewer),
      ]).then(([parents, includeExplicit]) =>
        postsForReader(parents, includeExplicit)
      )
    : [];

  const [detail, ...parents] = await withThreadReplyRestrictions(
    [post, ...ancestors],
    viewer
  );
  const authorUsername = post.user?.username || "unknown";
  const authorDisplayName =
    post.user?.displayName || post.user?.username || "Anonymous";
  const url = getPostUrl(post);
  const authorUrl = absoluteUrl(profilePath(authorUsername));

  const postJsonLd = buildSocialPostJsonLd({
    author: {
      name: authorDisplayName,
      url: authorUrl,
      username: authorUsername,
    },
    commentCount: post._count.comments,
    content: post.content,
    createdAt: post.createdAt,
    description: postDescription(post),
    headline: postTitle(post, 110),
    id: post.id,
    media: post.attachments,
    url,
    viewCount: post.viewCount,
  });

  const videos = post.attachments.filter((media) => media.type === "VIDEO");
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
      ...(post.community
        ? [
            {
              "@type": "ListItem",
              item: absoluteUrl(`/a/${post.community.slug}`),
              name: `a/${post.community.slug}`,
              position: 2,
            },
          ]
        : [
            {
              "@type": "ListItem",
              item: authorUrl,
              name: `@${authorUsername}`,
              position: 2,
            },
          ]),
      {
        "@type": "ListItem",
        item: url,
        name: postTitle(post, 40),
        position: 3,
      },
    ],
  };

  return (
    <>
      <JsonLd data={[postJsonLd, breadcrumbJsonLd]} />
      <ClientPost ancestors={parents} post={detail} userData={null}>
        {videos.length > 0 ? (
          <noscript>
            <nav
              aria-label="Watch videos"
              className="flex flex-wrap gap-4 px-4 py-3 text-sm"
            >
              {videos.map((media, index) => (
                <a
                  className="underline underline-offset-4"
                  key={media.id}
                  href={videoWatchPath(post.id, media.id)}
                >
                  Watch video {index + 1} ↗
                </a>
              ))}
            </nav>
          </noscript>
        ) : null}
      </ClientPost>
    </>
  );
}
