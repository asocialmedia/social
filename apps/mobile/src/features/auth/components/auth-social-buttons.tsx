import { Pressable, Text, View } from "react-native";

import { Spinner3D } from "@/components/feedback/spinner-3d";
import { GoogleIcon } from "@/components/icons/google-icon";
import { RedditIcon } from "@/components/icons/reddit-icon";
import { SOCIAL_PRESSED_SHADOWS, SOCIAL_SHADOWS, useAppTheme } from "@/theme";

const providers = [
  { id: "google", label: "Continue with Google", Icon: GoogleIcon },
  { id: "reddit", label: "Continue with Reddit", Icon: RedditIcon },
] as const;

type Provider = (typeof providers)[number]["id"];

export function AuthSocialButtons({
  active,
  disabled,
  onSelect,
}: {
  active: Provider | "passkey" | null;
  disabled: boolean;
  onSelect: (provider: Provider) => Promise<void>;
}) {
  const { theme } = useAppTheme();
  const locked = disabled || active !== null;
  return (
    <View className="w-full gap-2">
      {providers.map(({ id, label, Icon }) => (
        <Pressable
          key={id}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ busy: active === id, disabled: locked }}
          disabled={locked}
          onPress={() => {
            void onSelect(id);
          }}
        >
          {({ pressed }) => (
            <View
              className="h-10 w-full flex-row items-center justify-center gap-2 rounded-xl"
              style={{
                backgroundColor: pressed
                  ? theme.socialBtnPressedBg
                  : theme.socialBtnBg,
                boxShadow: pressed ? SOCIAL_PRESSED_SHADOWS : SOCIAL_SHADOWS,
                opacity: pressed ? 0.88 : 1,
                transform: [{ translateY: pressed ? 1 : 0 }],
              }}
            >
              {active === id ? (
                <Spinner3D
                  variant="inline"
                  color={theme.socialBtnText}
                  size={16}
                />
              ) : (
                <Icon size={16} />
              )}
              <Text
                className="font-sofiaProSoftMed text-sm"
                style={{ color: theme.socialBtnText }}
              >
                {label}
              </Text>
            </View>
          )}
        </Pressable>
      ))}
    </View>
  );
}
