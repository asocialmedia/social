import { AlignLeft } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, Text, useWindowDimensions } from "react-native";

import { DialogPanel } from "@/components/surface/dialog-panel";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  ALT_BADGE_GRADIENT,
  ALT_BADGE_SHADOWS,
} from "@/components/surface/recipes";
import type { FeedMedia } from "@/features/feed/lib/feed-types";
import { useAppTheme } from "@/theme";

const mediaKinds: Record<string, string> = { VIDEO: "Video", AUDIO: "Audio" };

export function mediaDescription(media: FeedMedia) {
  return media.altText?.trim() || media.generatedAltText?.trim();
}

export function MediaDescription({
  media,
  username,
}: {
  media: FeedMedia;
  username: string;
}) {
  const [open, setOpen] = useState(false);
  const { height } = useWindowDimensions();
  const { theme } = useAppTheme();
  const text = mediaDescription(media);
  if (!text) {
    return null;
  }
  const repost = text.startsWith("originally from @");
  const kind = mediaKinds[media.type ?? ""] ?? "Image";
  const title = repost ? "Repost credit" : `${kind} description`;
  return (
    <>
      <Pressable
        accessibilityLabel={`View ${title.toLowerCase()}`}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={8}
        onPress={() => setOpen(true)}
      >
        <Gradient3D
          colors={ALT_BADGE_GRADIENT}
          radius={9999}
          shadows={ALT_BADGE_SHADOWS}
          style={{
            alignItems: "center",
            flexDirection: "row",
            gap: 5,
            minHeight: 32,
            paddingHorizontal: 12,
          }}
        >
          <AlignLeft color="#ffffff" size={14} />
          <Text
            className="text-xs text-white"
            style={{ fontFamily: "SofiaProBold" }}
          >
            {repost ? "REPOST" : "ALT"}
          </Text>
        </Gradient3D>
      </Pressable>
      {open ? (
        <DialogPanel
          title={title}
          titleIcon={<AlignLeft color={theme.inputText} size={18} />}
          description={
            media.altText?.trim() ? `@${username}` : "AI-generated description"
          }
          onClose={() => setOpen(false)}
        >
          <ScrollView nestedScrollEnabled style={{ maxHeight: height * 0.55 }}>
            <Text
              selectable
              style={{
                color: theme.inputText,
                fontFamily: "SofiaProReg",
                fontSize: 16,
                lineHeight: 24,
              }}
            >
              {text}
            </Text>
          </ScrollView>
        </DialogPanel>
      ) : null}
    </>
  );
}
