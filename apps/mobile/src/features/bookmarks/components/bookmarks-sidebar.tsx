import { useRouter } from "expo-router";
import {
  Bookmark,
  Clapperboard,
  Globe,
  History,
  Newspaper,
  ChevronRight,
} from "lucide-react-native";
import { Pressable, Text, View } from "react-native";

import { RightSidebarContent } from "@/features/home/components/right-sidebar-content";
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
  { label: "World", tab: "world", icon: Globe, color: "#858994" },
] as const;

export function BookmarksSidebar({
  counts,
  onClose,
  onSelect,
}: {
  counts: BookmarkCounts | null;
  onClose: () => void;
  onSelect: (tab: BookmarkTab) => void;
}) {
  const router = useRouter();
  const { theme } = useAppTheme();
  const total = counts
    ? counts.postCount + counts.gustCount + counts.hnCount
    : null;
  return (
    <RightSidebarContent onClose={onClose}>
      <SettingsCard style={{ gap: 12, padding: 16 }}>
        <View className="flex-row items-center gap-2.5">
          <SettingsDialogIcon icon={Bookmark} />
          <Text
            accessibilityRole="header"
            className="font-sofiaProSoftBold flex-1 text-sm"
            style={{ color: theme.inputText }}
          >
            Your Bookmarks
          </Text>
          {total !== null && (
            <Text
              className="font-sofiaProSoftBold text-sm"
              style={{ color: theme.inputText }}
            >
              {formatNumber(total)}
            </Text>
          )}
        </View>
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
        <View>
          {categories.map(({ label, tab, icon: Icon, color }) => (
            <Pressable
              key={tab}
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onSelect(tab);
              }}
              className="min-h-12 flex-row items-center gap-2.5"
            >
              <Icon color={color} size={16} />
              <Text
                className="font-sofiaProSoftMed flex-1 text-sm"
                style={{ color: theme.inputText }}
              >
                {label}
              </Text>
              <Text
                className="font-sofiaProSoftBold text-sm"
                style={{ color: theme.inputText }}
              >
                {counts ? formatNumber(bookmarkTabCount(tab, counts)) : "—"}
              </Text>
            </Pressable>
          ))}
        </View>
      </SettingsCard>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          onClose();
          router.push("/history");
        }}
      >
        <SettingsCard
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            padding: 16,
          }}
        >
          <SettingsDialogIcon icon={History} />
          <View className="flex-1">
            <Text
              className="font-sofiaProSoftBold text-sm"
              style={{ color: theme.inputText }}
            >
              Recents
            </Text>
            <Text
              className="font-sofiaProSoft text-xs"
              style={{ color: theme.dividerText }}
            >
              Recently visited posts
            </Text>
          </View>
          <ChevronRight size={16} color={theme.dividerText} />
        </SettingsCard>
      </Pressable>
    </RightSidebarContent>
  );
}
