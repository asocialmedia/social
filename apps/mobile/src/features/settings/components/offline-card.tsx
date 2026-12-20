import { Directory, Paths, File } from "expo-file-system";
import { Image } from "expo-image";
import { getCurrentVideoCacheSize, clearVideoCacheAsync } from "expo-video";
import { HardDrive } from "lucide-react-native";
import { useState } from "react";
import { Text, View } from "react-native";

import { toast } from "@/components/feedback/toast";
import { useSessionContext } from "@/features/auth/state/session";
import { clearViewedTimelines } from "@/features/feed/lib/offline-timeline";
import { clearPages, pageBytes } from "@/lib/offline/pages";
import { useOfflinePreferences } from "@/lib/offline/preferences";
import { forgetPending, usePending } from "@/lib/offline/queue";
import { updatePreference } from "@/lib/offline/settings";
import { useAppTheme } from "@/theme";

import {
  SettingsButton,
  SettingsCard,
  SettingsCardHeading,
  SettingsSwitch,
} from "./settings-ui";

function snapshots() {
  return new Directory(Paths.cache)
    .list()
    .filter(
      (entry): entry is File =>
        entry instanceof File &&
        /^asm-(?:scheduled-feed-head-v1|feed-cache-v1|viewed-home-v1-[\w-]+|messages-ciphertext-v1-[\w-]+)\.json$/.test(
          entry.name
        )
    );
}
function usage() {
  return (
    (pageBytes() +
      getCurrentVideoCacheSize() +
      snapshots().reduce((sum, file) => sum + file.size, 0)) /
    1_048_576
  ).toFixed(1);
}
export function OfflineCard() {
  const { theme } = useAppTheme();
  const { extended, videos } = useOfflinePreferences();
  const { user } = useSessionContext();
  const count = usePending((state) =>
    state.owner === user?.id ? state.count : 0
  );
  const [mb, setMb] = useState(usage);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  async function clear() {
    setBusy(true);
    try {
      clearPages();
      clearViewedTimelines();
      for (const file of snapshots()) {
        file.delete();
      }
      await Promise.all([Image.clearDiskCache(), clearVideoCacheAsync()]);
      toast({ title: "Offline downloads cleared" });
    } catch {
      toast({
        title: "Some downloads are still in use",
        description: "Close open videos and try again.",
      });
    }
    setMb(usage());
    setBusy(false);
  }
  return (
    <SettingsCard>
      <SettingsCardHeading
        icon={HardDrive}
        title="Offline storage"
        description={`${mb} MB in feeds, pages, encrypted chats and videos. Image cache excluded. Clearing keeps drafts and queued changes.`}
      />
      <View className="flex-row items-center justify-between gap-3">
        <Text
          className="flex-1 text-sm"
          style={{ color: theme.inputText, fontFamily: "SofiaProMed" }}
        >
          {extended
            ? "8 feed pages · 144 Bluesky posts"
            : "2 feed pages · 48 Bluesky posts"}
        </Text>
        <SettingsSwitch
          accessibilityLabel="Keep more feed history"
          value={extended}
          onValueChange={(value) => updatePreference({ extended: value })}
        />
      </View>
      <View className="flex-row items-center justify-between gap-3">
        <Text
          className="flex-1 text-sm"
          style={{ color: theme.inputText, fontFamily: "SofiaProMed" }}
        >
          Cache watched Gusts
        </Text>
        <SettingsSwitch
          accessibilityLabel="Cache watched Gusts"
          value={videos}
          onValueChange={(value) => updatePreference({ videos: value })}
        />
      </View>
      <SettingsButton
        label="Clear downloads"
        tone="gray"
        size="sm"
        loading={busy}
        onPress={clear}
      />
      {user && count > 0 ? (
        <SettingsButton
          tone="danger"
          size="sm"
          label={
            confirm ? "Confirm discard" : `Discard queued changes (${count})`
          }
          onPress={() => {
            if (confirm) {
              forgetPending(user.id);
              setConfirm(false);
            } else {
              setConfirm(true);
            }
          }}
        />
      ) : null}
    </SettingsCard>
  );
}
