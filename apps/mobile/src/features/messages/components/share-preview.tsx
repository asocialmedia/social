import { shareExcerpt } from "@asm/messages";
import type { ShareAuthor } from "@asm/messages";
import { shareHost } from "@asm/ui/lib/share-preview";
import { Image } from "expo-image";
import { Link2 } from "lucide-react-native";
import { useState } from "react";
import { Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { ExternalSourceIcon } from "@/features/feed/components/mastodon-icon";
import { chipRaised } from "@/features/search/components/spotlight-recipes";
import { SettingsCard } from "@/features/settings/components/settings-ui";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { useAppTheme } from "@/theme";

export function SharePreview({
  author,
  preview,
  thumbnail,
  url,
}: {
  author?: ShareAuthor;
  preview: string;
  thumbnail?: string | null;
  url: string;
}) {
  const { isDark, theme } = useAppTheme();
  const chip = chipRaised(isDark);
  const [failed, setFailed] = useState<string | null>(null);
  const host = shareHost(url);
  const muted = {
    color: theme.dividerText,
    fontFamily: "SofiaProReg",
    fontSize: 12,
  };
  return (
    <SettingsCard
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        padding: 12,
      }}
    >
      <View className="min-w-0 flex-1 gap-1.5">
        {author ? (
          <View className="flex-row items-center gap-1.5">
            <UserAvatar size={24} url={author.avatarUrl} seed={author.handle} />
            <Text
              numberOfLines={1}
              style={{
                color: theme.inputText,
                fontFamily: "SofiaProBold",
                fontSize: 13,
                maxWidth: "48%",
              }}
            >
              {author.name}
            </Text>
            <Text numberOfLines={1} style={[muted, { flex: 1 }]}>
              {author.handle ? `@${author.handle}` : ""}
            </Text>
            {author.network === "ASM" ? (
              <Gradient3D
                radius={9}
                colors={chip.colors}
                shadows={chip.shadows}
                style={{ paddingHorizontal: 6, paddingVertical: 2 }}
              >
                <Text
                  style={{
                    color: theme.inputText,
                    fontFamily: "SofiaProMed",
                    fontSize: 10,
                  }}
                >
                  ASM
                </Text>
              </Gradient3D>
            ) : (
              <ExternalSourceIcon
                source={author.network === "Mastodon" ? "mastodon" : "bluesky"}
              />
            )}
          </View>
        ) : null}
        {!author && host ? (
          <View className="flex-row items-center gap-1.5">
            <Link2 size={14} color="#f66b15" />
            <Text numberOfLines={1} style={[muted, { flex: 1 }]}>
              {host}
            </Text>
          </View>
        ) : null}
        <Text
          numberOfLines={2}
          style={{
            color: theme.inputText,
            fontFamily: "SofiaProReg",
            fontSize: 13,
            lineHeight: 18,
          }}
        >
          {shareExcerpt(preview)}
        </Text>
      </View>
      {thumbnail &&
      thumbnail !== failed &&
      !thumbnail.endsWith("/opengraph-image") ? (
        <Image
          cachePolicy={imageCachePolicy(thumbnail)}
          source={{ uri: thumbnail }}
          style={{ width: 64, height: 64, borderRadius: 12 }}
          contentFit="cover"
          onError={() => setFailed(thumbnail)}
        />
      ) : null}
    </SettingsCard>
  );
}
