import type { ExternalPost } from "@asm/protocols/contracts";
import {
  mastodonActionOptions,
  mastodonWriteResult,
} from "@asm/protocols/discovery";
import type {
  MastodonActionState,
  MastodonWrite,
} from "@asm/protocols/discovery";
import * as Crypto from "expo-crypto";
import { useRouter } from "expo-router";
import { Heart, Repeat2, UserPlus, Send } from "lucide-react-native";
import { useState } from "react";
import { Text, View } from "react-native";

import { DialogPanel } from "@/components/surface/dialog-panel";
import {
  networkRequest,
  NetworkRequestError,
} from "@/features/network/lib/network-api";
import {
  SettingsButton,
  SettingsInput,
} from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

import { NetworkTile } from "./network-tile";

const actionIcons = { favourite: Heart, boost: Repeat2, follow: UserPlus };
export function MastodonActions({
  post,
  close,
  onFavourite,
}: {
  post: ExternalPost;
  close: () => void;
  onFavourite: (liked: boolean) => void;
}) {
  const { theme } = useAppTheme();
  const router = useRouter();
  const [state, setState] = useState<MastodonActionState>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<number | "network">();
  const signIn = failure === 401;
  const connect = failure === 409;
  const [text, setText] = useState("");
  const [requestId, setRequestId] = useState(() => Crypto.randomUUID());
  async function submit(input: MastodonWrite) {
    setBusy(true);
    setFailure(undefined);
    try {
      const next = mastodonWriteResult.parse(
        await networkRequest("/api/protocols/mastodon/write", {
          method: "POST",
          body: JSON.stringify(input),
        })
      );
      setState((previous) => ({ ...previous, ...next }));
      if (next.favourited !== undefined) {
        onFavourite(next.favourited);
      }
      if (next.replied) {
        setText("");
        setRequestId(Crypto.randomUUID());
      }
    } catch (error_) {
      setFailure(
        error_ instanceof NetworkRequestError ? error_.status : "network"
      );
    }
    setBusy(false);
  }
  return (
    <DialogPanel
      busy={busy}
      leading={<NetworkTile source="mastodon" />}
      title="Mastodon actions"
      description={`@${post.author.handle} · Replies are public.`}
      onClose={close}
    >
      <View className="gap-3">
        {signIn ? (
          <SettingsButton
            tone="mastodon"
            label="Log in to use Mastodon actions"
            onPress={() => {
              close();
              router.push("/login");
            }}
          />
        ) : null}
        {connect ? (
          <SettingsButton
            label="Connect Mastodon in settings"
            onPress={() => {
              close();
              router.push(
                "/settings?tab=account&section=settings-mastodon-connection"
              );
            }}
          />
        ) : null}
        {!signIn && !connect && !state ? (
          <SettingsButton
            tone="mastodon"
            loading={busy}
            label="Load actions from my server"
            onPress={() => {
              void submit({ action: "inspect", uri: post.id });
            }}
          />
        ) : null}
        {!signIn && !connect && state ? (
          <View className="gap-3">
            <View className="flex-row flex-wrap gap-2">
              {mastodonActionOptions(post.id, post.author.id, state).map(
                ({ label, input }) => (
                  <SettingsButton
                    key={input.action}
                    size="sm"
                    leadingIcon={actionIcons[input.action]}
                    tone={input.active ? "surface" : "mastodon"}
                    label={label}
                    disabled={busy}
                    onPress={() => {
                      void submit(input);
                    }}
                  />
                )
              )}
            </View>
            <SettingsInput
              multiline
              label="Public Mastodon reply"
              maxLength={500}
              value={text}
              editable={!busy}
              placeholder="Write a public reply…"
              onChangeText={(value) => {
                setText(value);
                setRequestId(Crypto.randomUUID());
              }}
            />
            <View className="flex-row items-center justify-between">
              <Text style={{ color: theme.dividerText }}>
                {state.replied && !text ? "Reply posted" : `${text.length}/500`}
              </Text>
              <SettingsButton
                tone="mastodon"
                leadingIcon={Send}
                label="Reply on Mastodon"
                disabled={busy || !text.trim()}
                onPress={() => {
                  void submit({
                    action: "reply",
                    uri: post.id,
                    requestId,
                    text,
                  });
                }}
              />
            </View>
          </View>
        ) : null}
        {failure !== undefined && !signIn && !connect ? (
          <Text style={{ color: theme.inputText }}>
            {failure === 403
              ? "Your account doesn’t have permission for this action."
              : "Your server couldn’t complete this action. Try again shortly."}
          </Text>
        ) : null}
      </View>
    </DialogPanel>
  );
}
