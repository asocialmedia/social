import { useIsFocused } from "expo-router";
import { createContext, useCallback, useMemo, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { Platform, useWindowDimensions } from "react-native";

import {
  SidebarReveal,
  useSidebarBack,
} from "@/components/surface/sidebar-reveal";
import { useSessionContext } from "@/features/auth/state/session";
import { haptic } from "@/lib/interaction/haptics";

import { usesProfileSidebar } from "./profile-utils";
import { UserProfilePopup } from "./user-profile-popup";

export const ProfileSidebarContext = createContext<(() => void) | null>(null);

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
    <ProfileSidebarLayout home={route.name === "index"}>
      {children}
    </ProfileSidebarLayout>
  ) : (
    children
  );
}

function ProfileSidebarLayout({
  children,
  home,
}: {
  children: ReactNode;
  home: boolean;
}) {
  const { width } = useWindowDimensions();
  const { user } = useSessionContext();
  const focused = useIsFocused();
  const accountId = usesProfileSidebar(width) ? user?.id : undefined;
  const preload = Platform.OS === "android" && home && focused && !!accountId;
  const [openAccount, setOpenAccount] = useState<string | null>(null);
  const open = focused && !!openAccount && openAccount === accountId;
  if (openAccount && !open) {
    setOpenAccount(null);
  }
  const show = useCallback(() => {
    if (accountId) {
      setOpenAccount(accountId);
    }
  }, [accountId]);
  const close = useCallback(() => setOpenAccount(null), []);
  useSidebarBack(open, close);
  const onOpenChange = useCallback(
    (next: boolean) => {
      if (next) {
        show();
        haptic("drawer");
      } else {
        close();
      }
    },
    [close, show]
  );
  const drawer = useMemo(
    () =>
      accountId ? (
        <UserProfilePopup
          key={accountId}
          drawer
          onClose={close}
          userId={accountId}
        />
      ) : null,
    [accountId, close]
  );

  return (
    <ProfileSidebarContext.Provider value={accountId ? show : null}>
      <SidebarReveal
        enabled={false}
        openFromPager={home && focused && !!accountId}
        open={open}
        onOpenChange={onOpenChange}
        side="left"
        preload={preload}
        sidebar={drawer}
      >
        {children}
      </SidebarReveal>
    </ProfileSidebarContext.Provider>
  );
}
