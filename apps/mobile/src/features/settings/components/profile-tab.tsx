// Native port of web's `settings/tabs/profile-settings.tsx`.
//
// The hero (banner spanning the top, avatar overlapping its lower-left by half,
// display-name field beside it), the bio editor with its word counter, and the
// two-column social links grid all match web. Media picks upload immediately
// through the same pipeline the profile edit modal uses, so the hero reflects a
// saved image without a second round-trip; Save submits the text fields through
// PATCH /api/users/[userId]/profile, exactly like web.
import {
  MAX_CUSTOM_URLS,
  normalizeCustomUrl,
  updateUserProfileSchema,
} from "@asm/auth/validation";
import type { UpdateUserProfileValues } from "@asm/auth/validation";
import { Globe, Link2, Plus, UserRound, X } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { ScrollViewInstance } from "react-native";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { toast } from "@/components/feedback/toast";
import { authClient } from "@/features/auth/lib/auth-client";
import { useInstall } from "@/features/auth/state/install";
import type { SessionUser } from "@/features/auth/state/session";
import {
  popupCache,
  popupProfileKey,
} from "@/features/home/components/profile-cache";
import { ProfileBioEditor } from "@/features/profile/components/profile-bio-editor";
import { fetchProfileByUsername } from "@/features/profile/lib/profile-api";
import type { ProfileHeaderProfile } from "@/features/profile/lib/profile-view-model";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useConnectivity } from "@/lib/network/connectivity";
import { useReconnect } from "@/lib/offline/use-reconnect";
import { useAppTheme } from "@/theme";

import { isBioWithinWordLimit } from "../lib/bio-editor";
import { SectionAnchor } from "../lib/settings-scroll";
import { SettingsFooterArt } from "./settings-footer-art";
import { SettingsBannerInput, SettingsAvatarInput } from "./settings-media";
import { SettingsCardSkeleton } from "./settings-skeleton";
import { SocialBrandIcon } from "./settings-social-icons";
import {
  SettingsButton,
  SettingsCard,
  SettingsIconButton,
  SettingsSubcard,
  SettingsInput,
  SettingsSectionHeader,
} from "./settings-ui";

type SocialFieldName =
  | "githubUsername"
  | "linkedinUsername"
  | "redditUsername"
  | "twitterUsername";

interface SocialFieldConfig {
  brand: "github" | "linkedin" | "reddit" | "x-twitter";
  label: string;
  name: SocialFieldName;
  placeholder: string;
}

// Web's SOCIAL_FIELDS, in the same order and with the same placeholders.
const SOCIAL_FIELDS: SocialFieldConfig[] = [
  {
    brand: "github",
    label: "GitHub",
    name: "githubUsername",
    placeholder: "octocat",
  },
  {
    brand: "linkedin",
    label: "LinkedIn",
    name: "linkedinUsername",
    placeholder: "john-doe",
  },
  {
    brand: "x-twitter",
    label: "Twitter / X",
    name: "twitterUsername",
    placeholder: "yourhandle",
  },
  {
    brand: "reddit",
    label: "Reddit",
    name: "redditUsername",
    placeholder: "yourusername",
  },
];

interface ProfileDraft {
  bio: string;
  customUrls: string[];
  displayName: string;
  githubUsername: string;
  linkedinUsername: string;
  redditUsername: string;
  twitterUsername: string;
}

function draftFromProfile(profile: ProfileHeaderProfile): ProfileDraft {
  return {
    bio: profile.bio ?? "",
    customUrls: [...profile.customUrls],
    displayName: profile.displayName ?? "",
    githubUsername: profile.githubUsername ?? "",
    linkedinUsername: profile.linkedinUsername ?? "",
    redditUsername: profile.redditUsername ?? "",
    twitterUsername: profile.twitterUsername ?? "",
  };
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function errorMessageOf(body: unknown, fallback: string): string {
  if (typeof body === "object" && body !== null && "error" in body) {
    const { error } = body as { error?: unknown };
    if (typeof error === "string" && error) {
      return error;
    }
  }
  if (typeof body === "string" && body) {
    return body;
  }
  return fallback;
}

// Web's custom links: up to three rows under the social usernames, each with a
// remove button, then "Add custom link" while there is room. A bare domain
// gains https:// on save through the shared `normalizeCustomUrl`.
function CustomUrlsField({
  links,
  onChange,
}: {
  links: string[];
  onChange: (next: string[]) => void;
}) {
  const { theme } = useAppTheme();
  return (
    <View style={styles.customUrls}>
      <Text style={[styles.customUrlsTitle, { color: theme.inputText }]}>
        Custom links
      </Text>
      {links.map((link, index) => (
        <View key={`custom-url-${index}`} style={styles.customUrlRow}>
          <View style={styles.customUrlInput}>
            <SettingsInput
              hideLabel
              keyboardType="url"
              label={`Custom link ${index + 1}`}
              leading={<Globe color={theme.dividerText} size={16} />}
              maxLength={200}
              onChangeText={(value) =>
                onChange(
                  links.map((entry, position) =>
                    position === index ? value : entry
                  )
                )
              }
              placeholder="https://yourwebsite.com"
              value={link}
            />
          </View>
          <SettingsIconButton
            accessibilityLabel={`Remove custom link ${index + 1}`}
            icon={X}
            iconSize={16}
            onPress={() =>
              onChange(links.filter((_, position) => position !== index))
            }
            size={40}
          />
        </View>
      ))}
      {links.length < MAX_CUSTOM_URLS ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={5}
          style={({ pressed }) => [
            styles.customUrlAdd,
            { opacity: pressed ? 0.7 : 1 },
          ]}
          onPress={() => onChange([...links, ""])}
        >
          <SettingsSubcard
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              borderRadius: 9999,
              paddingHorizontal: 12,
              minHeight: 36,
            }}
          >
            <Plus size={16} color={theme.inputText} />
            <Text
              style={{
                fontFamily: "SofiaProReg",
                fontSize: 14,
                color: theme.inputText,
              }}
            >
              Add custom link
            </Text>
          </SettingsSubcard>
        </Pressable>
      ) : null}
      <Text style={[styles.customUrlsHint, { color: theme.dividerText }]}>
        Add up to {MAX_CUSTOM_URLS} links, like a portfolio, shop or blog.
      </Text>
    </View>
  );
}

export function ProfileTab({
  onChanged,
  onNavigateToAccount,
  scrollRef,
  user,
}: {
  onChanged: () => void;
  onNavigateToAccount: () => void;
  scrollRef: RefObject<ScrollViewInstance | null>;
  user: SessionUser | null;
}) {
  const { theme } = useAppTheme();
  const { runWithInstallToken } = useInstall();
  const offline = useConnectivity((state) => state.offline);
  const [profile, setProfile] = useState<ProfileHeaderProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<ProfileDraft>({
    bio: "",
    customUrls: [],
    displayName: "",
    githubUsername: "",
    linkedinUsername: "",
    redditUsername: "",
    twitterUsername: "",
  });
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const bioOffset = useRef(0);
  const focusBio = useCallback(() => {
    scrollRef.current?.scrollTo({
      animated: true,
      y: Math.max(0, bioOffset.current - 12),
    });
  }, [scrollRef]);

  const profileName = user?.username ?? user?.id;
  const saveLabel = saving ? "Saving…" : "Save Changes";
  const load = useCallback(async () => {
    if (!profileName) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const cookie = await authClient.getCookie();
      const next = await fetchProfileByUsername(profileName, {
        apiBase: getApiBaseUrl(),
        cookie,
      });
      setProfile(next);
      setDraft(draftFromProfile(next));
      setAvatarUrl(next.avatarUrl);
      setBannerUrl(next.bannerUrl);
    } catch {
      // Show the retry inside Profile. Other settings tabs share this pager.
    }
    setLoading(false);
  }, [profileName]);

  useReconnect(() => {
    if (!profile) {
      return load();
    }
  });
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- load() awaits the fetch before touching state
    void load();
  }, [load]);

  const setField = <Key extends keyof ProfileDraft>(
    key: Key,
    value: ProfileDraft[Key]
  ) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const save = async () => {
    if (!profile || saving) {
      return;
    }
    const customUrls = draft.customUrls.map(normalizeCustomUrl);
    const values: UpdateUserProfileValues = {
      bio: draft.bio,
      customDomain: profile.customDomain ?? "",
      customUrls,
      displayName: draft.displayName,
      githubUsername: draft.githubUsername,
      linkedinUsername: draft.linkedinUsername,
      redditUsername: draft.redditUsername,
      twitterUsername: draft.twitterUsername,
    };
    const parsed = updateUserProfileSchema.safeParse(values);
    if (!parsed.success) {
      toast({
        description:
          parsed.error.issues[0]?.message ?? "Check the highlighted fields.",
        title: "Couldn't Save",
        variant: "destructive",
      });
      return;
    }
    const hasChanges =
      parsed.data.displayName !== (profile.displayName ?? "") ||
      parsed.data.bio !== (profile.bio ?? "") ||
      parsed.data.githubUsername !== (profile.githubUsername ?? "") ||
      parsed.data.linkedinUsername !== (profile.linkedinUsername ?? "") ||
      parsed.data.twitterUsername !== (profile.twitterUsername ?? "") ||
      parsed.data.redditUsername !== (profile.redditUsername ?? "") ||
      JSON.stringify(customUrls.filter(Boolean)) !==
        JSON.stringify(profile.customUrls);
    if (!hasChanges) {
      toast({
        description: "Looks like nothing changed, make a tweak and save!",
        title: "No Changes",
      });
      return;
    }

    setSaving(true);
    const result = await runWithInstallToken(
      async () => {
        const response = await fetch(
          `${getApiBaseUrl()}/api/users/${encodeURIComponent(profile.id)}/profile`,
          {
            body: JSON.stringify(parsed.data),
            headers: {
              "Content-Type": "application/json",
              cookie: await authClient.getCookie(),
            },
            method: "PATCH",
          }
        );
        const body = await readBody(response);
        if (response.ok) {
          return { kind: "success" } as const;
        }
        if (
          response.status === 403 &&
          typeof body === "object" &&
          body !== null &&
          (body as { error?: unknown }).error === "install-token-required"
        ) {
          return { kind: "install-token-required" } as const;
        }
        return {
          kind: "error",
          message: errorMessageOf(body, "Couldn't save your profile."),
        } as const;
      },
      (value) => value.kind === "install-token-required"
    );
    setSaving(false);
    if (result === null) {
      return;
    }
    if (result.kind !== "success") {
      toast({
        description:
          result.kind === "error"
            ? result.message
            : "Couldn't verify this install.",
        title: "Couldn't Save",
        variant: "destructive",
      });
      return;
    }
    const savedUrls = customUrls.filter(Boolean);
    setDraft((current) => ({ ...current, customUrls: savedUrls }));
    setProfile((current) =>
      current ? { ...current, ...parsed.data, customUrls: savedUrls } : current
    );
    toast({
      description: "Your profile is looking fresh!",
      title: "Profile Updated",
    });
    onChanged();
  };

  if (!user) {
    return (
      <ScrollView
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        ref={scrollRef}
        showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
      >
        <SettingsSectionHeader
          description="How you appear across asocialmedia"
          icon={UserRound}
          title="Profile"
        />
        <SettingsCard>
          <Text style={[styles.note, { color: theme.dividerText }]}>
            Sign in to edit your profile.
          </Text>
        </SettingsCard>
      </ScrollView>
    );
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
        description="How you appear across asocialmedia"
        icon={UserRound}
        title="Profile"
      />

      {!profile && !loading ? (
        <SettingsCard>
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.note, { color: theme.dividerText }]}
          >
            {offline
              ? "Your profile isn’t saved on this device yet. It will load when you’re back online."
              : "Couldn’t load your profile."}
          </Text>
          {offline ? null : (
            <SettingsButton label="Try again" size="sm" onPress={load} />
          )}
        </SettingsCard>
      ) : null}
      {loading && !profile ? (
        <>
          <SettingsCardSkeleton fields={1} />
          <SettingsCardSkeleton fields={2} />
        </>
      ) : null}
      {profile && (
        <>
          <SectionAnchor id="settings-profile" tab="profile">
            <SettingsCard padded={false} style={styles.heroCard}>
              <SettingsBannerInput
                canRemove={Boolean(bannerUrl)}
                onChanged={setBannerUrl}
                src={bannerUrl}
              />
              <View style={styles.heroRow}>
                <View style={styles.avatarSlot}>
                  <SettingsAvatarInput
                    canDelete={Boolean(avatarUrl)}
                    onChanged={(nextAvatarUrl) => {
                      setAvatarUrl(nextAvatarUrl);
                      if (profile) {
                        const key = popupProfileKey(
                          getApiBaseUrl(),
                          profile.id
                        );
                        const cached = popupCache.getStaleProfile(key);
                        if (cached) {
                          popupCache.setProfile(key, {
                            ...cached,
                            avatarUrl: nextAvatarUrl,
                          });
                        }
                      }
                    }}
                    src={avatarUrl}
                  />
                </View>
                <View style={styles.heroName}>
                  <SettingsInput
                    label="Display name"
                    onChangeText={(value) => setField("displayName", value)}
                    placeholder="Your display name"
                    value={draft.displayName}
                  />
                  <Text style={[styles.heroHint, { color: theme.dividerText }]}>
                    Want to edit your username?{" "}
                    <Text onPress={onNavigateToAccount} style={styles.heroLink}>
                      Visit here
                    </Text>
                  </Text>
                </View>
              </View>
            </SettingsCard>
          </SectionAnchor>

          <View
            onLayout={(event) => {
              bioOffset.current = event.nativeEvent.layout.y;
            }}
          >
            <SettingsCard>
              <ProfileBioEditor
                onFocus={focusBio}
                value={draft.bio}
                onChangeText={(value) => setField("bio", value)}
              />

              <View style={styles.socialBlock}>
                <View style={styles.socialTitleRow}>
                  <Link2 color={theme.dividerText} size={16} />
                  <Text
                    style={[styles.socialTitle, { color: theme.inputText }]}
                  >
                    Social links
                  </Text>
                </View>
                <View style={styles.socialGrid}>
                  {SOCIAL_FIELDS.map((item) => (
                    <SettingsInput
                      key={item.name}
                      label={item.label}
                      leading={
                        <SocialBrandIcon
                          color={theme.dividerText}
                          name={item.brand}
                          size={16}
                        />
                      }
                      onChangeText={(value) => setField(item.name, value)}
                      placeholder={item.placeholder}
                      value={draft[item.name]}
                    />
                  ))}
                </View>
                <CustomUrlsField
                  links={draft.customUrls}
                  onChange={(next) => setField("customUrls", next)}
                />
              </View>
            </SettingsCard>
          </View>

          <View style={styles.saveRow}>
            <SettingsButton
              disabled={offline || saving || !isBioWithinWordLimit(draft.bio)}
              label={offline ? "Reconnect to save" : saveLabel}
              onPress={() => {
                void save();
              }}
            />
          </View>
        </>
      )}
      <SettingsFooterArt tab="profile" />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  avatarSlot: { marginTop: -56 },
  bioBlock: { gap: 6 },
  content: { flexGrow: 1, gap: 18, padding: 16, paddingBottom: 0 },
  counterRow: { alignItems: "flex-end" },
  customUrlAdd: { alignSelf: "flex-start" },
  customUrlInput: { flex: 1, minWidth: 0 },
  customUrlRow: { alignItems: "center", flexDirection: "row", gap: 8 },
  customUrls: { gap: 8 },
  customUrlsHint: { fontFamily: "SofiaProReg", fontSize: 12 },
  customUrlsTitle: { fontFamily: "SofiaProMed", fontSize: 14 },
  heroCard: { overflow: "hidden" },
  heroHint: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    lineHeight: 16,
    marginTop: 8,
  },
  heroLink: { color: "#ff9500", fontFamily: "SofiaProMed" },
  heroName: { flex: 1, minWidth: 0, paddingTop: 8 },
  heroRow: {
    flexDirection: "row",
    gap: 16,
    paddingBottom: 20,
    paddingHorizontal: 16,
  },
  legalLink: { paddingVertical: 6 },
  legalTitle: { fontFamily: "SofiaProBold", fontSize: 16 },
  note: { fontFamily: "SofiaProReg", fontSize: 14 },
  saveRow: { alignItems: "flex-end" },
  socialBlock: { gap: 14, paddingTop: 4 },
  socialGrid: { gap: 14 },
  socialTitle: { fontFamily: "SofiaProBold", fontSize: 14 },
  socialTitleRow: { alignItems: "center", flexDirection: "row", gap: 8 },
});
