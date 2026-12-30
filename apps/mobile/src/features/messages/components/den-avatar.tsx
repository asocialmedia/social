import { Image } from "expo-image";
import { useState } from "react";
import { Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { denAvatarFaces } from "@/features/messages/lib/den-avatar-faces";
import {
  messageImageSource,
  MESSAGE_IMAGE_CACHE_POLICY,
} from "@/features/messages/lib/message-image-source";
import type { MessageConversationData } from "@/features/messages/lib/types";
import { useMessagesIdentity } from "@/features/messages/state/message-identity";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

export function DenAvatar({
  conversation,
  size = 40,
  mediaAuth,
}: {
  conversation: MessageConversationData;
  size?: number;
  mediaAuth?: { userId: string; cookie: string } | null;
}) {
  const { theme } = useAppTheme();
  const identity = useMessagesIdentity();
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const { avatarMediaId } = conversation;
  // The sidebar is outside the Messages provider. Use its list credentials as a pair.
  const source = avatarMediaId
    ? messageImageSource(
        `/api/media/${encodeURIComponent(avatarMediaId)}/v/sm-webp.webp`,
        getApiBaseUrl(),
        mediaAuth?.userId ?? identity.userId,
        mediaAuth?.cookie ?? identity.mediaCookie
      ).source
    : null;
  if (source && source.cacheKey !== failedKey) {
    return (
      <Image
        source={source}
        recyclingKey={source.cacheKey}
        cachePolicy={MESSAGE_IMAGE_CACHE_POLICY}
        contentFit="cover"
        onError={() => setFailedKey(source.cacheKey ?? null)}
        style={{
          borderRadius: Math.round(size * 0.3),
          height: size,
          width: size,
        }}
      />
    );
  }
  // Web's denAvatarFaces: all members ordered by role (owner first) then
  // roster order, capped at four faces with the fourth slot as the +N tally.
  const members = denAvatarFaces(
    conversation.members.filter((member) => !member.leftAt),
    undefined,
    4
  );
  if (members.length < 2) {
    return (
      <UserAvatar
        size={size}
        url={members[0]?.user.avatarUrl}
        userId={conversation.id}
      />
    );
  }
  const faces = members.slice(0, 4);
  const count = faces.length;
  const diameter = size * (count === 2 ? 0.7 : 0.55);
  let slots = [
    [0.25, 0.25],
    [0.75, 0.25],
    [0.25, 0.75],
    [0.75, 0.75],
  ];
  if (count === 2) {
    slots = [
      [0.35, 0.35],
      [0.65, 0.65],
    ];
  }
  if (count === 3) {
    slots = [
      [0.5, 0.3],
      [0.28, 0.68],
      [0.72, 0.68],
    ];
  }
  return (
    <View
      style={{
        backgroundColor: theme.cardBg,
        borderRadius: Math.round(size * 0.3),
        height: size,
        width: size,
      }}
    >
      {faces.map((member, index) => (
        <View
          key={member.userId}
          style={{
            borderColor: theme.containerBg,
            borderRadius: Math.round(diameter * 0.3),
            borderWidth: 1,
            left: slots[index][0] * size - diameter / 2,
            overflow: "hidden",
            position: "absolute",
            top: slots[index][1] * size - diameter / 2,
          }}
        >
          {index === 3 && members.length > 4 ? (
            <View
              style={{
                alignItems: "center",
                height: diameter,
                justifyContent: "center",
                width: diameter,
              }}
            >
              <Text
                style={{ color: theme.inputText, fontSize: size * 0.22 }}
              >{`+${members.length - 3}`}</Text>
            </View>
          ) : (
            <UserAvatar
              size={diameter}
              url={member.user.avatarUrl}
              userId={member.userId}
              username={member.user.username}
            />
          )}
        </View>
      ))}
    </View>
  );
}
