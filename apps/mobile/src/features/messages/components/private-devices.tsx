import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { surface3d } from "@/features/messages/lib/message-recipes";
import { nativeEnrollment } from "@/features/messages/lib/native-enrollment";
import { useAppTheme } from "@/theme";

import { secureMessaging } from "../../../../modules/secure-messaging/src";
import { useNativeChatLifecycle } from "./chat-lifecycle-state";

type Session = Awaited<ReturnType<typeof nativeEnrollment>>;
type Directory = Awaited<ReturnType<Session["refresh"]>>;

export function PrivateDevices({
  actor,
  room,
}: {
  actor: string;
  room: string;
}) {
  const { options, snapshot, fresh } = useNativeChatLifecycle();
  const { theme, isDark } = useAppTheme();
  const [state, setState] = useState<{
    code: string;
    device: string;
    devices: Directory;
  }>();
  const [value, setValue] = useState("");
  const [confirm, setConfirm] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  if (
    !secureMessaging ||
    !options ||
    !fresh ||
    !snapshot ||
    snapshot.activeSession
  ) {
    return null;
  }
  const panel = surface3d(isDark);
  async function run(action: "refresh" | "approve" | "revoke") {
    if (!secureMessaging || !options || busy) {
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const session = await nativeEnrollment(
        secureMessaging,
        actor,
        room,
        options,
        state?.device
      );
      if (action === "approve") {
        await session.approve(value.trim());
        setValue("");
        setNotice("Approved for five minutes. Refresh the other device.");
      } else {
        const devices =
          action === "revoke"
            ? await session.revoke(confirm)
            : await session.refresh();
        setState({ code: session.code, device: session.device, devices });
        setConfirm("");
      }
    } catch {
      setState(undefined);
      setConfirm("");
      setNotice(
        "Couldn’t verify these devices. Check the account and local relay, then try again."
      );
    }
    setBusy(false);
  }
  const label = { color: theme.inputText, fontFamily: "SofiaProMed" };
  return (
    <View
      style={{
        backgroundColor: panel.background,
        boxShadow: panel.shadows,
        padding: 16,
        borderRadius: 16,
        gap: 12,
      }}
    >
      <Text style={label}>Private messaging devices · Development</Text>
      <Text style={{ color: theme.dividerText }}>
        This separate device identity leaves existing chats and login unchanged.
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => run("refresh")}
      >
        <Text style={label}>
          {state ? "Refresh linked devices" : "Set up this Android device"}
        </Text>
      </Pressable>
      {state && !state.devices ? (
        <View>
          <Text style={label}>
            Use a linked device to approve this code in person. Revoked devices
            cannot rejoin.
          </Text>
          <Text selectable style={label}>
            {state.code}
          </Text>
        </View>
      ) : null}
      {state?.devices ? (
        <View style={{ gap: 12 }}>
          {state.devices.map((entry) => (
            <View key={entry.device} style={{ gap: 4 }}>
              <Text selectable style={label}>
                {entry.device === state.device
                  ? "This device"
                  : "Linked device"}{" "}
                · {entry.device}
              </Text>
              <Text selectable style={{ color: theme.dividerText }}>
                {entry.fingerprint}
              </Text>
              {entry.device === state.device ? null : (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => {
                    if (confirm === entry.device) {
                      void run("revoke");
                    } else {
                      setConfirm(entry.device);
                    }
                  }}
                >
                  <Text style={label}>
                    {confirm === entry.device ? "Confirm revocation" : "Revoke"}
                  </Text>
                </Pressable>
              )}
            </View>
          ))}
          <Text style={label}>Approve only a code from your own device.</Text>
          <TextInput
            accessibilityLabel="Device linking code"
            placeholder="Paste linking code"
            placeholderTextColor={theme.dividerText}
            style={label}
            value={value}
            onChangeText={setValue}
            maxLength={1024}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
          />
          <Pressable
            accessibilityRole="button"
            disabled={busy || !value.trim()}
            onPress={() => run("approve")}
          >
            <Text style={label}>Approve device</Text>
          </Pressable>
        </View>
      ) : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={label}>
          {notice}
        </Text>
      ) : null}
    </View>
  );
}
