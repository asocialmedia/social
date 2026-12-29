import { Plus } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";

import { DialogPanel } from "@/components/surface/dialog-panel";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { authClient } from "@/features/auth/lib/auth-client";
import { ChatTabs } from "@/features/messages/components/chat-settings";
import {
  SettingsButton,
  SettingsInput,
} from "@/features/settings/components/settings-ui";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { createCommunityChatChannel } from "../lib/community-chat-api";

export function CommunityChannelCreate({
  slug,
  onOpenChannel,
}: {
  slug: string;
  onOpenChannel: (href: `/a/${string}`) => void;
}) {
  const { theme } = useAppTheme();
  const [open, setOpen] = useState(false);
  const [channelType, setChannelType] = useState<"TEXT" | "ANNOUNCEMENT">(
    "TEXT"
  );
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  useEffect(
    () => () => {
      pending.current = false;
    },
    []
  );
  const submit = async () => {
    if (pending.current || !name.trim()) {
      return;
    }
    pending.current = true;
    setSaving(true);
    setError(null);
    try {
      const { channel } = await createCommunityChatChannel(
        slug,
        { channelType, name },
        { apiBase: getApiBaseUrl(), cookie: await authClient.getCookie() }
      );
      if (pending.current) {
        setOpen(false);
        onOpenChannel(`/a/${slug}/chat/${channel.id}`);
      }
    } catch (error_) {
      setError(
        error_ instanceof Error ? error_.message : "Couldn’t create channel."
      );
    }
    pending.current = false;
    setSaving(false);
  };
  return (
    <>
      <IconButton3D
        icon={Plus}
        accessibilityLabel="Create channel"
        size={32}
        iconSize={16}
        onPress={() => {
          setError(null);
          setOpen(true);
        }}
      />
      {open ? (
        <DialogPanel
          title="Create channel"
          description="Choose a channel name and who can post."
          busy={saving}
          onClose={() => setOpen(false)}
        >
          <View className="gap-3">
            <SettingsInput
              label="Channel name"
              editable={!saving}
              maxLength={64}
              value={name}
              onChangeText={setName}
            />
            <ChatTabs
              compact
              value={channelType}
              onChange={setChannelType}
              options={[
                { key: "TEXT", label: "Text", disabled: saving },
                {
                  key: "ANNOUNCEMENT",
                  label: "Announcement",
                  disabled: saving,
                },
              ]}
            />
            {error ? (
              <Text
                accessibilityRole="alert"
                style={{ color: theme.errorBannerText }}
              >
                {error}
              </Text>
            ) : null}
            <SettingsButton
              block
              label="Create channel"
              loading={saving}
              disabled={saving || !name.trim()}
              onPress={submit}
            />
          </View>
        </DialogPanel>
      ) : null}
    </>
  );
}
