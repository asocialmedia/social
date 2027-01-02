import { Ticket, Users, X } from "lucide-react-native";
import type { ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { MotionModal } from "@/components/surface/motion-modal";
import { panel3d } from "@/components/surface/recipes";
import { SettingsSectionHeader } from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

export function DenPopup({
  mode,
  busy,
  onClose,
  children,
  footer,
}: {
  mode: "join" | "create";
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  const { isDark, theme } = useAppTheme();
  const panel = panel3d(isDark);
  const insets = useSafeAreaInsets();
  const creating = mode === "create";
  const dismiss = () => {
    if (!busy) {
      onClose();
    }
  };
  return (
    <MotionModal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={dismiss}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.52)" }}
      >
        <Pressable
          accessible={false}
          disabled={busy}
          onPress={dismiss}
          style={StyleSheet.absoluteFill}
        />
        <View
          pointerEvents="box-none"
          className="flex-1 items-center justify-center px-4"
          style={{
            paddingTop: Math.max(20, insets.top + 8),
            paddingBottom: Math.max(20, insets.bottom + 8),
          }}
        >
          <View
            accessibilityViewIsModal
            onAccessibilityEscape={dismiss}
            className="w-full max-w-[440px] shrink rounded-3xl border"
            style={{
              backgroundColor: panel.background,
              borderColor: panel.border,
              boxShadow: panel.shadows,
              maxHeight: "94%",
            }}
          >
            <View
              className="flex-row items-center gap-3 border-b p-4"
              style={{ borderColor: theme.dividerLine }}
            >
              <View className="min-w-0 flex-1">
                <SettingsSectionHeader
                  icon={creating ? Users : Ticket}
                  title={creating ? "New den" : "Join a den"}
                  description={
                    creating
                      ? "Name your den and pick members."
                      : "Paste an invite link or enter a code."
                  }
                />
              </View>
              <IconButton3D
                icon={X}
                accessibilityLabel="Close dialog"
                onPress={dismiss}
                disabled={busy}
              />
            </View>
            <ScrollView
              style={{ flexGrow: 0, flexShrink: 1 }}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ padding: 16, gap: 14 }}
            >
              {children}
            </ScrollView>
            <View
              className="border-t p-4"
              style={{ borderColor: theme.dividerLine }}
            >
              {footer}
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </MotionModal>
  );
}
