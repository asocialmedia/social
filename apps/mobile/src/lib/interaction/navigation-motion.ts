import type { NativeStackNavigationOptions } from "expo-router";

type Animation = NonNullable<NativeStackNavigationOptions["animation"]>;

// The Android config plugin supplies paired depth animations for this native
// stack preset. iOS uses its native lift and keeps interactive edge Back.
export function pageTransition(
  presented: boolean,
  platform: string,
  reducedMotion: boolean
): Pick<NativeStackNavigationOptions, "animation" | "animationDuration"> {
  if (!presented || reducedMotion) {
    return { animation: "none" };
  }
  return platform === "android"
    ? { animation: "ios_from_right" }
    : { animation: "fade_from_bottom", animationDuration: 240 };
}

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

// A direct gallery link can enter the posts stack before its detail screen.
export const postMediaRoute = "[postId]/media/[index]";

export function mediaTransition(presented: boolean, reducedMotion: boolean) {
  return {
    animation: presented && !reducedMotion ? "fade" : "none",
    animationDuration: 180,
    animationMatchesGesture: true,
    contentStyle: { backgroundColor: "#000000" },
  } satisfies NativeStackNavigationOptions;
}
