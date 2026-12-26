import { Suspense } from "react";

import WorldPageSkeleton from "@/components/layouts/skeletons/world-page-skeleton";

import ClientWorld from "./client-world";

export const metadata = {
  description:
    "Discover news, science, technology and culture in one feed. Save stories or share them with friends.",

  title: "World",
};

export default function WorldPage() {
  return (
    <Suspense fallback={<WorldPageSkeleton />}>
      <ClientWorld />
    </Suspense>
  );
}
