import type { NativeStackNavigationOptions } from "expo-router";

type Animation = NonNullable<NativeStackNavigationOptions["animation"]>;

// The stack crossfades both surfaces on Android, keeping the header hit
// targets stationary on the way in and during an interrupted return.
export function postEnterAnimation(
  presented: boolean,
  platform = "android",
  reducedMotion = false
): Animation {
  if (!presented || reducedMotion) {
    return "none";
  }
  return platform === "android" ? "fade" : "default";
}
