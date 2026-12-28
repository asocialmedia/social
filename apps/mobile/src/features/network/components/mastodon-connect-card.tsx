import { mastodonInstance } from "@asm/protocols/discovery";
import * as Crypto from "expo-crypto";
import * as WebBrowser from "expo-web-browser";
import { Globe } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";
import { z } from "zod";

import { toast } from "@/components/feedback/toast";
import {
  SettingsCard,
  SettingsCardHeading,
  SettingsButton,
  SettingsInput,
} from "@/features/settings/components/settings-ui";
import { SectionAnchor } from "@/features/settings/lib/settings-scroll";

import { authorizeNativeMastodon } from "../lib/bluesky-native-auth";
import { networkRequest } from "../lib/network-api";
import {
  useProtocolResource,
  invalidateProtocolResources,
} from "../state/use-protocol-resource";

const path = "/api/protocols/mastodon/oauth";
export function MastodonConnectCard({
  userId,
  emailVerified,
}: {
  userId: string;
  emailVerified: boolean;
}) {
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
  let description = emailVerified
    ? "Use your home server to favourite, boost, follow and reply on Mastodon."
    : "Verify your ASM email before linking.";
  if (linked) {
    description = `Connected as @${account.data?.handle}`;
  }
  return (
    <SectionAnchor id="settings-mastodon-connection" tab="account">
      <SettingsCard>
        <View className="gap-3">
          <SettingsCardHeading
            icon={Globe}
            title="Mastodon"
            description={description}
          />
          {account.error ? (
            <SettingsButton
              label="Retry connection check"
              onPress={() => {
                void account.refetch();
              }}
            />
          ) : null}
          {account.data && !linked ? (
            <SettingsInput
              keyboardType="url"
              label="Server domain"
              value={instance}
              placeholder="mastodon.social"
              maxLength={253}
              onChangeText={setInstance}
            />
          ) : null}
          {account.data ? (
            <SettingsButton
              label={linked ? "Disconnect Mastodon" : "Connect Mastodon"}
              disabled={!linked && (!emailVerified || !host)}
              loading={busy}
              onPress={() => {
                void update();
              }}
            />
          ) : null}
        </View>
      </SettingsCard>
    </SectionAnchor>
  );
}
