import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { surface3d } from "@/features/messages/lib/message-recipes";
import { nativeEnrollment } from "@/features/messages/lib/native-enrollment";
import { nativeThread } from "@/features/messages/lib/native-thread";
import { useAppTheme } from "@/theme";

import { secureMessaging } from "../../../../modules/secure-messaging/src";
import { useNativeChatLifecycle } from "./chat-lifecycle-state";

type Session = Awaited<ReturnType<typeof nativeEnrollment>>;
type Directory = Awaited<ReturnType<Session["refresh"]>>;

export function PrivateDevices({
  actor,
  peer,
  room,
}: {
  actor: string;
  peer?: string;
  room: string;
}) {
  const { options, snapshot, fresh } = useNativeChatLifecycle();
  const { theme, isDark } = useAppTheme();
  const [state, setState] = useState<{
    code: string;
    directCode?: string;
    device: string;
    devices: Directory;
  }>();
  const [transcript, setTranscript] =
    useState<Awaited<ReturnType<ReturnType<typeof nativeThread>["refresh"]>>>();
  const [query, setQuery] = useState("");
  const [results, setResults] =
    useState<Awaited<ReturnType<ReturnType<typeof nativeThread>["search"]>>>();
  const [draft, setDraft] = useState("");
  const [codes, setCodes] = useState("");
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
  async function exchange(
    action: "verify" | "read" | "send" | "search" | "older"
  ) {
    if (!secureMessaging || !options || !peer || !state?.devices || busy) {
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
        state.device
      );
      const thread = nativeThread(
        secureMessaging,
        session,
        peer,
        SecureStore,
        Crypto.randomUUID
      );
      if (action === "search" || action === "older") {
        const page = await thread.search(
          query,
          action === "older" ? results?.before : undefined
        );
        setResults(page);
        setBusy(false);
        return;
      }
      setResults(undefined);
      setQuery("");
      if (action === "verify") {
        await thread.verify(codes);
        setCodes("");
      }
      const page =
        action === "send"
          ? await thread.send(draft, () => setDraft(""))
          : await thread.refresh();
      setTranscript(page);
      if (page.more) {
        setNotice("Refresh to read more before sending.");
      }
    } catch {
      setResults(undefined);
      if (action === "search" || action === "older") {
        setNotice("Couldn’t search this device. Enter 2 to 256 characters.");
        setBusy(false);
        return;
      }
      setTranscript(undefined);
      setNotice(
        "Refresh before retrying. Check both devices’ verification codes and the local relay."
      );
    }
    setBusy(false);
  }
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
        const directCode = peer
          ? nativeThread(
              secureMessaging,
              session,
              peer,
              SecureStore,
              Crypto.randomUUID
            ).code
          : undefined;
        setTranscript(undefined);
        setResults(undefined);
        setQuery("");
        setState({
          code: session.code,
          directCode,
          device: session.device,
          devices,
        });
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
      {state?.devices && state.directCode ? (
        <View style={{ gap: 12 }}>
          <Text style={label}>Private direct messages · Development</Text>
          <Text style={{ color: theme.dividerText }}>
            Exchange codes in person. Include every trusted receiving device,
            one code per line. Both sides must verify before sending. Only those
            devices will receive new messages.
          </Text>
          <Text selectable style={label}>
            {state.directCode}
          </Text>
          <TextInput
            accessibilityLabel="Direct message verification codes"
            multiline
            placeholder="Paste verified codes"
            placeholderTextColor={theme.dividerText}
            style={label}
            value={codes}
            onChangeText={setCodes}
            maxLength={31_744}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
          />
          <Pressable
            accessibilityRole="button"
            disabled={busy || !codes.trim()}
            onPress={() => exchange("verify")}
          >
            <Text style={label}>Verify and replace receiving devices</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => exchange("read")}
          >
            <Text style={label}>Refresh private messages</Text>
          </Pressable>
          {transcript ? (
            <View style={{ gap: 10 }}>
              <Text style={{ color: theme.dividerText }}>
                {results
                  ? "Matching private messages on this device"
                  : "Last 50 on this device"}
              </Text>
              <TextInput
                accessibilityLabel="Search private messages on this device"
                placeholder="Search saved text on this device"
                placeholderTextColor={theme.dividerText}
                style={label}
                value={query}
                onChangeText={(text) => {
                  setResults(undefined);
                  setQuery(text);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={512}
                editable={!busy}
              />
              <Pressable
                accessibilityRole="button"
                disabled={busy || !query.trim()}
                onPress={() => exchange("search")}
              >
                <Text style={label}>Search this device</Text>
              </Pressable>
              {results && results.lines.length === 0 ? (
                <Text style={label}>No matches on this device</Text>
              ) : null}
              {(results?.lines ?? transcript.lines).map((line) => (
                <Text key={line.sequence} style={label}>
                  {line.sender === actor ? "You" : "Them"} · {line.text}
                  {line.hasAttachment ? " (open attachment on web)" : ""}
                </Text>
              ))}
              {results?.before ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => exchange("older")}
                >
                  <Text style={label}>Older matches</Text>
                </Pressable>
              ) : null}
              <TextInput
                accessibilityLabel="Private message"
                placeholder="Private message"
                placeholderTextColor={theme.dividerText}
                style={label}
                value={draft}
                onChangeText={setDraft}
                multiline
                autoCorrect={false}
                maxLength={16_384}
                editable={!busy}
              />
              <Pressable
                accessibilityRole="button"
                disabled={busy || transcript.more || !draft.trim()}
                onPress={() => exchange("send")}
              >
                <Text style={label}>Send private message</Text>
              </Pressable>
            </View>
          ) : null}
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
