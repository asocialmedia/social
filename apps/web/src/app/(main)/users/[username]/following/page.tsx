import type { Metadata } from "next";
import { permanentRedirect } from "next/navigation";

import { socialPreview } from "@/lib/seo/social-preview";
import { profilePath } from "@/lib/users/profile-path";

export const metadata: Metadata = {
  ...socialPreview("following"),
  robots: {
    follow: false,
    index: false,
  },
};

interface PageProps {
  params: Promise<{ username: string }>;
}

export default async function FollowingPage(props: PageProps) {
  const params = await props.params;
  const { username } = params;
  permanentRedirect(`${profilePath(username)}/followers?tab=following`);
}
