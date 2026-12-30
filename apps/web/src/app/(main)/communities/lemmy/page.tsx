import type { Metadata } from "next";
import { Suspense } from "react";

import LemmyReader from "@/components/communities/lemmy/reader";
import { socialPreview } from "@/lib/seo/social-preview";

import Loading from "./loading";

export const metadata: Metadata = {
  ...socialPreview("lemmy"),
  robots: { index: false, follow: false },
  title: "Lemmy · Communities",
};

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <LemmyReader />
    </Suspense>
  );
}
