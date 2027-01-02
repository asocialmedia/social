import { BottomSheet, Host, RNHostView } from "@expo/ui";
import { X } from "lucide-react-native";
import type { ReactNode } from "react";
import { ScrollView, Text, View, useWindowDimensions } from "react-native";

import { useAppTheme } from "@/theme";

import { MessagesIconButton } from "./messages-primitives";
import { SheetBackHandler } from "./sheet-back-handler";

export function MessageSheet({
  children,
  title,
  open,
  onClose,
  busy = false,
  footer,
  overlay,
  onOverlayBack,
}: {
  children: ReactNode;
  title: string;
  open: boolean;
  onClose: () => void;
  busy?: boolean;
  footer?: ReactNode;
  overlay?: ReactNode;
  onOverlayBack?: () => void;
}) {
  const { isDark, theme } = useAppTheme();
  const { height, width } = useWindowDimensions();
  return (
    <Host colorScheme={isDark ? "dark" : "light"}>
      <BottomSheet
        isPresented={open}
        onDismiss={onClose}
        containerColor={theme.cardBg}
        contentPadding={0}
        shouldDismissOnBackPress={!busy}
        shouldDismissOnClickOutside={!busy}
        snapPoints={["full"]}
      >
        <SheetBackHandler
          enabled={open && !!onOverlayBack}
          onBack={onOverlayBack ?? onClose}
        />
        <RNHostView style={{ height: Math.max(height - 120, 240), width }}>
          <View style={{ flex: 1 }}>
            <View
              style={{
                alignItems: "center",
                borderBottomColor: theme.dividerLine,
                borderBottomWidth: 1,
                flexDirection: "row",
                height: 56,
                justifyContent: "space-between",
                paddingHorizontal: 20,
              }}
            >
              <Text
                style={{
                  color: theme.inputText,
                  fontFamily: "SofiaProBold",
                  fontSize: 18,
                }}
              >
                {title}
              </Text>
              <MessagesIconButton
                icon={X}
                label={`Close ${title}`}
                onPress={onClose}
                disabled={busy}
                size={32}
              />
            </View>
            <ScrollView
              showsVerticalScrollIndicator={false}
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: 16, padding: 20 }}
            >
              {children}
            </ScrollView>
            {footer ? (
              <View
                className="border-t px-5 py-4"
                style={{ borderColor: theme.dividerLine }}
              >
                {footer}
              </View>
            ) : null}
            {overlay}
          </View>
        </RNHostView>
      </BottomSheet>
    </Host>
  );
}
