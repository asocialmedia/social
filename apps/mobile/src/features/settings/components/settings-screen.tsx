// The settings screen: web's three tabs (profile / account / security) over one
// route. Web renders a desktop sidebar and keeps the active tab in `?tab=`;
// native mirrors the mobile web layout: the top bar, the shared tab strip, the
// mobile search row, then the active tab's scroll content and the bottom dock.
//
// The tab strip is the same `FeedTabs` every other tabbed page uses (so its
// height matches), and the five tabs live inside a retained pager, so a tab
// change or a horizontal swipe swaps only the content. The route param is kept
// in sync with `router.setParams`, which updates in place and never remounts
// the screen, so switching tabs no longer refreshes the header, search or data.
import { useLocalSearchParams, useRouter } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import type { ScrollViewInstance as ScrollViewType } from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { FeedTabs } from "@/features/feed/components/feed-tabs";
import { MobileBottomNav } from "@/features/home/components/mobile-bottom-nav";
import { MobileHeader } from "@/features/home/components/mobile-header";
import { NetworkTab } from "@/features/network/components/network-tab";
import { haptic } from "@/lib/interaction/haptics";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { fetchSecurityState } from "../lib/security-api";
import { scrollToSection } from "../lib/settings-scroll";
import { resolveSettingsTab, SETTINGS_TAB_DEFS } from "../lib/settings-tabs";
import type { SettingsTab } from "../lib/settings-tabs";
import {
  accountFactsFrom,
  withLinkedAccounts,
} from "../lib/settings-view-model";
import type { LinkedAccountInfo } from "../lib/settings-view-model";
import { AccountTab } from "./account-tab";
import { PersonalizationTab } from "./personalization-tab";
import { PrivacyTab } from "./privacy-tab";
import { ProfileTab } from "./profile-tab";
import { SecurityTab } from "./security-tab";
import { SettingsPager } from "./settings-pager";
import { SettingsSearch } from "./settings-search";
import {
  SettingsCardSkeleton,
  SettingsHeaderSkeleton,
} from "./settings-skeleton";

const MemoProfileTab = memo(ProfileTab);
const MemoAccountTab = memo(AccountTab);
const MemoPrivacyTab = memo(PrivacyTab);
const MemoSecurityTab = memo(SecurityTab);
const MemoPersonalizationTab = memo(PersonalizationTab);

export function SettingsScreen() {
  const { theme } = useAppTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{
    account_error?: string | string[];
    account_success?: string | string[];
    section?: string | string[];
    tab?: string | string[];
  }>();
  const { refresh, user } = useSessionContext();
  const tab = resolveSettingsTab(
    params.tab,
    params.account_error !== undefined || params.account_success !== undefined
  );
  const activeIndex = Math.max(
    0,
    SETTINGS_TAB_DEFS.findIndex((def) => def.value === tab)
  );

  // One scroll ref per tab, so a section scroll targets the right ScrollView
  // even while the other tabs stay mounted in the pager.
  const scrollRefs = useMemo(
    () => ({
      account: { current: null as ScrollViewType | null },
      network: { current: null as ScrollViewType | null },
      personalization: { current: null as ScrollViewType | null },
      privacy: { current: null as ScrollViewType | null },
      profile: { current: null as ScrollViewType | null },
      security: { current: null as ScrollViewType | null },
    }),
    []
  );

  // Session-derived facts are computed during render; the server-side security
  // facts web's `settings/page.tsx` reads (verified TOTP row, linked accounts,
  // password presence) are fetched and merged once.
  const baseFacts = useMemo(() => accountFactsFrom(user), [user]);
  const [securityState, setSecurityState] = useState<{
    hasAuthenticatorApp: boolean;
    linked: LinkedAccountInfo | null;
    ownerId: string;
  } | null>(null);
  const currentOwnerId = user?.id ?? null;
  const activeSecurityState =
    currentOwnerId && securityState?.ownerId === currentOwnerId
      ? securityState
      : null;
  const linked = activeSecurityState?.linked ?? null;
  const hasAuthenticatorApp = activeSecurityState?.hasAuthenticatorApp ?? false;
  const securityLoaded = Boolean(activeSecurityState);
  const facts = useMemo(
    () => (linked ? withLinkedAccounts(baseFacts, linked) : baseFacts),
    [baseFacts, linked]
  );
  const [accountsToken, setAccountsToken] = useState(0);
  const scrollCleanupRef = useRef<(() => void) | null>(null);
  const previousTabRef = useRef(tab);

  const section = Array.isArray(params.section)
    ? params.section[0]
    : params.section;

  useEffect(() => {
    if (!currentOwnerId) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const state = await fetchSecurityState({
        apiBase: getApiBaseUrl(),
        cookie: (await authClient.getCookie()) ?? "",
      });
      if (cancelled) {
        return;
      }
      setSecurityState((previous) => {
        if (!state) {
          return previous?.ownerId === currentOwnerId ? previous : null;
        }
        return {
          hasAuthenticatorApp: state.hasAuthenticatorApp,
          linked: {
            hasPassword: state.hasPassword,
            linkedProviders: state.linkedProviders,
          },
          ownerId: currentOwnerId,
        };
      });
    })();
    return () => {
      cancelled = true;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- accountsToken re-reads after a link/unlink
  }, [currentOwnerId, accountsToken]);

  useEffect(
    () => () => {
      scrollCleanupRef.current?.();
      scrollCleanupRef.current = null;
    },
    []
  );

  // Dismiss any focused input when switching tabs so the keyboard never stays
  // bound to an offscreen, accessibility-hidden page.
  useEffect(() => {
    if (previousTabRef.current !== tab) {
      previousTabRef.current = tab;
      Keyboard.dismiss();
    }
  }, [tab]);

  const onChanged = useCallback(() => {
    void refresh();
    setAccountsToken((token) => token + 1);
  }, [refresh]);

  // `setParams` updates the current route in place: the screen, header and
  // search never remount, only the pager's active page changes.
  const goToTab = useCallback(
    (next: SettingsTab, sectionId?: string) => {
      scrollCleanupRef.current?.();
      scrollCleanupRef.current = null;
      router.setParams({ section: sectionId ?? "", tab: next });
      if (sectionId) {
        scrollCleanupRef.current = scrollToSection(sectionId, scrollRefs);
      }
    },
    [router, scrollRefs]
  );

  const navigateToAccount = useCallback(
    () => goToTab("account", "settings-username"),
    [goToTab]
  );

  const handleIndexChange = useCallback(
    (index: number) => {
      const def = SETTINGS_TAB_DEFS[index];
      if (def && def.value !== tab) {
        haptic();
        router.setParams({ section: "", tab: def.value });
      }
    },
    [router, tab]
  );

  // A deep link (or a search selection) carries a section; scroll once the tab
  // that owns it has rendered. The retry loop inside scrollToSection handles
  // the layout race.
  useEffect(() => {
    if (!section) {
      return;
    }
    const cancel = scrollToSection(section, scrollRefs);
    scrollCleanupRef.current = cancel;
    return () => {
      cancel();
      if (scrollCleanupRef.current === cancel) {
        scrollCleanupRef.current = null;
      }
    };
  }, [section, scrollRefs]);

  const userForHeader = user
    ? {
        id: user.id,
        image: user.image,
        username: user.username ?? user.name,
      }
    : null;

  const securityReady = securityLoaded || !user;

  return (
    <View style={[styles.root, { backgroundColor: theme.containerBg }]}>
      {/* Web: MobileTopBar onBack. Settings has no parent route, so back
          returns through history, or home when opened directly. */}
      <MobileHeader
        hideOnScroll={false}
        onBack={() => {
          if (router.canGoBack()) {
            router.back();
          } else {
            router.replace("/");
          }
        }}
        user={userForHeader}
      />
      <View style={styles.chrome}>
        <FeedTabs
          active={tab}
          scrollable
          alignment="start"
          onChange={(next) => goToTab(next)}
          tabs={SETTINGS_TAB_DEFS}
        />
        <View
          style={[styles.searchRow, { borderBottomColor: theme.cardBorder }]}
        >
          <SettingsSearch activeTab={tab} onNavigate={goToTab} />
        </View>
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.pagerWrap}
      >
        <SettingsPager
          activeIndex={activeIndex}
          onIndexChange={handleIndexChange}
        >
          <MemoProfileTab
            key={user?.id ?? "guest"}
            onChanged={onChanged}
            onNavigateToAccount={navigateToAccount}
            scrollRef={scrollRefs.profile}
            user={user}
          />
          <MemoAccountTab
            key={user?.id ?? "guest"}
            facts={facts}
            onChanged={onChanged}
            scrollRef={scrollRefs.account}
          />
          <MemoPrivacyTab
            key={user?.id ?? "guest"}
            onChanged={onChanged}
            scrollRef={scrollRefs.privacy}
          />
          {securityReady ? (
            <MemoSecurityTab
              active={tab === "security"}
              key={user?.id ?? "guest"}
              email={facts.email}
              emailVerified={facts.emailVerified}
              hasAuthenticatorApp={hasAuthenticatorApp}
              scrollRef={scrollRefs.security}
              twoFactorEnabled={user?.twoFactorEnabled === true}
            />
          ) : (
            <ScrollView
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.securitySkeleton}
              showsVerticalScrollIndicator={false}
            >
              <SettingsHeaderSkeleton />
              <SettingsCardSkeleton fields={2} />
              <SettingsCardSkeleton fields={1} />
            </ScrollView>
          )}
          <MemoPersonalizationTab scrollRef={scrollRefs.personalization} />
          <NetworkTab scrollRef={scrollRefs.network} />
        </SettingsPager>
      </KeyboardAvoidingView>

      <MobileBottomNav />
    </View>
  );
}

export default SettingsScreen;

const styles = StyleSheet.create({
  chrome: { zIndex: 20 },
  pagerWrap: { flex: 1 },
  root: { flex: 1 },
  // Web's mobile search row: `flex items-center gap-2 border-b px-3 py-2`.
  searchRow: {
    alignItems: "center",
    borderBottomWidth: 1,
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    zIndex: 50,
  },
  securitySkeleton: { gap: 18, padding: 16, paddingBottom: 96 },
});
