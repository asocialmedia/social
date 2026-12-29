import { Check, ChevronRight, Hash } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { SettingsCard } from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

export function ShareList({ children }: { children: ReactNode }) {
  return (
    <SettingsCard padded={false} style={{ padding: 4, gap: 2 }}>
      {children}
    </SettingsCard>
  );
}

export function ShareRow({
  title,
  subtitle,
  avatarUrl,
  onSelect,
  disabled,
  selected,
  delivered,
  channel = false,
}: {
  title: string;
  subtitle: string;
  avatarUrl: string | null;
  onSelect: () => void;
  disabled: boolean;
  selected?: boolean;
  delivered?: boolean;
  channel?: boolean;
}) {
  const { theme } = useAppTheme();
  const checked = Boolean(selected || delivered);
  const accent = delivered ? "#188053" : "#ed6900";
  return (
    <Pressable
      accessibilityLabel={`${title} ${subtitle}`}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onSelect}
      style={({ pressed }) => [
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          minHeight: 54,
          borderRadius: 12,
          paddingHorizontal: 9,
          paddingVertical: 7,
          opacity: disabled && !delivered ? 0.6 : 1,
        },
        checked && { backgroundColor: `${accent}19` },
        pressed && { backgroundColor: theme.dividerLine },
      ]}
    >
      {channel ? (
        <View
          className="size-9 items-center justify-center rounded-xl"
          style={{ backgroundColor: theme.dividerLine }}
        >
          <Hash size={18} color={theme.inputText} />
        </View>
      ) : (
        <UserAvatar size={38} url={avatarUrl} seed={subtitle} />
      )}
      <View className="min-w-0 flex-1 gap-0.5">
        <Text
          numberOfLines={1}
          style={{
            color: theme.inputText,
            fontFamily: "SofiaProBold",
            fontSize: 14,
          }}
        >
          {title}
        </Text>
        <Text
          numberOfLines={1}
          style={{
            color: theme.dividerText,
            fontFamily: "SofiaProReg",
            fontSize: 12,
          }}
        >
          {subtitle}
        </Text>
      </View>
      {selected === undefined && !delivered ? (
        <ChevronRight size={17} color={theme.dividerText} />
      ) : (
        <View
          className="size-5 items-center justify-center rounded-full"
          style={{
            borderWidth: 1.5,
            borderColor: checked ? accent : theme.dividerText,
            backgroundColor: checked ? accent : "transparent",
          }}
        >
          {checked && <Check size={13} strokeWidth={3} color="#fff" />}
        </View>
      )}
    </Pressable>
  );
}
