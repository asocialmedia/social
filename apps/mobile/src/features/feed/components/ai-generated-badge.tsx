import type { ExternalPost } from "@asm/protocols/contracts";
import { externalAiDeclaration } from "@asm/protocols/contracts";
import { Sparkles } from "lucide-react-native";
import { Pressable, StyleSheet, Text } from "react-native";

import { toast } from "@/components/feedback/toast";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  AI_BADGE_SHADOWS,
  PURPLE_GRADIENT,
} from "@/components/surface/recipes";

import type { FeedMedia } from "../lib/feed-types";

export function BlueskyAiBadge({
  post,
}: {
  post: Pick<ExternalPost, "labels" | "selfLabels">;
}) {
  return externalAiDeclaration(post) ? (
    <AiGeneratedBadge
      inline
      media={{ aiGenerated: true, aiGeneratedSource: "bluesky-label" }}
    />
  ) : null;
}

export function AiGeneratedBadge({
  media,
  bottom = 8,
  inline = false,
}: {
  media: Pick<FeedMedia, "aiGenerated" | "aiGeneratedSource">;
  bottom?: number;
  inline?: boolean;
}) {
  if (media.aiGenerated !== true) {
    return null;
  }
  const declared = media.aiGeneratedSource === "bluesky-label";
  const explanation = declared
    ? "This Bluesky post carries an AI-generated label. This is a content declaration, not verified media provenance."
    : "This media’s provenance declares AI generation or AI editing.";
  return (
    <Pressable
      accessibilityHint={explanation}
      accessibilityLabel={
        declared
          ? "AI-generated content (Bluesky label)"
          : "AI-generated content"
      }
      accessibilityRole="button"
      hitSlop={6}
      onPress={(event) => {
        event.stopPropagation();
        toast({ description: explanation, title: "AI Generated" });
      }}
      style={inline ? styles.inline : [styles.overlay, { bottom }]}
    >
      <Gradient3D
        colors={PURPLE_GRADIENT}
        shadows={AI_BADGE_SHADOWS}
        style={styles.pill}
      >
        <Sparkles color="#ffffff" size={12} />
        <Text style={styles.label}>AI Generated</Text>
      </Gradient3D>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  inline: { alignSelf: "flex-start" },
  overlay: { left: 8, position: "absolute" },
  pill: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    height: 24,
    paddingHorizontal: 8,
  },
  label: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 10,
    fontWeight: "normal",
  },
});
