import { useFonts } from "expo-font";
import { NavigationBar } from "expo-navigation-bar";

import "../global.css";
import type { NavigationState } from "expo-router";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useReducedMotion } from "react-native-reanimated";

import { ConnectivityIndicator } from "@/components/feedback/connectivity-indicator";
import { DialogHost } from "@/components/feedback/dialog-host";
import { ErrorBoundary } from "@/components/feedback/error-boundary";
import { StartupGate } from "@/components/feedback/startup-splash";
import { Toaster } from "@/components/feedback/toast";
import { InstallVerificationGate } from "@/features/auth/components/install-verification-gate";
import { SessionRevocationGuard } from "@/features/auth/components/session-revocation-guard";
import { InstallProvider } from "@/features/auth/state/install";
import { SessionProvider } from "@/features/auth/state/session";
import { ExternalAuthorPreview } from "@/features/feed/components/external-author-preview";
import { MediaPreviewLauncher } from "@/features/feed/components/media-preview-launcher";
import { MastodonSync } from "@/features/feed/state/mastodon-sync";
import { profileScreenLayout } from "@/features/home/components/profile-sidebar-layout";
import { NetworkSettingsSync } from "@/features/network/state/use-network-settings";
import { PushRegistrar } from "@/features/notifications/components/push-registrar";
import { loadInstallToken } from "@/lib/installation/install-credentials";
import { installFetchInterceptor } from "@/lib/installation/install-fetch";
import {
  mediaTransition,
  pageTransition,
  postMediaRoute,
  postEnterAnimation,
} from "@/lib/interaction/navigation-motion";
import { runAfterIdle } from "@/lib/lifecycle/after-idle";
import type { ResumeState } from "@/lib/lifecycle/app-resume";
import { ResumeGate, ResumeSaver } from "@/lib/lifecycle/resume-gate";
import {
  StartupPresentedContext,
  StartupResumePathContext,
} from "@/lib/lifecycle/startup-context";
import {
  prepareNativeStartup,
  warmRemainingCaches,
} from "@/lib/lifecycle/startup-native";
import { initTelemetry } from "@/lib/lifecycle/telemetry";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { OfflineSync } from "@/lib/offline/sync";
import { useAppTheme } from "@/theme";

import sofiaProBold from "../../assets/fonts/SofiaProSoftBold.ttf";
import sofiaProMed from "../../assets/fonts/SofiaProSoftMed.ttf";
import sofiaProReg from "../../assets/fonts/SofiaProSoftReg.ttf";

// Defer module evaluation as well as mounting. These overlays are not needed
// to display the restored screen and otherwise load their dependencies at boot.
const ComposerModal = lazy(async () => {
  const composerModule =
    await import("@/features/composer/components/composer-modal");
  return { default: composerModule.ComposerModal };
});
const SpotlightModal = lazy(async () => {
  const searchModule =
    await import("@/features/search/components/spotlight-modal");
  return { default: searchModule.SpotlightModal };
});
const UnreadMessageObserver = lazy(async () => {
  const observerModule =
    await import("@/features/messages/state/unread-message-observer");
  return { default: observerModule.UnreadMessageObserver };
});
const SupportGate = lazy(async () => {
  const supportModule =
    await import("@/features/support/components/support-gate");
  return { default: supportModule.SupportGate };
});

export const unstable_settings = { anchor: "index" };

void SplashScreen.preventAutoHideAsync();
SplashScreen.setOptions({ duration: 80, fade: true });
// Start disk reads while the router and fonts initialize. Headless workers
// never render this layout and do not need to load screen state.
const launch = prepareNativeStartup();

export default function RootLayout() {
  const { isDark, theme } = useAppTheme();
  const reducedMotion = useReducedMotion();

  const [loaded, error] = useFonts({
    SofiaProBold: sofiaProBold,
    SofiaProMed: sofiaProMed,
    SofiaProReg: sofiaProReg,
  });

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(theme.containerBg);
  }, [theme.containerBg]);

  // Non-critical init runs after the first paint so the bundle evaluates
  // and the navigator mounts before telemetry or SecureStore IO contend for
  // the JS thread. The fetch interceptor itself stays synchronous so no early
  // request escapes without it.
  useEffect(() => {
    installFetchInterceptor(getApiBaseUrl());
  }, []);

  const [resume, setResume] = useState<ResumeState | null>();
  const [fontFallback, setFontFallback] = useState(false);
  const [routeReady, setRouteReady] = useState(false);
  const [presented, setPresented] = useState(false);
  const mediaOptions = mediaTransition(presented, reducedMotion);
  const postAnimation = postEnterAnimation(
    presented,
    Platform.OS,
    reducedMotion
  );
  const markRouteReady = useCallback(() => setRouteReady(true), []);
  const markPresented = useCallback(() => setPresented(true), []);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const route = await launch;
      if (!cancelled) {
        setResume(route);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (loaded || error) {
      return;
    }
    const timer = setTimeout(() => setFontFallback(true), 2500);
    return () => clearTimeout(timer);
  }, [error, loaded]);

  // Mount non-critical overlays only after the actual startup handoff.
  const [deferredReady, setDeferredReady] = useState(false);
  useEffect(() => {
    if (!presented) {
      return;
    }
    return runAfterIdle(() => {
      initTelemetry();
      void loadInstallToken();
      warmRemainingCaches();
      setDeferredReady(true);
    });
  }, [presented]);

  if (resume === undefined || (!loaded && !error && !fontFallback)) {
    return null;
  }

  // Gesture-handler root: native gestures (the feed's Android pull) need it
  // above every screen.
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* Outermost boundary: a throw anywhere below, including a provider or
          the navigator itself, lands on a screen with a working Try Again
          instead of a blank window. */}
      <ErrorBoundary>
        <ThemeProvider value={isDark ? DarkTheme : DefaultTheme}>
          <StatusBar style={isDark ? "light" : "dark"} />
          {/* Keep an explicit base entry so immersive routes restore the bar on blur. */}
          <NavigationBar hidden={false} style={isDark ? "light" : "dark"} />
          {/* Install credential first: the session provider wraps every mutating
            auth call in it, so a fresh install is verified before signing in. */}
          <InstallProvider>
            <SessionProvider>
              <StartupPresentedContext.Provider value={presented}>
                <StartupResumePathContext.Provider
                  value={resume?.pathname ?? "/"}
                >
                  {routeReady ? null : (
                    <ResumeGate resume={resume} onReady={markRouteReady} />
                  )}
                  <ResumeSaver />
                  {/* Launch-time support check. The app it replaced downloaded a
                release APK and launched the system installer, which Play Store
                policy forbids; this asks the server whether the running build is
                still served and hands an out-of-date one to the store. Inside
                the session provider so the check shares the API base. Deferred
                past first paint: it is not needed to show cached content. */}
                  <Suspense fallback={null}>
                    {deferredReady ? <SupportGate /> : null}
                    {deferredReady ? <UnreadMessageObserver /> : null}
                  </Suspense>
                  {/* Native push registration + tap routing. Inside the session
                provider so it can react to sign-in/out. */}
                  <PushRegistrar />
                  <NetworkSettingsSync />
                  {deferredReady ? <MastodonSync /> : null}
                  {deferredReady ? <OfflineSync /> : null}
                  {deferredReady ? <ExternalAuthorPreview /> : null}
                  {/* Real-time session revocation listener (SSE stream). Terminates
                the local session immediately if revoked remotely or on 401. */}
                  <SessionRevocationGuard />
                  <ConnectivityIndicator />
                  <Stack
                    screenLayout={profileScreenLayout}
                    // Preserve covered screens while suspending their effects.
                    activityEnabled={1}
                    screenOptions={{
                      ...pageTransition(presented, Platform.OS, reducedMotion),
                      contentStyle: { backgroundColor: theme.containerBg },
                      headerShown: false,
                    }}
                  >
                    <Stack.Screen
                      name="index"
                      activityEnabled={false}
                      options={{ animation: "none" }}
                    />
                    <Stack.Screen
                      name="posts"
                      options={({ navigation, route }) => {
                        const state: NavigationState = navigation.getState();
                        const child = state.routes.find(
                          (entry) => entry.key === route.key
                        )?.state;
                        const screen =
                          child?.routes[child.index ?? child.routes.length - 1]
                            ?.name;
                        return screen === postMediaRoute ||
                          route.path?.includes("/media/")
                          ? mediaOptions
                          : { animation: postAnimation };
                      }}
                    />
                    <Stack.Screen
                      name="external-media"
                      options={mediaOptions}
                    />
                    <Stack.Screen
                      name="a/[slug]/posts/[postId]/media/[index]"
                      options={mediaOptions}
                    />
                    <Stack.Screen
                      name="external-post"
                      options={{ animation: postAnimation }}
                    />
                    <Stack.Screen name="notifications" />
                    <Stack.Screen name="bookmarks" />
                    {/* Messages is a nested stack of its own (see messages/_layout.tsx):
                    the conversation list, then one thread per conversation. Only
                    the group is registered here -- the thread lives inside that
                    layout, so naming it at this level would match no child. */}
                    <Stack.Screen name="messages" />
                    <Stack.Screen name="gusts" />
                    <Stack.Screen
                      name="camera"
                      options={{
                        animation:
                          presented && !reducedMotion
                            ? "fade_from_bottom"
                            : "none",
                        animationDuration: 250,
                        contentStyle: { backgroundColor: "#000000" },
                        presentation: "fullScreenModal",
                      }}
                    />
                    <Stack.Screen name="users/[username]" />
                    <Stack.Screen name="users/[username]/followers" />
                    <Stack.Screen name="users/[username]/following" />
                    <Stack.Screen name="discover" />
                    <Stack.Screen name="communities" />
                    <Stack.Screen
                      name="communities/create"
                      options={{ animation: "none" }}
                    />
                    <Stack.Screen name="a/[slug]" />
                    <Stack.Screen
                      name="a/[slug]/chat"
                      options={{ animation: "none" }}
                    />
                    <Stack.Screen
                      name="a/[slug]/chat/[channel-id]"
                      options={{ animation: "none" }}
                    />
                    <Stack.Screen
                      name="a/[slug]/chat/[channel-id]/threads/[thread-id]"
                      options={{ animation: "none" }}
                    />
                    <Stack.Screen
                      name="legal/[document]"
                      options={{
                        animation:
                          presented && !reducedMotion ? "fade" : "none",
                        contentStyle: { backgroundColor: "transparent" },
                        presentation: "transparentModal",
                      }}
                    />
                    <Stack.Screen name="hashtag/[tag]" />
                    <Stack.Screen name="world" />
                    <Stack.Screen name="hackernews" />
                    <Stack.Screen name="settings" />
                    <Stack.Screen
                      name="(auth)"
                      options={{
                        animation: "none",
                      }}
                    />
                  </Stack>
                  {/* Shown only when a mutating request needs the install credential
                and none is stored yet, so browsing never pays the cost. */}
                  <InstallVerificationGate
                    sitekey={process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY}
                  />
                  {/* The post composer (opened from the dock's + and Respond) and
                  the app-wide toast stack. Deferred past first paint. */}
                  <Suspense fallback={null}>
                    {deferredReady ? <ComposerModal /> : null}
                  </Suspense>
                  {/* Floating spotlight search modal, matching web's SpotlightProvider. */}
                  <Suspense fallback={null}>
                    {deferredReady ? <SpotlightModal /> : null}
                  </Suspense>
                  <MediaPreviewLauncher />
                  <Toaster />
                  <DialogHost />
                  <StartupGate ready={routeReady} onPresented={markPresented} />
                </StartupResumePathContext.Provider>
              </StartupPresentedContext.Provider>
            </SessionProvider>
          </InstallProvider>
        </ThemeProvider>
      </ErrorBoundary>
    </GestureHandlerRootView>
  );
}
