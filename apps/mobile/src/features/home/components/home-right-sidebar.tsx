import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { Text, View } from "react-native";

import authImage from "@/assets/images/auth.png";
import { SidebarSkeleton } from "@/components/feedback/sidebar-skeleton";
import { useSessionContext } from "@/features/auth/state/session";
import { FeedSourceMenu } from "@/features/feed/components/feed-source-menu";
import { DiscoverySuggestions } from "@/features/network/components/discovery-suggestions";
import {
  SettingsButton,
  SettingsCard,
} from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

import { HomeSidebarTrends } from "./home-sidebar-trends";
import { RightSidebarContent } from "./right-sidebar-content";
import { SidebarFooterLinks } from "./sidebar-footer-links";
import { SidebarRecents } from "./sidebar-recents";

export function HomeSidebarPlaceholder({ onClose }: { onClose: () => void }) {
  const { theme } = useAppTheme();
  return (
    <RightSidebarContent
      onClose={onClose}
      header={
        <View
          className="h-10 flex-1 rounded-xl"
          style={{ backgroundColor: theme.dividerLine }}
        />
      }
    >
      <SidebarSkeleton section="topics" />
      <SidebarSkeleton section="leaders" />
      <SidebarSkeleton section="suggestions" />
      <SidebarSkeleton section="recents" />
    </RightSidebarContent>
  );
}

export function HomeRightSidebar({
  following,
  onClose,
}: {
  following: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { theme } = useAppTheme();
  const { user } = useSessionContext();
  return (
    <RightSidebarContent
      onClose={onClose}
      header={
        <FeedSourceMenu sidebar following={following} onNavigate={onClose} />
      }
    >
      <HomeSidebarTrends onClose={onClose} />
      {user ? (
        <>
          <SettingsCard padded={false} style={{ padding: 8 }}>
            <DiscoverySuggestions key={user.id} sidebar onClose={onClose} />
          </SettingsCard>
          <SidebarRecents onClose={onClose} />
        </>
      ) : (
        <SettingsCard style={{ alignItems: "center" }}>
          <Image
            source={authImage}
            contentFit="contain"
            style={{ width: 72, height: 48 }}
          />
          <Text
            className="font-sofiaProSoftBold text-base"
            style={{ color: theme.inputText }}
          >
            Get your account
          </Text>
          <Text
            className="font-sofiaProSoft text-center text-sm"
            style={{ color: theme.dividerText }}
          >
            Create an account to unlock the full asocialmedia experience.
          </Text>
          <SettingsButton
            block
            label="Log in"
            onPress={() => {
              onClose();
              router.push("/(auth)/login");
            }}
          />
          <SettingsButton
            block
            label="Sign up"
            tone="gray"
            onPress={() => {
              onClose();
              router.push("/(auth)/signup");
            }}
          />
        </SettingsCard>
      )}
      <SidebarFooterLinks onClose={onClose} />
    </RightSidebarContent>
  );
}
