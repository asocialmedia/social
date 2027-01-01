import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Mail,
  ShieldCheck,
  XCircle,
} from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import type { TextInputInstance } from "react-native";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";

import asmLogo from "@/assets/images/asm.png";
import loginBgImage from "@/assets/images/login-image.jpg";
import { Spinner3D } from "@/components/feedback/spinner-3d";
import { toast } from "@/components/feedback/toast";
import { GoogleIcon } from "@/components/icons/google-icon";
import { RedditIcon } from "@/components/icons/reddit-icon";
import { AuthPrimaryButton } from "@/features/auth/components/auth-primary-button";
import { OtpInput } from "@/features/auth/components/otp-input";
import { authClient } from "@/features/auth/lib/auth-client";
import {
  describeAuthError,
  describeOAuthRedirectError,
} from "@/features/auth/lib/auth-errors";
import type { TwoFactorMethod } from "@/features/auth/lib/two-factor";
import {
  TWO_FACTOR_METHODS,
  isTwoFactorCodeReady,
  normalizeTwoFactorCode,
  twoFactorMethodCopy,
  twoFactorMethodLabel,
} from "@/features/auth/lib/two-factor";
import { useSessionContext } from "@/features/auth/state/session";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import {
  ERROR_SHADOWS,
  ICON_BUTTON_SHADOWS_DARK,
  ICON_BUTTON_SHADOWS_LIGHT,
  INPUT_ERROR_SHADOWS,
  INPUT_FOCUS_SHADOWS,
  INPUT_SHADOWS,
  SOCIAL_PRESSED_SHADOWS,
  SOCIAL_SHADOWS,
  useAppTheme,
} from "@/theme";

function getPressedBg(
  pressed: boolean,
  defaultBg: string,
  pressedBg: string
): string {
  return pressed ? pressedBg : defaultBg;
}

function getInputShadow(hasError: boolean, isFocused: boolean): string {
  if (hasError) {
    return INPUT_ERROR_SHADOWS;
  }
  return isFocused ? INPUT_FOCUS_SHADOWS : INPUT_SHADOWS;
}

// Method chip glyphs, so the challenge body stays branch-free.
const TWO_FACTOR_METHOD_ICONS = {
  backup: ShieldCheck,
  email: Mail,
  totp: KeyRound,
} as const;

export default function LoginScreen() {
  const { isDark, theme } = useAppTheme();
  const router = useRouter();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isFocusedUser, setIsFocusedUser] = useState(false);
  const [isFocusedPass, setIsFocusedPass] = useState(false);
  const [isFocusedBackup, setIsFocusedBackup] = useState(false);
  const { isSigningOut, signIn, signInPasskey, signInSocial } =
    useSessionContext();
  // A failed provider callback deep-links back here as /login?error=<code>
  // (mirrors the web's /login/error page). A cold start lands with the param
  // already set, so it seeds the banner; while the screen is up, the session
  // provider captures the same URL itself and returns the message directly.
  const { error: redirectErrorCode, reason } = useLocalSearchParams<{
    error?: string;
    reason?: string;
  }>();
  const [error, setError] = useState<string | null>(() => {
    if (reason === "session-ended") {
      return "Your session ended. Please sign in again.";
    }
    return describeOAuthRedirectError(redirectErrorCode);
  });
  const [loginPending, setLoginPending] = useState(false);
  const isLoading = loginPending || isSigningOut;
  const [activeSocial, setActiveSocial] = useState<
    "google" | "reddit" | "passkey" | null
  >(null);
  // Inline 2FA challenge (mirrors web InlineTwoFactorForm copy).
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [twoFactorMethod, setTwoFactorMethod] =
    useState<TwoFactorMethod>("totp");
  const [code, setCode] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  // Web's "Trust this device for 30 days" checkbox, passed to every verify
  // call so a checked box actually sticks.
  const [trustDevice, setTrustDevice] = useState(false);
  // Synchronous twin of isVerifying: state commits on the next render, so a
  // second tap in the same frame would slip past the state guard and fire a
  // duplicate send/verify. The ref closes that window for both entry points.
  const verifyingRef = useRef(false);
  const loginSubmittingRef = useRef(false);
  const mountedRef = useRef(true);
  const passwordInputRef = useRef<TextInputInstance | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const shakeTranslateX = useSharedValue(0);

  const animatedShakeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shakeTranslateX.value }],
  }));

  const triggerShake = useCallback(() => {
    // oxlint-disable-next-line react/immutability
    shakeTranslateX.value = withSequence(
      withTiming(-10, { duration: 50 }),
      withTiming(10, { duration: 50 }),
      withTiming(-8, { duration: 50 }),
      withTiming(8, { duration: 50 }),
      withTiming(-4, { duration: 50 }),
      withTiming(0, { duration: 50 })
    );
  }, [shakeTranslateX]);

  const handleLogin = useCallback(async () => {
    if (loginSubmittingRef.current || isSigningOut) {
      return;
    }
    if (!username.trim() || !password.trim()) {
      setError("Invalid username/email or password");
      triggerShake();
      return;
    }

    setError(null);
    setTwoFactorRequired(false);
    // No human check here (Turnstile is signup-only); the session provider
    // only shows the install gate if the server explicitly demands a token,
    // and resumes the request afterwards, so the spinner stays on until it
    // settles.
    loginSubmittingRef.current = true;
    setLoginPending(true);
    const result = await signIn(username, password);
    loginSubmittingRef.current = false;
    if (!mountedRef.current) {
      return;
    }
    setLoginPending(false);
    if (result.ok) {
      // Web raises the welcome toast before `window.location.assign("/")`, and
      // the order matters here too: the toaster is mounted at the app root so it
      // outlives this screen, but raising first is what keeps the toast from
      // racing the unmount.
      toast({
        description: "You're in! Let's get this bread!",
        duration: 3000,
        title: `Welcome back, ${
          username.includes("@") ? username.split("@")[0] : username
        }!`,
      });
      router.replace("/");
      return;
    }
    if ("twoFactor" in result) {
      setTwoFactorRequired(true);
      setCode("");
      setEmailSent(false);
      return;
    }
    if ("cancelled" in result) {
      return;
    }
    setError(result.error);
    triggerShake();
    // Web raises this from `handleLoginError`
    // (`apps/web/src/components/auth/forms/login-form.tsx`), which also marks
    // both fields when the credentials are what failed. The inline error alone
    // leaves a wrong password looking like a static label.
    toast({
      description: result.error,
      duration: 5000,
      title: "Login Failed",
      variant: "destructive",
    });
  }, [isSigningOut, router, signIn, password, triggerShake, username]);

  const handleSendEmailCode = useCallback(async () => {
    if (verifyingRef.current) {
      return;
    }
    verifyingRef.current = true;
    setIsVerifying(true);
    setError(null);
    try {
      const result = await authClient.twoFactor.sendOtp({ trustDevice });
      if (!mountedRef.current) {
        verifyingRef.current = false;
        return;
      }
      if (result.error) {
        setError(
          describeAuthError(
            result.error,
            "We couldn't send a security code. Try again."
          ).message
        );
      } else {
        setEmailSent(true);
        toast({
          description: "Check your inbox for your six-digit security code.",
          title: "Security code sent",
        });
      }
    } catch {
      if (mountedRef.current) {
        setError("We couldn't send a security code. Try again.");
      }
    }
    verifyingRef.current = false;
    if (mountedRef.current) {
      setIsVerifying(false);
    }
  }, [trustDevice]);

  const handleVerifyCode = useCallback(
    async (value?: string) => {
      if (verifyingRef.current || isVerifying) {
        return;
      }
      const normalized = normalizeTwoFactorCode(value ?? code);
      if (!normalized) {
        return;
      }
      verifyingRef.current = true;
      setIsVerifying(true);
      setError(null);
      try {
        let result;
        if (twoFactorMethod === "email") {
          result = await authClient.twoFactor.verifyOtp({
            code: normalized,
            trustDevice,
          });
        } else if (twoFactorMethod === "totp") {
          result = await authClient.twoFactor.verifyTotp({
            code: normalized,
            trustDevice,
          });
        } else {
          result = await authClient.twoFactor.verifyBackupCode({
            code: normalized,
            trustDevice,
          });
        }
        if (!mountedRef.current) {
          verifyingRef.current = false;
          return;
        }
        if (result.error) {
          const described = describeAuthError(
            result.error,
            "That code could not be verified. Try again."
          );
          setError(described.message);
          triggerShake();
          toast({
            description: described.message,
            title: "Couldn’t verify code",
            variant: "destructive",
          });
        } else {
          router.replace("/");
        }
      } catch {
        if (mountedRef.current) {
          setError("We couldn't verify that code. Try again.");
          triggerShake();
          toast({
            description: "We couldn’t verify that code. Try again.",
            title: "Couldn’t verify code",
            variant: "destructive",
          });
        }
      }
      verifyingRef.current = false;
      if (mountedRef.current) {
        setIsVerifying(false);
      }
    },
    [code, isVerifying, router, triggerShake, trustDevice, twoFactorMethod]
  );

  const handleOtpChange = useCallback(
    (value: string) => {
      setCode(value);
      if (isTwoFactorCodeReady(twoFactorMethod, value)) {
        void handleVerifyCode(value);
      }
    },
    [handleVerifyCode, twoFactorMethod]
  );

  const handleSocialClick = useCallback(
    async (provider: "google" | "reddit") => {
      setActiveSocial(provider);
      setError(null);
      const result = await signInSocial(provider);
      if (!mountedRef.current) {
        return;
      }
      setActiveSocial(null);
      if (result.ok) {
        router.replace("/");
        return;
      }
      if ("cancelled" in result) {
        return;
      }
      setError(result.error);
      triggerShake();
    },
    [router, signInSocial, triggerShake]
  );

  const handlePasskeyClick = useCallback(async () => {
    setActiveSocial("passkey");
    setError(null);
    const result = await signInPasskey();
    if (!mountedRef.current) {
      return;
    }
    setActiveSocial(null);
    if (result.ok) {
      router.replace("/");
      return;
    }
    if ("twoFactor" in result || "cancelled" in result) {
      return;
    }
    setError(result.error);
    triggerShake();
    // Web raises this from `handlePasskeyError` in
    // `apps/web/src/components/auth/shell/auth-card.tsx`. A passkey failure is
    // otherwise invisible here: the native sheet closes and the only trace is the
    // inline error the user may already have looked away from.
    toast({
      description: result.error,
      duration: 5000,
      title: "Passkey sign-in failed",
      variant: "destructive",
    });
  }, [router, signInPasskey, triggerShake]);

  return (
    <View
      style={[styles.rootContainer, { backgroundColor: theme.containerBg }]}
    >
      {/* Full-bleed atmospheric wallpaper image extending to full screen height */}
      <Image
        blurRadius={Platform.OS === "android" ? 14 : 20}
        contentFit="cover"
        source={loginBgImage}
        style={[StyleSheet.absoluteFill, { opacity: theme.bgImageOpacity }]}
      />

      {/* Full-bleed atmospheric gradient overlay */}
      <LinearGradient
        colors={theme.bgGradient}
        end={{ x: 0.85, y: 1 }}
        start={{ x: 0.15, y: 0 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Safe area layout strictly for interactive form content */}
      <SafeAreaView
        edges={["top", "bottom", "left", "right"]}
        style={styles.safeArea}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.keyboardAvoid}
        >
          <ScrollView
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
          >
            <Animated.View
              style={[styles.animatedCardWrapper, animatedShakeStyle]}
            >
              {/* 3D Tactile Card (surface-3d) */}
              <View
                className="relative w-full rounded-2xl p-6"
                style={[
                  styles.card3d,
                  {
                    backgroundColor: theme.cardBg,
                    borderColor: theme.cardBorder,
                    shadowColor: theme.cardShadow,
                  },
                ]}
              >
                {/* Header: Logo + Welcome Back */}
                <View className="mb-1 flex-row items-center justify-center gap-2.5">
                  <Image
                    contentFit="contain"
                    source={asmLogo}
                    style={styles.brandLogo}
                  />
                  <Text
                    className="text-3xl tracking-tight text-[#ff9500]"
                    style={styles.fontBold}
                  >
                    Welcome Back
                  </Text>
                </View>

                {/* Mobile divider under heading */}
                <View
                  className="mx-auto my-3.5 h-px w-16"
                  style={{ backgroundColor: theme.headingDivider }}
                />

                {/* Social Login Buttons */}
                <View className="w-full gap-2">
                  {/* Google Button */}
                  <Pressable
                    disabled={activeSocial !== null || isLoading}
                    onPress={() => {
                      void handleSocialClick("google");
                    }}
                    style={styles.btnFullWidth}
                  >
                    {({ pressed }) => (
                      <View
                        style={[
                          styles.socialBtn3d,
                          {
                            backgroundColor: getPressedBg(
                              pressed,
                              theme.socialBtnBg,
                              theme.socialBtnPressedBg
                            ),
                            boxShadow: pressed
                              ? SOCIAL_PRESSED_SHADOWS
                              : SOCIAL_SHADOWS,
                          },
                          pressed && styles.pressedShift,
                        ]}
                      >
                        {activeSocial === "google" ? (
                          <Spinner3D color={theme.socialBtnText} size={24} />
                        ) : (
                          <GoogleIcon size={16} />
                        )}
                        <Text
                          className="text-sm"
                          style={[
                            styles.fontMedium,
                            { color: theme.socialBtnText },
                          ]}
                        >
                          Continue with Google
                        </Text>
                      </View>
                    )}
                  </Pressable>

                  {/* Reddit Button */}
                  <Pressable
                    disabled={activeSocial !== null || isLoading}
                    onPress={() => {
                      void handleSocialClick("reddit");
                    }}
                    style={styles.btnFullWidth}
                  >
                    {({ pressed }) => (
                      <View
                        style={[
                          styles.socialBtn3d,
                          {
                            backgroundColor: getPressedBg(
                              pressed,
                              theme.socialBtnBg,
                              theme.socialBtnPressedBg
                            ),
                            boxShadow: pressed
                              ? SOCIAL_PRESSED_SHADOWS
                              : SOCIAL_SHADOWS,
                          },
                          pressed && styles.pressedShift,
                        ]}
                      >
                        {activeSocial === "reddit" ? (
                          <Spinner3D color={theme.socialBtnText} size={24} />
                        ) : (
                          <RedditIcon size={16} />
                        )}
                        <Text
                          className="text-sm"
                          style={[
                            styles.fontMedium,
                            { color: theme.socialBtnText },
                          ]}
                        >
                          Continue with Reddit
                        </Text>
                      </View>
                    )}
                  </Pressable>
                </View>

                {/* "OR" Divider */}
                <View className="my-3.5 flex-row items-center">
                  <View
                    className="h-px flex-1"
                    style={{ backgroundColor: theme.dividerLine }}
                  />
                  <Text
                    className="px-2.5 text-xs tracking-wider"
                    style={[styles.fontMedium, { color: theme.dividerText }]}
                  >
                    OR
                  </Text>
                  <View
                    className="h-px flex-1"
                    style={{ backgroundColor: theme.dividerLine }}
                  />
                </View>

                {/* Error Banner (premium-error) */}
                {error ? (
                  <View
                    accessibilityLiveRegion="polite"
                    accessibilityRole="alert"
                    className="mb-3 flex-row items-center justify-center gap-2 rounded-xl px-3 py-2"
                    style={{
                      backgroundColor: theme.errorBannerBg,
                      boxShadow: ERROR_SHADOWS,
                    }}
                  >
                    <AlertCircle color="#ff7b63" size={15} />
                    <Text
                      className="text-xs"
                      style={[
                        styles.fontMedium,
                        { color: theme.errorBannerText },
                      ]}
                    >
                      {error}
                    </Text>
                  </View>
                ) : null}

                {twoFactorRequired ? (
                  <View className="gap-3">
                    <View className="flex-row items-start gap-3">
                      <View className="h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#ff9500]">
                        <ShieldCheck color="#ffffff" size={20} />
                      </View>
                      <View className="min-w-0 flex-1">
                        <Text
                          className="text-base"
                          style={[styles.fontBold, { color: theme.inputLabel }]}
                        >
                          One more step
                        </Text>
                        <Text
                          className="mt-0.5 text-sm"
                          style={[
                            styles.fontRegular,
                            { color: theme.dividerText },
                          ]}
                        >
                          Verify it&apos;s you to finish signing in.
                        </Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        hitSlop={6}
                        onPress={() => {
                          setTwoFactorRequired(false);
                          setCode("");
                          setError(null);
                          setEmailSent(false);
                        }}
                      >
                        <Text
                          className="text-xs"
                          style={[
                            styles.fontMedium,
                            { color: theme.dividerText },
                          ]}
                        >
                          Back
                        </Text>
                      </Pressable>
                    </View>

                    <View className="flex-row gap-2">
                      {TWO_FACTOR_METHODS.map((method) => {
                        const selected = twoFactorMethod === method;
                        const MethodIcon = TWO_FACTOR_METHOD_ICONS[method];
                        return (
                          <Pressable
                            accessibilityLabel={`Verify with ${twoFactorMethodLabel[method]}`}
                            accessibilityRole="button"
                            accessibilityState={{ selected }}
                            hitSlop={4}
                            key={method}
                            onPress={() => {
                              setTwoFactorMethod(method);
                              setCode("");
                              setError(null);
                              // Switching method invalidates "a code was already
                              // emailed"; otherwise returning to Email hides the
                              // send button and looks like a code is in flight.
                              setEmailSent(false);
                            }}
                            style={[
                              styles.methodChip,
                              {
                                backgroundColor: selected
                                  ? "#ff9500"
                                  : theme.socialBtnBg,
                                boxShadow: SOCIAL_SHADOWS,
                              },
                            ]}
                          >
                            <MethodIcon
                              color={selected ? "#ffffff" : theme.socialBtnText}
                              size={14}
                            />
                            <Text
                              className="text-xs"
                              style={[
                                styles.fontMedium,
                                {
                                  color: selected
                                    ? "#ffffff"
                                    : theme.socialBtnText,
                                },
                              ]}
                            >
                              {twoFactorMethodLabel[method]}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    <Text
                      className="text-sm"
                      style={[styles.fontRegular, { color: theme.dividerText }]}
                    >
                      {twoFactorMethodCopy[twoFactorMethod]}
                    </Text>

                    {twoFactorMethod === "email" && !emailSent ? (
                      <AuthPrimaryButton
                        label={
                          isVerifying ? "Sending..." : "Send security code"
                        }
                        loading={isVerifying}
                        onPress={() => {
                          void handleSendEmailCode();
                        }}
                      />
                    ) : null}

                    {twoFactorMethod === "backup" ? (
                      <View
                        className="h-12 flex-row items-center rounded-xl px-3.5"
                        style={[
                          styles.inputField3d,
                          {
                            backgroundColor: error
                              ? "rgba(255, 123, 99, 0.1)"
                              : theme.inputBg,
                            boxShadow: getInputShadow(
                              error !== null,
                              isFocusedBackup
                            ),
                          },
                        ]}
                      >
                        <TextInput
                          autoCapitalize="none"
                          autoCorrect={false}
                          className="flex-1 p-0 text-sm"
                          editable={!isVerifying}
                          onBlur={() => setIsFocusedBackup(false)}
                          onChangeText={(text) => {
                            setCode(text);
                            if (error) {
                              setError(null);
                            }
                          }}
                          onFocus={() => setIsFocusedBackup(true)}
                          onSubmitEditing={() => {
                            void handleVerifyCode();
                          }}
                          placeholder="Recovery code"
                          placeholderTextColor={theme.inputPlaceholder}
                          returnKeyType="go"
                          style={[
                            styles.fontRegular,
                            { color: theme.inputText },
                          ]}
                          value={code}
                        />
                      </View>
                    ) : (
                      <OtpInput
                        disabled={
                          isVerifying ||
                          (twoFactorMethod === "email" && !emailSent)
                        }
                        hasError={error !== null}
                        onChange={handleOtpChange}
                        value={code}
                      />
                    )}

                    <Pressable
                      accessibilityLabel="Trust this device for 30 days"
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: trustDevice }}
                      hitSlop={6}
                      onPress={() => setTrustDevice((current) => !current)}
                      style={styles.trustRow}
                    >
                      <View
                        style={[
                          styles.trustBox,
                          {
                            borderColor: trustDevice
                              ? "#ff9500"
                              : theme.inputPlaceholder,
                            boxShadow: SOCIAL_SHADOWS,
                          },
                          trustDevice ? styles.trustBoxChecked : null,
                        ]}
                      >
                        {trustDevice ? (
                          <Check color="#ffffff" size={12} />
                        ) : null}
                      </View>
                      <Text
                        className="text-sm"
                        style={[
                          styles.fontRegular,
                          { color: theme.dividerText },
                        ]}
                      >
                        Trust this device for 30 days
                      </Text>
                    </Pressable>

                    <AuthPrimaryButton
                      label={
                        isVerifying ? "Verifying..." : "Verify and sign in"
                      }
                      loading={isVerifying}
                      onPress={() => {
                        void handleVerifyCode();
                      }}
                    />
                  </View>
                ) : (
                  <>
                    {/* Form: Username or Email */}
                    <View className="mb-3">
                      <Text
                        className="mb-1.5 text-sm"
                        style={[styles.fontMedium, { color: theme.inputLabel }]}
                      >
                        Username or Email
                      </Text>
                      <View
                        className="h-10 flex-row items-center rounded-xl px-3.5"
                        style={[
                          styles.inputField3d,
                          {
                            backgroundColor: error
                              ? "rgba(255, 123, 99, 0.1)"
                              : theme.inputBg,
                            boxShadow: getInputShadow(
                              error !== null,
                              isFocusedUser
                            ),
                          },
                        ]}
                      >
                        <TextInput
                          autoCapitalize="none"
                          autoComplete="username"
                          autoCorrect={false}
                          className="flex-1 p-0 text-sm"
                          onBlur={() => setIsFocusedUser(false)}
                          onChangeText={(text) => {
                            setUsername(text);
                            if (error) {
                              setError(null);
                            }
                          }}
                          onFocus={() => setIsFocusedUser(true)}
                          onSubmitEditing={() =>
                            passwordInputRef.current?.focus()
                          }
                          placeholder="cooluser or email@cool.user"
                          placeholderTextColor={theme.inputPlaceholder}
                          returnKeyType="next"
                          style={[
                            styles.fontRegular,
                            { color: theme.inputText },
                          ]}
                          submitBehavior="submit"
                          textContentType="username"
                          value={username}
                        />
                        {error ? <XCircle color="#ff7b63" size={15} /> : null}
                      </View>
                    </View>

                    {/* Form: Password */}
                    <View className="mb-3">
                      <Text
                        className="mb-1.5 text-sm"
                        style={[styles.fontMedium, { color: theme.inputLabel }]}
                      >
                        Password
                      </Text>
                      <View
                        className="h-10 flex-row items-center rounded-xl px-3.5"
                        style={[
                          styles.inputField3d,
                          {
                            backgroundColor: error
                              ? "rgba(255, 123, 99, 0.1)"
                              : theme.inputBg,
                            boxShadow: getInputShadow(
                              error !== null,
                              isFocusedPass
                            ),
                          },
                        ]}
                      >
                        <TextInput
                          autoCapitalize="none"
                          autoComplete="current-password"
                          autoCorrect={false}
                          className="flex-1 p-0 text-sm"
                          onBlur={() => setIsFocusedPass(false)}
                          onChangeText={(text) => {
                            setPassword(text);
                            if (error) {
                              setError(null);
                            }
                          }}
                          onFocus={() => setIsFocusedPass(true)}
                          onSubmitEditing={() => {
                            void handleLogin();
                          }}
                          placeholder="supersecret"
                          placeholderTextColor={theme.inputPlaceholder}
                          ref={passwordInputRef}
                          returnKeyType="go"
                          secureTextEntry={!showPassword}
                          style={[
                            styles.fontRegular,
                            { color: theme.inputText },
                          ]}
                          textContentType="password"
                          value={password}
                        />
                        <Pressable
                          accessibilityLabel={
                            showPassword ? "Hide password" : "Show password"
                          }
                          accessibilityRole="button"
                          hitSlop={8}
                          onPress={() => setShowPassword(!showPassword)}
                        >
                          {showPassword ? (
                            <EyeOff color={theme.eyeIcon} size={16} />
                          ) : (
                            <Eye color={theme.eyeIcon} size={16} />
                          )}
                        </Pressable>
                      </View>
                    </View>

                    {/* Auxiliary links: Forgot password & Need help */}
                    <View className="mt-0.5 mb-3 flex-row items-center justify-end">
                      <Pressable
                        accessibilityRole="link"
                        hitSlop={4}
                        onPress={() => router.push("/(auth)/reset-password")}
                      >
                        <Text
                          className="text-xs"
                          style={[styles.fontMedium, { color: theme.auxLink }]}
                        >
                          Forgot your password?
                        </Text>
                      </Pressable>
                      <Text
                        className="mx-1 text-xs"
                        style={[
                          styles.fontMedium,
                          { color: theme.auxLinkSeparator },
                        ]}
                      >
                        or
                      </Text>
                      <Pressable
                        accessibilityRole="link"
                        hitSlop={4}
                        onPress={() => router.push("/(auth)/help")}
                      >
                        <Text
                          className="text-xs"
                          style={[styles.fontMedium, { color: theme.auxLink }]}
                        >
                          Need help?
                        </Text>
                      </Pressable>
                    </View>

                    {/* Actions Row: 3D Log in + 3D Passkey Button */}
                    <View className="flex-row items-center gap-2">
                      {/* 3D Log in Button (btn-3d). AuthPrimaryButton owns the
                          dual border; a View wrapping a LinearGradient would
                          hide the inset lip under the gradient. It fills this
                          flex-1 wrapper to share the row with the passkey chip. */}
                      <View className="flex-1">
                        <AuthPrimaryButton
                          label="Log in"
                          loading={isLoading}
                          onPress={() => {
                            void handleLogin();
                          }}
                        />
                      </View>

                      {/* 3D Passkey Button (icon-btn-3d) */}
                      <Pressable
                        accessibilityLabel="Sign in with a passkey"
                        accessibilityRole="button"
                        disabled={activeSocial !== null || isLoading}
                        onPress={() => {
                          void handlePasskeyClick();
                        }}
                      >
                        {({ pressed }) => (
                          <View
                            style={[
                              styles.passkeyBtn3d,
                              {
                                backgroundColor: getPressedBg(
                                  pressed,
                                  theme.passkeyBg,
                                  isDark ? "#202020" : "#e5e7eb"
                                ),
                                boxShadow: isDark
                                  ? ICON_BUTTON_SHADOWS_DARK
                                  : ICON_BUTTON_SHADOWS_LIGHT,
                              },
                              pressed && styles.pressedShift,
                            ]}
                          >
                            {activeSocial === "passkey" ? (
                              <Spinner3D color="#ff9500" size={24} />
                            ) : (
                              <Fingerprint
                                color={theme.passkeyIcon}
                                size={20}
                              />
                            )}
                          </View>
                        )}
                      </Pressable>
                    </View>
                  </>
                )}

                {/* Sign Up Link */}
                <View className="mt-5 items-center">
                  <Pressable
                    accessibilityRole="link"
                    hitSlop={6}
                    onPress={() => router.push("/(auth)/signup")}
                  >
                    <Text
                      className="text-sm text-[#ff9500]"
                      style={styles.fontMedium}
                    >
                      Don't have an account? Sign Up
                    </Text>
                  </Pressable>
                </View>
              </View>

              {/* Bottom Guest Link */}
              <Pressable
                accessibilityRole="button"
                className="mt-4 flex-row items-center justify-center gap-1.5 py-1"
                hitSlop={6}
                onPress={() => router.replace("/")}
              >
                <ArrowLeft color={theme.guestLink} size={15} />
                <Text
                  className="text-sm"
                  style={[styles.fontMedium, { color: theme.guestLink }]}
                >
                  Skip for now — continue browsing as guest
                </Text>
              </Pressable>
            </Animated.View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  animatedCardWrapper: {
    maxWidth: 384,
    width: "100%",
  },
  brandLogo: {
    height: 32,
    width: 44,
  },
  btnFullWidth: {
    width: "100%",
  },
  card3d: {
    borderRadius: 16,
    borderWidth: 1,
    ...Platform.select({
      android: {
        elevation: 3,
      },
      ios: {
        shadowOffset: { height: 8, width: 0 },
        shadowOpacity: 0.15,
        shadowRadius: 20,
      },
    }),
  },
  fontBold: {
    fontFamily: "SofiaProBold",
    fontWeight: "normal",
  },
  fontMedium: {
    fontFamily: "SofiaProMed",
    fontWeight: "normal",
  },
  fontRegular: {
    fontFamily: "SofiaProReg",
    fontWeight: "normal",
  },
  inputField3d: {
    borderRadius: 12,
  },
  keyboardAvoid: {
    flex: 1,
  },
  methodChip: {
    alignItems: "center",
    borderRadius: 12,
    flex: 1,
    flexDirection: "row",
    gap: 6,
    height: 40,
    justifyContent: "center",
  },
  passkeyBtn3d: {
    alignItems: "center",
    borderRadius: 9999,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  pressedShift: {
    opacity: 0.88,
    transform: [{ translateY: 1 }],
  },
  rootContainer: {
    flex: 1,
    height: "100%",
    width: "100%",
  },
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    alignItems: "center",
    flexGrow: 1,
    justifyContent: "center",
    paddingBottom: 24,
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  socialBtn3d: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 8,
    height: 40,
    justifyContent: "center",
    width: "100%",
  },
  trustBox: {
    alignItems: "center",
    backgroundColor: "transparent",
    borderRadius: 6,
    borderWidth: 1.5,
    height: 20,
    justifyContent: "center",
    width: 20,
  },
  trustBoxChecked: {
    backgroundColor: "#ff9500",
    borderColor: "#ff9500",
  },
  trustRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
});
