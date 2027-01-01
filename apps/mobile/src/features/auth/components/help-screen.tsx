import { useRouter } from "expo-router";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  GitPullRequest,
  ShieldAlert,
} from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import signupBgImage from "@/assets/images/signup-image.jpg";
import { toast } from "@/components/feedback/toast";
import { authClient } from "@/features/auth/lib/auth-client";
import { EMAIL_REGEX } from "@/features/auth/lib/auth-validation";
import { useSessionContext } from "@/features/auth/state/session";
import {
  submitSupportTicket,
  supportEmailDraft,
} from "@/features/support/lib/support-form";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { getApiBaseUrl } from "@/lib/network/api-env";
import {
  ERROR_SHADOWS,
  INPUT_ERROR_SHADOWS,
  INPUT_FOCUS_SHADOWS,
  INPUT_SHADOWS,
  SOCIAL_PRESSED_SHADOWS,
  SOCIAL_SHADOWS,
  useAppTheme,
} from "@/theme";

import { AuthPrimaryButton } from "./auth-primary-button";
import { AuthShell } from "./auth-shell";

const SUPPORT_TYPES = [
  { label: "Help Request", value: "help" },
  { label: "Bug Report", value: "bug" },
  { label: "Suggestion", value: "suggestion" },
  { label: "Other", value: "other" },
] as const;

const CATEGORIES = [
  { label: "Account Issues", value: "account" },
  { label: "Technical Problems", value: "technical" },
  { label: "Feature Requests", value: "feature" },
  { label: "Billing Questions", value: "billing" },
  { label: "Security Concerns", value: "security" },
] as const;

const PRIORITIES = [
  { label: "Low Priority", value: "low" },
  { label: "Medium Priority", value: "medium" },
  { label: "High Priority", value: "high" },
  { label: "Critical", value: "critical" },
] as const;

const STEP_NAMES = [
  "Basic Information",
  "Request Details",
  "Additional Information",
] as const;

interface SupportFormData {
  browser: string;
  category: string;
  email: string;
  message: string;
  os: string;
  priority: string;
  subject: string;
  type: string;
}

const INITIAL_FORM_DATA: SupportFormData = {
  browser: "Expo app",
  category: "",
  email: "",
  message: "",
  os: Platform.OS,
  priority: "medium",
  subject: "",
  type: "",
};

function NativeSelect({
  onValueChange,
  options,
  placeholder,
  value,
}: {
  onValueChange: (value: string) => void;
  options: readonly { label: string; value: string }[];
  placeholder: string;
  value: string;
}) {
  const { theme } = useAppTheme();
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);

  return (
    <View>
      <Pressable
        accessibilityLabel={selected ? selected.label : placeholder}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(!open);
        }}
        style={[
          {
            alignItems: "center",
            backgroundColor: theme.inputBg,
            borderRadius: 12,
            boxShadow: INPUT_SHADOWS,
            flexDirection: "row",
            height: 40,
            justifyContent: "space-between",
            paddingHorizontal: 14,
          },
        ]}
      >
        <Text
          style={{
            color: selected ? theme.inputText : theme.inputPlaceholder,
            flex: 1,
            fontFamily: "SofiaProReg",
            fontSize: 14,
          }}
        >
          {selected ? selected.label : placeholder}
        </Text>
        <ChevronDown color={theme.eyeIcon} size={16} />
      </Pressable>
      {open ? (
        <View
          style={{
            backgroundColor: theme.cardBg,
            borderColor: theme.cardBorder,
            borderRadius: 12,
            borderWidth: 1,
            boxShadow: SOCIAL_SHADOWS,
            gap: 2,
            marginTop: 6,
            padding: 6,
          }}
        >
          {options.map((option) => {
            const isActive = option.value === value;
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked: isActive }}
                key={option.value}
                onPress={() => {
                  onValueChange(option.value);
                  setOpen(false);
                }}
                style={{
                  backgroundColor: isActive
                    ? "rgba(255, 149, 0, 0.15)"
                    : "transparent",
                  borderRadius: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 10,
                }}
              >
                <Text
                  style={{
                    color: isActive ? "#ff9500" : theme.inputLabel,
                    fontFamily: "SofiaProMed",
                    fontSize: 14,
                  }}
                >
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export default function HelpScreen() {
  const { theme } = useAppTheme();
  const router = useRouter();
  const { user } = useSessionContext();
  const fallbackLabel = user ? "Back home" : "Back to login";
  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState<SupportFormData>(INITIAL_FORM_DATA);
  const [emailTouched, setEmailTouched] = useState(false);
  const [sending, setSending] = useState(false);
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    kind: "error" | "success";
    text: string;
    title: string;
  } | null>(null);
  const mountedRef = useRef(true);
  const submittingRef = useRef(false);
  const progress = useSharedValue(step / 3);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    // oxlint-disable-next-line react/immutability
    progress.value = withTiming(step / 3, {
      duration: 300,
      reduceMotion: ReduceMotion.System,
    });
  }, [progress, step]);

  const progressStyle = useAnimatedStyle(() => ({
    width: `${progress.value * 100}%`,
  }));

  const emailValid = EMAIL_REGEX.test(formData.email);
  const showEmailError = emailTouched && !emailValid;
  const stepTwoReady =
    formData.category.length > 0 && formData.subject.trim().length > 0;

  const setField = useCallback(
    (field: keyof SupportFormData, value: string) => {
      setFormData((prev) => ({ ...prev, [field]: value }));
    },
    []
  );

  const handleContinueFromStepOne = useCallback(() => {
    setEmailTouched(true);
    if (EMAIL_REGEX.test(formData.email) && formData.type) {
      setNotice(null);
      setStep(2);
    }
  }, [formData.email, formData.type]);

  const handleSubmit = useCallback(async () => {
    if (submittingRef.current || sending) {
      return;
    }
    if (!formData.message.trim()) {
      setNotice({
        kind: "error",
        text: "Add a message so we know how to help before sending.",
        title: "Message required",
      });
      return;
    }
    setNotice(null);
    submittingRef.current = true;
    setSending(true);
    try {
      await submitSupportTicket(formData, [], {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      });
      if (!mountedRef.current) {
        submittingRef.current = false;
        return;
      }
      toast({
        description: "We'll get back to you as soon as we can!",
        title: "Message Sent",
      });
      setFormData(INITIAL_FORM_DATA);
      setEmailTouched(false);
      setNotice(null);
      setStep(1);
    } catch {
      if (mountedRef.current) {
        setNotice({
          kind: "error",
          text: "Delivery couldn’t be confirmed. Your message is still here. Choose Open email below to send it to hello@asocialmedia.cc.",
          title: "Not sent",
        });
      }
    }
    submittingRef.current = false;
    if (mountedRef.current) {
      setSending(false);
    }
  }, [formData, sending]);

  const inputShadow = (name: string, hasError: boolean) => {
    if (hasError) {
      return INPUT_ERROR_SHADOWS;
    }
    return focusedField === name ? INPUT_FOCUS_SHADOWS : INPUT_SHADOWS;
  };

  return (
    <AuthShell backgroundImage={signupBgImage} heading="How can we help?">
      <Text
        className="mb-4 text-center text-sm"
        style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}
      >
        We&apos;re here to help! Send us your questions, suggestions, or report
        any issues.
      </Text>

      <Pressable
        className="mb-4 items-center"
        accessibilityRole="link"
        onPress={() => router.push("/deletion-status")}
      >
        <Text style={{ color: theme.auxLink, fontFamily: "SofiaProMed" }}>
          Check account deletion status
        </Text>
      </Pressable>

      {notice ? (
        <View
          accessibilityLiveRegion="polite"
          accessibilityRole={notice.kind === "error" ? "alert" : "text"}
          className="mb-3 flex-row items-center justify-center gap-2 rounded-xl px-3 py-2"
          style={{
            backgroundColor: theme.errorBannerBg,
            boxShadow: ERROR_SHADOWS,
          }}
        >
          {notice.kind === "success" ? (
            <Check color="#22c55e" size={15} />
          ) : (
            <AlertCircle color="#ff7b63" size={15} />
          )}
          <View className="flex-1">
            <Text
              className="text-center text-xs"
              style={{
                color: theme.errorBannerText,
                fontFamily: "SofiaProMed",
              }}
            >
              {notice.title}
            </Text>
            <Text
              className="text-center text-xs"
              style={{
                color: theme.errorBannerText,
                fontFamily: "SofiaProReg",
              }}
            >
              {notice.text}
            </Text>
          </View>
        </View>
      ) : null}

      {/* StepIndicator */}
      <View className="mb-4 flex-row items-center justify-between">
        <Text
          className="text-sm text-[#ff9500]"
          style={{ fontFamily: "SofiaProMed" }}
        >
          Step {step}/3
        </Text>
        <Text
          className="text-sm"
          style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}
        >
          {STEP_NAMES[step - 1]}
        </Text>
      </View>

      {step === 1 ? (
        <View style={{ gap: 16 }}>
          <View style={{ gap: 8 }}>
            <Text
              className="text-lg"
              style={{ color: theme.inputLabel, fontFamily: "SofiaProBold" }}
            >
              Basic Information
            </Text>
            <Text
              className="text-sm"
              style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}
            >
              Let&apos;s start with your contact information
            </Text>
          </View>
          <View style={{ gap: 16 }}>
            <View style={{ gap: 6 }}>
              <View
                className="h-10 flex-row items-center rounded-xl px-3.5"
                style={[
                  {
                    backgroundColor: showEmailError
                      ? "rgba(255, 123, 99, 0.1)"
                      : theme.inputBg,
                  },
                  { boxShadow: inputShadow("email", showEmailError) },
                ]}
              >
                <TextInput
                  autoCapitalize="none"
                  autoComplete="email"
                  autoCorrect={false}
                  className="flex-1 p-0 text-sm"
                  keyboardType="email-address"
                  onBlur={() => {
                    setFocusedField(null);
                    setEmailTouched(true);
                  }}
                  onChangeText={(text) => setField("email", text)}
                  onFocus={() => setFocusedField("email")}
                  placeholder="Your email address"
                  placeholderTextColor={theme.inputPlaceholder}
                  returnKeyType="next"
                  style={{ color: theme.inputText, fontFamily: "SofiaProReg" }}
                  textContentType="emailAddress"
                  value={formData.email}
                />
              </View>
              {showEmailError ? (
                <View
                  accessibilityLiveRegion="polite"
                  accessibilityRole="alert"
                  className="flex-row items-center gap-1.5"
                >
                  <AlertCircle color="#ff7b63" size={14} />
                  <Text
                    className="text-xs"
                    style={{ color: "#ff7b63", fontFamily: "SofiaProReg" }}
                  >
                    Please enter a valid email address
                  </Text>
                </View>
              ) : null}
            </View>
            <NativeSelect
              onValueChange={(value) => setField("type", value)}
              options={SUPPORT_TYPES}
              placeholder="Type of support needed"
              value={formData.type}
            />
            <AuthPrimaryButton
              disabled={!(emailValid && formData.type)}
              label="Continue"
              onPress={handleContinueFromStepOne}
            />
          </View>
        </View>
      ) : null}

      {step === 2 ? (
        <View style={{ gap: 16 }}>
          <View style={{ gap: 8 }}>
            <Text
              className="text-lg"
              style={{ color: theme.inputLabel, fontFamily: "SofiaProBold" }}
            >
              Request Details
            </Text>
            <Text
              className="text-sm"
              style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}
            >
              Help us understand your request better
            </Text>
          </View>
          <View style={{ gap: 16 }}>
            <NativeSelect
              onValueChange={(value) => setField("category", value)}
              options={CATEGORIES}
              placeholder="Select category"
              value={formData.category}
            />
            <NativeSelect
              onValueChange={(value) => setField("priority", value)}
              options={PRIORITIES}
              placeholder="Select priority"
              value={formData.priority}
            />
            <View
              className="h-10 flex-row items-center rounded-xl px-3.5"
              style={[
                { backgroundColor: theme.inputBg },
                { boxShadow: inputShadow("subject", false) },
              ]}
            >
              <TextInput
                className="flex-1 p-0 text-sm"
                onBlur={() => setFocusedField(null)}
                onChangeText={(text) => setField("subject", text)}
                onFocus={() => setFocusedField("subject")}
                placeholder="Subject"
                placeholderTextColor={theme.inputPlaceholder}
                returnKeyType="done"
                style={{ color: theme.inputText, fontFamily: "SofiaProReg" }}
                value={formData.subject}
              />
            </View>
            <View className="flex-row gap-2">
              <Pressable
                accessibilityRole="button"
                onPress={() => setStep(1)}
                style={{ justifyContent: "center" }}
              >
                {({ pressed }) => (
                  <View
                    style={{
                      alignItems: "center",
                      backgroundColor: pressed
                        ? theme.socialBtnPressedBg
                        : theme.socialBtnBg,
                      borderRadius: 12,
                      boxShadow: pressed
                        ? SOCIAL_PRESSED_SHADOWS
                        : SOCIAL_SHADOWS,
                      height: 36,
                      justifyContent: "center",
                      paddingHorizontal: 16,
                    }}
                  >
                    <Text
                      className="text-sm"
                      style={{
                        color: theme.socialBtnText,
                        fontFamily: "SofiaProMed",
                      }}
                    >
                      Back
                    </Text>
                  </View>
                )}
              </Pressable>
              <View className="flex-1">
                <AuthPrimaryButton
                  disabled={!stepTwoReady}
                  label="Continue"
                  onPress={() => setStep(3)}
                />
              </View>
            </View>
          </View>
        </View>
      ) : null}

      {step === 3 ? (
        <View style={{ gap: 16 }}>
          <View style={{ gap: 8 }}>
            <Text
              className="text-lg"
              style={{ color: theme.inputLabel, fontFamily: "SofiaProBold" }}
            >
              Additional Information
            </Text>
            <Text
              className="text-sm"
              style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}
            >
              Describe the issue. You can attach files in your email app.
            </Text>
          </View>
          <View style={{ gap: 16 }}>
            <View
              className="rounded-xl px-3.5 py-3"
              style={[
                { backgroundColor: theme.inputBg },
                { boxShadow: inputShadow("message", false) },
              ]}
            >
              <TextInput
                className="text-sm"
                multiline
                numberOfLines={8}
                onBlur={() => setFocusedField(null)}
                onChangeText={(text) => setField("message", text)}
                onFocus={() => setFocusedField("message")}
                placeholder="Describe your issue or suggestion in detail..."
                placeholderTextColor={theme.inputPlaceholder}
                style={{
                  color: theme.inputText,
                  fontFamily: "SofiaProReg",
                  minHeight: 200,
                  textAlignVertical: "top",
                }}
                value={formData.message}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={sending || !formData.message.trim()}
              onPress={() => {
                void openExternalUrl(supportEmailDraft(formData));
              }}
              style={({ pressed }) => ({
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: theme.socialBtnBg,
                borderRadius: 12,
                boxShadow: pressed ? SOCIAL_PRESSED_SHADOWS : SOCIAL_SHADOWS,
                minHeight: 44,
                opacity: sending || !formData.message.trim() ? 0.5 : 1,
              })}
            >
              <Text
                style={{
                  color: theme.socialBtnText,
                  fontFamily: "SofiaProMed",
                }}
              >
                Open email and add attachments
              </Text>
            </Pressable>
            <View className="flex-row gap-2">
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setNotice(null);
                  setStep(2);
                }}
                style={{ justifyContent: "center" }}
              >
                {({ pressed }) => (
                  <View
                    style={{
                      alignItems: "center",
                      backgroundColor: pressed
                        ? theme.socialBtnPressedBg
                        : theme.socialBtnBg,
                      borderRadius: 12,
                      boxShadow: pressed
                        ? SOCIAL_PRESSED_SHADOWS
                        : SOCIAL_SHADOWS,
                      height: 36,
                      justifyContent: "center",
                      paddingHorizontal: 16,
                    }}
                  >
                    <Text
                      className="text-sm"
                      style={{
                        color: theme.socialBtnText,
                        fontFamily: "SofiaProMed",
                      }}
                    >
                      Back
                    </Text>
                  </View>
                )}
              </Pressable>
              <View className="flex-1">
                <AuthPrimaryButton
                  disabled={sending || !formData.message.trim()}
                  label={sending ? "Sending..." : "Send Message"}
                  loading={sending}
                  onPress={handleSubmit}
                />
              </View>
            </View>
          </View>
        </View>
      ) : null}

      {/* Progress bar */}
      <View
        className="mt-5 h-1.5 w-full overflow-hidden rounded-full"
        style={{ backgroundColor: theme.dividerLine }}
      >
        <Animated.View
          style={[
            {
              backgroundColor: "#ff9500",
              borderRadius: 9999,
              height: "100%",
            },
            progressStyle,
          ]}
        />
      </View>

      {/* Info cards (web left panel) */}
      <View className="mt-4" style={{ gap: 8 }}>
        <View
          className="rounded-xl p-4"
          style={{ backgroundColor: theme.inputBg, boxShadow: SOCIAL_SHADOWS }}
        >
          <View className="mb-1 flex-row items-center gap-2">
            <GitPullRequest color="#ff9500" size={16} />
            <Text
              className="text-sm"
              style={{ color: "#ff9500", fontFamily: "SofiaProMed" }}
            >
              Open Source Project
            </Text>
          </View>
          <Text
            className="text-xs"
            style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}
          >
            asocialmedia is a Free and Open Source Software (FOSS) project. We
            welcome contributions and suggestions to improve our platform. Visit
            our GitHub repository to contribute or provide feedback on our
            policies and documentation.
          </Text>
        </View>
        <View
          className="rounded-xl p-4"
          style={{ backgroundColor: theme.inputBg, boxShadow: SOCIAL_SHADOWS }}
        >
          <View className="mb-1 flex-row items-center gap-2">
            <ShieldAlert color="#ff9500" size={16} />
            <Text
              className="text-sm"
              style={{ color: "#ff9500", fontFamily: "SofiaProMed" }}
            >
              Privacy Notice
            </Text>
          </View>
          <Text
            className="text-xs"
            style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}
          >
            To prevent abuse and ensure service quality, we collect and store
            certain information including browser details and submission
            timestamps. This data is used solely for rate limiting and system
            improvements.
          </Text>
        </View>
      </View>

      <View className="mt-4 items-center">
        <Pressable
          className="flex-row items-center gap-2"
          hitSlop={6}
          accessibilityRole="button"
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace(user ? "/" : "/(auth)/login");
            }
          }}
        >
          <ArrowLeft color={theme.auxLink} size={15} />
          <Text
            className="text-sm"
            style={{ color: theme.auxLink, fontFamily: "SofiaProMed" }}
          >
            {router.canGoBack() ? "Go back" : fallbackLabel}
          </Text>
        </Pressable>
      </View>
    </AuthShell>
  );
}
