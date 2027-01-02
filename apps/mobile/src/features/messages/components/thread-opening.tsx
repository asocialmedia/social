import { ArrowLeft } from "lucide-react-native";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAppTheme } from "@/theme";

import { MessagesIconButton } from "./messages-primitives";
import { ThreadSkeleton } from "./messages-skeleton";

export function ThreadOpening({ onBack }: { onBack: () => void }) {
  const { theme } = useAppTheme();
  const block = { backgroundColor: theme.dividerLine };
  return (
    <SafeAreaView style={{ flex: 1 }}>
      <View
        className="h-14 flex-row items-center gap-2 border-b px-3"
        style={{ borderBottomColor: theme.dividerLine }}
      >
        <MessagesIconButton
          icon={ArrowLeft}
          label="Back"
          onPress={onBack}
          size={32}
        />
        <View className="size-9 rounded-xl" style={block} />
        <View className="flex-1 gap-1.5">
          <View className="h-3.5 w-28 rounded" style={block} />
          <View className="h-2.5 w-16 rounded" style={block} />
        </View>
        <View className="size-8 rounded-full" style={block} />
      </View>
      <ThreadSkeleton label="Opening conversation" />
      <View
        className="mx-3 my-2 h-12 flex-row items-center gap-3 rounded-full border px-2"
        style={{ borderColor: theme.dividerLine }}
      >
        <View className="size-7 rounded-full" style={block} />
        <View className="h-3 w-2/5 rounded-full" style={block} />
        <View className="ml-auto size-9 rounded-full" style={block} />
      </View>
    </SafeAreaView>
  );
}
