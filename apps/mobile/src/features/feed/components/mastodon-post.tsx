import type { ExternalPost } from "@asm/protocols/contracts";
import { Pressable, Text, View } from "react-native";

import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

import { useExternalFeedback } from "../state/use-external-feedback";

export function MastodonPost({ post }: { post: ExternalPost }) {
  const { theme } = useAppTheme();
  const feedback = useExternalFeedback(post);
  const muted = { color: theme.dividerText, fontSize: 12 };
  return (
    <View
      style={{
        padding: 14,
        gap: 7,
        borderBottomWidth: 1,
        borderColor: theme.cardBorder,
        backgroundColor: theme.cardBg,
      }}
    >
      <Pressable
        accessibilityRole="link"
        onPress={() => {
          void openExternalUrl(post.author.url);
        }}
      >
        <Text style={{ color: theme.inputText, fontWeight: "600" }}>
          {post.author.displayName}
        </Text>
        <Text style={muted}>
          @{post.author.handle} · {post.createdAt.slice(0, 10)}
        </Text>
      </Pressable>
      <Text selectable style={{ color: theme.inputText, lineHeight: 21 }}>
        {post.text}
      </Text>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          columnGap: 16,
        }}
      >
        <Pressable
          accessibilityRole="link"
          style={{ paddingVertical: 12, marginRight: "auto" }}
          onPress={() => {
            void openExternalUrl(post.url);
          }}
        >
          <Text style={{ color: theme.inputText, fontSize: 13 }}>
            Open on Mastodon ↗
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          style={{ paddingVertical: 12 }}
          onPress={() => {
            void feedback("post");
          }}
        >
          <Text style={muted}>Not interested</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          style={{ paddingVertical: 12 }}
          onPress={() => {
            void feedback("author");
          }}
        >
          <Text style={muted}>Mute author</Text>
        </Pressable>
      </View>
    </View>
  );
}
