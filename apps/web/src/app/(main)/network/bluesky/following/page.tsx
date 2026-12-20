import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { ExternalFollowingList } from "@/components/protocols/external-following-list";

export const metadata = { title: "Bluesky follows", robots: { index: false } };
export default function FollowingPage() {
  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 p-4">
      <Link
        href="/settings?tab=account"
        className="btn-3d-gray inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm"
      >
        <ArrowLeft className="size-4" />
        Account settings
      </Link>
      <Suspense fallback={<p>Loading followed accounts…</p>}>
        <ExternalFollowingList />
      </Suspense>
    </div>
  );
}
