import { externalAuthorSchema } from "@asm/protocols/discovery";
// Native port of web's `settings/bluesky-connect-card.tsx`: the blue Bluesky
// card (icon tile, title, "Linked" chip, status pill, unverified-email notice,
// then either the linked handle with its actions or the connect pitch), the
// connect dialog that asks for a handle, and the followed-accounts card web
// renders right under it. Native keeps its own OAuth hand-off
// (`authorizeNativeBluesky`) because the app cannot follow web's redirect.
import { FontAwesome6 } from "@expo/vector-icons";
import * as Crypto from "expo-crypto";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { Check, ExternalLink, Unlink } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { showDialog } from "@/components/feedback/dialog-queue";
import { toast } from "@/components/feedback/toast";
import { DialogPanel } from "@/components/surface/dialog-panel";
import { useSessionContext } from "@/features/auth/state/session";
import {
  SettingsButton,
  SettingsInput,
} from "@/features/settings/components/settings-ui";
import { SectionAnchor } from "@/features/settings/lib/settings-scroll";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

import { blueskyConnectionSchema } from "../lib/bluesky-connection";
import { authorizeNativeBluesky } from "../lib/bluesky-native-auth";
import { networkRequest } from "../lib/network-api";
import {
  invalidateProtocolResources,
  useProtocolResource,
} from "../state/use-protocol-resource";
import {
  ConnectionCard,
  CardButton,
  WHITE_BUTTON,
  BLUE_BUTTON,
  DANGER_BUTTON,
  SECONDARY_BUTTON,
  BLUESKY_BLUE,
  styles,
} from "./connection-card";
import { ExternalFollowingCard } from "./external-following-card";

export function BlueskyConnectCard({
  emailVerified,
  onChanged,
}: {
  emailVerified: boolean;
  onChanged: () => void;
}) {
  const { user, refresh } = useSessionContext();
  const { theme } = useAppTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ bluesky?: string }>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [handle, setHandle] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const connection = useProtocolResource(
    `bluesky-connection:${user?.id ?? "guest"}`,
    async (signal) =>
      blueskyConnectionSchema.parse(
        await networkRequest("/api/protocols/bluesky/likes", { signal })
      ),
    Boolean(user)
  );
  const linkedAuthor = useProtocolResource(
    `bluesky-linked-author:${user?.id}:${connection.data?.did}`,
    async (signal) =>
      externalAuthorSchema.parse(
        await networkRequest(
          `/api/protocols/bluesky/profile?${new URLSearchParams({ actor: connection.data?.did ?? "" })}`,
          { signal }
        )
      ),
    Boolean(connection.data?.did)
  );

  // Web reads `?bluesky=` once, toasts the outcome and strips the param.
  const blueskyResult = params.bluesky;
  useEffect(() => {
    if (!blueskyResult) {
      return;
    }
    const connectedResult = blueskyResult === "connected";
    toast({
      description: connectedResult
        ? "Your account is authorized securely."
        : "Authorization was cancelled or expired. Please try again.",
      title: connectedResult
        ? "Bluesky connected"
        : "Bluesky connection failed",
      variant: connectedResult ? undefined : "destructive",
    });
    router.setParams({ bluesky: "", code: "", state: "" });
  }, [blueskyResult, router]);

  const isConnected = connection.data?.connected === true;
  const cleanHandle = (linkedAuthor.data?.handle ?? "").replace(/^@/, "");
  let connectionStatus =
    connection.loading && !connection.data ? "Checking…" : "Unlinked";
  if (isConnected) {
    connectionStatus =
      connection.data?.canLike && connection.data?.canReply
        ? "Active"
        : "Reconnect needed";
  }

  const openDialog = () => {
    setHandle(cleanHandle);
    setDialogOpen(true);
  };

  const connect = async () => {
    if (connecting) {
      return;
    }
    if (!handle.trim()) {
      toast({
        description: "Please enter your Bluesky handle.",
        title: "Missing Handle",
        variant: "destructive",
      });
      return;
    }
    setConnecting(true);
    try {
      const savedHandle = await authorizeNativeBluesky(handle.trim(), {
        digest: (verifier) =>
          Crypto.digestStringAsync(
            Crypto.CryptoDigestAlgorithm.SHA256,
            verifier
          ),
        openBrowser: WebBrowser.openAuthSessionAsync,
        randomId: Crypto.randomUUID,
        request: networkRequest,
      });
      if (savedHandle !== null) {
        setDialogOpen(false);
        invalidateProtocolResources("bluesky-");
        await refresh();
        onChanged();
        await connection.refetch();
        router.setParams({ bluesky: "connected", code: "", state: "" });
      }
    } catch (error) {
      toast({
        description:
          error instanceof Error
            ? error.message
            : "Could not link your Bluesky account.",
        title: "Connection Failed",
        variant: "destructive",
      });
    }
    setConnecting(false);
  };

  const disconnect = async () => {
    setDisconnecting(true);
    try {
      await networkRequest("/api/protocols/bluesky/unlink", { method: "POST" });
      invalidateProtocolResources("bluesky-");
      await refresh();
      onChanged();
      await connection.refetch();
      toast({
        description: "Your Bluesky account is no longer linked.",
        title: "Bluesky disconnected",
      });
    } catch (error) {
      toast({
        description:
          error instanceof Error
            ? error.message
            : "Couldn't disconnect Bluesky",
        title: "Disconnect Failed",
        variant: "destructive",
      });
    }
    setDisconnecting(false);
  };

  const confirmDisconnect = () =>
    showDialog("Disconnect Bluesky?", "Your ASM follows and discussion stay.", [
      { style: "cancel", text: "Cancel" },
      {
        onPress: () => {
          void disconnect();
        },
        style: "destructive",
        text: "Disconnect",
      },
    ]);

  return (
    <>
      <SectionAnchor id="settings-bluesky-connection" tab="account">
        <ConnectionCard
          provider="Bluesky"
          icon={<FontAwesome6 color="#ffffff" name="bluesky" size={22} />}
          isConnected={isConnected}
          connectionStatus={connectionStatus}
          emailVerified={emailVerified}
          description="Use your Bluesky account to join conversations from ASM."
        >
          {connection.error && !connection.data ? (
            <View style={styles.notice}>
              <Text style={styles.noticeText}>{connection.error}</Text>
              <Pressable
                accessibilityRole="button"
                hitSlop={6}
                onPress={() => {
                  void connection.refetch();
                }}
              >
                <Text style={styles.retryText}>Retry</Text>
              </Pressable>
            </View>
          ) : null}

          {isConnected ? (
            <View style={styles.footer}>
              <View>
                <Text style={styles.linkedAccountLabel}>
                  LINKED BLUESKY HANDLE
                </Text>
                <Text selectable style={styles.linkedAccountValue}>
                  @{cleanHandle || connection.data?.did}
                </Text>
              </View>
              <View style={styles.actions}>
                <CardButton
                  disabled={!emailVerified || !user}
                  height={36}
                  label="Reconnect securely"
                  onPress={openDialog}
                  radius={6}
                  recipe={SECONDARY_BUTTON}
                  textSize={14}
                />
                {cleanHandle ? (
                  <CardButton
                    icon={<ExternalLink color={BLUESKY_BLUE} size={14} />}
                    label="View Profile"
                    onPress={() => {
                      void openExternalUrl(
                        `https://bsky.app/profile/${cleanHandle}`
                      );
                    }}
                    recipe={WHITE_BUTTON}
                  />
                ) : null}
                <CardButton
                  icon={<Unlink color={DANGER_BUTTON.text} size={14} />}
                  label="Disconnect"
                  loading={disconnecting}
                  onPress={confirmDisconnect}
                  recipe={DANGER_BUTTON}
                />
              </View>
            </View>
          ) : (
            <View style={styles.footer}>
              <Text style={styles.pitch}>
                Choose which posts to share on Bluesky. Replies and reposts are
                public and use your Bluesky handle.
              </Text>
              <CardButton
                disabled={!emailVerified || !user}
                height={40}
                icon={
                  <FontAwesome6 color={BLUESKY_BLUE} name="bluesky" size={16} />
                }
                label="Connect Bluesky"
                onPress={openDialog}
                paddingHorizontal={24}
                recipe={WHITE_BUTTON}
                textSize={14}
              />
            </View>
          )}

          <View style={styles.followsRow}>
            <ExternalFollowingCard embedded />
          </View>
        </ConnectionCard>
      </SectionAnchor>

      {dialogOpen ? (
        <DialogPanel
          busy={connecting}
          description="Enter your Bluesky handle. You'll continue to your account provider to review permissions and authorize asocialmedia."
          onClose={() => setDialogOpen(false)}
          title="Connect your Bluesky Account"
        >
          <View style={styles.dialogBody}>
            <SettingsInput
              label="Bluesky Handle"
              leadingText="@"
              maxLength={253}
              onChangeText={setHandle}
              placeholder="alice.bsky.social"
              value={handle}
            />
            <Text style={[styles.dialogHint, { color: theme.dividerText }]}>
              Your handle on Bluesky or your custom domain handle.
            </Text>
            <Text style={[styles.dialogCopy, { color: theme.dividerText }]}>
              Your password stays with your provider. You can revoke access from
              your Bluesky account settings at any time.
            </Text>
            <View style={styles.dialogActions}>
              <SettingsButton
                disabled={connecting}
                label="Cancel"
                onPress={() => setDialogOpen(false)}
                radius={12}
                size="sm"
                tone="gray"
              />
              <CardButton
                disabled={!handle.trim()}
                height={36}
                icon={<Check color="#ffffff" size={16} />}
                label="Continue to Bluesky"
                loading={connecting}
                onPress={() => {
                  void connect();
                }}
                paddingHorizontal={20}
                recipe={BLUE_BUTTON}
                textSize={14}
              />
            </View>
          </View>
        </DialogPanel>
      ) : null}
    </>
  );
}
