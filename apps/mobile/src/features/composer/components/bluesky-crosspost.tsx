import type { BlueskyPart } from "@asm/protocols/contracts";
import {
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Globe2,
  Paperclip,
} from "lucide-react-native";
import { useState } from "react";
import { View, Text, Pressable } from "react-native";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { NetworkTile } from "@/features/feed/components/network-tile";
import {
  SettingsSubcard,
  SettingsSwitch,
  SettingsWell,
} from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

export function BlueskyCrosspost({
  thread,
  enabled,
  disabled,
  attachments,
  onChange,
}: {
  thread: BlueskyPart[];
  enabled: boolean;
  disabled: boolean;
  attachments: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const { theme } = useAppTheme();
  return (
    <SettingsSubcard style={{ marginTop: 12, gap: 12, padding: 12 }}>
      <View className="flex-row items-center gap-3">
        <NetworkTile />
        <View className="flex-1 gap-1">
          <Text style={{ color: theme.inputText, fontFamily: "SofiaProBold" }}>
            Also post to Bluesky
          </Text>
          <View className="flex-row items-center gap-1">
            {thread.length ? (
              <Globe2 size={12} color={theme.dividerText} />
            ) : null}
            <Text
              className="shrink text-xs"
              style={{ color: theme.dividerText }}
            >
              {thread.length
                ? `Public · ${thread.length === 1 ? "1 post" : `${thread.length} posts in a thread`}`
                : "Shorten the text to fit 10 Bluesky posts."}
            </Text>
          </View>
        </View>
        <SettingsSwitch
          accessibilityLabel="Also post to Bluesky"
          disabled={!thread.length || disabled}
          value={enabled}
          onValueChange={onChange}
        />
      </View>
      {enabled && thread.length ? <ThreadPreview thread={thread} /> : null}
      {attachments && enabled ? (
        <View className="flex-row items-center gap-2">
          <Paperclip size={14} color={theme.dividerText} />
          <Text className="flex-1 text-xs" style={{ color: theme.dividerText }}>
            Only the text goes to Bluesky. Attachments stay on ASM.
          </Text>
        </View>
      ) : null}
    </SettingsSubcard>
  );
}
function ThreadPreview({ thread }: { thread: BlueskyPart[] }) {
  const { theme } = useAppTheme();
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState(true);
  const index = Math.min(page, thread.length - 1);
  if (page !== index) {
    setPage(index);
  }
  const part = thread[index];
  if (!part) {
    return null;
  }
  return (
    <SettingsWell style={{ gap: 10, padding: 12 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        hitSlop={6}
        className="flex-row items-center gap-2"
      >
        <Text
          className="flex-1"
          accessibilityLiveRegion="polite"
          style={{
            color: theme.inputText,
            fontFamily: "SofiaProBold",
            fontSize: 12,
          }}
        >
          {thread.length > 1
            ? `Post ${index + 1} of ${thread.length}`
            : "Post preview"}
        </Text>
        <Text style={{ color: theme.dividerText, fontSize: 12 }}>
          {part.characters}/300
        </Text>
        {expanded ? (
          <ChevronUp size={16} color={theme.dividerText} />
        ) : (
          <ChevronDown size={16} color={theme.dividerText} />
        )}
      </Pressable>
      {expanded ? (
        <Text
          style={{
            color: theme.inputText,
            lineHeight: 21,
            fontFamily: "SofiaProReg",
          }}
        >
          {part.text}
        </Text>
      ) : null}
      {expanded && thread.length > 1 ? (
        <View className="flex-row items-center gap-3">
          <IconButton3D
            accessibilityLabel="Previous Bluesky post"
            icon={ChevronLeft}
            disabled={!index}
            onPress={() => setPage(index - 1)}
          />
          <View className="flex-1 flex-row gap-1">
            {thread.map((_, i) => (
              <View
                key={i}
                className="h-1.5 flex-1 rounded-full"
                style={{
                  backgroundColor: index === i ? "#159dff" : theme.dividerText,
                  opacity: index === i ? 1 : 0.25,
                }}
              />
            ))}
          </View>
          <IconButton3D
            accessibilityLabel="Next Bluesky post"
            icon={ChevronRight}
            disabled={index === thread.length - 1}
            onPress={() => setPage(index + 1)}
          />
        </View>
      ) : null}
    </SettingsWell>
  );
}
