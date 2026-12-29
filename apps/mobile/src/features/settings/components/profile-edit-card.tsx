import type { ReactNode } from "react";
import { View } from "react-native";

import { SettingsAvatarInput, SettingsBannerInput } from "./settings-media";
import { SettingsCard } from "./settings-ui";

export function ProfileEditCard({
  avatarUrl,
  bannerUrl,
  onAvatar,
  onBanner,
  children,
  communitySlug,
}: {
  avatarUrl: string | null;
  bannerUrl: string | null;
  onAvatar: (url: string | null) => void;
  onBanner: (url: string | null) => void;
  children: ReactNode;
  communitySlug?: string;
}) {
  return (
    <SettingsCard padded={false} style={{ overflow: "hidden" }}>
      <SettingsBannerInput
        communitySlug={communitySlug}
        canRemove={Boolean(bannerUrl)}
        onChanged={onBanner}
        src={bannerUrl}
      />
      <View
        style={{
          flexDirection: "row",
          gap: 16,
          paddingBottom: 20,
          paddingHorizontal: 16,
        }}
      >
        <View style={{ marginTop: -56 }}>
          <SettingsAvatarInput
            communitySlug={communitySlug}
            canDelete={Boolean(avatarUrl)}
            onChanged={onAvatar}
            src={avatarUrl}
          />
        </View>
        <View style={{ flex: 1, minWidth: 0, paddingTop: 8 }}>{children}</View>
      </View>
    </SettingsCard>
  );
}
