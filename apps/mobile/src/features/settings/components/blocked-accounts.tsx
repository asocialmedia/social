import { blockPresentation } from "@asm/messages";
import { Shield } from "lucide-react-native";
import { useState } from "react";
import { Text, View } from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
import { useInstall } from "@/features/auth/state/install";
import { useSessionContext } from "@/features/auth/state/session";
import {
  readBlockedAccounts,
  unblockMessageUser,
} from "@/features/messages/lib/client";
import type { BlockedAccount } from "@/features/messages/lib/client";
import { BlockDialog } from "@/features/settings/components/block-dialog";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { SafetyCenter } from "./safety-dialog";
import {
  SettingsButton,
  SettingsCard,
  SettingsCardHeading,
} from "./settings-ui";

async function options() {
  return { apiBase: getApiBaseUrl(), cookie: await authClient.getCookie() };
}

export function BlockedAccounts() {
  const { user } = useSessionContext();
  return user ? <AccountList key={user.id} /> : null;
}
function AccountList() {
  const { theme } = useAppTheme();
  const { runWithInstallToken } = useInstall();
  const [selected, setSelected] = useState<BlockedAccount | null>(null);
  const [accounts, setAccounts] = useState<BlockedAccount[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const refresh = async () => {
    setBusy(true);
    setError(false);
    try {
      setAccounts(await readBlockedAccounts(await options()));
    } catch {
      setError(true);
    }
    setBusy(false);
  };
  const unblock = async (id: string) => {
    setBusy(true);
    setError(false);
    try {
      const confirmed = await runWithInstallToken(
        async () => {
          await unblockMessageUser(id, await options());
          return true;
        },
        () => false
      );
      if (confirmed) {
        setSelected(null);
        setAccounts((rows) => rows?.filter((row) => row.id !== id) ?? null);
        await refresh();
      }
    } catch {
      setError(true);
    }
    setBusy(false);
  };
  return (
    <SettingsCard>
      <SafetyCenter />
      {selected ? (
        <BlockDialog
          model={blockPresentation(selected, "unblock")}
          busy={busy}
          error={error ? "Couldn’t unblock this account. Try again." : null}
          cancel={() => setSelected(null)}
          confirm={() => {
            void unblock(selected.id);
          }}
        />
      ) : null}
      <SettingsCardHeading
        icon={Shield}
        title="Blocked accounts"
        description="Review accounts you’ve blocked and allow messages again."
      />
      {accounts?.map((account) => (
        <View className="flex-row items-center gap-3 py-2" key={account.id}>
          <Text
            className="flex-1"
            numberOfLines={1}
            style={{ color: theme.inputText }}
          >
            @{account.username}
          </Text>
          <SettingsButton
            size="sm"
            tone="gray"
            label="Unblock"
            disabled={busy}
            onPress={() => {
              setError(false);
              setSelected(account);
            }}
          />
        </View>
      ))}
      {accounts?.length === 0 ? (
        <Text style={{ color: theme.dividerText }}>No blocked accounts.</Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={{ color: theme.dividerText }}>
          Couldn’t verify blocked accounts. Refresh to try again.
        </Text>
      ) : null}
      <SettingsButton
        label={accounts ? "Refresh list" : "View blocked accounts"}
        size="sm"
        tone="gray"
        loading={busy}
        onPress={() => {
          void refresh();
        }}
      />
    </SettingsCard>
  );
}
