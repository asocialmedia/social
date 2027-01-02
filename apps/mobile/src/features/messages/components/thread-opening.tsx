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
        <View className="size-8 rounded-full" style={block} />
        <View className="h-3 w-24 rounded" style={block} />
      </View>
      <ThreadSkeleton label="Opening conversation" />
      <View className="mx-3 my-2 h-11 rounded-full" style={block} />
    </SafeAreaView>
  );
}
