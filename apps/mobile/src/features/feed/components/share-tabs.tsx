import { Link2, MessagesSquare, QrCode, Share2 } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  ORANGE_GRADIENT,
  orangeSurfaceShadows,
} from "@/components/surface/recipes";
import { surface3d } from "@/features/messages/lib/message-recipes";
import { useAppTheme } from "@/theme";

const tabs = [
  { value: "social", label: "Social", icon: Share2 },
  { value: "link", label: "Link", icon: Link2 },
  { value: "qr", label: "QR Code", icon: QrCode },
  { value: "messages", label: "Messages", icon: MessagesSquare },
] as const;

export type ShareTab = (typeof tabs)[number]["value"];

export function ShareTabs({
  active,
  messagesAvailable,
  onChange,
  pending,
}: {
  active: ShareTab;
  messagesAvailable: boolean;
  onChange: (value: ShareTab) => void;
  pending: boolean;
}) {
  const { theme, isDark } = useAppTheme();
  const track = surface3d(isDark);
  return (
    <View
      accessibilityRole="tablist"
      className="mb-3 flex-row gap-1.5 rounded-2xl border p-1.5"
      style={{
        backgroundColor: track.background,
        borderColor: track.border,
        boxShadow: track.shadows,
      }}
    >
      {tabs.map(({ value, label, icon: Icon }) => {
        if (value === "messages" && !messagesAvailable) {
          return null;
        }
        const selected = active === value;
        const color = selected ? "#fff" : theme.dividerText;
        return (
          <Pressable
            key={value}
            accessibilityLabel={label}
            accessibilityRole="tab"
            accessibilityState={{ selected, disabled: pending }}
            disabled={pending}
            onPress={() => onChange(value)}
            className="min-h-14 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl py-2 active:scale-95"
          >
            {selected && (
              <Gradient3D
                radius={12}
                colors={ORANGE_GRADIENT}
                shadows={orangeSurfaceShadows(isDark)}
                style={StyleSheet.absoluteFill}
              />
            )}
            <Icon size={18} color={color} />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{ color, fontFamily: "SofiaProMed", fontSize: 11 }}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
