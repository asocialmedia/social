import { Directory } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { surface3d } from "@/features/messages/lib/message-recipes";
import { archiveRecipient } from "@/features/messages/lib/native-archive";
import { savedDenGroups } from "@/features/messages/lib/native-den";
import { useAppTheme } from "@/theme";

type Groups = Awaited<ReturnType<typeof savedDenGroups>>;
type Page = Awaited<ReturnType<Groups[number]["savedHistory"]>>;

export function SavedDenHistory({
  actor,
  room,
  client,
}: {
  actor: string;
  room: string;
  client: Parameters<typeof savedDenGroups>[0];
}) {
  const { theme, isDark } = useAppTheme();
  const panel = surface3d(isDark);
  const label = { color: theme.inputText };
  const [opened, setOpened] = useState<{
    groups: Groups;
    index: number;
    page: Page;
  }>();
  const [recipient, setRecipient] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function read(index: number, before?: number) {
    setBusy(true);
    setNotice("");
    setRecipient("");
    try {
      const groups =
        opened?.groups ??
        (await savedDenGroups(client, SecureStore, actor, room));
      if (groups.length) {
        const page = await groups[index].savedHistory(before).catch(() => {
          setNotice("Couldn’t open saved messages for this group.");
          return { lines: [], before: undefined };
        });
        setOpened({ groups, index, page });
      } else {
        setNotice("No private Den history on this device.");
      }
    } catch {
      setOpened(undefined);
      setNotice("Couldn’t open saved messages on this device.");
    }
    setBusy(false);
  }

  async function save() {
    if (!opened || busy) {
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const folder = await Directory.pickDirectoryAsync();
      await opened.groups[opened.index].exportHistory(recipient, folder.uri);
      setRecipient("");
      setNotice("Encrypted text archive saved.");
    } catch {
      setNotice("Couldn’t save the archive. Check the recipient and folder.");
    }
    setBusy(false);
  }

  return (
    <View
      style={{
        backgroundColor: panel.background,
        boxShadow: panel.shadows,
        borderRadius: 16,
        padding: 16,
        gap: 12,
      }}
    >
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => {
          if (opened) {
            setOpened(undefined);
            setNotice("");
            setRecipient("");
          } else {
            void read(0);
          }
        }}
      >
        <Text style={label}>
          {opened ? "Close saved messages" : "Read saved private Den messages"}
        </Text>
      </Pressable>
      {opened ? (
        <>
          <Text style={{ color: theme.dividerText }}>
            Read only · This device · Group{" "}
            {opened.groups.length - opened.index} of {opened.groups.length}
          </Text>
          {opened.index > 0 ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => read(opened.index - 1)}
            >
              <Text style={label}>Newer group</Text>
            </Pressable>
          ) : null}
          {opened.index + 1 < opened.groups.length ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => read(opened.index + 1)}
            >
              <Text style={label}>Earlier group</Text>
            </Pressable>
          ) : null}
          {opened.page.lines.length === 0 ? (
            <Text style={label}>No saved messages.</Text>
          ) : null}
          {opened.page.lines.map((line) => (
            <Text selectable key={line.sequence} style={label}>
              {line.sender === actor ? "You" : line.sender} · {line.text}
            </Text>
          ))}
          {opened.page.before ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => read(opened.index, opened.page.before)}
            >
              <Text style={label}>Read older messages</Text>
            </Pressable>
          ) : null}
          <Text style={{ color: theme.dividerText }}>
            Export all saved text from this group, excluding files and session
            keys. Verify the entire public recipient on the receiving device
            first.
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
            value={recipient}
            onChangeText={setRecipient}
          />
          <Pressable
            accessibilityRole="button"
            disabled={
              busy ||
              !opened.page.lines.length ||
              !archiveRecipient.safeParse(recipient).success
            }
            onPress={save}
          >
            <Text style={label}>Save encrypted text archive</Text>
          </Pressable>
        </>
      ) : null}
      {notice ? <Text style={label}>{notice}</Text> : null}
    </View>
  );
}
