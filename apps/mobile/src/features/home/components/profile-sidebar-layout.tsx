import { useIsFocused } from "expo-router";
import { createContext, useCallback, useMemo, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { useWindowDimensions } from "react-native";

import {
  SidebarReveal,
  useSidebarBack,
} from "@/components/surface/sidebar-reveal";
import { useSessionContext } from "@/features/auth/state/session";

import { usesProfileSidebar } from "./profile-utils";
import { UserProfilePopup } from "./user-profile-popup";

export const ProfileSidebarContext = createContext<{
  open: boolean;
  show: () => void;
} | null>(null);

// Only screens with a MobileHeader need a second plane behind the page.
const headerScreens = new Set([
  "index",
  "world",
  "hashtag/[tag]",
  "hackernews",
  "settings",
  "a/[slug]",
  "communities",
  "communities/lemmy",
  "users/[username]/followers",
  "users/[username]/following",
  "messages",
  "discover",
]);

export function profileScreenLayout({
  children,
  route,
}: {
  children: ReactElement;
  route: { name: string };
}) {
  return headerScreens.has(route.name) ? (
    <ProfileSidebarLayout>{children}</ProfileSidebarLayout>
  ) : (
    children
  );
}

function ProfileSidebarLayout({ children }: { children: ReactNode }) {
  const { width } = useWindowDimensions();
  const { user } = useSessionContext();
  const focused = useIsFocused();
  const [account, setAccount] = useState<string | null>(null);
  const accountId = usesProfileSidebar(width) ? user?.id : undefined;
  const show = useCallback(() => setAccount(accountId ?? null), [accountId]);
  const open = Boolean(accountId && account === accountId && focused);
  if (account && !open) {
    setAccount(null);
  }
  const close = useCallback(() => setAccount(null), []);
  useSidebarBack(open, close);
  const sidebar = useMemo(
    () => (accountId ? { open, show } : null),
    [accountId, open, show]
  );

  return (
    <ProfileSidebarContext.Provider value={sidebar}>
      <SidebarReveal
        enabled={false}
        open={open}
        onOpenChange={(next) => (next ? show() : close())}
        side="left"
        sidebar={
          user ? (
            <UserProfilePopup drawer onClose={close} userId={user.id} />
          ) : null
        }
      >
        {children}
      </SidebarReveal>
    </ProfileSidebarContext.Provider>
  );
}
