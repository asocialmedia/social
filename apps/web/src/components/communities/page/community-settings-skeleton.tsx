import { Skeleton } from "@asm/ui/shadui/skeleton";

import { SettingsCard } from "@/components/settings/settings-section-card";

export function CommunitySettingsSkeleton() {
  return (
    <main
      aria-busy="true"
      aria-label="Loading community settings"
      className="border-border/60 mx-auto flex min-w-0 flex-1 flex-col overflow-hidden bg-[hsl(var(--background-alt))] sm:border-x lg:max-w-5xl"
    >
      <div className="border-border/60 border-b">
        <div className="flex items-center justify-between px-4 py-4">
          <Skeleton className="size-10 rounded-full" />
          <Skeleton className="h-6 w-1/2 max-w-56" />
          <div className="size-10" />
        </div>
        <div className="flex gap-4 px-4 py-5">
          {["Profile", "Rules", "Access", "Moderation"].map((section) => (
            <Skeleton key={section} className="h-4 w-20" />
          ))}
        </div>
      </div>
      <div className="grid min-h-0 flex-1 items-start gap-4 overflow-hidden p-4 sm:p-6 xl:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="min-w-0 space-y-4">
          <div className="flex items-center gap-3">
            <Skeleton className="size-10 rounded-xl" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-3 w-2/3" />
            </div>
          </div>
          <SettingsCard className="overflow-hidden p-0 sm:p-0">
            <Skeleton className="h-36 w-full rounded-none sm:h-44" />
            <div className="flex items-start gap-4 px-4 pb-5 sm:px-6">
              <Skeleton className="ring-background -mt-14 size-28 shrink-0 rounded-3xl ring-4 sm:-mt-18 sm:size-36" />
              <div className="min-w-0 flex-1 space-y-3 pt-3">
                <Skeleton className="h-4 w-32 max-w-full" />
                <Skeleton className="h-11 w-full rounded-xl" />
                <Skeleton className="h-3 w-3/4" />
              </div>
            </div>
          </SettingsCard>
          <SettingsCard className="space-y-3">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-24 w-full rounded-xl" />
          </SettingsCard>
        </div>
        <SettingsCard className="hidden space-y-3 xl:block">
          <Skeleton className="size-11 rounded-xl" />
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-2/3" />
        </SettingsCard>
      </div>
      <div className="border-border/60 border-t px-4 py-3">
        <Skeleton className="ml-auto h-10 w-32 rounded-full" />
      </div>
    </main>
  );
}
