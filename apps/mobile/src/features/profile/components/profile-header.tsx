import type { ExternalAuthor } from "@asm/protocols/contracts";
import { profileMutualLabel } from "@asm/ui/lib/profile-mutuals";
import type { UserListMutual } from "@asm/ui/lib/user-list";
import { FontAwesome6 } from "@expo/vector-icons";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import {
  CalendarDays,
  Flame,
  Globe,
  Info,
  Link2,
  Ban,
  Flag,
  MoreHorizontal,
  MessageCircle,
  Pencil,
} from "lucide-react-native";
import { useCallback, useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import asmLogo from "@/assets/images/asm.png";
import { UserAvatar } from "@/components/avatar/user-avatar";
import { DialogPanel } from "@/components/surface/dialog-panel";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { btnGray } from "@/components/surface/recipes";
import { useSessionContext } from "@/features/auth/state/session";
import { BlueskyIcon } from "@/features/feed/components/bluesky-icon";
import { ExternalSourceIcon } from "@/features/feed/components/mastodon-icon";
import { BioContent } from "@/features/home/components/bio-content";
import {
  formatJoinedDate,
  formatNumber,
  getAuraFlameStyle,
  getSocialLinks,
  resolveProfileImageUrl,
  safeSocialUrl,
} from "@/features/home/components/profile-utils";
import { UserBadge } from "@/features/home/components/user-badge";
import { SafetyDialog } from "@/features/settings/components/safety-dialog";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { getApiBaseUrl } from "@/lib/network/api-env";
import {
  EDIT_PROFILE_SHADOWS,
  EDIT_PROFILE_SHADOWS_DARK,
  ICON_BUTTON_SHADOWS_DARK,
  ICON_BUTTON_SHADOWS_LIGHT,
  useAppTheme,
} from "@/theme";

import { externalProfileLayout } from "../lib/external-profile-layout";
import { followButtonTone } from "../lib/follow-button-tone";
import type { ProfileHeaderProfile } from "../lib/profile-view-model";
import { ExternalVisitButton } from "./external-visit-button";
import { ProfileCommunityRoles } from "./profile-community-roles";
import { ProfileMutualAvatars } from "./profile-mutual-avatars";

const BIO_TEXT = { fontSize: 14, lineHeight: 22 };
const BIO_LINES = 4;

function ExternalProfileBio({
  apiBase,
  bio,
  source,
}: {
  apiBase: string;
  bio: string;
  source: ExternalAuthor["source"];
}) {
  const { theme } = useAppTheme();
  const { fontScale } = useWindowDimensions();
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const limit = Math.ceil(BIO_LINES * BIO_TEXT.lineHeight * fontScale);
  // Measure the rich content once. A native text preview can ellipsize at
  // the actual line boundary without cutting a link or hashtag pill in half.
  return (
    <View>
      {overflows && !expanded ? (
        <Text
          numberOfLines={BIO_LINES}
          ellipsizeMode="tail"
          style={[
            BIO_TEXT,
            {
              fontFamily: "SofiaProReg",
              color: theme.inputText,
              height: limit,
            },
          ]}
        >
          {bio}
        </Text>
      ) : (
        <View
          style={
            expanded ? undefined : { maxHeight: limit, overflow: "hidden" }
          }
        >
          <View
            onLayout={(event) =>
              setOverflows(event.nativeEvent.layout.height > limit + 1)
            }
          >
            <BioContent
              apiBase={apiBase}
              bio={bio}
              blueskyBio={source === "bluesky"}
              sourceProvider={source}
              textSize={BIO_TEXT}
            />
          </View>
        </View>
      )}
      {overflows ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          hitSlop={6}
          className="self-start pt-1"
          onPress={() => setExpanded((value) => !value)}
        >
          <Text
            style={{
              fontFamily: "SofiaProMed",
              fontSize: 14,
              color: theme.auxLink,
            }}
          >
            {expanded ? "Show less" : "Show more"}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function BannerContent({ banner }: { banner: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (banner && banner !== failed) {
    return (
      <Image
        cachePolicy={imageCachePolicy(banner)}
        contentFit="cover"
        onError={() => setFailed(banner)}
        source={{ uri: banner }}
        style={styles.banner}
      />
    );
  }
  return (
    <LinearGradient
      colors={["#ff9500", "#e65500", "#8b2f00"]}
      end={{ x: 1, y: 1 }}
      start={{ x: 0, y: 0 }}
      style={[styles.banner, styles.bannerGradient]}
    />
  );
}

function SocialIcon({ color, kind }: { color: string; kind: string }) {
  if (kind === "website") {
    return <Globe color={color} size={16} />;
  }
  if (kind === "link") {
    return <Link2 color={color} size={16} />;
  }
  if (kind === "bluesky") {
    return <BlueskyIcon color={color} />;
  }
  const names: Record<string, "github" | "linkedin" | "reddit" | "x-twitter"> =
    {
      github: "github",
      linkedin: "linkedin",
      reddit: "reddit",
      twitter: "x-twitter",
    };
  const name = names[kind];
  return name ? <FontAwesome6 color={color} name={name} size={15} /> : null;
}

// Web's follow button: Follow wears the orange `.btn-3d` (`premium`
// variant) and Following wears the neutral `.btn-3d-gray`
// (`premium-neutral` variant) — see client-follow-button.tsx and
// external-follow-button.tsx. Resolved through the shared helper so the
// tones cannot drift.
function getFollowButtonStyles(isDark: boolean, following: boolean) {
  return followButtonTone(isDark, following);
}

// While the mutation is in flight the pill gates taps and holds an
// ellipsis, matching the explore card's pending copy.
function followLabel(pending: boolean, following: boolean): string {
  if (pending) {
    return "…";
  }
  return following ? "Following" : "Follow";
}

// Web's EditProfileButton, light + dark.
function getEditButtonStyles(isDark: boolean) {
  return isDark
    ? {
        color: "#ffffff",
        gradient: ["#8f96a3", "#5c6370"] as [string, string],
        shadows: EDIT_PROFILE_SHADOWS_DARK,
      }
    : {
        color: "#1c1f26",
        gradient: ["#e4e7ec", "#c6ccd5"] as [string, string],
        shadows: EDIT_PROFILE_SHADOWS,
      };
}

export function ProfileHeader({
  external,
  canMessage,
  canFollow,
  followPending = false,
  isFollowing,
  isOwnProfile,
  onEdit,
  onFollow,
  onMessage,
  profile,
}: {
  external?: ExternalAuthor;
  canFollow: boolean;
  canMessage: boolean;
  // True while the follow mutation is in flight. Web disables its button and
  // shows a pulse then; the pill here gates taps and keeps its label.
  followPending?: boolean;
  isFollowing: boolean;
  isOwnProfile: boolean;
  onEdit: () => void;
  onFollow: () => void;
  onMessage: () => void;
  profile: ProfileHeaderProfile;
}) {
  const { theme, isDark } = useAppTheme();
  const [blockedProfile, setBlockedProfile] = useState<string | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [safety, setSafety] = useState<string | null>(null);
  const { user: viewer } = useSessionContext();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const apiBase = getApiBaseUrl();
  const banner = resolveProfileImageUrl(profile.bannerUrl, apiBase);
  const socials = getSocialLinks(profile);
  const flame = getAuraFlameStyle(profile.aura);
  const providerName = external?.source === "mastodon" ? "Mastodon" : "Bluesky";
  const joined = external ? "" : formatJoinedDate(profile.createdAt);
  const followStyles = getFollowButtonStyles(isDark, isFollowing);
  const grayStyles = btnGray(isDark).resting;
  const editStyles = getEditButtonStyles(isDark);
  const openSocial = useCallback(async (href: string) => {
    await openExternalUrl(href);
  }, []);

  const { width, fontScale } = useWindowDimensions();
  const hasOptions = Boolean(viewer && !isOwnProfile);
  const layout = externalProfileLayout(width, fontScale, canFollow, hasOptions);
  const followAction = canFollow ? (
    <Pressable
      accessibilityLabel={isFollowing ? "Unfollow" : "Follow"}
      accessibilityRole="button"
      accessibilityState={{
        busy: followPending,
        disabled: followPending,
      }}
      disabled={followPending}
      hitSlop={6}
      onPress={onFollow}
      style={({ pressed }) => [
        styles.buttonPressable,
        followPending && styles.disabled,
        { transform: [{ translateY: pressed ? 1 : 0 }] },
      ]}
    >
      <Gradient3D
        colors={followStyles.colors}
        shadows={followStyles.shadows}
        style={[styles.followButton, external && styles.externalButton]}
      >
        <Text style={[styles.followText, { color: followStyles.textColor }]}>
          {followLabel(followPending, isFollowing)}
        </Text>
      </Gradient3D>
    </Pressable>
  ) : null;
  const contact = () => {
    setOptionsOpen(false);
    onMessage();
  };
  const contactAction = external ? (
    <ExternalVisitButton
      provider={providerName}
      icon={<ExternalSourceIcon source={external.source} reversed />}
      onPress={contact}
    />
  ) : (
    <Pressable
      accessibilityLabel={`Message ${profile.displayName || profile.username}`}
      accessibilityRole="button"
      disabled={!canMessage}
      hitSlop={6}
      onPress={contact}
      style={({ pressed }) => [
        styles.buttonPressable,
        !canMessage && styles.disabled,
        { transform: [{ translateY: pressed ? 1 : 0 }] },
      ]}
    >
      <Gradient3D
        colors={grayStyles.colors}
        shadows={grayStyles.shadows}
        style={styles.messageButton}
      >
        <MessageCircle color={grayStyles.text} size={14} />
        <Text style={[styles.messageText, { color: grayStyles.text }]}>
          Message
        </Text>
      </Gradient3D>
    </Pressable>
  );
  const moreAction = hasOptions ? (
    <IconButton3D
      accessibilityLabel={`More options for @${profile.username}`}
      icon={MoreHorizontal}
      size={32}
      iconSize={18}
      onPress={() => setOptionsOpen(true)}
    />
  ) : null;
  const externalActions = external ? (
    <View
      style={[
        styles.externalActions,
        layout.stackedActions && styles.stackedActions,
        layout.besideAvatar && styles.byAvatar,
      ]}
    >
      {followAction}
      <View style={styles.accountRow}>
        {moreAction}
        {contactAction}
      </View>
    </View>
  ) : null;
  const identityAction = isOwnProfile ? (
    <Pressable
      hitSlop={6}
      accessibilityLabel="Edit profile"
      accessibilityRole="button"
      onPress={onEdit}
      style={({ pressed }) => [
        styles.buttonPressable,
        { transform: [{ translateY: pressed ? 1 : 0 }] },
      ]}
    >
      <Gradient3D
        colors={editStyles.gradient}
        shadows={editStyles.shadows}
        style={styles.editButton}
      >
        <Pencil color={editStyles.color} size={14} />
        <Text style={[styles.editText, { color: editStyles.color }]}>
          Edit profile
        </Text>
      </Gradient3D>
    </Pressable>
  ) : (
    contactAction
  );

  return (
    <View style={styles.root}>
      <View style={[styles.bannerWrap, { height: 112 + insets.top }]}>
        <BannerContent banner={banner} />
        <LinearGradient
          colors={["transparent", theme.containerBg]}
          end={{ x: 0.5, y: 1 }}
          pointerEvents="none"
          start={{ x: 0.5, y: 0 }}
          style={styles.bannerFade}
        />
      </View>
      <View style={styles.content}>
        <View style={styles.avatarRow}>
          <View
            style={[styles.avatarOverlap, { borderColor: theme.containerBg }]}
          >
            <UserAvatar
              radius={14}
              seed={profile.username || profile.id}
              size={80}
              url={profile.avatarUrl}
              userId={profile.id}
              username={profile.username}
            />
          </View>
          {external && layout.besideAvatar ? externalActions : null}
          {!external && (socials.length > 0 || followAction || moreAction) ? (
            <View style={styles.socials}>
              {socials.map((social) => {
                const href = safeSocialUrl(social);
                return href ? (
                  <Pressable
                    hitSlop={5}
                    accessibilityLabel={social.label}
                    accessibilityRole="link"
                    key={social.href}
                    onPress={() => openSocial(href)}
                    style={({ pressed }) => [
                      styles.social,
                      {
                        backgroundColor: isDark ? "#232323" : theme.cardBg,
                        boxShadow: isDark
                          ? ICON_BUTTON_SHADOWS_DARK
                          : ICON_BUTTON_SHADOWS_LIGHT,
                        transform: [{ translateY: pressed ? 1 : 0 }],
                      },
                    ]}
                  >
                    <SocialIcon color={theme.dividerText} kind={social.kind} />
                  </Pressable>
                ) : null;
              })}
              {followAction}
              {moreAction}
            </View>
          ) : null}
        </View>
        <View
          style={[
            styles.identity,
            fontScale > 1.5 && !external && styles.wrapIdentity,
          ]}
        >
          <View
            style={
              fontScale > 1.5 && !external ? undefined : styles.identityText
            }
          >
            <View style={[styles.nameRow, external && { flexWrap: "nowrap" }]}>
              <Text
                accessibilityRole="header"
                style={[styles.name, { color: theme.inputText }]}
              >
                {profile.displayName || profile.username}
              </Text>
              {external ? (
                <ExternalSourceIcon source={external.source} />
              ) : (
                <UserBadge
                  compact
                  badge={profile.badge}
                  badges={profile.badges}
                  communityRoles={profile.communityMemberships}
                />
              )}
            </View>
            <Text style={[styles.username, { color: theme.dividerText }]}>
              @{profile.username}
            </Text>
            {/* Web keeps Joined inside the identity column, under the handle. */}
            {joined ? (
              <View style={styles.metaRow}>
                <CalendarDays color={theme.dividerText} size={13} />
                <Text style={[styles.meta, { color: theme.dividerText }]}>
                  Joined {joined}
                </Text>
              </View>
            ) : null}
          </View>
          {external ? null : identityAction}
        </View>
        {external && !layout.besideAvatar ? externalActions : null}
        {hasOptions && optionsOpen ? (
          <DialogPanel
            title={profile.displayName || profile.username}
            description={`@${profile.username}`}
            onClose={() => setOptionsOpen(false)}
            cover={
              <View style={{ marginBottom: 12 }}>
                <View
                  style={{
                    height: 110,
                    borderTopLeftRadius: 19,
                    borderTopRightRadius: 19,
                    marginHorizontal: -20,
                    marginTop: -20,
                    overflow: "hidden",
                  }}
                >
                  <BannerContent banner={banner} />
                </View>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "flex-end",
                    marginTop: -36,
                  }}
                >
                  <View
                    style={{
                      borderWidth: 3,
                      borderRadius: 19,
                      borderColor: theme.cardBg,
                      backgroundColor: theme.cardBg,
                    }}
                  >
                    <UserAvatar
                      radius={16}
                      seed={profile.username || profile.id}
                      size={76}
                      url={profile.avatarUrl}
                      userId={profile.id}
                      username={profile.username}
                    />
                  </View>
                  <View style={styles.accountRow}>
                    {external ? (
                      <ExternalSourceIcon source={external?.source} />
                    ) : (
                      <Image
                        source={asmLogo}
                        style={{ width: 20, height: 20 }}
                      />
                    )}
                    <Text
                      style={{
                        fontFamily: "SofiaProMed",
                        fontSize: 13,
                        color: theme.inputText,
                      }}
                    >
                      {external ? providerName : "Asocialmedia"}
                    </Text>
                  </View>
                </View>
              </View>
            }
          >
            <View
              style={[
                styles.accountRow,
                { flexWrap: "wrap", marginBottom: 16 },
              ]}
            >
              {followAction}
              {contactAction}
            </View>
            <View
              style={{
                gap: 10,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: theme.cardBorder,
                paddingTop: 16,
              }}
            >
              <SettingsButton
                block
                tone="gray"
                leadingIcon={Flag}
                label="Report account"
                onPress={() => {
                  setOptionsOpen(false);
                  setSafety("report");
                }}
              />
              <SettingsButton
                block
                tone="danger"
                leadingIcon={Ban}
                label={
                  blockedProfile === (external?.id ?? profile.id)
                    ? "Unblock account"
                    : "Block account"
                }
                onPress={() => {
                  setOptionsOpen(false);
                  setSafety("block");
                }}
              />
              {viewer?.role === "admin" &&
              !external &&
              !profile.id.startsWith("sys-") ? (
                <SettingsButton
                  block
                  tone="danger"
                  leadingIcon={Ban}
                  label="Ban from platform"
                  onPress={() => {
                    setOptionsOpen(false);
                    setSafety("ban");
                  }}
                />
              ) : null}
            </View>
          </DialogPanel>
        ) : null}
        {hasOptions && safety ? (
          <SafetyDialog
            block={safety === "block"}
            close={() => setSafety(null)}
            target={{
              platformBan: safety === "ban",
              onProfileBlockChange: (id, active) =>
                setBlockedProfile(active ? id : null),
              kind: external ? "did" : "account",
              id: external?.id ?? profile.id,
              label: `@${profile.username}`,
              account: profile,
              authorId: external?.id ?? profile.id,
            }}
          />
        ) : null}

        <ProfileCommunityRoles roles={profile.communityMemberships} />
        {profile.bio ? (
          <View style={styles.bio}>
            {external ? (
              <ExternalProfileBio
                key={JSON.stringify([
                  external.id,
                  profile.bio,
                  width,
                  fontScale,
                ])}
                apiBase={apiBase}
                bio={profile.bio}
                source={external.source}
              />
            ) : (
              <BioContent
                apiBase={apiBase}
                bio={profile.bio}
                textSize={BIO_TEXT}
              />
            )}
          </View>
        ) : null}
        {external ? (
          <>
            {/* Web shows the upstream Bluesky counts as plain text, with no
                aura and nothing to open. */}
            <View
              style={[
                styles.externalStats,
                layout.stackedStats && styles.stackedStats,
              ]}
            >
              {(
                [
                  ["Following", external.upstreamCounts.following],
                  ["Followers", external.upstreamCounts.followers],
                  ["Posts", external.upstreamCounts.posts],
                ] as const
              ).map(([label, value]) => (
                <View
                  key={label}
                  accessible
                  accessibilityLabel={
                    typeof value === "number"
                      ? `${value} ${label}`
                      : `${label} unavailable`
                  }
                  style={[
                    styles.externalStat,
                    layout.stackedStats && styles.statRow,
                  ]}
                >
                  <Text style={[styles.statValue, { color: theme.inputText }]}>
                    {typeof value === "number" ? formatNumber(value) : "—"}
                  </Text>
                  <Text
                    style={[styles.inlineLabel, { color: theme.dividerText }]}
                  >
                    {label}
                  </Text>
                </View>
              ))}
            </View>
            <View style={styles.externalNote}>
              <Info
                color={theme.dividerText}
                size={14}
                style={{ marginTop: 2 }}
              />
              <Text
                style={[styles.externalNoteText, { color: theme.dividerText }]}
              >
                Interactions with this {providerName} profile stay on
                asocialmedia.
              </Text>
            </View>
          </>
        ) : (
          <View style={styles.stats}>
            <InlineStat
              label="Following"
              mutuals={profile.mutuals?.following}
              mutualCount={profile.mutuals?.counts.following}
              kind="following"
              onPress={() =>
                router.push({
                  params: { username: profile.username },
                  pathname: "/users/[username]/following",
                })
              }
              value={formatNumber(profile._count.following)}
            />
            <InlineStat
              label="Followers"
              mutuals={profile.mutuals?.followers}
              mutualCount={profile.mutuals?.counts.followers}
              kind="followers"
              onPress={() =>
                router.push({
                  params: { username: profile.username },
                  pathname: "/users/[username]/followers",
                })
              }
              value={formatNumber(profile._count.followers)}
            />
            <View style={styles.auraStat}>
              <Flame
                color={flame.color}
                fill={flame.filled ? flame.color : "none"}
                size={14}
              />
              <Text style={[styles.auraValue, { color: theme.inputText }]}>
                {formatNumber(profile.aura)}
              </Text>
              <Text style={[styles.auraLabel, { color: theme.dividerText }]}>
                Aura
              </Text>
            </View>
          </View>
        )}
      </View>
    </View>
  );
}

function InlineStat({
  label,
  kind,
  mutuals,
  mutualCount,
  onPress,
  value,
}: {
  label: string;
  kind: "followers" | "following";
  mutuals: UserListMutual[] | undefined;
  mutualCount: number | undefined;
  onPress: () => void;
  value: string;
}) {
  const { theme } = useAppTheme();
  return (
    <Pressable
      accessibilityLabel={`View ${value} ${label.toLowerCase()}${mutuals?.length ? `. ${profileMutualLabel(kind, mutuals, mutualCount)}` : ""}`}
      accessibilityRole="button"
      hitSlop={5}
      onPress={onPress}
      style={styles.inlineStat}
    >
      <View style={{ alignItems: "center", flexDirection: "row", gap: 4 }}>
        <Text style={[styles.inlineValue, { color: theme.inputText }]}>
          {value}
        </Text>
        <Text style={[styles.inlineLabel, { color: theme.dividerText }]}>
          {label}
        </Text>
      </View>
      <ProfileMutualAvatars kind={kind} users={mutuals} total={mutualCount} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  accountRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  wrapIdentity: { flexDirection: "column" },
  externalActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 8,
  },
  byAvatar: { marginTop: 0, marginBottom: 6 },
  stackedActions: { flexDirection: "column", alignItems: "stretch" },
  externalButton: {
    height: "auto",
    minHeight: 34,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  externalStats: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginVertical: 9,
    gap: 14,
  },
  externalStat: { alignItems: "center", flexDirection: "row", gap: 4 },
  stackedStats: { flexDirection: "column", alignItems: "stretch", gap: 5 },
  statRow: { flex: 0, flexDirection: "row", gap: 8, flexWrap: "wrap" },
  statValue: {
    fontFamily: "SofiaProBold",
    fontSize: 13,
    fontVariant: ["tabular-nums"],
  },
  auraLabel: { fontFamily: "SofiaProBold", fontSize: 13 },
  auraStat: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  auraValue: {
    fontFamily: "SofiaProBold",
    fontSize: 13,
    fontVariant: ["tabular-nums"],
  },
  avatarOverlap: {
    alignSelf: "flex-start",
    borderRadius: 18,
    borderWidth: 4,
    overflow: "hidden",
  },
  avatarRow: {
    alignItems: "flex-end",
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: -40,
  },
  banner: { height: "100%", width: "100%" },
  bannerFade: {
    ...StyleSheet.absoluteFill,
  },
  bannerGradient: { opacity: 0.8 },
  bannerWrap: { overflow: "hidden" },
  bio: { marginTop: 8 },
  // The Pressable only carries the press feedback. The 3D surface itself is the
  // Gradient3D inside it, so this wrapper must not clip or round anything: the
  // recipe's outer ring (0 0 0 1px) is drawn outside the element's bounds and an
  // overflow: "hidden" here would cut that ring off, which is exactly the single
  // border look being fixed. The 1px drop on press is web's :active transform.
  buttonPressable: { borderRadius: 9999 },
  content: { paddingHorizontal: 16 },
  disabled: { opacity: 0.45 },
  editButton: {
    flexDirection: "row",
    gap: 6,
    minHeight: 32,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  editText: { fontFamily: "SofiaProBold", fontSize: 13 },
  externalNote: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 6,
    paddingBottom: 11,
  },
  externalNoteText: {
    flexShrink: 1,
    fontFamily: "SofiaProReg",
    fontSize: 12,
    lineHeight: 18,
  },
  followButton: {
    flexDirection: "row",
    gap: 5,
    minHeight: 32,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  followText: { fontFamily: "SofiaProBold", fontSize: 13 },
  identity: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 12,
    justifyContent: "space-between",
    marginTop: 8,
  },
  identityText: { flex: 1, minWidth: 0 },
  inlineLabel: { fontFamily: "SofiaProMed", fontSize: 13 },
  inlineStat: {
    alignItems: "center",
    borderRadius: 6,
    flexDirection: "row",
    gap: 4,
    paddingVertical: 2,
  },
  inlineValue: { fontFamily: "SofiaProBold", fontSize: 13 },
  messageButton: {
    flexDirection: "row",
    gap: 5,
    minHeight: 32,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  messageText: { fontFamily: "SofiaProMed", fontSize: 13 },
  meta: { fontFamily: "SofiaProReg", fontSize: 13 },
  metaRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    marginTop: 6,
  },
  name: {
    flexShrink: 1,
    fontFamily: "SofiaProBold",
    fontSize: 15,
    lineHeight: 18,
  },
  nameRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  root: { borderBottomColor: "rgba(128,128,128,0.25)", borderBottomWidth: 1 },
  social: {
    alignItems: "center",
    borderRadius: 18,
    height: 32,
    justifyContent: "center",
    width: 32,
  },
  socials: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "flex-end",
    marginTop: 40,
    alignItems: "center",
    paddingBottom: 6,
    paddingLeft: 10,
  },
  stats: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    marginTop: 8,
    paddingBottom: 11,
  },
  username: {
    flexShrink: 1,
    fontFamily: "SofiaProReg",
    fontSize: 13,
    lineHeight: 17,
  },
});
