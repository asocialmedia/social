import type { LemmyCommunity } from "@asm/protocols/contracts";
import { lemmyMarkdown, splitLemmySidebar } from "@asm/protocols/contracts";
import { LinearGradient } from "expo-linear-gradient";
import { BookOpen, ChevronDown, PanelRight } from "lucide-react-native";
import { useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { SettingsCard } from "@/features/settings/components/settings-ui";
import { formatNumber } from "@/lib/format/format-number";
import { useAppTheme } from "@/theme";

import { LemmyAvatar, LemmyImage, LemmyText } from "./lemmy-content";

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
          ["Active this month", community.activeMonthly],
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
            className="font-sofiaProSoft text-center text-[11px] leading-[14px]"
            style={{ color: theme.dividerText }}
          >
            {label}
          </Text>
        </View>
      ))}
    </View>
  );
}

function AboutText({ text }: { text: string }) {
  const { theme } = useAppTheme();
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 320 || text.split("\n").length > 8;
  return (
    <View>
      {long && !expanded ? (
        <Text
          numberOfLines={6}
          className="font-sofiaProSoft text-sm leading-5"
          style={{ color: theme.dividerText }}
        >
          {lemmyMarkdown(text)
            .map((span) => span.text)
            .join("")}
        </Text>
      ) : (
        <LemmyText text={text} />
      )}
      {long ? (
        <Pressable
          hitSlop={6}
          className="mt-1 flex-row items-center gap-1 self-start py-1"
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
        >
          <Text className="font-sofiaProSoftBold text-xs text-orange-500">
            {expanded ? "Show less" : "Show more"}
          </Text>
          <ChevronDown
            size={14}
            color="#f97316"
            style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

function Rule({ text }: { text: string }) {
  const { theme } = useAppTheme();
  const [expanded, setExpanded] = useState(false);
  const [title = "", ...lines] = text.split("\n");
  const details = lines.join("\n").trim();
  const spans = lemmyMarkdown(title);
  if (!details || spans.some((span) => span.href)) {
    return <LemmyText text={text} />;
  }
  return (
    <View className="gap-2">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        hitSlop={8}
        className="flex-row items-start gap-2"
        onPress={() => setExpanded(!expanded)}
      >
        <Text
          className="font-sofiaProSoftMed flex-1 text-sm leading-5"
          style={{ color: theme.inputText }}
        >
          {spans.map((span) => span.text).join("")}
        </Text>
        <ChevronDown
          color={theme.dividerText}
          size={16}
          style={{
            marginTop: 2,
            transform: [{ rotate: expanded ? "180deg" : "0deg" }],
          }}
        />
      </Pressable>
      {expanded ? <LemmyText text={details} /> : null}
    </View>
  );
}

export function LemmySidebarCards({
  community,
  onCommunity,
}: {
  community: LemmyCommunity;
  onCommunity?: () => void;
}) {
  const { theme } = useAppTheme();
  const { about, rules } = splitLemmySidebar(community.description);
  return (
    <View className="gap-3">
      <SettingsCard padded={false} style={{ overflow: "hidden" }}>
        {community.banner ? (
          <View pointerEvents="none" className="absolute inset-x-0 top-0 h-28">
            <LemmyImage
              path={community.banner}
              explicit={community.nsfw}
              style={{ position: "absolute", inset: 0, opacity: 0.28 }}
            />
            <LinearGradient
              colors={["transparent", theme.cardBg]}
              style={StyleSheet.absoluteFill}
            />
          </View>
        ) : null}
        <View className="gap-3 p-4">
          <Text
            accessibilityRole="header"
            className="font-sofiaProSoftBold text-base"
            style={{ color: theme.inputText }}
          >
            About
          </Text>
          <Pressable
            className="flex-row items-center gap-3 active:opacity-70"
            accessibilityRole={onCommunity ? "link" : undefined}
            disabled={!onCommunity}
            onPress={onCommunity}
          >
            <LemmyAvatar community={community} size={44} />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text
                numberOfLines={1}
                className="font-sofiaProSoftBold text-sm"
                style={{ color: theme.inputText }}
              >
                {community.title}
              </Text>
              <Text
                numberOfLines={1}
                className="font-sofiaProSoft text-xs"
                style={{ color: theme.dividerText }}
              >
                {community.handle}
              </Text>
            </View>
          </Pressable>
          {about ? <AboutText key={community.id} text={about} /> : null}
          <View
            className="border-t pt-3"
            style={{ borderTopColor: theme.cardBorder }}
          >
            <LemmyStats community={community} />
          </View>
        </View>
      </SettingsCard>
      {rules.length ? (
        <SettingsCard padded={false}>
          <View className="px-4 pt-4 pb-1">
            <View className="mb-1 flex-row items-center gap-2">
              <BookOpen size={16} color="#f97316" />
              <Text
                accessibilityRole="header"
                className="font-sofiaProSoftBold text-base"
                style={{ color: theme.inputText }}
              >
                Rules
              </Text>
            </View>
            {rules.map((rule, index) => (
              <View
                key={`${community.id}-${index}`}
                className="flex-row gap-1.5 py-3"
                style={{
                  borderTopColor: theme.cardBorder,
                  borderTopWidth: index ? StyleSheet.hairlineWidth : 0,
                }}
              >
                <Text
                  className="font-sofiaProSoftBold min-w-5 text-sm leading-5 tabular-nums"
                  style={{ color: theme.dividerText }}
                >
                  {index + 1}.
                </Text>
                <View className="min-w-0 flex-1">
                  <Rule text={rule} />
                </View>
              </View>
            ))}
          </View>
        </SettingsCard>
      ) : null}
    </View>
  );
}

export function LemmySidebarButton({ onOpen }: { onOpen: () => void }) {
  const wide = useLemmySidebar();
  return wide ? null : (
    <View className="mr-[8px] ml-[4px]">
      <IconButton3D
        icon={PanelRight}
        inset
        size={36}
        iconSize={16}
        accessibilityLabel="About and rules"
        onPress={onOpen}
      />
    </View>
  );
}
