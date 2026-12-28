import type { Metadata } from "next";
import { Suspense } from "react";

import LemmyReader from "@/components/communities/lemmy/reader";

import Loading from "./loading";

export const metadata: Metadata = {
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
