import { Text, View } from "react-native";

import { ExternalAddress } from "@/features/feed/components/external-address";
import { ExternalSourceIcon } from "@/features/feed/components/mastodon-icon";
import type { FeedComment } from "@/features/feed/lib/feed-api";
import { UserBadge } from "@/features/home/components/user-badge";
import { useAppTheme } from "@/theme";

export function EddieAuthorLine({
  accountDeleted,
  name,
  username,
  date,
  bluesky,
  mastodon,
  deleted,
  user,
  onOpenAuthor,
}: {
  accountDeleted?: boolean;
  name: string;
  username: string;
  date: string;
  bluesky: boolean;
  mastodon?: boolean;
  deleted: boolean;
  user: FeedComment["user"];
  onOpenAuthor: () => void;
}) {
  const { theme } = useAppTheme();
  const metadata = {
    color: theme.dividerText,
    fontFamily: "SofiaProReg",
    fontSize: 14,
    lineHeight: 20,
  };
  return (
    <View className="min-w-0 flex-1" style={mastodon ? { gap: 2 } : undefined}>
      <View className="min-w-0 flex-row items-center gap-2">
        {deleted ? (
          <Text style={metadata}>
            {accountDeleted ? "Deleted user" : "[deleted]"}
          </Text>
        ) : (
          <>
            <Text
              accessibilityRole="link"
              onPress={onOpenAuthor}
              numberOfLines={1}
              style={{
                color: theme.inputText,
                flexShrink: mastodon ? 1 : 0,
                fontFamily: "SofiaProBold",
                fontSize: mastodon ? 15 : 14,
                lineHeight: 20,
                maxWidth: mastodon ? undefined : "55%",
              }}
            >
              {name}
            </Text>
            {bluesky || mastodon ? (
              <View className="shrink-0">
                <ExternalSourceIcon
                  source={mastodon ? "mastodon" : "bluesky"}
                  size={14}
                />
              </View>
            ) : (
              <UserBadge
                badge={user?.badge}
                badges={user?.badges}
                communityRoles={user?.communityMemberships}
              />
            )}
            {mastodon ? null : (
              <Text
                accessibilityRole="link"
                accessibilityLabel={`Open @${username}'s profile`}
                onPress={onOpenAuthor}
                numberOfLines={1}
                style={[metadata, { flexShrink: 1, minWidth: 0 }]}
              >
                @{username}
              </Text>
            )}
          </>
        )}
        {mastodon ? null : <Text style={[metadata, { flexShrink: 0 }]}>·</Text>}
        <Text
          style={[
            metadata,
            { flexShrink: 0 },
            mastodon && { marginLeft: "auto", fontSize: 12 },
          ]}
        >
          {date}
        </Text>
      </View>
      {mastodon && !deleted ? (
        <ExternalAddress handle={username} onPress={onOpenAuthor} />
      ) : null}
    </View>
  );
}
