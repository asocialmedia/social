import { useRouter } from "expo-router";
import { FileText, Info, Scale, Shield } from "lucide-react-native";

import {
  SettingsCard,
  SettingsCardHeading,
  SettingsActionRow,
} from "./settings-ui";

const DOCUMENTS = [
  {
    description: "Learn about the network and its features",
    document: "about",
    icon: Info,
    title: "About asocialmedia",
  },
  {
    description: "The rules for using asocialmedia",
    document: "terms",
    icon: FileText,
    title: "Terms & Conditions",
  },
  {
    description: "How your data is collected and protected",
    document: "privacy",
    icon: Shield,
    title: "Privacy Policy",
  },
] as const;

export function LegalSettingsLinks() {
  const router = useRouter();

  return (
    <SettingsCard>
      <SettingsCardHeading
        icon={Scale}
        title="About and legal"
        description="About asocialmedia, the Terms and the Privacy Policy."
      />
      {DOCUMENTS.map(({ document, title, description, icon: Icon }) => (
        <SettingsActionRow
          key={document}
          title={title}
          description={description}
          icon={Icon}
          onPress={() =>
            router.push({ params: { document }, pathname: "/legal/[document]" })
          }
        />
      ))}
    </SettingsCard>
  );
}
