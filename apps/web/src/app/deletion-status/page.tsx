import type { Metadata } from "next";
import Link from "next/link";

import { socialPreview } from "@/lib/seo/social-preview";

import { DeletionStatus } from "./deletion-status";

export const metadata: Metadata = {
  ...socialPreview("deletion-status"),
  robots: { index: false, follow: false },
  title: "Account deletion status",
};

export default function Page() {
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-xl content-center gap-5 px-5 py-10">
      <DeletionStatus />
      <div className="text-muted-foreground flex justify-between text-sm">
        <Link href="/privacy">Privacy policy</Link>
        <Link href="/login">Back to sign in</Link>
      </div>
    </main>
  );
}
