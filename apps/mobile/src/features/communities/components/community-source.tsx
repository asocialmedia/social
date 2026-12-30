import { Image } from "expo-image";
import { ChevronDown } from "lucide-react-native";
import { Text, View } from "react-native";

import asmLogo from "@/assets/images/asm.png";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { btnGray } from "@/components/surface/recipes";
import {
  SourceMenu,
  SourceRow,
} from "@/features/feed/components/feed-source-menu";
import { LemmyIcon } from "@/features/feed/components/lemmy-icon";
import { chip3d } from "@/features/messages/lib/message-recipes";
import { useAppTheme } from "@/theme";

import { COMMUNITY_SOURCES } from "../lib/community-discovery";
import type { CommunitySource } from "../lib/community-discovery";

export function CommunitySourceMenu({
  source,
  onChange,
}: {
  source: CommunitySource;
  onChange: (source: CommunitySource) => void;
}) {
  const { isDark } = useAppTheme();
  const button = btnGray(isDark);
  const current = COMMUNITY_SOURCES.find((option) => option.value === source);
  return (
    <SourceMenu
      title="Community source"
      label={`Community source, ${current?.label ?? "All"}`}
      onReset={source === "all" ? undefined : () => onChange("all")}
      renderTrigger={(pressed, expanded) => {
        const tone = pressed || expanded ? button.pressed : button.resting;
        return (
          <Gradient3D
            colors={tone.colors}
            shadows={tone.shadows}
            radius={12}
            style={{
              minHeight: 40,
              paddingHorizontal: 10,
              paddingVertical: 6,
              gap: 6,
              flexDirection: "row",
              alignItems: "center",
            }}
          >
            <View className="flex-row items-center">
              {source !== "lemmy" && (
                <View className="size-6 items-center justify-center rounded-full bg-white/15">
                  <Image
                    source={asmLogo}
                    contentFit="contain"
                    style={{ width: 16, height: 16 }}
                  />
                </View>
              )}
              {source !== "asm" && (
                <View
                  className="size-6 items-center justify-center rounded-full border border-white/25 bg-zinc-800"
                  style={{ marginLeft: source === "all" ? -4 : 0 }}
                >
                  <LemmyIcon reversed size={16} />
                </View>
              )}
            </View>
            <Text
              numberOfLines={1}
              className="font-sofiaProSoftMed flex-1 text-sm"
              style={{ color: tone.text }}
            >
              {source === "all" ? "All sources" : current?.label}
            </Text>
            <ChevronDown
              size={14}
              color={tone.text}
              style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}
            />
          </Gradient3D>
        );
      }}
    >
      {(close) => (
        <View className="gap-1.5">
          {COMMUNITY_SOURCES.map((option) => (
            <SourceRow
              key={option.value}
              {...option}
              selected={option.value === source}
              onPress={() => {
                onChange(option.value);
                close();
              }}
            />
          ))}
        </View>
      )}
    </SourceMenu>
  );
}

export function CommunitySourceBadge({
  source,
}: {
  source: Exclude<CommunitySource, "all">;
}) {
  const { isDark, theme } = useAppTheme();
  const chip = chip3d(isDark);
  return (
    <View
      className="flex-row items-center gap-1.5 rounded-full border px-2.5 py-1"
      style={{
        backgroundColor: chip.background,
        borderColor: chip.border,
        boxShadow: chip.shadows,
      }}
    >
      {source === "asm" ? (
        <Image
          contentFit="contain"
          source={asmLogo}
          style={{ height: 14, width: 14 }}
        />
      ) : (
        <LemmyIcon />
      )}
      <Text
        className="font-sofiaProSoftMed text-xs"
        style={{ color: theme.inputText }}
      >
        {source === "asm" ? "ASM" : "Lemmy"}
      </Text>
    </View>
  );
}
