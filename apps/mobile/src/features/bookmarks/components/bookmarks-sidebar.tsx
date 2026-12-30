import { useRouter } from "expo-router";
import { Bookmark, Clapperboard, Globe, Newspaper } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { pressedPill } from "@/components/surface/recipes";
import { RightSidebarContent } from "@/features/home/components/right-sidebar-content";
import { SidebarFooterLinks } from "@/features/home/components/sidebar-footer-links";
import { SidebarRecents } from "@/features/home/components/sidebar-recents";
import {
  SettingsCard,
  SettingsDialogIcon,
  SettingsWell,
} from "@/features/settings/components/settings-ui";
import { formatNumber } from "@/lib/format/format-number";
import { useAppTheme } from "@/theme";

import { bookmarkTabCount } from "../lib/bookmarks-api";
import type { BookmarkCounts, BookmarkTab } from "../lib/bookmarks-api";

const categories = [
  { label: "Fleets", tab: "posts", icon: Newspaper, color: "#f97316" },
  { label: "Gusts", tab: "gusts", icon: Clapperboard, color: "#168bf5" },
  { label: "Lemmy", tab: "lemmy", icon: Bookmark, color: "#8b5cf6" },
  { label: "World", tab: "world", icon: Globe, color: "#858994" },
] as const;

export function BookmarksSidebar({
  activeTab,
  counts,
  onClose,
  onSelect,
}: {
  activeTab: BookmarkTab;
  counts: BookmarkCounts | null;
  onClose: () => void;
  onSelect: (tab: BookmarkTab) => void;
}) {
  const router = useRouter();
  const { theme, isDark } = useAppTheme();
  const selected = pressedPill(isDark);
  const total = counts
    ? counts.postCount + counts.gustCount + counts.hnCount + counts.lemmyCount
    : null;
  return (
    <RightSidebarContent
      onClose={onClose}
      header={
        <View className="flex-1 flex-row items-center gap-2.5">
          <SettingsDialogIcon icon={Bookmark} />
          <View className="flex-1">
            <Text
              accessibilityRole="header"
              className="font-sofiaProSoftBold text-sm"
              style={{ color: theme.inputText }}
            >
              Your Bookmarks
            </Text>
            <Text
              className="font-sofiaProSoft text-xs"
              style={{ color: theme.dividerText }}
            >
              {total === null ? "Loading…" : `${total.toLocaleString()} saved`}
            </Text>
          </View>
        </View>
      }
    >
      <SettingsCard padded={false} style={{ gap: 12, padding: 12 }}>
        {total ? (
          <SettingsWell
            style={{
              padding: 3,
              borderRadius: 12,
              flexDirection: "row",
              gap: 2,
            }}
          >
            {categories.map(({ tab, color }) => {
              const amount = bookmarkTabCount(tab, counts);
              return amount ? (
                <View
                  key={tab}
                  className="h-2 rounded-full"
                  style={{
                    flex: amount,
                    backgroundColor: color,
                    boxShadow:
                      "inset 0 1px 1px rgba(255,255,255,0.6), inset 0 -1px 2px rgba(0,0,0,0.25)",
                  }}
                />
              ) : null;
            })}
          </SettingsWell>
        ) : null}
        <View className="gap-1">
          {categories.map(({ label, tab, icon: Icon, color }) => {
            const active = tab === activeTab;
            const text = active ? selected.color : theme.inputText;
            const row = (
              <View className="min-h-11 w-full flex-row items-center gap-2.5 px-2.5">
                <Icon color={color} size={16} />
                <Text
                  className="font-sofiaProSoftMed flex-1 text-sm"
                  style={{ color: text }}
                >
                  {label}
                </Text>
                <Text
                  className="font-sofiaProSoftBold text-sm"
                  style={{ color: text }}
                >
                  {counts ? formatNumber(bookmarkTabCount(tab, counts)) : "—"}
                </Text>
              </View>
            );
            return (
              <Pressable
                key={tab}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                className="active:opacity-70"
                onPress={() => {
                  onClose();
                  onSelect(tab);
                }}
              >
                {active ? (
                  <Gradient3D
                    colors={selected.gradient}
                    shadows={selected.shadows}
                    radius={12}
                  >
                    {row}
                  </Gradient3D>
                ) : (
                  row
                )}
              </Pressable>
            );
          })}
        </View>
      </SettingsCard>
      <SidebarRecents
        onClose={onClose}
        onOpenHistory={() => router.push("/history")}
      />
      <SidebarFooterLinks onClose={onClose} />
    </RightSidebarContent>
  );
}
