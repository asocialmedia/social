import type { LemmyCommunity } from "@asm/protocols/contracts";
import { splitLemmySidebar } from "@asm/protocols/contracts";
import { PanelRight, X } from "lucide-react-native";
import { useState } from "react";
import type { ReactNode } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { MotionModal } from "@/components/surface/motion-modal";
import { SettingsCard } from "@/features/settings/components/settings-ui";
import { formatNumber } from "@/lib/format/format-number";
import { useAppTheme } from "@/theme";

import { LemmyText } from "./lemmy-content";

export function useLemmySidebar() {
  const { width, fontScale } = useWindowDimensions();
  return width / fontScale >= 760;
}

export function LemmyStats({ community }: { community: LemmyCommunity }) {
  const { theme } = useAppTheme();
  return (
    <View className="flex-row gap-2">
      {(
        [
          ["Subscribers", community.subscribers],
          ["Posts", community.posts],
          ["Monthly active", community.activeMonthly],
        ] as const
      ).map(([label, value]) => (
        <View className="min-w-0 flex-1 items-center gap-0.5" key={label}>
          <Text
            className="font-sofiaProSoftBold text-base tabular-nums"
            style={{ color: theme.inputText }}
          >
            {formatNumber(value)}
          </Text>
          <Text
            className="font-sofiaProSoft text-center text-xs"
            style={{ color: theme.dividerText }}
          >
            {label}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function LemmySidebarCards({
  community,
}: {
  community: LemmyCommunity;
}) {
  const { theme } = useAppTheme();
  const { about, rules } = splitLemmySidebar(community.description);
  return (
    <View className="gap-3 p-4">
      <SettingsCard>
        <View className="gap-3">
          <Text
            accessibilityRole="header"
            className="font-sofiaProSoftBold text-base"
            style={{ color: theme.inputText }}
          >
            About
          </Text>
          <Text
            className="font-sofiaProSoftMed text-sm"
            style={{ color: theme.dividerText }}
          >
            {community.handle}
          </Text>
          {about ? <LemmyText text={about} /> : null}
          <View
            className="border-t pt-3"
            style={{ borderTopColor: theme.cardBorder }}
          >
            <LemmyStats community={community} />
          </View>
        </View>
      </SettingsCard>
      {rules.length > 0 ? (
        <SettingsCard>
          <Text
            accessibilityRole="header"
            className="font-sofiaProSoftBold text-base"
            style={{ color: theme.inputText }}
          >
            Rules
          </Text>
          {rules.map((rule, index) => (
            <View
              key={index}
              className="mt-3 flex-row gap-2 border-t pt-3"
              style={{ borderTopColor: theme.cardBorder }}
            >
              <View
                className="size-6 items-center justify-center rounded-lg"
                style={{ backgroundColor: theme.containerBg }}
              >
                <Text
                  className="font-sofiaProSoftBold text-xs"
                  style={{ color: theme.inputText }}
                >
                  {index + 1}
                </Text>
              </View>
              <View className="flex-1">
                <LemmyText text={rule} />
              </View>
            </View>
          ))}
        </SettingsCard>
      ) : null}
    </View>
  );
}

export function LemmySidebarButton({
  community,
}: {
  community: LemmyCommunity;
}) {
  const wide = useLemmySidebar();
  if (wide) {
    return null;
  }
  return (
    <CommunitySidebarButton title={community.title} label="About and rules">
      {() => <LemmySidebarCards community={community} />}
    </CommunitySidebarButton>
  );
}

export function CommunitySidebarButton({
  title,
  label,
  onOpenChange,
  children,
}: {
  title: string;
  label: string;
  onOpenChange?: (open: boolean) => void;
  children: (close: () => void) => ReactNode;
}) {
  const { theme } = useAppTheme();
  const [open, setOpen] = useState(false);
  const changeOpen = (value: boolean) => {
    setOpen(value);
    onOpenChange?.(value);
  };
  const close = () => changeOpen(false);
  return (
    <>
      <IconButton3D
        icon={PanelRight}
        size={32}
        iconSize={16}
        accessibilityLabel={label}
        onPress={() => changeOpen(true)}
      />
      {open ? (
        <MotionModal
          transparent
          animationType="fade"
          visible
          onRequestClose={close}
          statusBarTranslucent
          navigationBarTranslucent
        >
          <View className="flex-1 items-end bg-black/40">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss sidebar"
              onPress={close}
              style={StyleSheet.absoluteFill}
            />
            <SafeAreaView
              accessibilityViewIsModal
              style={{
                width: "90%",
                maxWidth: 380,
                flex: 1,
                backgroundColor: theme.containerBg,
              }}
            >
              <View className="flex-row items-center justify-between gap-3 px-4 pt-3">
                <Text
                  className="font-sofiaProSoftBold shrink text-lg"
                  numberOfLines={1}
                  style={{ color: theme.inputText }}
                >
                  {title}
                </Text>
                <IconButton3D
                  icon={X}
                  size={36}
                  iconSize={18}
                  accessibilityLabel="Close sidebar"
                  onPress={close}
                />
              </View>
              <ScrollView showsVerticalScrollIndicator={false}>
                {children(close)}
              </ScrollView>
            </SafeAreaView>
          </View>
        </MotionModal>
      ) : null}
    </>
  );
}
