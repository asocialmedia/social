import { joinedAgoLabel, personKey } from "@asm/protocols/discovery";
import type { ExplorePerson } from "@asm/protocols/discovery";
import { useRecyclingState } from "@shopify/flash-list";
import { Image } from "expo-image";
import { Clock, Flame, MessageCircle, Users } from "lucide-react-native";
import { memo, useLayoutEffect, useRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  btnGray,
  followButtonShadows,
  ORANGE_GRADIENT,
  ORANGE_PRESSED_GRADIENT,
} from "@/components/surface/recipes";
import { BlueskyIcon } from "@/features/feed/components/bluesky-icon";
import { MastodonIcon } from "@/features/feed/components/mastodon-icon";
import { getAuraFlameStyle } from "@/features/home/components/profile-utils";
import { UserBadge } from "@/features/home/components/user-badge";
import { formatNumber } from "@/lib/format/format-number";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { SURFACE_SHADOWS, SURFACE_SHADOWS_DARK, useAppTheme } from "@/theme";

function resolveMediaUrl(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }
  return url.startsWith("http") ? url : `${getApiBaseUrl()}${url}`;
}

function NetworkMark({ source }: { source: ExplorePerson["source"] }) {
  // asocialmedia is the home network, so its accounts carry no badge.
  if (source === "mastodon") {
    return <MastodonIcon />;
  }
  if (source !== "bluesky") {
    return null;
  }
  return <BlueskyIcon size={13} />;
}

function PersonStats({
  followers,
  person,
}: {
  followers: number;
  person: ExplorePerson;
}) {
  const { theme } = useAppTheme();
  const flame = getAuraFlameStyle(person.aura ?? 0);
  return (
    <View style={styles.stats}>
      <View style={styles.stat}>
        <Users color={theme.dividerText} size={12} />
        <Text style={[styles.statValue, { color: theme.inputText }]}>
          {formatNumber(followers)}
        </Text>
      </View>
      {person.source === "asm" && person.aura !== undefined ? (
        <View style={styles.stat}>
          <Flame
            color={flame.color}
            fill={flame.filled ? flame.color : "transparent"}
            size={12}
          />
          <Text style={[styles.statValue, { color: theme.inputText }]}>
            {formatNumber(person.aura)}
          </Text>
        </View>
      ) : null}
      {person.source !== "asm" && person.posts !== undefined ? (
        <View style={styles.stat}>
          <MessageCircle color={theme.dividerText} size={12} />
          <Text style={[styles.statValue, { color: theme.inputText }]}>
            {formatNumber(person.posts)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function PeopleFollowButton({
  disabled,
  following,
  name,
  onPress,
  pending,
}: {
  disabled?: boolean;
  following: boolean;
  name: string;
  onPress: () => void;
  pending: boolean;
}) {
  const { isDark } = useAppTheme();
  const gray = btnGray(isDark);
  let label = following ? "Following" : "Follow";
  if (pending) {
    label = following ? "Following…" : "Follow…";
  }

  return (
    <Pressable
      accessibilityLabel={`${following ? "Unfollow" : "Follow"} ${name}`}
      accessibilityRole="button"
      accessibilityState={{
        busy: pending,
        disabled: Boolean(disabled || pending),
      }}
      disabled={disabled || pending}
      onPress={(event) => {
        event.stopPropagation();
        onPress();
      }}
      style={({ pressed }) => [
        styles.followTouch,
        pending ? styles.followDisabled : null,
        pressed && !pending ? { opacity: 0.9 } : null,
      ]}
    >
      {({ pressed }) => {
        const neutral = pressed ? gray.pressed : gray.resting;
        let colors: readonly [string, string] = pressed
          ? ORANGE_PRESSED_GRADIENT
          : ORANGE_GRADIENT;
        if (following) {
          ({ colors } = neutral);
        }
        const shadows = following
          ? neutral.shadows
          : followButtonShadows(isDark);
        return (
          <Gradient3D
            colors={colors}
            radius={9999}
            shadows={shadows}
            style={styles.followSurface}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.followText,
                following ? { color: neutral.text } : null,
              ]}
            >
              {label}
            </Text>
          </Gradient3D>
        );
      }}
    </Pressable>
  );
}

export const ExploreDirectoryPersonCard = memo(
  ({
    followers,
    hideFollow,
    isFollowing,
    onPress,
    onToggleFollow,
    person,
  }: {
    followers: number;
    hideFollow: boolean;
    isFollowing: boolean;
    onPress: (person: ExplorePerson) => void;
    onToggleFollow: (person: ExplorePerson, next: boolean) => Promise<void>;
    person: ExplorePerson;
  }) => {
    const { isDark, theme } = useAppTheme();
    const cardScope = useRef({ key: `${person.source}:${person.id}` });
    useLayoutEffect(() => {
      cardScope.current = { key: `${person.source}:${person.id}` };
    }, [person.id, person.source]);

    const [pending, setPending] = useRecyclingState(false, [
      person.source,
      person.id,
    ]);
    const [bannerFailed, setBannerFailed] = useRecyclingState(false, [
      person.source,
      person.id,
      person.bannerUrl,
    ]);

    const bannerUrl = resolveMediaUrl(person.bannerUrl);
    const showBanner = Boolean(bannerUrl) && !bannerFailed;
    const joinedLabel = joinedAgoLabel(person.joinedAt);
    const cardShadow = isDark ? SURFACE_SHADOWS_DARK : SURFACE_SHADOWS;

    const handleToggleFollow = () => {
      if (pending) {
        return;
      }
      const scope = cardScope.current;
      setPending(true);
      void (async () => {
        try {
          await onToggleFollow(person, !isFollowing);
        } catch {
          // Error feedback and rollback happen in the screen controller.
        }
        if (cardScope.current === scope) {
          setPending(false);
        }
      })();
    };

    const nameRow = (
      <View style={styles.nameRow}>
        <Text
          numberOfLines={1}
          style={[styles.name, { color: theme.inputText }]}
        >
          {person.displayName}
        </Text>
        {person.source === "asm" ? (
          <UserBadge
            badge={person.badge ?? null}
            badges={person.badges}
            communityRoles={person.communityMemberships}
          />
        ) : null}
        <NetworkMark source={person.source} />
      </View>
    );

    if (person.isNew && joinedLabel) {
      return (
        <Pressable
          accessibilityLabel={`View ${person.displayName}'s profile`}
          accessibilityRole="button"
          onPress={() => onPress(person)}
          style={({ pressed }) => [
            styles.card,
            styles.padded,
            {
              backgroundColor: theme.cardBg,
              borderColor: theme.cardBorder,
              boxShadow: cardShadow,
              opacity: pressed ? 0.9 : 1,
            },
          ]}
        >
          <View style={styles.newRow}>
            <UserAvatar
              radius={13}
              seed={person.id}
              size={40}
              url={person.avatarUrl}
            />
            <View style={styles.newCopy}>
              {nameRow}
              <View style={styles.joinedRow}>
                <Clock color={theme.dividerText} size={11} />
                <Text
                  numberOfLines={1}
                  style={[styles.joinedText, { color: theme.dividerText }]}
                >
                  Joined {joinedLabel}
                </Text>
              </View>
            </View>
          </View>
          {hideFollow ? null : (
            <PeopleFollowButton
              following={isFollowing}
              name={person.displayName}
              onPress={handleToggleFollow}
              pending={pending}
            />
          )}
        </Pressable>
      );
    }

    if (showBanner && bannerUrl) {
      return (
        <Pressable
          accessibilityLabel={`View ${person.displayName}'s profile`}
          accessibilityRole="button"
          onPress={() => onPress(person)}
          style={({ pressed }) => [
            styles.card,
            {
              backgroundColor: theme.cardBg,
              borderColor: theme.cardBorder,
              boxShadow: cardShadow,
              opacity: pressed ? 0.9 : 1,
            },
          ]}
        >
          <Image
            cachePolicy={person.source === "mastodon" ? "none" : "memory-disk"}
            recyclingKey={personKey(person)}
            contentFit="cover"
            onError={() => setBannerFailed(true)}
            source={{ uri: bannerUrl }}
            style={[styles.banner, { backgroundColor: theme.dividerLine }]}
          />
          <View style={styles.bannerBody}>
            <View style={[styles.avatarOverlap, { borderColor: theme.cardBg }]}>
              <UserAvatar
                radius={14}
                seed={person.id}
                size={48}
                url={person.avatarUrl}
              />
            </View>
            <View style={styles.meta}>
              {nameRow}
              <Text
                numberOfLines={1}
                style={[styles.handle, { color: theme.dividerText }]}
              >
                @{person.handle}
              </Text>
            </View>
            {person.bio ? (
              <Text
                numberOfLines={3}
                style={[styles.bio, { color: theme.dividerText }]}
              >
                {person.bio}
              </Text>
            ) : null}
            <PersonStats followers={followers} person={person} />
            {hideFollow ? null : (
              <PeopleFollowButton
                following={isFollowing}
                name={person.displayName}
                onPress={handleToggleFollow}
                pending={pending}
              />
            )}
          </View>
        </Pressable>
      );
    }

    return (
      <Pressable
        accessibilityLabel={`View ${person.displayName}'s profile`}
        accessibilityRole="button"
        onPress={() => onPress(person)}
        style={({ pressed }) => [
          styles.card,
          styles.padded,
          {
            backgroundColor: theme.cardBg,
            borderColor: theme.cardBorder,
            boxShadow: cardShadow,
            opacity: pressed ? 0.9 : 1,
          },
        ]}
      >
        <UserAvatar
          radius={14}
          seed={person.id}
          size={44}
          url={person.avatarUrl}
        />
        <View style={styles.meta}>
          {nameRow}
          <Text
            numberOfLines={1}
            style={[styles.handle, { color: theme.dividerText }]}
          >
            @{person.handle}
          </Text>
        </View>
        {person.bio ? (
          <Text
            numberOfLines={3}
            style={[styles.bio, { color: theme.dividerText }]}
          >
            {person.bio}
          </Text>
        ) : null}
        <PersonStats followers={followers} person={person} />
        {hideFollow ? null : (
          <PeopleFollowButton
            following={isFollowing}
            name={person.displayName}
            onPress={handleToggleFollow}
            pending={pending}
          />
        )}
      </Pressable>
    );
  }
);
ExploreDirectoryPersonCard.displayName = "ExploreDirectoryPersonCard";

const styles = StyleSheet.create({
  avatarOverlap: {
    alignSelf: "flex-start",
    borderRadius: 18,
    borderWidth: 3,
    marginTop: -26,
    overflow: "hidden",
  },
  banner: {
    height: 76,
    width: "100%",
  },
  bannerBody: {
    paddingBottom: 12,
    paddingHorizontal: 12,
  },
  bio: {
    fontFamily: "SofiaProReg",
    fontSize: 12.5,
    lineHeight: 17,
    marginTop: 6,
  },
  card: {
    borderCurve: "continuous",
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 12,
    overflow: "hidden",
    width: "100%",
  },
  followDisabled: {
    opacity: 0.72,
  },
  followSurface: {
    alignItems: "center",
    borderRadius: 9999,
    justifyContent: "center",
    minHeight: 32,
    paddingHorizontal: 12,
    width: "100%",
  },
  followText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 12,
  },
  followTouch: {
    marginTop: 12,
    width: "100%",
  },
  handle: {
    fontFamily: "SofiaProReg",
    fontSize: 11.5,
    marginTop: 1,
  },
  joinedRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    marginTop: 2,
  },
  joinedText: {
    fontFamily: "SofiaProReg",
    fontSize: 11,
  },
  meta: {
    marginTop: 8,
  },
  name: {
    flexShrink: 1,
    fontFamily: "SofiaProBold",
    fontSize: 14,
    minWidth: 0,
  },
  nameRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    maxWidth: "100%",
  },
  newCopy: {
    flex: 1,
    minWidth: 0,
  },
  newRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
  },
  padded: {
    padding: 12,
  },
  stat: {
    alignItems: "center",
    flexDirection: "row",
    gap: 3,
  },
  statValue: {
    fontFamily: "SofiaProMed",
    fontSize: 11.5,
  },
  stats: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 8,
  },
});
