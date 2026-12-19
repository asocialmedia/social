import { safetyTargetName, SafetyWorkflow, safetyRequest } from "@asm/messages";
import type { SafetyTarget } from "@asm/messages";
import {
  Ban,
  Scale,
  UserRoundCheck,
  UserRoundMinus,
  Flag,
  ShieldCheck,
  X,
  ChevronRight,
} from "lucide-react-native";
import { useState, useEffect, useReducer } from "react";
import {
  Modal,
  View,
  ScrollView,
  Text,
  Pressable,
  KeyboardAvoidingView,
} from "react-native";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { DropdownIndicator } from "@/components/surface/dropdown-indicator";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { iconButton, panel3d } from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { clearExploreCache } from "@/features/explore/lib/explore-cache-native";
import { useFeedSourceStore } from "@/features/feed/state/feed-source-store";
import { feedCache } from "@/features/feed/state/feed-store";
import { chipRaised } from "@/features/search/components/spotlight-recipes";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";
import { BRAND_COLORS, useAppTheme } from "@/theme";

import { BlockDialog } from "./block-dialog";
import { SettingsChoice } from "./settings-choice";
import { SettingsButton, SettingsCard, SettingsInput } from "./settings-ui";

const managementIcons: Record<string, typeof ShieldCheck> = {
  safety_moderator: ShieldCheck,
  safety_reviewer: Scale,
  user: UserRoundMinus,
  suspend: Ban,
  reinstate: UserRoundCheck,
};
export function SafetyDialog({
  showBlocks,
  target,
  block,
  close,
  onBlocked,
}: {
  showBlocks?: boolean;
  target?: SafetyTarget;
  block?: boolean;
  close: () => void;
  onBlocked?: () => void;
}) {
  const { user } = useSessionContext();
  const [showChanges, setShowChanges] = useState(false);
  const { theme, isDark } = useAppTheme();
  const [, refresh] = useReducer((value: number) => value + 1, 0);
  const [flow] = useReducer(
    (current: SafetyWorkflow) => current,
    undefined,
    () =>
      new SafetyWorkflow(
        async (path, body, method) =>
          safetyRequest(
            getApiBaseUrl(),
            withAuthHeaders({}, await authClient.getCookie()),
            path,
            body,
            method
          ),
        refresh,
        close,
        (id, active) => {
          if (active) {
            onBlocked?.();
          }
          if (id.startsWith("did:") && user) {
            useFeedSourceStore
              .getState()
              .exclude(user.id, `blocked:${id}`, active);
          } else {
            feedCache.setAuthorBlocked(id, active);
          }
          clearExploreCache();
        }
      )
  );
  useEffect(() => {
    if (target) {
      flow.start(target, block);
    } else if (showBlocks) {
      void flow.openBlocks();
    } else {
      void flow.history();
    }
  }, [flow, target, block, showBlocks]);
  const screen = flow.screen();
  const { identity, activity } = screen;
  const managementActions = screen.controls.filter((c) => c.managementAction);
  if (screen.confirmation) {
    return (
      <BlockDialog
        model={screen.confirmation}
        busy={flow.busy}
        error={flow.error}
        cancel={screen.controls[1]?.press ?? close}
        confirm={screen.controls[0]?.press ?? close}
      />
    );
  }
  const color = { color: theme.inputText };
  const panel = panel3d(isDark);
  const actionSurface = chipRaised(isDark);
  const actionIcon = iconButton(isDark);
  const { step, summary } = screen;
  const next = screen.controls.find((c) => c.primary);
  const Icon = step ? Flag : ShieldCheck;
  const headerColor = { color: theme.dividerText };
  const navigation = [screen.navigation, screen.queues];
  return (
    <Modal
      visible
      transparent
      onRequestClose={() => {
        if (!flow.busy) {
          flow.back();
        }
      }}
    >
      <KeyboardAvoidingView
        behavior="padding"
        className="flex-1 justify-center bg-black/60 px-4 py-12"
      >
        <View
          accessibilityViewIsModal
          style={{
            maxHeight: "100%",
            width: "100%",
            maxWidth: 560,
            alignSelf: "center",
            backgroundColor: panel.background,
            borderColor: panel.border,
            borderWidth: 1,
            boxShadow: panel.shadows,
            borderRadius: 24,
            padding: 16,
            gap: 12,
          }}
        >
          <View className="flex-row items-center gap-3">
            <View
              style={{
                backgroundColor: theme.cardBg,
                boxShadow: panel.shadows,
                borderColor: panel.border,
                borderWidth: 1,
                borderRadius: 14,
                padding: 10,
              }}
            >
              <Icon size={20} color="#ee690d" />
            </View>
            <View className="flex-1">
              <Text
                accessibilityRole="header"
                accessibilityLiveRegion="polite"
                style={color}
                className="text-lg font-semibold"
              >
                {screen.title}
              </Text>
              <Text numberOfLines={1} style={headerColor} className="text-xs">
                {step
                  ? `Step ${step} of 3 · ${screen.preview}`
                  : "Trust & Safety"}
              </Text>
            </View>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              disabled={flow.busy}
              onPress={close}
              className="size-11 items-center justify-center"
            >
              <X size={19} color={theme.inputText} />
            </Pressable>
          </View>
          {step ? (
            <View className="flex-row gap-2">
              {[1, 2, 3].map((n) => (
                <View
                  key={n}
                  style={{
                    backgroundColor: n <= step ? "#ee690d" : theme.cardBorder,
                    flex: 1,
                    height: 4,
                    borderRadius: 4,
                  }}
                />
              ))}
            </View>
          ) : null}
          <ScrollView
            key={screen.title + screen.filter}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 12, padding: 3 }}
          >
            {navigation.map((items, index) =>
              items?.length ? (
                <ScrollView
                  key={index}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8, padding: 3 }}
                >
                  {items.map((c) => (
                    <Pressable
                      key={c.label}
                      accessibilityRole="button"
                      accessibilityState={{ selected: c.primary }}
                      disabled={flow.busy}
                      onPress={() => c.press()}
                      style={{
                        minHeight: 44,
                        justifyContent: "center",
                        paddingHorizontal: 13,
                        borderRadius: 14,
                        borderColor: c.primary ? "#ee690d" : theme.cardBorder,
                        borderWidth: 1,
                        backgroundColor: theme.cardBg,
                        boxShadow: panel.shadows,
                      }}
                    >
                      <Text
                        style={{
                          color: c.primary ? "#ef761b" : theme.inputText,
                          fontFamily: "SofiaProMed",
                        }}
                      >
                        {c.label}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null
            )}
            {identity ? (
              <SettingsCard>
                <View className="flex-row items-center gap-3">
                  <UserAvatar
                    size={46}
                    radius={15}
                    url={identity.avatarUrl ?? null}
                    seed={identity.username}
                  />
                  <View className="min-w-0 flex-1">
                    <Text style={color} className="font-semibold">
                      {identity.displayName}
                    </Text>
                    <Text style={headerColor}>
                      @{identity.username} · {identity.badge}
                    </Text>
                  </View>
                </View>
              </SettingsCard>
            ) : null}
            {managementActions.length ? (
              <View className="gap-2.5">
                {managementActions.map((control) => {
                  const Glyph =
                    managementIcons[control.managementAction ?? ""] ??
                    ShieldCheck;
                  return (
                    <Pressable
                      key={control.label}
                      accessibilityRole="button"
                      accessibilityLabel={control.label}
                      accessibilityHint={control.hint}
                      accessibilityState={{ disabled: flow.busy }}
                      disabled={flow.busy}
                      onPress={() => control.press()}
                      style={({ pressed }) => ({
                        opacity: flow.busy ? 0.6 : 1,
                        transform: [{ translateY: pressed ? 1 : 0 }],
                      })}
                    >
                      <Gradient3D
                        colors={actionSurface.colors}
                        shadows={actionSurface.shadows}
                        radius={16}
                        style={{
                          borderColor: actionSurface.border,
                          borderWidth: 1,
                          minHeight: 68,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 12,
                          paddingHorizontal: 14,
                          paddingVertical: 12,
                        }}
                      >
                        <View
                          style={{
                            width: 40,
                            height: 40,
                            alignItems: "center",
                            justifyContent: "center",
                            borderRadius: 12,
                            backgroundColor: actionIcon.background,
                            boxShadow: actionIcon.shadows,
                          }}
                        >
                          <Glyph
                            size={20}
                            color={
                              control.destructive
                                ? theme.errorBannerText
                                : BRAND_COLORS.accentDark
                            }
                          />
                        </View>
                        <View className="min-w-0 flex-1 gap-0.5">
                          <Text
                            style={color}
                            className="text-[15px] leading-5 font-semibold"
                          >
                            {control.label}
                          </Text>
                          <Text
                            style={color}
                            className="text-[13px] leading-[18px] opacity-75"
                          >
                            {control.hint}
                          </Text>
                        </View>
                        <ChevronRight size={17} color={theme.dividerText} />
                      </Gradient3D>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            {activity?.length ? (
              <SettingsCard>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showChanges }}
                  onPress={() => setShowChanges((value) => !value)}
                  className="min-h-11 flex-row items-center justify-between"
                >
                  <Text
                    style={color}
                    className="min-w-0 flex-1 pr-3 font-semibold"
                  >
                    Recent changes ({activity.length})
                  </Text>
                  <DropdownIndicator isDark={isDark} expanded={showChanges} />
                </Pressable>
                {showChanges
                  ? activity.map((event, index) => (
                      <View key={index} className="gap-1 py-2">
                        <Text style={color} className="font-semibold">
                          {event.label}
                        </Text>
                        <Text style={headerColor} className="text-xs">
                          {new Date(event.date).toLocaleString()}
                        </Text>
                        <Text style={color}>{event.reason}</Text>
                      </View>
                    ))
                  : null}
              </SettingsCard>
            ) : null}
            {screen.review ? (
              <SettingsCard>
                <Text style={headerColor}>Reason</Text>
                <Text className="font-semibold" style={color}>
                  {screen.review.category}
                </Text>
                <Text style={color}>{screen.review.detail}</Text>
                {screen.review.note ? (
                  <>
                    <Text style={headerColor}>Your explanation</Text>
                    <Text style={color}>{screen.review.note}</Text>
                  </>
                ) : null}
              </SettingsCard>
            ) : null}
            {summary ? (
              <SettingsCard>
                <Text style={headerColor}>
                  {safetyTargetName(summary.target)} · {summary.status}
                </Text>
                <Text style={color} className="font-semibold">
                  {summary.category}
                </Text>
                <Text style={headerColor}>{summary.target}</Text>
              </SettingsCard>
            ) : null}
            {step === 1 ? (
              <Text style={color} className="font-semibold">
                What’s wrong?
              </Text>
            ) : null}
            {screen.text.map((line, index) => (
              <Text style={index === 0 ? color : headerColor} key={index}>
                {line}
              </Text>
            ))}
            {screen.choices ? (
              <View accessibilityRole="radiogroup" className="gap-2">
                {screen.choices.map((choice) => (
                  <SettingsChoice
                    key={choice}
                    checked={screen.selected === choice}
                    label={choice}
                    disabled={flow.busy}
                    onPress={() => screen.select?.(choice)}
                  />
                ))}
              </View>
            ) : null}
            {screen.input && screen.search ? (
              <View className="gap-2">
                <SettingsInput
                  label={screen.input}
                  maxLength={80}
                  value={flow.note}
                  onChangeText={(text) => flow.setNote(text)}
                />
                <SettingsButton
                  tone="gray"
                  disabled={flow.busy}
                  label="Search"
                  onPress={() => screen.search?.()}
                />
              </View>
            ) : null}
            {screen.input && !screen.search ? (
              <SettingsInput
                label={`${screen.input} · ${flow.note.length}/${screen.maxLength ?? 1000}`}
                multiline
                maxLength={screen.maxLength ?? 1000}
                value={flow.note}
                onChangeText={(value) => {
                  flow.setNote(value);
                  refresh();
                }}
              />
            ) : null}
            {flow.error ? (
              <Text style={color} accessibilityRole="alert">
                {flow.error}
              </Text>
            ) : null}
            {flow.busy ? (
              <Text style={color} accessibilityLiveRegion="polite">
                Working…
              </Text>
            ) : null}
            {screen.controls
              .filter(
                (c) =>
                  !c.managementAction &&
                  !(step && (c.primary || c.label === "Back"))
              )
              .map((control) => {
                const { row } = control;
                const account = control.account ?? control.managed;
                if (row) {
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={control.label}
                      disabled={flow.busy}
                      key={row.id}
                      onPress={() => control.press()}
                    >
                      <SettingsCard>
                        <View className="flex-row flex-wrap items-center justify-between gap-2">
                          <Text style={color} className="font-semibold">
                            {row.category}
                          </Text>
                          <Text
                            className="text-sm capitalize"
                            style={{ color: theme.dividerText }}
                          >
                            {row.status}
                          </Text>
                        </View>
                        <View className="flex-row items-center justify-between">
                          <Text style={headerColor}>
                            {safetyTargetName(row.target)}
                          </Text>
                          <ChevronRight size={16} color={theme.dividerText} />
                        </View>
                        {row.assignedToMe ? (
                          <Text style={color}>Assigned to me</Text>
                        ) : null}
                        <Text
                          className="text-xs"
                          style={{ color: theme.dividerText }}
                        >
                          {new Date(row.createdAt).toLocaleString()} · #
                          {row.id.slice(0, 8)}
                        </Text>
                      </SettingsCard>
                    </Pressable>
                  );
                }
                if (account) {
                  return (
                    <SettingsCard key={account.id}>
                      <View className="flex-row items-center gap-3">
                        <UserAvatar
                          size={40}
                          radius={12}
                          url={account.avatarUrl ?? null}
                          seed={account.username}
                        />
                        <View className="flex-1">
                          <Text style={color} className="font-semibold">
                            {account.displayName}
                          </Text>
                          <Text style={color}>
                            {account.id.startsWith("did:")
                              ? account.id
                              : `@${account.username} · ASM`}
                          </Text>
                          <Text style={{ color: theme.dividerText }}>
                            {control.account
                              ? new Date(
                                  control.account.blockedAt
                                ).toLocaleDateString()
                              : control.label}
                          </Text>
                        </View>
                      </View>
                      <SettingsButton
                        label={control.managed ? "Manage" : "Unblock"}
                        tone="gray"
                        disabled={flow.busy}
                        onPress={() => control.press()}
                      />
                    </SettingsCard>
                  );
                }
                let tone: "primary" | "gray" | "danger" = control.primary
                  ? "primary"
                  : "gray";
                if (control.destructive) {
                  tone = "danger";
                }
                return (
                  <SettingsButton
                    key={control.label}
                    tone={tone}
                    disabled={flow.busy}
                    label={control.label}
                    onPress={() => control.press()}
                  />
                );
              })}
          </ScrollView>
          {step ? (
            <View className="flex-row flex-wrap justify-between gap-2">
              <SettingsButton
                label={step === 1 ? "Cancel" : "Back"}
                tone="gray"
                disabled={flow.busy}
                onPress={() => flow.back()}
              />
              <SettingsButton
                label={next?.label ?? (step === 1 ? "Continue" : "Review")}
                disabled={flow.busy || !next}
                loading={flow.busy}
                onPress={() => next?.press()}
              />
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
export function SafetyCenter() {
  const [page, setPage] = useState<"blocks" | "reports" | null>(null);
  return (
    <>
      <View style={{ gap: 8 }}>
        <SettingsButton
          label="Blocked accounts"
          onPress={() => setPage("blocks")}
        />
        <SettingsButton
          tone="gray"
          label="Reports and account status"
          onPress={() => setPage("reports")}
        />
      </View>
      {page ? (
        <SafetyDialog
          showBlocks={page === "blocks"}
          close={() => setPage(null)}
        />
      ) : null}
    </>
  );
}
