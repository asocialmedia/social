import {
  and,
  getUserCommunityRoles,
  getUserDataQuery,
  getUserProfileSummary,
  mapUserData,
  prisma,
  resolveUsername,
  SYSTEM_MODERATION_USER_ID,
} from "@asm/db";
import { siteConfig } from "@asm/ui/meta/site";
import type { Metadata } from "next";
import { cacheLife } from "next/cache";
import { notFound, permanentRedirect } from "next/navigation";
import { connection } from "next/server";
import { cache, Suspense } from "react";

import ProfileSkeleton from "@/components/layouts/skeletons/profile-skeleton";
import JsonLd from "@/components/seo/json-ld";
import { getUserData } from "@/hooks/users/use-user-data";
import { getSessionFromApi } from "@/lib/auth/session";
import {
  crawlPostHref,
  getRecentPostDataForCrawl,
} from "@/lib/posts/server-feed";
import { absoluteUrl, excerpt } from "@/lib/seo/seo";
import { socialImage } from "@/lib/seo/social-preview";
import { profilePath } from "@/lib/users/profile-path";

import ClientProfile from "./client-profile";

interface PageProps {
  params: Promise<{ username: string }>;
}

const getUser = cache(async (username: string, loggedInUserId: string) => {
  const resolvedUsername = await resolveUsername(username);
  if (!resolvedUsername) {
    notFound();
  }

  const userRow = await getUserDataQuery(prisma.orm, loggedInUserId)
    .where((candidate) =>
      and(candidate.id.eq(resolvedUsername.id), candidate.banned.eq(false))
    )
    .first();
  const user = userRow ? mapUserData(userRow) : null;

  if (!user) {
    notFound();
  }

  // The system moderation persona has no public profile.
  if (user.id === SYSTEM_MODERATION_USER_ID) {
    notFound();
  }

  const summary = await getUserProfileSummary(
    prisma.orm,
    user.id,
    loggedInUserId
  );
  return {
    redirectToCurrentUsername: resolvedUsername.isAlias,
    user: { ...user, ...summary },
  };
});

// Metadata never varies by viewer, so it reads through a cached scope instead
// of touching the session's connection() - keeping generateMetadata
// prerenderable instead of blocking the route's metadata on request data.
async function getMetadataUser(username: string) {
  "use cache";
  cacheLife("hours");

  const resolvedUsername = await resolveUsername(username);
  if (!resolvedUsername) {
    return null;
  }

  const userRow = await getUserDataQuery(prisma.orm, "")
    .where((candidate) =>
      and(candidate.id.eq(resolvedUsername.id), candidate.banned.eq(false))
    )
    .first();
  const user = userRow ? mapUserData(userRow) : null;

  if (!user || user.id === SYSTEM_MODERATION_USER_ID) {
    return null;
  }
  return {
    ...user,
    canonicalUsername: resolvedUsername.username,
    isAlias: resolvedUsername.isAlias,
  };
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const params = await props.params;
  const { username } = params;
  const user = await getMetadataUser(username);

  if (!user) {
    notFound();
  }

  if (user.isAlias) {
    permanentRedirect(profilePath(user.canonicalUsername));
  }

  const title = `${user.displayName} (@${user.username})`;
  const bio = user.bio?.trim();
  const description =
    bio && bio.length >= 25
      ? excerpt(bio, 160)
      : `${user.displayName || user.username} (@${user.username}) on asocialmedia — ${bio ? `${bio}. ` : ""}Join the conversation, read their eddies, and follow along.`;
  const url = absoluteUrl(profilePath(user.username));
  // Avatar is streamed through the app proxy (buckets are private).
  const avatar = user.avatarUrl
    ? absoluteUrl(`/api/users/avatar/${user.id}/image`)
    : null;

  const ogImageUrl = absoluteUrl(
    `${profilePath(user.username)}/opengraph-image`
  );

  return {
    alternates: { canonical: profilePath(user.username) },
    description,
    openGraph: {
      description,
      images: [
        {
          alt: title,
          height: 630,
          url: ogImageUrl,
          width: 1200,
        },
        ...(avatar ? [{ alt: title, url: avatar }] : []),
        socialImage("profile"),
      ],
      locale: siteConfig.locale,
      siteName: siteConfig.name,
      title,
      type: "profile",
      url,
      username: user.username,
    },
    title,
    twitter: {
      card: "summary_large_image",
      creator: `@${user.username}`,
      description,
      images: [ogImageUrl],
      title,
    },
  };
}

export default function Page(props: PageProps) {
  return (
    <Suspense fallback={<ProfileSkeleton />}>
      <ProfileContent params={props.params} />
    </Suspense>
  );
}

async function ProfileContent({ params }: PageProps) {
  await connection();
  const { username } = await params;
  const session = await getSessionFromApi();

  const [resolvedUser, loggedInUserData] = await Promise.all([
    getUser(username, session?.user?.id ?? ""),
    session?.user ? getUserData(session.user.id) : Promise.resolve(null),
  ]);

  if (resolvedUser.redirectToCurrentUsername) {
    permanentRedirect(profilePath(resolvedUser.user.username));
  }
  const userData = resolvedUser.user;

  if (session?.user && !loggedInUserData) {
    notFound();
  }

  const profileUrl = absoluteUrl(profilePath(userData.username));
  // Avatar is streamed through the app proxy (buckets are private).
  const avatar = userData.avatarUrl
    ? absoluteUrl(`/api/users/avatar/${userData.id}/image`)
    : null;

  const profileJsonLd = {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    dateCreated: userData.createdAt.toISOString(),
    inLanguage: "en",
    mainEntity: {
      "@type": "Person",
      alternateName: `@${userData.username}`,
      description: userData.bio ?? undefined,
      image: avatar ?? undefined,
      name: userData.displayName,
      url: profileUrl,
    },
    url: profileUrl,
  };

  // Crawlable recent posts from this user - visible in SSR HTML so
  // profile pages link to post URLs without JS.
  const [recentPosts, communityRoles] = await Promise.all([
    session?.user
      ? Promise.resolve([])
      : getRecentPostDataForCrawl(12, { userId: userData.id }),
    getUserCommunityRoles(userData.id),
  ]);

  const itemListJsonLd =
    recentPosts.length > 0
      ? {
          "@context": "https://schema.org",
          "@type": "ItemList",
          itemListElement: recentPosts.map((post, index) => ({
            "@type": "ListItem",
            position: index + 1,
            // Match the canonical paths used by the existing profile post cards.
            url: crawlPostHref(post),
          })),
          name: `Posts by @${userData.username}`,
        }
      : null;

  return (
    <>
      <JsonLd
        data={itemListJsonLd ? [profileJsonLd, itemListJsonLd] : profileJsonLd}
      />
      <ClientProfile
        initialGuestPosts={session?.user ? undefined : recentPosts}
        communityRoles={communityRoles}
        loggedInUserData={loggedInUserData}
        userData={userData}
      />
    </>
  );
}
