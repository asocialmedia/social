import type { blockPresentation } from "@asm/messages";
import {
  Ban,
  Check,
  BellOff,
  MessageCircleOff,
  UserRoundMinus,
  UsersRound,
} from "lucide-react-native";
import { Modal, View, ScrollView, Text } from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { panel3d, themeText } from "@/components/surface/recipes";
import {
  BTN_3D_DANGER_SHADOWS,
  BTN_3D_DANGER_SHADOWS_DARK,
  useAppTheme,
} from "@/theme";

import { SettingsButton, SettingsCard } from "./settings-ui";

export function BlockDialog({
  model,
  busy,
  error,
  cancel,
  confirm,
}: {
  model: ReturnType<typeof blockPresentation>;
  busy: boolean;
  error?: string | null;
  cancel: () => void;
  confirm: () => void;
}) {
  const { isDark } = useAppTheme();
  const panel = panel3d(isDark);
  const colors = themeText(isDark);
  const { account, title, subtitle, description, mode, effects, action } =
    model;
  const complete = mode === "blocked";
  const Badge = mode === "block" ? Ban : Check;
  const icons = [MessageCircleOff, UserRoundMinus, UsersRound];
  return (
    <Modal
      visible
      transparent
      onRequestClose={() => {
        if (!busy) {
          cancel();
        }
      }}
    >
      <View className="flex-1 items-center justify-center bg-black/70 px-4 py-10">
        <View
          accessibilityViewIsModal
          style={{
            backgroundColor: panel.background,
            borderColor: panel.border,
            borderWidth: 1,
            boxShadow: panel.shadows,
            borderRadius: 24,
            width: "100%",
            maxWidth: 396,
            maxHeight: "100%",
          }}
        >
          <ScrollView contentContainerStyle={{ padding: 20, gap: 18 }}>
            <View className="items-center gap-1">
              <View
                style={{
                  padding: 4,
                  borderRadius: 22,
                  backgroundColor: panel.background,
                  boxShadow: panel.shadows,
                  borderWidth: 1,
                  borderColor: panel.border,
                  marginBottom: 12,
                }}
              >
                <UserAvatar
                  size={64}
                  radius={18}
                  url={account.avatarUrl ?? null}
                  seed={account.username ?? "account"}
                />
                <View style={{ position: "absolute", right: -6, bottom: -6 }}>
                  <Gradient3D
                    colors={
                      isDark ? ["#612726", "#411a1a"] : ["#ffe3e3", "#ffcaca"]
                    }
                    shadows={
                      isDark
                        ? BTN_3D_DANGER_SHADOWS_DARK
                        : BTN_3D_DANGER_SHADOWS
                    }
                    style={{ padding: 6 }}
                  >
                    <Badge size={16} color={colors.destructive} />
                  </Gradient3D>
                </View>
              </View>
              <Text
                accessibilityRole="header"
                className="text-center text-xl font-semibold"
                style={{ color: colors.foreground }}
              >
                {title}
              </Text>
              {subtitle && !complete ? (
                <Text style={{ color: colors.muted }}>{subtitle}</Text>
              ) : null}
            </View>
            {complete ? null : (
              <SettingsCard>
                {effects.map((effect, index) => {
                  const Icon = icons[index];
                  return (
                    <View
                      key={effect}
                      className="flex-row gap-3"
                      style={{
                        paddingTop: index ? 12 : 0,
                        borderTopColor: panel.border,
                        borderTopWidth: index ? 1 : 0,
                      }}
                    >
                      <Icon size={17} color={colors.muted} />
                      <Text
                        className="flex-1 text-sm leading-5"
                        style={{ color: colors.foreground }}
                      >
                        {effect}
                      </Text>
                    </View>
                  );
                })}
              </SettingsCard>
            )}
            <View className="flex-row items-center justify-center gap-2">
              {complete ? null : <BellOff size={14} color={colors.muted} />}
              <Text
                className="shrink text-center text-xs"
                style={{ color: colors.muted }}
              >
                {description}
              </Text>
            </View>
            {error ? (
              <Text
                accessibilityRole="alert"
                style={{ color: colors.destructive }}
              >
                {error}
              </Text>
            ) : null}
            <View className="flex-row flex-wrap gap-3">
              <View style={{ flexGrow: 1, flexBasis: 120 }}>
                <SettingsButton
                  block
                  tone="gray"
                  label={complete ? "Done" : "Cancel"}
                  disabled={busy}
                  onPress={cancel}
                />
              </View>
              {complete ? null : (
                <View style={{ flexGrow: 1, flexBasis: 120 }}>
                  <SettingsButton
                    block
                    tone={mode === "block" ? "danger" : "primary"}
                    label={action}
                    loading={busy}
                    onPress={confirm}
                  />
                </View>
              )}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
