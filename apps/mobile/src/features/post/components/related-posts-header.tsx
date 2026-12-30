import { useRouter } from "expo-router";
import { Pressable, Text, View } from "react-native";

import { useAppTheme } from "@/theme";

export function RelatedPostsHeader() {
  const router = useRouter();
  const { theme } = useAppTheme();
  return (
    <View className="flex-row flex-wrap items-center justify-between gap-2 px-4 py-2">
      <Text
        accessibilityRole="header"
        style={{
          color: theme.inputText,
          fontFamily: "SofiaProBold",
          fontSize: 14,
        }}
      >
        View more content
      </Text>
      <Pressable
        accessibilityLabel="View all posts on the global feed"
        accessibilityRole="link"
        hitSlop={8}
        onPress={() => router.replace("/")}
      >
        <Text
          style={{ color: "#ff9500", fontFamily: "SofiaProMed", fontSize: 14 }}
        >
          View all posts
        </Text>
      </Pressable>
    </View>
  );
}
