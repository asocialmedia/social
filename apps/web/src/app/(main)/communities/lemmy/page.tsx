import type { Metadata } from "next";
import { Suspense } from "react";

import LemmyReader from "@/components/communities/lemmy/reader";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: "Lemmy · Communities",
};

export default function Page() {
  return (
    <Suspense>
      <LemmyReader />
    </Suspense>
  );
}
