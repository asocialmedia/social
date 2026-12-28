import { mastodonInstance } from "@asm/protocols/discovery";
import * as Crypto from "expo-crypto";
import * as WebBrowser from "expo-web-browser";
import { ArrowRight, Globe, Unlink } from "lucide-react-native";
import { useState } from "react";
import { View, Text } from "react-native";
import { z } from "zod";

import { showDialog } from "@/components/feedback/dialog-queue";
import { toast } from "@/components/feedback/toast";
import { DialogPanel } from "@/components/surface/dialog-panel";
import { MastodonIcon } from "@/features/feed/components/mastodon-icon";
import {
  SettingsButton,
  SettingsInput,
} from "@/features/settings/components/settings-ui";
import { SectionAnchor } from "@/features/settings/lib/settings-scroll";
import { useAppTheme } from "@/theme";

import { authorizeNativeMastodon } from "../lib/bluesky-native-auth";
import { networkRequest } from "../lib/network-api";
import {
  useProtocolResource,
  invalidateProtocolResources,
} from "../state/use-protocol-resource";
import {
  ConnectionCard,
  CardButton,
  WHITE_BUTTON,
  DANGER_BUTTON,
  styles,
} from "./connection-card";

const path = "/api/protocols/mastodon/oauth";
export function MastodonConnectCard({
  userId,
  emailVerified,
}: {
  userId: string;
  emailVerified: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { theme } = useAppTheme();
  const [instance, setInstance] = useState("");
  const [busy, setBusy] = useState(false);
  const account = useProtocolResource(
    `mastodon-connection:${userId}`,
    async (signal) =>
      z
        .object({ connected: z.boolean(), handle: z.string() })
        .parse(await networkRequest(path, { signal })),
    true
  );
  const linked = account.data?.connected;
  const host = mastodonInstance.safeParse(instance.trim().toLowerCase()).data;
  async function update() {
    setBusy(true);
    try {
      if (linked) {
        await networkRequest(path, {
          method: "POST",
          body: JSON.stringify({ action: "unlink" }),
        });
      } else if (
        !host ||
        !(await authorizeNativeMastodon(host, {
          digest: (verifier) =>
            Crypto.digestStringAsync(
              Crypto.CryptoDigestAlgorithm.SHA256,
              verifier
            ),
          randomId: Crypto.randomUUID,
          request: networkRequest,
          openBrowser: WebBrowser.openAuthSessionAsync,
        }))
      ) {
        setBusy(false);
        return;
      }
      setOpen(false);
      invalidateProtocolResources("mastodon-connection:");
      await account.refetch();
    } catch {
      toast({
        title: "Couldn’t update Mastodon. Check your server and try again.",
        variant: "destructive",
      });
    }
    setBusy(false);
  }
  let status = linked ? "Active" : "Unlinked";
  if (!account.data) {
    status = account.error ? "Unavailable" : "Checking…";
  }
  return (
    <>
      <SectionAnchor id="settings-mastodon-connection" tab="account">
        <ConnectionCard
          provider="Mastodon"
          icon={<MastodonIcon reversed size={22} />}
          description="Use your home server to interact with people across the Fediverse."
          isConnected={Boolean(linked)}
          connectionStatus={status}
          emailVerified={emailVerified}
        >
          <View style={styles.footer}>
            {linked ? (
              <View>
                <Text style={styles.linkedAccountLabel}>
                  LINKED MASTODON HANDLE
                </Text>
                <Text selectable style={styles.linkedAccountValue}>
                  @{account.data?.handle}
                </Text>
              </View>
            ) : (
              <Text style={styles.pitch}>
                Favourite and boost posts, follow authors and reply publicly
                from your Mastodon account. Your ASM follows stay separate.
              </Text>
            )}
            {account.error ? (
              <CardButton
                recipe={WHITE_BUTTON}
                label="Retry connection check"
                onPress={() => {
                  void account.refetch();
                }}
              />
            ) : null}
            {!account.error && linked ? (
              <CardButton
                icon={<Unlink color={DANGER_BUTTON.text} size={14} />}
                label="Disconnect"
                loading={busy}
                recipe={DANGER_BUTTON}
                onPress={() =>
                  showDialog(
                    "Disconnect Mastodon?",
                    "Your ASM follows and discussions stay.",
                    [
                      { style: "cancel", text: "Cancel" },
                      {
                        style: "destructive",
                        text: "Disconnect",
                        onPress: () => {
                          void update();
                        },
                      },
                    ]
                  )
                }
              />
            ) : null}
            {!account.error && !linked ? (
              <CardButton
                recipe={{ ...WHITE_BUTTON, text: "#563acc" }}
                height={40}
                textSize={14}
                disabled={!account.data || !emailVerified}
                label="Connect Mastodon"
                icon={<MastodonIcon />}
                onPress={() => setOpen(true)}
              />
            ) : null}
          </View>
        </ConnectionCard>
      </SectionAnchor>
      {open && !linked ? (
        <DialogPanel
          busy={busy}
          onClose={() => setOpen(false)}
          title="Connect Mastodon"
          description="Enter the server where you signed up. You’ll review permissions and sign in there."
        >
          <View style={styles.dialogBody}>
            <SettingsInput
              leadingIcon={Globe}
              keyboardType="url"
              label="Home server"
              editable={!busy}
              value={instance}
              placeholder="mastodon.social"
              maxLength={253}
              onChangeText={setInstance}
            />
            <Text style={[styles.dialogCopy, { color: theme.dividerText }]}>
              For @alex@mastodon.social, enter mastodon.social.
            </Text>
            <View style={styles.dialogActions}>
              <SettingsButton
                label="Cancel"
                disabled={busy}
                tone="gray"
                size="sm"
                radius={12}
                onPress={() => setOpen(false)}
              />
              <SettingsButton
                tone="mastodon"
                trailingIcon={ArrowRight}
                radius={12}
                label="Continue to Mastodon"
                disabled={!host || !emailVerified}
                loading={busy}
                onPress={() => {
                  void update();
                }}
              />
            </View>
          </View>
        </DialogPanel>
      ) : null}
    </>
  );
}
