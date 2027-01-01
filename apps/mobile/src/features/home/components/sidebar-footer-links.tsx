import { useRouter } from "expo-router";
import { Pressable, Text, View } from "react-native";

import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

const copyrightYear = new Date().getFullYear();
const links = [
  { label: "About", document: "about" },
  { label: "Terms", document: "terms" },
  { label: "Privacy", document: "privacy" },
  { label: "Twitter", url: "https://x.com/parazeeknova" },
  { label: "Github", url: "https://github.com/asocialmedia/social" },
  { label: "Support", path: "/support" },
] as const;

export function SidebarFooterLinks({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { theme } = useAppTheme();
  return (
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
          accessibilityHint={"url" in link ? "Opens in browser" : undefined}
          accessibilityRole="link"
          hitSlop={8}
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
  );
}
