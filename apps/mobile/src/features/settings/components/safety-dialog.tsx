import { SafetyWorkflow, safetyRequest } from "@asm/messages";
import type { SafetyTarget } from "@asm/messages";
import { useState, useEffect, useReducer } from "react";
import {
  Modal,
  View,
  ScrollView,
  Text,
  Pressable,
  KeyboardAvoidingView,
} from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";
import { useAppTheme } from "@/theme";

import { BlockDialog } from "./block-dialog";
import { SettingsButton, SettingsCard, SettingsInput } from "./settings-ui";

export function SafetyDialog({
  target,
  block,
  close,
}: {
  target?: SafetyTarget;
  block?: boolean;
  close: () => void;
}) {
  const { theme } = useAppTheme();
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
        close
      )
  );
  useEffect(() => {
    if (target) {
      flow.start(target, block);
    } else {
      void flow.history();
    }
  }, [flow, target, block]);
  const screen = flow.screen();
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
  return (
    <Modal
      visible
      transparent
      onRequestClose={() => {
        if (!flow.busy) {
          close();
        }
      }}
    >
      <KeyboardAvoidingView
        behavior="padding"
        className="flex-1 justify-center bg-black/60 px-4 py-12"
      >
        <SettingsCard style={{ maxHeight: "95%" }}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 12 }}
          >
            <Text
              accessibilityRole="header"
              style={color}
              className="text-xl font-semibold"
            >
              {screen.title}
            </Text>
            {screen.text.map((line, index) => (
              <Text style={color} key={index}>
                {line}
              </Text>
            ))}
            {screen.choices?.map((choice) => (
              <Pressable
                key={choice}
                accessibilityRole="radio"
                accessibilityState={{ checked: screen.selected === choice }}
                className="min-h-12 flex-row items-center gap-3"
                onPress={() => screen.select?.(choice)}
              >
                <Text style={color}>
                  {screen.selected === choice ? "◉" : "○"}
                </Text>
                <Text className="flex-1" style={color}>
                  {choice}
                </Text>
              </Pressable>
            ))}
            {screen.input ? (
              <SettingsInput
                label={`${screen.input} · ${flow.note.length}/1000`}
                multiline
                maxLength={1000}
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
            {screen.controls.map((control) => {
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
            <SettingsButton
              label="Close"
              tone="gray"
              disabled={flow.busy}
              onPress={close}
            />
          </ScrollView>
        </SettingsCard>
      </KeyboardAvoidingView>
    </Modal>
  );
}
export function SafetyCenter() {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <SettingsButton label="Safety center" onPress={() => setOpen(true)} />
      {open ? <SafetyDialog close={() => setOpen(false)} /> : null}
    </View>
  );
}
