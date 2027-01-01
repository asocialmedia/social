// 1:1 native port of web ConfirmResetForm (set-new-password screen).
// Reads the reset token from the deep link, verifies it against the web
// route's token check, and submits the new password to the auth service.

import { useLocalSearchParams, useRouter } from "expo-router";
import { AlertCircle, Eye, EyeOff } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import type { TextInputInstance } from "react-native";
import { Pressable, Text, TextInput, View } from "react-native";

import confirmBgImage from "@/assets/images/confirm-reset-image.jpg";
import { Spinner3D } from "@/components/feedback/spinner-3d";
import {
  confirmPasswordReset,
  validateResetToken,
} from "@/features/auth/lib/auth-api";
import { validateNewPassword } from "@/features/auth/lib/auth-validation";
import {
  ERROR_SHADOWS,
  INPUT_FOCUS_SHADOWS,
  INPUT_SHADOWS,
  useAppTheme,
} from "@/theme";

import { AuthPrimaryButton } from "./auth-primary-button";
import { AuthShell } from "./auth-shell";
import { PasswordStrength } from "./password-strength";

export default function ConfirmResetScreen() {
  const { theme } = useAppTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const rawToken = Array.isArray(params.token) ? params.token[0] : params.token;
  const token = typeof rawToken === "string" ? rawToken : "";
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [focusedField, setFocusedField] = useState<
    "confirm" | "password" | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // Key the validation result to the active token so switching reset links
  // never shows a previous token's result or flashes the form while loading.
  const [tokenValidation, setTokenValidation] = useState<{
    token: string;
    valid: boolean;
  } | null>(null);
  const mountedRef = useRef(true);
  const submittingRef = useRef(false);
  const confirmPasswordRef = useRef<TextInputInstance | null>(null);

  let isTokenValid: boolean | null = null;
  if (!token) {
    isTokenValid = false;
  } else if (tokenValidation?.token === token) {
    isTokenValid = tokenValidation.valid;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!token) {
      return;
    }
    let active = true;
    void (async () => {
      const valid = await validateResetToken(token);
      if (active) {
        setTokenValidation({ token, valid });
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  function getFieldShadow(field: "confirm" | "password"): string {
    if (error) {
      return ERROR_SHADOWS;
    }
    if (focusedField === field) {
      return INPUT_FOCUS_SHADOWS;
    }
    return INPUT_SHADOWS;
  }

  const handleSubmit = useCallback(async () => {
    if (submittingRef.current || isTokenValid !== true) {
      return;
    }
    if (!token) {
      setError("This reset link is missing its token. Request a new one.");
      return;
    }
    const passwordError = validateNewPassword(password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords don't match");
      return;
    }
    setError(null);
    submittingRef.current = true;
    setIsLoading(true);
    const result = await confirmPasswordReset(password, token);
    submittingRef.current = false;
    if (!mountedRef.current) {
      return;
    }
    setIsLoading(false);
    if (!result.ok) {
      setError(result.error ?? "Couldn't reset your password, try again?");
      return;
    }
    // Only reached once the server accepted the new password.
    router.replace("/(auth)/login");
  }, [confirmPassword, isTokenValid, password, router, token]);

  const renderPasswordField = (
    label: string,
    value: string,
    onChange: (text: string) => void,
    field: "confirm" | "password",
    visible: boolean,
    onToggleVisible: () => void,
    placeholder: string
  ) => (
    <View className="mb-3">
      <Text
        className="mb-1.5 text-sm"
        style={{ color: theme.inputLabel, fontFamily: "SofiaProMed" }}
      >
        {label}
      </Text>
      <View
        className="h-10 flex-row items-center rounded-xl px-3.5"
        style={{
          backgroundColor: error ? "rgba(255, 123, 99, 0.1)" : theme.inputBg,
          borderRadius: 12,
          boxShadow: getFieldShadow(field),
        }}
      >
        <TextInput
          autoCapitalize="none"
          autoComplete="new-password"
          autoCorrect={false}
          className="flex-1 p-0 text-sm"
          onBlur={() => setFocusedField(null)}
          onChangeText={(text) => {
            onChange(text);
            if (error) {
              setError(null);
            }
          }}
          onFocus={() => setFocusedField(field)}
          onSubmitEditing={() => {
            if (field === "password") {
              confirmPasswordRef.current?.focus();
            } else {
              void handleSubmit();
            }
          }}
          placeholder={placeholder}
          placeholderTextColor={theme.inputPlaceholder}
          ref={field === "confirm" ? confirmPasswordRef : undefined}
          returnKeyType={field === "password" ? "next" : "go"}
          secureTextEntry={!visible}
          style={{ color: theme.inputText, fontFamily: "SofiaProReg" }}
          submitBehavior={field === "password" ? "submit" : undefined}
          textContentType="newPassword"
          value={value}
        />
        <Pressable
          accessibilityLabel={
            visible
              ? `Hide ${label.toLowerCase()}`
              : `Show ${label.toLowerCase()}`
          }
          accessibilityRole="button"
          hitSlop={8}
          onPress={onToggleVisible}
        >
          {visible ? (
            <EyeOff color={theme.eyeIcon} size={16} />
          ) : (
            <Eye color={theme.eyeIcon} size={16} />
          )}
        </Pressable>
      </View>
    </View>
  );

  return (
    <AuthShell
      backgroundImage={confirmBgImage}
      heading="Set New Password"
      headingColor="#3b82f6"
      onGuestPress={() => router.replace("/")}
    >
      {isTokenValid === null ? (
        <View
          accessibilityLiveRegion="polite"
          className="items-center gap-3 py-6"
        >
          <Spinner3D color="#3b82f6" size={28} />
          <Text
            className="text-center text-sm"
            style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}
          >
            Checking reset link…
          </Text>
        </View>
      ) : null}
      {isTokenValid === false ? (
        <View
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          className="items-center gap-3 py-4"
        >
          <AlertCircle color="#ff7b63" size={22} />
          <Text
            className="text-center text-sm"
            style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}
          >
            This reset link is invalid or has expired. Request a new one to
            continue.
          </Text>
          <Pressable
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => router.replace("/(auth)/reset-password")}
          >
            <Text
              className="text-sm"
              style={{ color: theme.auxLink, fontFamily: "SofiaProMed" }}
            >
              Request a new link
            </Text>
          </Pressable>
        </View>
      ) : null}
      {isTokenValid === true ? (
        <>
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
                className="flex-1 text-center text-xs"
                style={{
                  color: theme.errorBannerText,
                  fontFamily: "SofiaProMed",
                }}
              >
                {error}
              </Text>
            </View>
          ) : null}
          {renderPasswordField(
            "New Password",
            password,
            setPassword,
            "password",
            showPassword,
            () => setShowPassword(!showPassword),
            "••••••••"
          )}
          <PasswordStrength password={password} />
          {renderPasswordField(
            "Confirm Password",
            confirmPassword,
            setConfirmPassword,
            "confirm",
            showConfirm,
            () => setShowConfirm(!showConfirm),
            "••••••••"
          )}
          <View className="mt-2">
            <AuthPrimaryButton
              label="Reset Password"
              loading={isLoading}
              onPress={() => {
                void handleSubmit();
              }}
            />
          </View>
        </>
      ) : null}
    </AuthShell>
  );
}
