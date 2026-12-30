import type {
  NotificationIconName,
  NotificationPreview,
  NotificationTarget,
} from "@asm/notifications/shared";
import {
  presentNotification,
  notificationPreview,
  previewImagePath,
  mediaLabel,
} from "@asm/notifications/shared";
import { notificationGlyphs } from "@asm/ui/lib/notification-glyphs";
import { Image } from "expo-image";
import { LockKeyhole, Play } from "lucide-react-native";
import { useState } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import Svg, { Path } from "react-native-svg";

import avatarPlaceholder from "@/assets/images/avatar-placeholder.png";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { formatRelativeDate } from "@/features/feed/lib/feed-types";
import { resolveProfileImageUrl } from "@/features/home/components/profile-utils";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { getApiBaseUrl } from "@/lib/network/api-env";
import {
  AVATAR_RING_SHADOWS,
  AVATAR_RING_SHADOWS_DARK,
  useAppTheme,
} from "@/theme";

import type { GroupedNotificationItem } from "../lib/notifications-api";
import { CommunityRequestActions } from "./community-request-actions";
import { useDenPreview } from "./den-previews";

interface NotificationRowProps {
  notification: GroupedNotificationItem;
  onOpen: (
    target: NotificationTarget,
    type: GroupedNotificationItem["type"]
  ) => void;
}

// Web's type badge box-shadow, exact: a bright inner lip over the gradient plus
// a tight dark drop, never a symmetric bloom.
const BADGE_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.25), inset 0 1px 2px rgba(255, 255, 255, 0.4), 0 1px 2px rgba(0, 0, 0, 0.15)";

// The type mark: a gradient disc with the type's lucide glyph. Gradient3D
// carries the dual border (inset lip over the fill) the same way web's
// box-shadow list does, so the mark reads as a small enamel jewel rather than
// a flat colored circle.
function TypeBadge({
  badge,
  icon,
  size,
  style,
}: {
  badge: { from: string; to: string };
  icon: NotificationIconName;
  size: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Gradient3D
      colors={[badge.from, badge.to]}
      radius={size / 2}
      shadows={BADGE_SHADOWS}
      style={[{ height: size, width: size }, style]}
    >
      <Svg width={size * 0.64} height={size * 0.64} viewBox="0 0 24 24">
        <Path fill="#fff" fillRule="evenodd" d={notificationGlyphs[icon]} />
      </Svg>
    </Gradient3D>
  );
}

function AvatarWithBadge({
  avatarUrl,
  badge,
  icon,
  size,
}: {
  avatarUrl: string | null;
  badge: { from: string; to: string };
  icon: NotificationIconName;
  size: number;
}) {
  const { isDark, theme } = useAppTheme();
  const [failed, setFailed] = useState(false);
  const uri = avatarUrl
    ? resolveProfileImageUrl(avatarUrl, getApiBaseUrl())
    : null;
  const badgeSize = size / 2;
  const radius = size / 3;

  return (
    <View style={{ height: size, width: size }}>
      <Image
        cachePolicy={imageCachePolicy(uri)}
        contentFit="cover"
        onError={() => setFailed(true)}
        source={uri && !failed ? { uri } : avatarPlaceholder}
        style={[
          styles.avatar,
          {
            backgroundColor: theme.cardBg,
            borderRadius: radius,
            height: size,
            width: size,
          },
        ]}
      />
      {/* avatar-ring bevel: boxShadow is not part of expo-image's ImageStyle,
          so the ring rides an overlay like the web box-shadow layer. */}
      <View
        pointerEvents="none"
        style={[
          styles.avatarRing,
          {
            borderRadius: radius,
            boxShadow: isDark ? AVATAR_RING_SHADOWS_DARK : AVATAR_RING_SHADOWS,
          },
        ]}
      />
      <TypeBadge
        badge={badge}
        icon={icon}
        size={badgeSize}
        style={styles.avatarBadge}
      />
    </View>
  );
}

function NotificationAvatars({
  issuers,
  badge,
  icon,
  type,
}: {
  issuers: GroupedNotificationItem["issuers"];
  badge: { from: string; to: string };
  icon: NotificationIconName;
  type: GroupedNotificationItem["type"];
}) {
  const { theme } = useAppTheme();

  if (type !== "AMPLIFY" || issuers.length <= 1) {
    const [single] = issuers;
    return (
      <AvatarWithBadge
        avatarUrl={single?.avatarUrl ?? null}
        badge={badge}
        icon={icon}
        size={44}
      />
    );
  }

  // Up to 3 avatars directly; beyond that, two avatars plus an inline "+N"
  // chip. `visible.length` is at most 3, so the row width is bounded.
  const visible = issuers.length <= 3 ? issuers : issuers.slice(0, 2);
  const remaining = issuers.length - visible.length;
  const step = 13;
  // Web's -space-x-4: the +N chip is one more 36px circle in the same stack.
  const width = (visible.length - (remaining > 0 ? 0 : 1)) * step + 36;

  return (
    <View style={[styles.stackWrap, { width }]}>
      {visible.map((issuer, index) => {
        const uri = issuer.avatarUrl
          ? resolveProfileImageUrl(issuer.avatarUrl, getApiBaseUrl())
          : null;
        return (
          <Image
            cachePolicy={imageCachePolicy(uri)}
            contentFit="cover"
            key={issuer.id}
            source={uri ? { uri } : avatarPlaceholder}
            style={[
              styles.stackItem,
              {
                backgroundColor: theme.cardBg,
                borderColor: theme.containerBg,
                borderRadius: 9999,
                borderWidth: 2,
                height: 36,
                left: index * step,
                width: 36,
                // Newest issuer on top, like web's inline zIndex.
                zIndex: visible.length - index,
              },
            ]}
          />
        );
      })}
      {remaining > 0 ? (
        <View
          style={[
            styles.stackItem,
            styles.remaining,
            {
              backgroundColor: theme.cardBg,
              borderColor: theme.containerBg,
              left: visible.length * step,
            },
          ]}
        >
          <Text style={[styles.remainingText, { color: theme.inputText }]}>
            +{remaining}
          </Text>
        </View>
      ) : null}
      <TypeBadge
        badge={badge}
        icon={icon}
        size={22}
        style={styles.stackBadge}
      />
    </View>
  );
}

function PreviewTile({
  media,
}: {
  media: NonNullable<NotificationPreview["media"]>;
}) {
  const { theme, isDark } = useAppTheme();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 365 || fontScale > 1.25;
  const [failed, setFailed] = useState(false);
  const path = previewImagePath(media);
  if (!path || failed) {
    return null;
  }
  const uri = getApiBaseUrl().replace(/\/+$/, "") + path;
  const size = compact ? 46 : 62;
  return (
    <View
      style={{
        width: width > 650 ? 108 : size,
        height: width > 650 ? 76 : size,
        borderRadius: 12,
        backgroundColor: theme.cardBg,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Image
        source={{ uri }}
        cachePolicy={imageCachePolicy(uri)}
        contentFit="cover"
        recyclingKey={uri}
        style={StyleSheet.absoluteFill}
        onError={() => setFailed(true)}
      />
      {media.type === "VIDEO" && (
        <View style={styles.play}>
          <Play color="white" size={14} fill="white" />
        </View>
      )}
      {media.count > 1 && <Text style={styles.count}>+{media.count - 1}</Text>}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: 12,
            boxShadow: isDark ? AVATAR_RING_SHADOWS_DARK : AVATAR_RING_SHADOWS,
          },
        ]}
      />
    </View>
  );
}

export function NotificationRow({
  notification,
  onOpen,
}: NotificationRowProps) {
  const { isDark, theme } = useAppTheme();
  const issuers =
    notification.issuers.length > 0
      ? notification.issuers
      : [notification.issuer];
  const presentation = presentNotification(notification, issuers);
  const { icon, badge, headline } = presentation;
  const preview = notificationPreview(notification);
  const localMessage = useDenPreview(notification);
  const den = notification.type === "DEN_MESSAGE";
  const quote =
    den ||
    notification.type === "COMMUNITY_CHAT" ||
    notification.type === "COMMENT" ||
    notification.type === "REPLY";
  const text = den ? localMessage : preview?.text;
  const media = preview?.media;
  const time = formatRelativeDate(notification.createdAt);
  const label = [
    headline.map((segment) => segment.text).join(""),
    text,
    media && mediaLabel(media),
    media?.alt,
    time,
  ]
    .filter(Boolean)
    .join(". ");

  // The screen resolves every target, posts included, so a tap navigates
  // exactly once. The row's own type rides along so join-request rows can
  // open the community with its requests panel showing.
  const handlePress = () => {
    onOpen(presentation.target, notification.type);
  };

  const unread = !notification.read;
  const unreadBackground = isDark
    ? "rgba(255, 149, 0, 0.10)"
    : "rgba(246, 107, 21, 0.07)";

  return (
    <View>
      <View
        style={[
          styles.row,
          {
            backgroundColor: unread ? unreadBackground : theme.containerBg,
          },
        ]}
      >
        <Pressable
          accessibilityLabel={label}
          accessibilityRole="button"
          onPress={handlePress}
          style={({ pressed }) => [
            styles.pressable,
            pressed && { opacity: 0.68 },
          ]}
        >
          <NotificationAvatars
            badge={presentation.badge}
            icon={icon}
            issuers={issuers}
            type={notification.type}
          />

          <View style={styles.body}>
            <View style={styles.heading}>
              <Text style={styles.headline}>
                {presentation.headline.map((segment, index) => (
                  <Text
                    key={`${notification.id}-seg-${index}`}
                    style={
                      segment.emphasis === "name"
                        ? { color: theme.inputText, fontFamily: "SofiaProBold" }
                        : {
                            color: theme.dividerText,
                            fontFamily: "SofiaProReg",
                          }
                    }
                  >
                    {segment.text}
                  </Text>
                ))}
              </Text>

              <View style={styles.timestamp}>
                {unread && <View style={styles.dot} />}
                <Text style={[styles.time, { color: theme.dividerText }]}>
                  {time}
                </Text>
              </View>
            </View>
            {text || media ? (
              <View
                style={[
                  styles.preview,
                  quote && {
                    borderLeftWidth: 2,
                    borderLeftColor: badge.from,
                    paddingLeft: 9,
                  },
                ]}
              >
                {text ? (
                  <Text
                    numberOfLines={2}
                    style={[styles.snippet, { color: theme.inputText }]}
                  >
                    {text}
                  </Text>
                ) : null}
                {media && (
                  <Text
                    style={[styles.mediaLabel, { color: theme.dividerText }]}
                  >
                    {mediaLabel(media)}
                  </Text>
                )}
              </View>
            ) : null}
            {den && !text && (
              <View style={styles.locked}>
                <LockKeyhole color={theme.dividerText} size={12} />
                <Text style={[styles.time, { color: theme.dividerText }]}>
                  Open encrypted chat
                </Text>
              </View>
            )}
          </View>
          {media && <PreviewTile key={media.id} media={media} />}
        </Pressable>
      </View>
      {notification.type === "COMMUNITY_JOIN_REQUEST" &&
      notification.community &&
      notification.membershipRequestId ? (
        <View
          style={{
            backgroundColor: unread ? unreadBackground : theme.containerBg,
          }}
        >
          <CommunityRequestActions
            requestId={notification.membershipRequestId}
            slug={notification.community.slug}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: {
    aspectRatio: 1,
  },
  avatarBadge: {
    bottom: -4,
    position: "absolute",
    right: -4,
  },
  avatarRing: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  body: {
    flex: 1,
    minWidth: 0,
  },
  count: {
    position: "absolute",
    bottom: 4,
    right: 4,
    color: "#fff",
    backgroundColor: "rgba(0,0,0,0.7)",
    paddingHorizontal: 5,
    borderRadius: 5,
    fontSize: 11,
    fontFamily: "SofiaProBold",
  },
  play: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.55)",
    paddingLeft: 2,
  },
  dot: { height: 6, width: 6, borderRadius: 3, backgroundColor: "#ff8400" },
  heading: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  timestamp: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    maxWidth: "44%",
  },
  locked: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 5 },
  preview: { marginTop: 6, gap: 3 },
  mediaLabel: { fontFamily: "SofiaProMed", fontSize: 12, lineHeight: 16 },
  headline: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 14,
    fontWeight: "normal",
    lineHeight: 20,
  },
  pressable: {
    alignItems: "flex-start",
    flex: 1,
    flexDirection: "row",
    gap: 12,
    minWidth: 0,
  },
  remaining: {
    alignItems: "center",
    borderRadius: 9999,
    borderWidth: 2,
    height: 36,
    justifyContent: "center",
    position: "absolute",
    top: 0,
    width: 36,
  },
  remainingText: {
    fontFamily: "SofiaProBold",
    fontSize: 12,
    fontWeight: "normal",
  },
  row: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  snippet: {
    fontFamily: "SofiaProReg",
    fontSize: 14,
    fontWeight: "normal",
    lineHeight: 20,
  },
  stackBadge: {
    position: "absolute",
    right: -4,
    top: 20,
    zIndex: 999,
  },
  stackItem: {
    position: "absolute",
    top: 0,
  },
  stackWrap: {
    height: 40,
    position: "relative",
  },
  time: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
    flexShrink: 1,
    lineHeight: 20,
  },
});
