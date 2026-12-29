import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { Pressable, Text, View } from "react-native";

import authImage from "@/assets/images/auth.png";
import { useSessionContext } from "@/features/auth/state/session";
import { FeedSourceMenu } from "@/features/feed/components/feed-source-menu";
import { DiscoverySuggestions } from "@/features/network/components/discovery-suggestions";
import {
  SettingsButton,
  SettingsCard,
} from "@/features/settings/components/settings-ui";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

import { HomeSidebarRecents } from "./home-sidebar-recents";
import { HomeSidebarTrends } from "./home-sidebar-trends";
import { RightSidebarContent } from "./right-sidebar-content";

const copyrightYear = new Date().getFullYear();
const links = [
  { label: "About", document: "about" },
  { label: "Terms", document: "terms" },
  { label: "Privacy", document: "privacy" },
  { label: "Twitter", url: "https://x.com/parazeeknova" },
  { label: "Github", url: "https://github.com/asocialmedia/social" },
  { label: "Support", path: "/support" },
] as const;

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
          <HomeSidebarRecents onClose={onClose} />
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
      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1 px-2 pb-4">
        <Text
          className="font-sofiaProSoft text-xs"
          style={{ color: theme.dividerText }}
        >
          © {copyrightYear} asocialmedia
        </Text>
        {links.map((link) => (
          <Pressable
            key={link.label}
            accessibilityRole="link"
            className="py-1"
            onPress={() => {
              if ("url" in link) {
                void openExternalUrl(link.url);
                return;
              }
              onClose();
              if ("path" in link) {
                router.push(link.path);
              } else {
                router.push({
                  pathname: "/legal/[document]",
                  params: { document: link.document },
                });
              }
            }}
          >
            <Text
              className="font-sofiaProSoft text-xs"
              style={{ color: theme.dividerText }}
            >
              {link.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </RightSidebarContent>
  );
}
