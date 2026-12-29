"use client";

import { usePathname, useSearchParams } from "next/navigation";
import type React from "react";
import { useState } from "react";

import { PostCacheRepair } from "@/components/posts/effects/post-cache-repair";

import { ProfileSidebarHost } from "../navigation/mobile/profile-sidebar-host";
import { isPostMediaRoute } from "./post-media-route";

export function MainShell({
  children,
  sidebar,
}: {
  children: React.ReactNode;
  sidebar: React.ReactNode;
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const bare =
    isPostMediaRoute(pathname, searchParams) ||
    pathname === "/camera" ||
    pathname.startsWith("/camera/");

  if (bare) {
    return (
      <div className="fixed inset-0 z-0 h-dvh w-full overflow-hidden overscroll-none bg-black">
        {children}
      </div>
    );
  }

  return (
    <>
      <PostCacheRepair />
      <div
        ref={setHost}
        data-sidebar-reveal=""
        className="bg-background relative flex h-dvh overflow-hidden"
      >
        {sidebar}
        <div
          data-sidebar-page=""
          className="flex min-w-0 flex-1 items-stretch bg-[hsl(var(--background-alt))]"
        >
          <ProfileSidebarHost.Provider value={host}>
            {children}
          </ProfileSidebarHost.Provider>
        </div>
      </div>
    </>
  );
}
