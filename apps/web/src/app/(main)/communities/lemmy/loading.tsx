import { LemmyReaderSkeleton } from "@/components/communities/lemmy/skeleton";

export default function Loading() {
  return (
    <div className="relative isolate flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <LemmyReaderSkeleton />
    </div>
  );
}
