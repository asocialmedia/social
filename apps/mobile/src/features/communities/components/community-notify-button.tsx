import { Bell, BellOff } from "lucide-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { navigationPill } from "@/components/surface/navigation-pill";
import { iconButton, pressedPill } from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

import type { CommunityMembership } from "../state/use-community-membership";

export function CommunityNotifyButton({
  isLoggedIn,
  membershipState,
  onRequireLogin,
}: {
  isLoggedIn: boolean;
  membershipState: CommunityMembership;
  onRequireLogin: () => void;
}) {
  const { isDark } = useAppTheme();
  const { pending, setSubscribed, subscribed } = membershipState;
  const resting = iconButton(isDark);
  const pressedTone = pressedPill(isDark);
  const active = subscribed ? navigationPill(isDark) : null;

  return (
    <Pressable
      accessibilityLabel={
        subscribed
          ? "Turn off notifications for this community"
          : "Get notified about new posts in this community"
      }
      accessibilityRole="button"
      accessibilityState={{ busy: pending, checked: subscribed }}
      disabled={pending}
      hitSlop={6}
      onPress={() => {
        if (!isLoggedIn) {
          onRequireLogin();
          return;
        }
        void setSubscribed(!subscribed);
      }}
    >
      {({ pressed }) =>
        active ? (
          <Gradient3D
            colors={active.tint}
            shadows={active.shadows}
            style={[
              styles.chip,
              { backgroundColor: resting.background },
              pressed && styles.pressed,
            ]}
          >
            <Bell color={active.color} fill={active.color} size={16} />
          </Gradient3D>
        ) : (
          <View
            style={[
              styles.chip,
              {
                backgroundColor: resting.background,
                boxShadow: resting.shadows,
              },
              pressed && styles.pressed,
            ]}
          >
            {pressed ? (
              <Gradient3D
                colors={pressedTone.gradient}
                shadows={pressedTone.shadows}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            <BellOff
              color={pressed ? pressedTone.color : resting.color}
              size={16}
            />
          </View>
        )
      }
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    alignItems: "center",
    borderRadius: 9999,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  pressed: {
    transform: [{ translateY: 1 }],
  },
});
