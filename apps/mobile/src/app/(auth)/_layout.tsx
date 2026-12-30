// Expo Router v57 auth group layout. Route group (auth) keeps URLs clean
// (/login, /signup, ...) while sharing the stack + signup state.
// Docs: https://docs.expo.dev/versions/v58.0.0/sdk/router/stack/

import { Stack } from "expo-router";
import { Platform } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { SignupStateProvider } from "@/features/auth/state/signup-state";
import { pageTransition } from "@/lib/interaction/navigation-motion";
import { useStartupPresented } from "@/lib/lifecycle/startup-context";
import { useAppTheme } from "@/theme";

export default function AuthGroupLayout() {
  const { theme } = useAppTheme();
  const presented = useStartupPresented();
  const reducedMotion = useReducedMotion();

  return (
    <SignupStateProvider>
      <Stack
        screenOptions={{
          ...pageTransition(presented, Platform.OS, reducedMotion),
          contentStyle: { backgroundColor: theme.containerBg },
          headerShown: false,
        }}
      >
        <Stack.Screen name="login" />
        <Stack.Screen name="login-error" />
        <Stack.Screen name="signup" />
        <Stack.Screen name="reset-password" />
        <Stack.Screen name="confirm-reset" />
        <Stack.Screen name="help" />
        <Stack.Screen name="verify-email" />
      </Stack>
    </SignupStateProvider>
  );
}
