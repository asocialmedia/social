import { Platform } from "react-native";
import { Easing, useReducedMotion, withTiming } from "react-native-reanimated";

import { useStartupPresented } from "@/lib/lifecycle/startup-context";

// The native stack owns opacity. Only the body settles into place.
function enter() {
  "worklet";
  return {
    initialValues: { transform: [{ translateY: 14 }] },
    animations: {
      transform: [
        {
          translateY: withTiming(0, {
            duration: 190,
            easing: Easing.out(Easing.cubic),
          }),
        },
      ],
    },
  };
}

export function usePostEntrance() {
  const presented = useStartupPresented();
  const reduced = useReducedMotion();
  return presented && !reduced && Platform.OS === "android" ? enter : undefined;
}
