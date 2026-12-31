import { siteConfig } from "@asm/ui/meta/site";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { GET as readDirectory } from "@/app/api/communities/route";
import JsonLd from "@/components/seo/json-ld";
import { readOptionalViewer } from "@/lib/auth/read-viewer";
import type { CommunityListResponse } from "@/lib/communities/client";
import { socialImage, socialPreview } from "@/lib/seo/social-preview";

import ClientComm from "./client-communities";

export const metadata: Metadata = {
  alternates: { canonical: "/communities" },
  description:
    "Find communities on asocialmedia and read public discussions from the Fediverse through Lemmy.",
  keywords: [
    "asocialmedia communities",
    "online communities",
    "topic communities",
    "forums",
    "discussion",
    "find a community",
    "community social network",
  ],
  twitter: socialPreview("communities").twitter,
  openGraph: {
    images: [socialImage("communities")],
    description:
      "Discover ASM communities and read federated discussions through Lemmy.",
    siteName: siteConfig.name,
    title: `Communities — ${siteConfig.name}`,
    type: "website",
    url: `${siteConfig.url}/communities`,
  },
  title: "Communities",
};

// The first directory page streams with the route. The client owns pagination and search.
export default function Page() {
  const itemListJsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    description:
      "Browse communities on asocialmedia, organised by topic and interest.",
    inLanguage: "en",
    isPartOf: {
      "@type": "WebSite",
      name: siteConfig.name,
      url: siteConfig.url,
    },
    name: "Communities on asocialmedia",
    url: `${siteConfig.url}/communities`,
  };

  // Home > Communities, matching the community page's deeper breadcrumb.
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
        item: `${siteConfig.url}/communities`,
        name: "Communities",
        position: 2,
      },
    ],
  };

  return (
    <Suspense>
      <JsonLd data={[itemListJsonLd, breadcrumbJsonLd]} />
      <DirectoryContent />
    </Suspense>
  );
}

async function DirectoryContent() {
  await connection();
  if (process.env.COMMUNITY_SERVER_PREFETCH === "false") {
    return <ClientComm />;
  }
  const viewer = await readOptionalViewer();
  if (viewer instanceof Response) {
    return <ClientComm />;
  }
  const response = await readDirectory(
    new Request(
      "https://asocialmedia.cc/api/communities?visibility=discoverable"
    )
  );
  const page = response.ok
    ? ((await response.json()) as CommunityListResponse)
    : undefined;
  return <ClientComm initial={page && { page, userId: viewer?.id ?? "" }} />;
}
