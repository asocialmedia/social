import { ShieldCheck } from "lucide-react-native";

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
        icon={ShieldCheck}
        title="Safety center"
        description="Manage who can reach you and review account activity."
      />
      <SafetyCenter key={user.id} />
    </SettingsCard>
  );
}
