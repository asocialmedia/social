import { useRouter } from "expo-router";
import { FileText, Info, Scale, Shield } from "lucide-react-native";

import {
  SettingsCard,
  SettingsCardHeading,
  SettingsActionRow,
} from "./settings-ui";

const DOCUMENTS = [
  {
    accent: "orange",
    description: "Learn about the network and its features",
    document: "about",
    icon: Info,
    title: "About asocialmedia",
  },
  {
    accent: "sky",
    description: "The rules for using asocialmedia",
    document: "terms",
    icon: FileText,
    title: "Terms & Conditions",
  },
  {
    accent: "emerald",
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
      {DOCUMENTS.map(({ accent, document, title, description, icon: Icon }) => (
        <SettingsActionRow
          accent={accent}
          key={document}
          title={title}
          description={description}
          icon={Icon}
          onPress={() =>
            router.push({
              params: { document },
              pathname: "/legal/[document]",
            })
          }
        />
      ))}
    </SettingsCard>
  );
}
