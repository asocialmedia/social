import {
  accountLinkErrorMessage,
  hasLinkedProvider,
} from "@asm/auth/validation";
import { useLocalSearchParams } from "expo-router";
// Native port of web's `settings/tabs/account-settings.tsx`.
//
// The three-stage email change is preserved exactly: an account with a current
// address proves ownership with a code sent to that address before a new one
// can be set, and the new address is then confirmed separately. An account with
// no address at all (a Reddit-only signup) skips straight to confirm-new. The
// username, linked sign-in methods and the add-a-password card match web.
import {
  AtSign,
  KeyRound,
  Link2,
  Mail,
  Trash2,
  TriangleAlert,
  Unlink,
} from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { ScrollViewInstance } from "react-native";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { toast } from "@/components/feedback/toast";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { MotionModal } from "@/components/surface/motion-modal";
import { panel3d, PROVIDER_BRAND_CARDS } from "@/components/surface/recipes";
import { OtpInput } from "@/features/auth/components/otp-input";
import { authClient } from "@/features/auth/lib/auth-client";
import { linkProvider } from "@/features/auth/lib/link-provider";
import { useInstall } from "@/features/auth/state/install";
import { useSessionContext } from "@/features/auth/state/session";
import { sleep } from "@/features/media-upload/lib/retry";
import { secureMessageKeyStore } from "@/features/messages/lib/secure-key-store";
import { BlueskyConnectCard } from "@/features/network/components/bluesky-connect-card";
import { ExternalFollowingCard } from "@/features/network/components/external-following-card";
import { MastodonConnectCard } from "@/features/network/components/mastodon-connect-card";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { forgetPrivateIdentity } from "../../../../modules/secure-messaging/src";
import { deletionOwner, reviewDeletion } from "../lib/deletion-receipt";
import {
  changeUsername,
  mutateSettings,
  parseUsernameChange,
  objectOf,
  textOf,
  requestEmailChange,
  sendCurrentEmailCode,
  setPassword as submitNewPassword,
  unlinkProvider,
  verifyEmailChange,
} from "../lib/settings-api";
import type { SettingsMutationResult } from "../lib/settings-api";
import { SectionAnchor } from "../lib/settings-scroll";
import type { AccountFacts } from "../lib/settings-view-model";
import { AccountResolutionDialog } from "./account-resolution-dialog";
import { BirthdayCard } from "./birthday-card";
import { SettingsBrandLogo } from "./settings-brand-logo";
import { SettingsFooterArt } from "./settings-footer-art";
import {
  SettingsButton,
  SettingsCard,
  SettingsCardHeading,
  SettingsDialogIcon,
  SettingsInput,
  SettingsSectionHeader,
} from "./settings-ui";

// idle    -> type the new address, press Update Email
// current -> confirm the code sent to the CURRENT address (skipped when the
//            account has none, e.g. Reddit-only sign-ups)
// new     -> confirm the code sent to the NEW address
type EmailStep = "current" | "idle" | "new";

const SOCIAL_PROVIDERS = ["google", "reddit"] as const;
type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];

function providerLabel(provider: SocialProvider): string {
  return provider === "google" ? "Google" : "Reddit";
}

// Web's `LinkAccountAlert`: the OAuth link callback carries an
// `account_error` or `account_success` query value, surfaced here as a toast.
const LINK_ERROR_MESSAGES: Record<string, string> = {
  account_ownership_conflict:
    "That provider account is already linked to another user",
  already_linked: "This account is already linked to your account",
  cannot_unlink_no_email: "Cannot unlink: No email associated with account",
  cannot_unlink_no_password:
    "Cannot unlink: Need at least one authentication method",
  email_mismatch: "The account email doesn't match your account email",
  google_account_linked_other:
    "This Google account is already linked to another user",
  google_auth_failed: "Google authentication failed. Please try again",
  link_confirmation_required:
    "Confirm that you want to connect this sign-in method first",
  link_requires_password:
    "Add a password before connecting another sign-in method",
  link_requires_verified_email:
    "Add and verify an email address before connecting another sign-in method",
  provider_flow_failed:
    "The provider did not complete account linking. Please try again.",
  social_account_already_linked:
    "That provider account is already linked to another user",
  unauthorized: "You must be logged in to link accounts",
  unknown_error: "An unexpected error occurred. Please try again",
};

const LINK_SUCCESS_MESSAGES: Record<string, string> = {
  google: "Your Google account is now connected",
  google_linked: "Your Google account is now connected",
  google_unlinked: "Your Google account is no longer connected",
  reddit: "Your Reddit account is now connected",
};

export function AccountTab({
  facts,
  onChanged,
  scrollRef,
}: {
  facts: AccountFacts;
  onChanged: () => void;
  scrollRef: RefObject<ScrollViewInstance | null>;
}) {
  const { isDark, theme } = useAppTheme();
  const dialogPanel = panel3d(isDark);
  const { user, refresh } = useSessionContext();
  const { runWithInstallToken } = useInstall();
  const params = useLocalSearchParams<{
    account_error?: string | string[];
    account_success?: string | string[];
    error?: string | string[];
    success?: string | string[];
    link_provider?: string;
    link_user?: string;
    account_collision?: string;
  }>();
  const [collisionId, setCollisionId] = useState<string>();
  const [dismissedCollisionId, setDismissedCollisionId] = useState<string>();
  const callbackCollisionId =
    params.error === "account_collision" ? params.account_collision : undefined;
  const activeCollisionId =
    collisionId ??
    (callbackCollisionId === dismissedCollisionId
      ? undefined
      : callbackCollisionId);
  const [emailVerificationId, setEmailVerificationId] = useState<string>();

  const [linkingProvider, setLinkingProvider] = useState<SocialProvider | null>(
    null
  );
  const handledLink = useRef<string | null>(null);

  // Surface the OAuth-link callback result once, exactly like web's
  // LinkAccountAlert.
  useEffect(() => {
    const pick = (value?: string | string[]) =>
      Array.isArray(value) ? value[0] : value;
    const error = pick(params.error) ?? pick(params.account_error);
    const success = pick(params.account_success) ?? pick(params.success);
    if (error && error !== "account_collision") {
      toast({
        description:
          LINK_ERROR_MESSAGES[error] ?? accountLinkErrorMessage(error),
        title: "Link Failed",
        variant: "destructive",
      });
    }
    if (success && !error && facts.linkedProviders.includes(success)) {
      toast({
        description: LINK_SUCCESS_MESSAGES[success] ?? "All set!",
        title:
          success === "google_unlinked" ? "Account Unlinked" : "Account Linked",
      });
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the params object identity changes each render
  }, [
    params.account_error,
    params.account_success,
    params.error,
    params.success,
    facts.linkedProviders,
  ]);

  useEffect(() => {
    const provider = params.link_provider;
    const expectedUser = params.link_user;
    if (
      !provider ||
      !expectedUser ||
      linkingProvider ||
      params.error ||
      (provider !== "google" && provider !== "reddit")
    ) {
      return;
    }
    const key = `${provider}:${expectedUser}`;
    if (handledLink.current === key) {
      return;
    }
    handledLink.current = key;
    void (async () => {
      try {
        await refresh();
        const current = await authClient.getSession();
        const accounts = await authClient.listAccounts();
        if (
          current.data?.user.id === expectedUser &&
          !accounts.error &&
          hasLinkedProvider(accounts.data, provider)
        ) {
          toast({
            description: `Your ${providerLabel(provider)} account is now connected`,
            title: "Account Connected",
          });
          onChanged();
        } else {
          toast({
            description: "Couldn't verify the connection. Please try again.",
            title: "Couldn't Connect",
            variant: "destructive",
          });
        }
      } catch {
        toast({
          description: "Couldn't verify the connection. Please try again.",
          title: "Couldn't Connect",
          variant: "destructive",
        });
      }
    })();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- verify each returned provider and user once, independent of tab rerenders
  }, [
    params.link_provider,
    params.link_user,
    params.error,
    linkingProvider,
    refresh,
    onChanged,
  ]);

  const [username, setUsername] = useState(facts.username);
  const [savingUsername, setSavingUsername] = useState(false);
  const [usernameSavedAt, setUsernameSavedAt] = useState<string | null>(null);

  const [email, setEmail] = useState(facts.email ?? "");
  const [pendingNewEmail, setPendingNewEmail] = useState<string | null>(null);
  const [emailStep, setEmailStep] = useState<EmailStep>("idle");
  const [emailOtp, setEmailOtp] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  const [providerToConfirm, setProviderToConfirm] =
    useState<SocialProvider | null>(null);

  const run = useCallback(
    async (
      action: () => Promise<SettingsMutationResult>,
      onSuccess: (data?: unknown) => void,
      failureTitle: string
    ) => {
      const result = await runWithInstallToken(action, (value) =>
        Boolean(value && value.kind === "install-token-required")
      );
      if (result === null) {
        return;
      }
      if (result.kind !== "success") {
        if (result.kind === "error") {
          toast({
            description: result.message,
            title: failureTitle,
            variant: "destructive",
          });
        }
        return;
      }
      onSuccess(result.data);
    },
    [runWithInstallToken]
  );

  const submitUsername = () => {
    const next = username.trim().replace(/^@/, "");
    if (!next || next === facts.username) {
      toast({
        description: "That username is already yours, pick a new one",
        title: "No Changes",
      });
      return;
    }
    setSavingUsername(true);
    void (async () => {
      const options = {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      };
      await run(
        () => changeUsername(next, options),
        () => {
          const parsed = parseUsernameChange(null);
          setUsernameSavedAt(parsed.aliasExpiresAt);
          toast({
            description:
              "Your previous username will redirect here for the next 30 days.",
            title: "Username Updated",
          });
          onChanged();
        },
        "Couldn't Update"
      );
      setSavingUsername(false);
    })();
  };

  // Stage 1 - type the new address. When the account already has an email we
  // first mail a code to the CURRENT address; accounts without one start the
  // change immediately and move straight to the new-email code.
  const beginEmailChange = () => {
    const next = email.trim();
    if (!next || next === facts.email) {
      toast({
        description: "That's already your email, try a new one",
        title: "No Changes",
      });
      return;
    }
    setPendingNewEmail(next);
    setEmailVerificationId(undefined);
    setEmailBusy(true);
    void (async () => {
      const options = {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      };
      if (!facts.email) {
        await run(
          () => requestEmailChange(next, "", options),
          (data) => {
            setEmailVerificationId(
              textOf(objectOf(data)?.verificationId) ?? undefined
            );
            setEmailStep("new");
            toast({
              description: `We sent a code to ${next} - enter it to confirm`,
              title: "Check Your Inbox",
            });
          },
          "Couldn't Update"
        );
        setEmailBusy(false);
        return;
      }
      await run(
        () => sendCurrentEmailCode(options),
        () => {
          setEmailStep("current");
          setEmailOtp("");
          toast({
            description: `We emailed a code to ${facts.email}`,
            title: "Code Sent",
          });
        },
        "Couldn't Send Code"
      );
      setEmailBusy(false);
    })();
  };

  const resendCurrentCode = () => {
    void (async () => {
      const options = {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      };
      await run(
        () => sendCurrentEmailCode(options),
        () => {
          toast({
            description: `We emailed a new code to ${facts.email}`,
            title: "Code Resent",
          });
        },
        "Couldn't Send Code"
      );
    })();
  };

  // Stage 2 - confirm the code sent to the current email. This both proves the
  // owner and triggers the code to the new address.
  const confirmCurrentEmail = () => {
    if (!pendingNewEmail) {
      return;
    }
    setEmailBusy(true);
    void (async () => {
      const options = {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      };
      await run(
        () => requestEmailChange(pendingNewEmail, emailOtp, options),
        (data) => {
          setEmailVerificationId(
            textOf(objectOf(data)?.verificationId) ?? undefined
          );
          setEmailOtp("");
          setEmailStep("new");
          toast({
            description: `We sent a code to ${pendingNewEmail} - enter it to confirm`,
            title: "Check Your Inbox",
          });
        },
        "Couldn't Verify"
      );
      setEmailBusy(false);
    })();
  };

  // Stage 3 - confirm the code sent to the new email address.
  const verifyNewEmail = () => {
    if (!pendingNewEmail) {
      return;
    }
    setEmailBusy(true);
    void (async () => {
      const options = {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      };
      await run(
        () =>
          verifyEmailChange(
            pendingNewEmail,
            emailOtp,
            options,
            emailVerificationId
          ),
        (data) => {
          setEmailStep("idle");
          setEmailOtp("");
          setEmailVerificationId(undefined);
          const collision = textOf(objectOf(data)?.collisionId);
          if (collision) {
            setCollisionId(collision);
            setEmail(facts.email ?? "");
            setPendingNewEmail(null);
            return;
          }
          setEmail(pendingNewEmail);
          setPendingNewEmail(null);
          toast({
            description: "Your email is updated and verified!",
            title: "Email Updated",
          });
          onChanged();
        },
        "Couldn't Verify"
      );
      setEmailBusy(false);
    })();
  };

  const cancelEmailChange = () => {
    setEmailVerificationId(undefined);
    setEmailStep("idle");
    setPendingNewEmail(null);
    setEmailOtp("");
    setEmail(facts.email ?? "");
  };

  const submitPassword = () => {
    if (password.length < 8) {
      toast({
        description: "Password must be at least 8 characters",
        title: "Check Your Password",
        variant: "destructive",
      });
      return;
    }
    if (password !== confirmPassword) {
      toast({
        description: "Passwords do not match",
        title: "Check Your Password",
        variant: "destructive",
      });
      return;
    }
    setSavingPassword(true);
    void (async () => {
      const options = {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      };
      await run(
        () => submitNewPassword(password, options),
        () => {
          setPassword("");
          setConfirmPassword("");
          toast({
            description:
              "You can now sign in with your username or email and password.",
            title: "Password Added",
          });
          onChanged();
        },
        "Couldn't Add Password"
      );
      setSavingPassword(false);
    })();
  };

  const connect = async (provider: SocialProvider) => {
    if (!user || linkingProvider) {
      return;
    }
    setLinkingProvider(provider);
    try {
      const result = await linkProvider(provider, user.id, refresh);
      handledLink.current = `${provider}:${user.id}`;
      if (result.status === "complete") {
        toast({
          description: `Your ${providerLabel(provider)} account is now connected`,
          title: "Account Connected",
        });
        onChanged();
      } else if (
        result.status === "redirect-error" &&
        result.code === "account_collision" &&
        result.collisionId
      ) {
        setCollisionId(result.collisionId);
      } else if (result.status !== "cancelled") {
        toast({
          description:
            result.status === "redirect-error"
              ? accountLinkErrorMessage(result.code)
              : "Couldn't verify the connection. Please try again.",
          title: "Couldn't Connect",
          variant: "destructive",
        });
      }
    } catch {
      toast({
        description: "Couldn't start linking. Please try again.",
        title: "Couldn't Connect",
        variant: "destructive",
      });
    }
    setLinkingProvider(null);
  };

  const disconnect = (provider: SocialProvider) => {
    void (async () => {
      const options = {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      };
      await run(
        () => unlinkProvider(provider, options),
        () => {
          toast({
            description: `Your ${provider} account is no longer connected`,
            title: "Account Unlinked",
          });
          onChanged();
        },
        "Couldn't Unlink"
      );
    })();
  };

  const isLinkingReady = facts.canLinkProviders;

  let emailStepHint: string | null = null;
  if (emailStep === "current") {
    emailStepHint = `Step 1 of 2 - confirm the code sent to ${facts.email}`;
  } else if (emailStep === "new") {
    emailStepHint = `Step 2 of 2 - confirm the code sent to ${pendingNewEmail}`;
  }

  return (
    <ScrollView
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      ref={scrollRef}
      showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
    >
      <SettingsSectionHeader
        description="Your username, email and sign-in methods"
        icon={AtSign}
        title="Account"
      />
      {activeCollisionId && (
        <AccountResolutionDialog
          id={activeCollisionId}
          onClose={() => {
            setCollisionId(undefined);
            setDismissedCollisionId(activeCollisionId);
            onChanged();
          }}
        />
      )}

      {facts.hasReddit && !facts.email ? (
        <View
          style={[
            styles.recoveryBanner,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          <View style={styles.recoveryTile}>
            <Mail color="#ffffff" size={16} />
          </View>
          <View style={styles.recoveryBody}>
            <Text style={[styles.recoveryTitle, { color: theme.inputText }]}>
              Add a recovery email
            </Text>
            <Text style={[styles.recoveryCopy, { color: theme.dividerText }]}>
              Reddit doesn&apos;t share your email, so this account has no
              recovery address. Add one so you can reset your password and
              receive account notifications.
            </Text>
          </View>
        </View>
      ) : null}
      {/* One card for identity: username and email are both how people reach
          the account, so they read better as one surface with two parts. */}
      <SettingsCard>
        <SectionAnchor
          id="settings-username"
          style={styles.cardSection}
          tab="account"
        >
          <SettingsCardHeading
            description="How people find you on asocialmedia"
            icon={AtSign}
            title="Username"
          />
          <SettingsInput
            label="Username"
            leadingText="@"
            maxLength={20}
            onChangeText={setUsername}
            placeholder="yourname"
            value={username}
          />
          {/* Web mobile: the field, then a full-width 40px button with a
              12px radius, then the helper copy. */}
          <SettingsButton
            block
            disabled={savingUsername}
            label={savingUsername ? "Updating…" : "Update Username"}
            onPress={submitUsername}
            radius={12}
          />
          <Text style={[styles.note, { color: theme.dividerText }]}>
            {usernameSavedAt
              ? `Your previous username redirects here until ${new Date(
                  usernameSavedAt
                ).toLocaleDateString()}. You can make up to 5 username changes every 30 days.`
              : "Your previous username stays reserved and redirects here for 30 days. You can make up to 5 username changes every 30 days."}
          </Text>
        </SectionAnchor>

        <View style={[styles.divider, { backgroundColor: theme.cardBorder }]} />

        <SectionAnchor
          afterId="settings-username"
          id="settings-email"
          style={styles.cardSection}
          tab="account"
        >
          <SettingsCardHeading
            description="Where we send login and reset links"
            icon={Mail}
            title="Email Address"
          />

          {emailStepHint ? (
            <Text style={[styles.stepHint, { color: theme.dividerText }]}>
              {emailStepHint}
            </Text>
          ) : null}

          {emailStep === "idle" ? (
            <>
              <SettingsInput
                keyboardType="email-address"
                label="Email"
                onChangeText={setEmail}
                placeholder="you@example.com"
                value={email}
              />
              <SettingsButton
                block
                disabled={emailBusy}
                label={emailBusy ? "Sending…" : "Update Email"}
                onPress={beginEmailChange}
                radius={12}
              />
            </>
          ) : null}

          {emailStep === "current" ? (
            <>
              <SettingsInput
                editable={false}
                keyboardType="email-address"
                label="Email"
                onChangeText={setEmail}
                value={email}
              />
              <Text style={[styles.fieldLabel, { color: theme.dividerText }]}>
                Verification code
              </Text>
              <OtpInput onChange={setEmailOtp} value={emailOtp} />
              <View style={styles.rowBetween}>
                <SettingsButton
                  label="Resend code"
                  onPress={resendCurrentCode}
                  size="sm"
                  tone="gray"
                />
                <View style={styles.rowGap}>
                  <SettingsButton
                    label="Cancel"
                    onPress={cancelEmailChange}
                    size="sm"
                    tone="gray"
                  />
                  <SettingsButton
                    disabled={emailBusy}
                    label="Continue"
                    loading={emailBusy}
                    onPress={confirmCurrentEmail}
                    size="sm"
                  />
                </View>
              </View>
            </>
          ) : null}

          {emailStep === "new" ? (
            <>
              <SettingsInput
                editable={false}
                keyboardType="email-address"
                label="New email"
                onChangeText={() => {
                  // Read-only pending address confirmation field.
                }}
                value={pendingNewEmail ?? ""}
              />
              <Text style={[styles.fieldLabel, { color: theme.dividerText }]}>
                Verification code
              </Text>
              <OtpInput onChange={setEmailOtp} value={emailOtp} />
              <View style={styles.actionEndGap}>
                <SettingsButton
                  label="Cancel"
                  onPress={cancelEmailChange}
                  size="sm"
                  tone="gray"
                />
                <SettingsButton
                  disabled={emailBusy}
                  label="Verify & Change"
                  loading={emailBusy}
                  onPress={verifyNewEmail}
                  size="sm"
                />
              </View>
            </>
          ) : null}
        </SectionAnchor>
      </SettingsCard>

      {/* Web order: identity, Bluesky connection, the Bluesky follows card,
          then sign-in methods. */}
      {user ? <BirthdayCard key={user.id} /> : null}
      <BlueskyConnectCard
        emailVerified={facts.emailVerified}
        onChanged={onChanged}
      />

      {user ? (
        <MastodonConnectCard
          userId={user.id}
          emailVerified={facts.emailVerified}
        />
      ) : null}
      {user ? <ExternalFollowingCard source="mastodon" /> : null}
      <SectionAnchor id="settings-linked-accounts" tab="account">
        <View style={styles.section}>
          <SettingsCardHeading
            description="Add another way to sign in"
            icon={KeyRound}
            title="Sign-in methods"
          />
          <Text style={[styles.note, { color: theme.dividerText }]}>
            Connect another provider to sign in to this same asocialmedia
            account. Your posts and messages stay here.
          </Text>
          <View style={styles.providerGrid}>
            {SOCIAL_PROVIDERS.map((provider) => (
              <ProviderCard
                isConnected={facts.linkedProviders.includes(provider)}
                isLinkingReady={isLinkingReady && linkingProvider === null}
                key={provider}
                onPress={() => {
                  if (facts.linkedProviders.includes(provider)) {
                    disconnect(provider);
                  } else {
                    setProviderToConfirm(provider);
                  }
                }}
                provider={provider}
              />
            ))}
          </View>
        </View>
      </SectionAnchor>

      {facts.hasPassword ? null : (
        <SectionAnchor
          id="settings-add-password"
          style={styles.cardSection}
          tab="account"
        >
          <SettingsCard>
            <SettingsCardHeading
              description="Add a backup way to sign in before connecting another provider"
              icon={KeyRound}
              title="Add a Password"
            />
            {facts.emailVerified ? (
              <>
                <SettingsInput
                  label="New password"
                  onChangeText={setPassword}
                  secureTextEntry
                  value={password}
                />
                <SettingsInput
                  label="Confirm password"
                  onChangeText={setConfirmPassword}
                  secureTextEntry
                  value={confirmPassword}
                />
                <View style={styles.actionEnd}>
                  <SettingsButton
                    disabled={savingPassword}
                    label="Add Password"
                    loading={savingPassword}
                    onPress={submitPassword}
                    size="sm"
                  />
                </View>
              </>
            ) : (
              <Text style={[styles.note, { color: theme.dividerText }]}>
                Add and verify an email address above first. This protects your
                account if you lose access to a connected provider.
              </Text>
            )}
          </SettingsCard>
        </SectionAnchor>
      )}
      <SectionAnchor id="settings-delete-account" tab="account">
        <DeleteAccount key={user?.id} username={facts.username} />
      </SectionAnchor>
      <MotionModal
        animationType="fade"
        onRequestClose={() => setProviderToConfirm(null)}
        transparent
        visible={providerToConfirm !== null}
      >
        <Pressable
          onPress={() => setProviderToConfirm(null)}
          style={styles.backdrop}
        >
          <Pressable
            accessibilityViewIsModal
            onPress={() => {
              // Taps on the card must not close the sheet.
            }}
            style={[
              styles.dialog,
              {
                backgroundColor: dialogPanel.background,
                borderColor: dialogPanel.border,
                boxShadow: dialogPanel.shadows,
              },
            ]}
          >
            <View style={styles.dialogTitleRow}>
              <SettingsDialogIcon icon={KeyRound} />
              <Text style={[styles.dialogTitle, { color: theme.inputText }]}>
                Connect{" "}
                {providerToConfirm
                  ? providerLabel(providerToConfirm)
                  : "account"}
                ?
              </Text>
            </View>
            <Text style={[styles.dialogCopy, { color: theme.dividerText }]}>
              Choose the account you want to use as another sign-in method.
            </Text>
            {providerToConfirm ? (
              <View
                style={[
                  styles.dialogProvider,
                  { borderColor: theme.cardBorder },
                ]}
              >
                <SettingsBrandLogo provider={providerToConfirm} size={24} />
                <View style={styles.minWidthZero}>
                  <Text
                    style={[
                      styles.dialogProviderName,
                      { color: theme.inputText },
                    ]}
                  >
                    {providerLabel(providerToConfirm)}
                  </Text>
                  <Text
                    style={[styles.dialogCopy, { color: theme.dividerText }]}
                  >
                    Additional sign-in method
                  </Text>
                </View>
              </View>
            ) : null}
            <Text style={[styles.dialogCopy, { color: theme.dividerText }]}>
              If its email differs from{" "}
              <Text
                style={{ color: theme.inputText, fontFamily: "SofiaProMed" }}
              >
                {facts.email}
              </Text>
              , it will be added to this account without replacing your account
              email.
            </Text>
            <View style={styles.dialogActions}>
              <SettingsButton
                label="Cancel"
                onPress={() => setProviderToConfirm(null)}
                size="sm"
                tone="gray"
              />
              <SettingsButton
                label={`Continue to ${
                  providerToConfirm
                    ? providerLabel(providerToConfirm)
                    : "provider"
                }`}
                onPress={() => {
                  const provider = providerToConfirm;
                  setProviderToConfirm(null);
                  if (provider) {
                    void connect(provider);
                  }
                }}
                size="sm"
              />
            </View>
          </Pressable>
        </Pressable>
      </MotionModal>
      <SettingsFooterArt tab="account" />
    </ScrollView>
  );
}

function ProviderCard({
  isConnected,
  isLinkingReady,
  onPress,
  provider,
}: {
  isConnected: boolean;
  isLinkingReady: boolean;
  onPress: () => void;
  provider: SocialProvider;
}) {
  const brand = PROVIDER_BRAND_CARDS[provider];
  const isGoogle = provider === "google";
  return (
    <Gradient3D
      colors={brand.colors}
      radius={16}
      shadows={brand.shadows}
      style={styles.providerCard}
    >
      <View style={styles.providerHead}>
        <Gradient3D
          colors={brand.logoTileColors}
          radius={12}
          shadows={brand.logoTileShadows}
          style={styles.providerLogoTile}
        >
          <SettingsBrandLogo provider={provider} size={24} />
        </Gradient3D>
        <View style={styles.minWidthZero}>
          <Text style={[styles.providerName, styles.providerNameOnBrand]}>
            {providerLabel(provider)}
          </Text>
          <View
            style={[
              styles.providerChip,
              styles.providerChipBase,
              isConnected
                ? styles.providerChipConnected
                : styles.providerChipIdle,
            ]}
          >
            <Text
              style={[
                styles.providerChipText,
                isConnected
                  ? styles.providerChipTextConnected
                  : styles.providerChipTextIdle,
              ]}
            >
              {isConnected ? "Connected" : "Not connected"}
            </Text>
          </View>
        </View>
      </View>
      <View style={styles.providerAction}>
        <SettingsButton
          block
          disabled={!isConnected && !isLinkingReady}
          label={providerButtonLabel(isConnected)}
          leadingIcon={isConnected ? Unlink : Link2}
          onPress={onPress}
          size="sm"
          tone={isGoogle ? "onGoogle" : "onReddit"}
        />
      </View>
    </Gradient3D>
  );
}

function providerButtonLabel(isConnected: boolean): string {
  return isConnected ? "Disconnect" : "Connect";
}

const styles = StyleSheet.create({
  actionEnd: { alignItems: "flex-end" },
  actionEndGap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "flex-end",
  },
  backdrop: {
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.6)",
    flex: 1,
    justifyContent: "center",
    padding: 24,
  },
  // The card's own `gap` cannot reach children wrapped in a SectionAnchor, so
  // each anchored section carries the same 12px rhythm the card uses.
  cardSection: { gap: 12 },
  content: { flexGrow: 1, gap: 18, padding: 16, paddingBottom: 0 },
  dialog: {
    borderCurve: "continuous",
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
    maxWidth: 440,
    padding: 20,
    width: "100%",
  },
  dialogActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "flex-end",
    marginTop: 4,
  },
  dialogCopy: { fontFamily: "SofiaProReg", fontSize: 13, lineHeight: 19 },
  dialogProvider: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 12,
    padding: 12,
  },
  dialogProviderName: { fontFamily: "SofiaProMed", fontSize: 14 },
  dialogTitle: { fontFamily: "SofiaProBold", fontSize: 16 },
  dialogTitleRow: { alignItems: "center", flexDirection: "row", gap: 8 },
  divider: { height: 1, marginVertical: 12 },
  fieldLabel: { fontFamily: "SofiaProMed", fontSize: 13 },
  minWidthZero: { flexShrink: 1, minWidth: 0 },
  note: { fontFamily: "SofiaProReg", fontSize: 12, lineHeight: 17 },
  providerAction: { marginTop: "auto", width: "100%" },
  providerCard: {
    alignItems: "stretch",
    flexGrow: 1,
    gap: 16,
    minHeight: 152,
    padding: 18,
    width: "48%",
  },
  providerChip: { alignSelf: "flex-start", marginTop: 4 },
  providerChipBase: {
    borderRadius: 9999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  providerChipConnected: {
    backgroundColor: "rgba(255,255,255,0.16)",
    borderColor: "rgba(255,255,255,0.38)",
    boxShadow:
      "inset 0 1px 1px rgba(255,255,255,0.34), inset 0 -1px 2px rgba(0,0,0,0.14), 0 1px 2px rgba(0,0,0,0.16)",
  },
  providerChipIdle: {
    backgroundColor: "rgba(255,255,255,0.1)",
    borderColor: "rgba(255,255,255,0.25)",
  },
  providerChipText: {
    fontFamily: "SofiaProBold",
    fontSize: 11,
    fontWeight: "normal",
  },
  providerChipTextConnected: { color: "#ffffff" },
  providerChipTextIdle: { color: "rgba(255,255,255,0.85)" },
  providerGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 14,
    justifyContent: "space-between",
  },
  providerHead: { alignItems: "center", flexDirection: "row", gap: 12 },
  providerLogoTile: { height: 40, width: 40 },
  providerName: { fontFamily: "SofiaProBold", fontSize: 15 },
  providerNameOnBrand: { color: "#ffffff" },
  recoveryBanner: {
    borderCurve: "continuous",
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    gap: 12,
    padding: 16,
  },
  recoveryBody: { flex: 1, gap: 4 },
  recoveryCopy: { fontFamily: "SofiaProReg", fontSize: 13, lineHeight: 18 },
  recoveryTile: {
    alignItems: "center",
    backgroundColor: "#ff4500",
    borderRadius: 9999,
    height: 32,
    justifyContent: "center",
    width: 32,
  },
  recoveryTitle: { fontFamily: "SofiaProMed", fontSize: 14 },
  rowBetween: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    justifyContent: "space-between",
  },
  rowGap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  section: { gap: 12 },
  stepHint: { fontFamily: "SofiaProMed", fontSize: 12 },
});

function DeleteAccount({ username }: { username: string }) {
  const { user, signOut } = useSessionContext();
  const [review, setReview] = useState<ReturnType<typeof reviewDeletion>>(null);
  const { theme } = useAppTheme();
  const [communities, setCommunities] = useState<
    { id: string; slug: string }[]
  >([]);
  const [successors, setSuccessors] = useState<Record<string, string>>({});
  const missingSuccessor = communities.some(
    (space) => !successors[space.id]?.trim()
  );
  const [proof, setProof] = useState("");
  const [name, setName] = useState("");
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { runWithInstallToken } = useInstall();
  const path = "/api/users/account-deletion";
  function confirm() {
    setBusy(true);
    setError("");
    return submit().finally(() => setBusy(false));
  }
  async function submit() {
    try {
      const options = {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      };
      if (!proof) {
        const result = await mutateSettings(
          path,
          "GET",
          undefined,
          options,
          "Unable to request deletion confirmation."
        );
        if (result.kind !== "success") {
          if (result.kind === "error") {
            setError(
              result.status === 0
                ? "Check your connection and try again."
                : result.message
            );
          } else {
            setError("Verify this installation and try again.");
          }
          return;
        }
        const data = objectOf(result.data);
        const token = textOf(data?.proof);
        if (token) {
          setReview(reviewDeletion(data, user?.id));
          setProof(token);
          setSuccessors({});
          setCommunities(
            Array.isArray(data?.communities)
              ? data.communities.flatMap((value: unknown) => {
                  const row = objectOf(value);
                  const id = textOf(row?.id);
                  const slug = textOf(row?.slug);
                  return id && slug ? [{ id, slug }] : [];
                })
              : []
          );
        } else {
          setError("Unable to request deletion confirmation.");
        }
        return;
      }
      const result = await runWithInstallToken(
        () =>
          mutateSettings(
            path,
            "POST",
            { username: name, successors, proof, phrase, acknowledged: true },
            options,
            "We couldn’t confirm deletion. Please try again."
          ),
        (value) => value?.kind === "install-token-required"
      );
      if (!result) {
        return;
      }
      if (
        result.kind === "success" &&
        objectOf(result.data)?.status === "accepted"
      ) {
        const actor = deletionOwner(review, result.data, user?.id);
        if (actor) {
          const cleanup = Promise.allSettled([
            secureMessageKeyStore.clear(actor),
            forgetPrivateIdentity(actor),
          ]);
          await Promise.race([cleanup, sleep(5000)]);
        }
        await signOut();
      } else {
        setError(
          result.kind === "error" ? result.message : "Please sign in again."
        );
      }
    } catch {
      setError("Check your connection and try again.");
    }
  }
  return (
    <Gradient3D
      colors={["#c72734", "#8e1124"]}
      radius={16}
      shadows="inset 0 0 0 1px rgba(255,255,255,0.33), inset 0 2px 2px rgba(255,255,255,0.35), 0 0 0 1px #680916, 0 3px 6px rgba(66,6,20,0.2)"
      style={{ alignItems: "stretch", padding: 20, gap: 14 }}
    >
      <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
        <Gradient3D
          colors={["rgba(255,255,255,0.22)", "rgba(255,255,255,0.1)"]}
          radius={12}
          shadows="inset 0 0 0 1px rgba(255,255,255,0.28), inset 0 1.5px 2px rgba(255,255,255,0.42), 0 0 0 1px rgba(255,255,255,0.24), 0 2px 4px rgba(66,6,20,0.18)"
          style={{ width: 44, height: 44 }}
        >
          <TriangleAlert color="white" size={24} />
        </Gradient3D>
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            accessibilityRole="header"
            style={{ color: "white", fontFamily: "SofiaProBold", fontSize: 18 }}
          >
            Delete account
          </Text>
          <Text
            style={{ color: "white", fontFamily: "SofiaProMed", fontSize: 14 }}
          >
            This can’t be undone.
          </Text>
        </View>
      </View>
      <Text
        style={{
          color: "white",
          fontFamily: "SofiaProReg",
          fontSize: 14,
          lineHeight: 20,
        }}
      >
        You’ll lose your profile, posts and messages. To continue, you must have
        signed in within the last five minutes.
      </Text>
      {proof ? (
        <SettingsCard style={{ padding: 14 }}>
          <Text style={[styles.note, { color: theme.dividerText }]}>
            You’ll be signed out everywhere. Your posts and profile disappear.
            Anonymous placeholders keep replies intact. Standard chats become
            read-only for 30 days. Copies saved by other people may remain.
          </Text>
          <Text style={[styles.note, { color: theme.dividerText }]}>
            Your username, email and connected sign-ins are reserved for 30
            days. Uploads and account records are scheduled for removal within
            that time. Connected services keep their own accounts. You cannot
            undo deletion.
          </Text>
          {review ? (
            <>
              <Text style={[styles.note, { color: theme.dividerText }]}>
                Save any private chat history you need before deleting your
                local keys. Save this private receipt code to check deletion
                progress after sign-out.
              </Text>
              <Text
                selectable
                style={[styles.note, { color: theme.dividerText }]}
              >
                {getApiBaseUrl()}/deletion-status
              </Text>
              <Text
                selectable
                style={[styles.note, { color: theme.dividerText }]}
              >
                {review.code}
              </Text>
            </>
          ) : null}
          {communities.map((space) => (
            <SettingsInput
              key={space.id}
              label={`Transfer a/${space.slug} to this moderator (username)`}
              value={successors[space.id] ?? ""}
              onChangeText={(value) =>
                setSuccessors((previous) => ({
                  ...previous,
                  [space.id]: value,
                }))
              }
            />
          ))}
          <SettingsInput
            label={`Enter your username (${username})`}
            value={name}
            onChangeText={setName}
          />
          <SettingsInput
            label="Type DELETE MY ACCOUNT"
            value={phrase}
            onChangeText={setPhrase}
            autoCapitalize="characters"
          />
          <SettingsButton
            label="Cancel"
            tone="surface"
            disabled={busy}
            onPress={() => {
              setProof("");
              setReview(null);
              setName("");
              setPhrase("");
              setError("");
            }}
          />
          <SettingsButton
            label="I understand. Permanently delete account"
            tone="danger"
            loading={busy}
            disabled={
              missingSuccessor ||
              name !== username ||
              phrase !== "DELETE MY ACCOUNT"
            }
            onPress={confirm}
          />
        </SettingsCard>
      ) : (
        <SettingsButton
          tone="onDanger"
          leadingIcon={Trash2}
          label="Review account deletion"
          loading={busy}
          onPress={confirm}
        />
      )}
      {error ? (
        <Text
          accessibilityRole="alert"
          style={[
            styles.note,
            {
              color: "white",
              backgroundColor: "rgba(0,0,0,0.2)",
              padding: 12,
              borderRadius: 12,
            },
          ]}
        >
          {error}
        </Text>
      ) : null}
    </Gradient3D>
  );
}
