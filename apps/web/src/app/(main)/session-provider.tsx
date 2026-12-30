"use client";

import { useEddieSession } from "@asm/ui/lib/eddie-session";
import { useLayoutEffect } from "react";
import type React from "react";

import { FeedCacheProvider } from "@/components/feeds/feed-cache-provider";
import { NetworkSettingsSync } from "@/components/feeds/network-settings-sync";
import { selectFeedbackViewer } from "@/components/recommendations/recommendation-tracker";
import { SessionContext } from "@/lib/auth/session-context";
import type { SessionContextValue } from "@/lib/auth/session-context";

export { useSession } from "@/lib/auth/session-context";

export default function SessionProvider({
  children,
  value,
}: React.PropsWithChildren<{ value: SessionContextValue | null }>) {
  useEddieSession(value?.user?.id);
  const viewerId = value?.user?.id;
  const login = value?.session?.id;
  useLayoutEffect(() => {
    selectFeedbackViewer(viewerId, login);
  }, [viewerId, login]);
  return (
    <SessionContext.Provider value={value}>
      <FeedCacheProvider
        key={value?.session?.id ?? "guest"}
        sessionStart={String(value?.session?.createdAt ?? "guest")}
        viewer={value?.user?.id ?? "guest"}
      >
        <NetworkSettingsSync />
        {children}
      </FeedCacheProvider>
    </SessionContext.Provider>
  );
}
