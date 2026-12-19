import { Shield } from "lucide-react-native";

import { useSessionContext } from "@/features/auth/state/session";

import { SafetyCenter } from "./safety-dialog";
import { SettingsCard, SettingsCardHeading } from "./settings-ui";

export function BlockedAccounts() {
  const { user } = useSessionContext();
  if (!user) {
    return null;
  }
  return (
    <SettingsCard>
      <SettingsCardHeading
        icon={Shield}
        title="Safety center"
        description="Manage blocked ASM and Bluesky accounts, check reports and review your account status."
      />
      <SafetyCenter key={user.id} />
    </SettingsCard>
  );
}
