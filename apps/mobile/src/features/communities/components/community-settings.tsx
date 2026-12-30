import {
  COMMUNITY_ACCESS_OPTIONS,
  splitCommunityRules,
} from "@asm/db/communities";
import { LinearGradient } from "expo-linear-gradient";
import {
  ArrowLeft,
  ListOrdered,
  UserRound,
  ShieldCheck,
  Globe2,
  KeyRound,
  LockKeyhole,
  Users,
} from "lucide-react-native";
import { useState } from "react";
import { ScrollView, Text, View, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { z } from "zod";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { FeedTabs } from "@/features/feed/components/feed-tabs";
import { chip3d, surface3d } from "@/features/messages/lib/message-recipes";
import { HeaderBannerWash } from "@/features/post/components/post-detail-header";
import { ProfileEditCard } from "@/features/settings/components/profile-edit-card";
import { SettingsChoice } from "@/features/settings/components/settings-choice";
import {
  SettingsButton,
  SettingsCard,
  SettingsInput,
  SettingsSectionHeader,
  SettingsSwitch,
} from "@/features/settings/components/settings-ui";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useSettingsRequest } from "@/lib/network/use-settings-request";
import { useAppTheme } from "@/theme";

import type { CommunityData } from "../lib/communities-api";
import { resolveCommunityAccentColor } from "../lib/community-accents";
import { communityMediaUrl } from "../lib/community-page-cache";
import { CommunityAccentPicker } from "./community-accent-picker";
import { CommunityAvatar } from "./community-avatar";
import { CommunityJoinRequests } from "./community-join-requests";
import { CommunityRosterCard } from "./community-roster-card";
import { CommunityTopicPicker } from "./community-topic-picker";

const accessIcons = {
  PUBLIC: Globe2,
  RESTRICTED: Users,
  PRIVATE: LockKeyhole,
  INVITE: KeyRound,
};
const sections = ["Profile", "Rules", "Access", "Moderation"].map((value) => ({
  label: value,
  value,
}));

export function CommunityRules({ rules }: { rules?: string[] }) {
  const { theme, isDark } = useAppTheme();
  if (!rules?.length) {
    return null;
  }
  const card = surface3d(isDark);
  const chip = chip3d(isDark);
  return (
    <View
      className="gap-3 rounded-2xl border p-4"
      style={{
        backgroundColor: theme.cardBg,
        borderColor: card.border,
        boxShadow: card.shadows,
      }}
    >
      <View className="flex-row items-center gap-2">
        <ListOrdered size={16} color={theme.dividerText} />
        <Text
          accessibilityRole="header"
          className="font-sofiaProSoftBold flex-1 text-sm"
          style={{ color: theme.inputText }}
        >
          Community rules
        </Text>
      </View>
      {rules.map((rule, index) => (
        <View key={rule} className="flex-row items-start gap-2.5">
          <View
            className="size-5 items-center justify-center rounded-md border"
            style={{
              backgroundColor: chip.background,
              borderColor: chip.border,
              boxShadow: chip.shadows,
            }}
          >
            <Text
              className="font-sofiaProSoftBold text-xs tabular-nums"
              style={{ color: theme.inputText }}
            >
              {index + 1}
            </Text>
          </View>
          <Text
            className="font-sofiaProSoft flex-1 text-sm leading-5"
            style={{ color: theme.inputText }}
          >
            {rule}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function CommunitySettings({
  community,
  owner,
  viewerId,
  close,
  refresh,
  onProfile,
}: {
  community: CommunityData;
  owner: boolean;
  viewerId: string;
  close: () => void;
  refresh: () => void;
  onProfile: (username: string) => void;
}) {
  const { theme, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const request = useSettingsRequest();
  const [tab, setTab] = useState("Profile");
  const [name, setName] = useState(community.name);
  const [description, setDescription] = useState(community.description);
  const [accentColor, setAccentColor] = useState(
    community.accentColor ?? "slate"
  );
  const [topics, setTopics] = useState(community.topics);
  const [rulesText, setRulesText] = useState(community.rules?.join("\n") ?? "");
  const [access, setAccess] = useState(
    community.inviteOnly ? "INVITE" : community.type
  );
  const [mature, setMature] = useState(community.mature);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [username, setUsername] = useState("");
  const [invites, setInvites] = useState<string[]>([]);
  const [avatar, setAvatar] = useState(community.avatarUrl);
  const [banner, setBanner] = useState(community.bannerUrl);
  const rules = splitCommunityRules(rulesText);
  const header = communityMediaUrl(banner, getApiBaseUrl());
  const endpoint = `/api/communities/${community.slug}/settings`;
  const title = {
    fontFamily: "SofiaProBold",
    fontSize: 16,
    color: theme.inputText,
  };
  const hint = {
    fontFamily: "SofiaProReg",
    fontSize: 13,
    lineHeight: 18,
    color: theme.dividerText,
  };
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Couldn’t save changes."
      );
    }
    setBusy(false);
  }
  function invitations(target?: string, revoke = false) {
    void run(async () => {
      const data = await request(
        endpoint,
        target ? "POST" : "GET",
        target ? { username: target, revoke } : undefined
      );
      setInvites(
        z.object({ invitations: z.array(z.string()) }).parse(data).invitations
      );
      if (target) {
        setUsername("");
        setMessage(
          revoke
            ? "Invitation revoked"
            : "Invitation ready. Share the community address with them."
        );
      }
    });
  }
  function save() {
    void run(async () => {
      if (rules.length > 10 || rules.some((rule) => rule.length > 250)) {
        throw new Error("Use up to 10 rules, each within 250 characters.");
      }
      await request(endpoint, "PATCH", {
        name,
        description,
        accentColor,
        topics,
        rules,
        ...(owner ? { access, mature } : {}),
      });
      setMessage("Settings saved");
      refresh();
    });
  }
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: theme.containerBg,
        paddingBottom: insets.bottom,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 16,
          paddingTop: insets.top + 12,
          paddingBottom: 12,
          overflow: "hidden",
        }}
      >
        {header ? (
          <HeaderBannerWash key={header} bannerUrl={header} />
        ) : (
          <LinearGradient
            colors={[
              resolveCommunityAccentColor(accentColor, isDark),
              "transparent",
              "transparent",
            ]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[StyleSheet.absoluteFill, { opacity: 0.25 }]}
          />
        )}
        <IconButton3D
          accessibilityLabel="Back"
          icon={ArrowLeft}
          size={40}
          iconSize={20}
          onPress={close}
        />
        <View
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
          }}
        >
          <CommunityAvatar
            community={{ ...community, avatarUrl: avatar }}
            size={28}
          />
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[
              title,
              { fontSize: 18, flexShrink: 1, color: theme.inputText },
            ]}
          >
            Configure a/{community.slug}
          </Text>
        </View>
        <View style={{ width: 40 }} />
      </View>
      <FeedTabs
        tabs={sections}
        active={tab}
        scrollable
        alignment="start"
        onChange={(next) => {
          setTab(next);
          setMessage("");
          if (next === "Moderation" && community.inviteOnly) {
            invitations();
          }
        }}
      />
      <ScrollView
        key={tab}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          padding: 16,
          gap: 16,
          width: "100%",
          maxWidth: 760,
          alignSelf: "center",
        }}
      >
        {tab === "Profile" && (
          <>
            <SettingsSectionHeader
              icon={UserRound}
              title="Profile"
              description={`How a/${community.slug} appears across asocialmedia`}
            />
            <ProfileEditCard
              communitySlug={community.slug}
              avatarUrl={avatar}
              bannerUrl={banner}
              onAvatar={(url) => {
                setAvatar(url);
                refresh();
              }}
              onBanner={(url) => {
                setBanner(url);
                refresh();
              }}
            >
              <SettingsInput
                label="Community name"
                value={name}
                maxLength={21}
                onChangeText={setName}
              />
              <Text style={[hint, { marginTop: 8 }]}>
                Photos update immediately. Your address stays a/{community.slug}
                .
              </Text>
            </ProfileEditCard>
            <SettingsCard>
              <SettingsInput
                label="Description"
                value={description}
                onChangeText={setDescription}
                multiline
                maxLength={500}
              />
            </SettingsCard>
            <SettingsCard style={{ gap: 12 }}>
              <Text style={title}>Accent color</Text>
              <CommunityAccentPicker
                value={accentColor}
                onChange={setAccentColor}
              />
            </SettingsCard>
            <SettingsCard style={{ gap: 12 }}>
              <Text style={title}>Topics</Text>
              <CommunityTopicPicker selected={topics} onChange={setTopics} />
            </SettingsCard>
          </>
        )}
        {tab === "Rules" && (
          <>
            <SettingsCard style={{ gap: 10 }}>
              <SettingsInput
                multiline
                value={rulesText}
                onChangeText={setRulesText}
                label="Community rules"
                placeholder="One rule per line"
              />
              <Text style={hint}>
                One per line, up to 250 characters each. {rules.length}/10 rules
              </Text>
            </SettingsCard>
            <CommunityRules rules={rules} />
          </>
        )}
        {tab === "Access" && (
          <>
            <SettingsSectionHeader
              icon={ShieldCheck}
              title="Who can join?"
              description={
                owner
                  ? "Choose how people find and join your community."
                  : "Only the owner can change access."
              }
            />
            <SettingsCard style={{ gap: 12, padding: 12 }}>
              {COMMUNITY_ACCESS_OPTIONS.map((option) => (
                <SettingsChoice
                  key={option.value}
                  icon={accessIcons[option.value]}
                  checked={access === option.value}
                  label={option.label}
                  description={option.detail}
                  disabled={!owner || busy}
                  onPress={() => setAccess(option.value)}
                />
              ))}
              <View
                className="flex-row items-center justify-between gap-3 pt-4"
                style={{
                  borderTopColor: theme.cardBorder,
                  borderTopWidth: StyleSheet.hairlineWidth,
                }}
              >
                <Text style={[title, { flex: 1 }]}>Mature community (18+)</Text>
                <SettingsSwitch
                  value={mature}
                  disabled={!owner || busy}
                  accessibilityLabel="Mature community"
                  onValueChange={setMature}
                />
              </View>
              <Text style={hint}>
                Existing members keep their roles. Manage invitations and
                requests in Moderation.
              </Text>
            </SettingsCard>
          </>
        )}
        {tab === "Moderation" && (
          <>
            {community.inviteOnly && (
              <SettingsCard style={{ gap: 12 }}>
                <SettingsInput
                  label="Invite a member"
                  value={username}
                  onChangeText={setUsername}
                  placeholder="@username"
                />
                <Text style={hint}>
                  Share a/{community.slug} with the invited account. They have
                  seven days to join.
                </Text>
                <SettingsButton
                  label="Invite"
                  disabled={busy || !username.trim()}
                  onPress={() => invitations(username)}
                />
                {invites.map((target) => (
                  <SettingsButton
                    key={target}
                    tone="gray"
                    disabled={busy}
                    label={`Revoke @${target}`}
                    onPress={() => invitations(target, true)}
                  />
                ))}
              </SettingsCard>
            )}
            <Text style={title}>Members and requests</Text>
            {community.type !== "PUBLIC" && (
              <CommunityJoinRequests
                slug={community.slug}
                onDecided={refresh}
              />
            )}
            <CommunityRosterCard
              canModerate
              slug={community.slug}
              viewerId={viewerId}
              onProfile={onProfile}
            />
          </>
        )}
      </ScrollView>
      <View style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 8 }}>
        {message ? (
          <Text accessibilityLiveRegion="polite" style={hint}>
            {message}
          </Text>
        ) : null}
        {tab !== "Moderation" && (
          <SettingsButton
            block
            loading={busy}
            disabled={!owner && tab === "Access"}
            label="Save changes"
            onPress={save}
          />
        )}
      </View>
    </View>
  );
}
