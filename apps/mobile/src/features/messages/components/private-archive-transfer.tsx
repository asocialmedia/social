import * as DocumentPicker from "expo-document-picker";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import {
  nativeArchive,
  archiveRecipient,
} from "@/features/messages/lib/native-archive";
import { useAppTheme } from "@/theme";

export function PrivateArchiveTransfer({
  client,
  actor,
  device,
  room,
  disabled,
  previousGroup,
  onExport,
}: {
  client: Parameters<typeof nativeArchive>[0];
  actor: string;
  device: string;
  room: string;
  disabled: boolean;
  previousGroup?: string;
  onExport?: (recipient: string) => Promise<void>;
}) {
  const { theme } = useAppTheme();
  const reader = nativeArchive(client, actor, device, room);
  const [shown, setShown] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [target, setTarget] = useState("");
  const [page, setPage] = useState<Awaited<ReturnType<typeof reader.view>>>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = disabled || pending;
  const label = { color: theme.inputText };
  async function read(action: "recipient" | "open" | "older") {
    if (busy) {
      return;
    }
    setPending(true);
    setFailed(false);
    try {
      if (action === "recipient") {
        setRecipient(await reader.recipient());
      } else if (action === "older" && page) {
        setPage(await reader.view(page.uri, page.lines.at(-1)?.sequence));
      } else {
        const result = await DocumentPicker.getDocumentAsync({
          multiple: false,
          copyToCacheDirectory: false,
        });
        if (!result.canceled) {
          setPage(await reader.view(result.assets[0].uri));
        }
      }
    } catch {
      setFailed(true);
      setPage(undefined);
    }
    setPending(false);
  }
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        disabled={busy}
        accessibilityRole="button"
        onPress={() => {
          setShown(!shown);
          setPage(undefined);
          setTarget("");
          setRecipient("");
          setFailed(false);
        }}
      >
        <Text style={label}>
          {shown ? "Close history transfer" : "Transfer encrypted text history"}
        </Text>
      </Pressable>
      {shown ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: theme.dividerText }}>
            Receive a read-only archive. Share your public recipient directly
            with the sending device. Keep this device to read it.
          </Text>
          <Pressable
            disabled={busy}
            accessibilityRole="button"
            onPress={() => read("recipient")}
          >
            <Text style={label}>Show public recipient</Text>
          </Pressable>
          {recipient ? (
            <Text selectable style={label}>
              {recipient}
            </Text>
          ) : null}
          <Pressable
            disabled={busy}
            accessibilityRole="button"
            onPress={() => read("open")}
          >
            <Text style={label}>Open encrypted archive</Text>
          </Pressable>
          {failed ? (
            <Text style={label}>
              Check that the file is intact and encrypted for this device.
            </Text>
          ) : null}
          {page ? (
            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.dividerText }}>
                Unverified archive, newest first. Anyone with your public
                recipient can create a file. Opening it leaves live messages
                unchanged.
              </Text>
              {page.lines.map((line) => (
                <Text key={line.sequence} style={label}>
                  {line.sender} · {line.text}
                </Text>
              ))}
              {page.more ? (
                <Pressable
                  disabled={busy}
                  accessibilityRole="button"
                  onPress={() => read("older")}
                >
                  <Text style={label}>Older archive messages</Text>
                </Pressable>
              ) : null}
              <Pressable
                disabled={busy}
                accessibilityRole="button"
                onPress={() => setPage(undefined)}
              >
                <Text style={label}>Close archive</Text>
              </Pressable>
            </View>
          ) : null}
          {onExport ? (
            <View style={{ gap: 8 }}>
              <Text style={{ color: theme.dividerText }}>
                {previousGroup
                  ? `Export saved text from earlier group ${previousGroup} only.`
                  : "Export saved text from this conversation’s current group or DM."}{" "}
                Excludes attachments and session keys. Verify the entire public
                recipient on the receiving device first.
              </Text>
              <TextInput
                multiline
                accessibilityLabel="Verified public age recipient"
                placeholder="age1…"
                placeholderTextColor={theme.dividerText}
                style={label}
                autoCorrect={false}
                autoCapitalize="none"
                editable={!busy}
                value={target}
                onChangeText={setTarget}
              />
              <Pressable
                accessibilityRole="button"
                disabled={busy || !archiveRecipient.safeParse(target).success}
                onPress={() => onExport(target)}
              >
                <Text style={label}>Save encrypted text archive</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
