import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { BlueskyIcon } from "@/components/protocols/bluesky-icon";
import { ExternalFollowingList } from "@/components/protocols/external-following-list";

export const metadata = { title: "Bluesky follows", robots: { index: false } };
export default function FollowingPage() {
  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 p-4">
      <header className="grid grid-cols-[2.5rem_1fr_2.5rem] items-center gap-2">
        <Link
          href="/settings?tab=account"
          aria-label="Back to account settings"
          className="icon-btn-3d inline-flex size-10 items-center justify-center rounded-full"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="flex items-center justify-center gap-2 text-xl font-semibold">
          <BlueskyIcon tooltip={false} className="size-5 shrink-0" />
          Bluesky follows
        </h1>
      </header>
      <Suspense fallback={<p>Loading followed accounts…</p>}>
        <ExternalFollowingList />
      </Suspense>
    </div>
  );
}
