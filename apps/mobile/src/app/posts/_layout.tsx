import { Stack } from "expo-router";
import { Platform } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import {
  mediaTransition,
  postMediaRoute,
  postEnterAnimation,
} from "@/lib/interaction/navigation-motion";
import { useStartupPresented } from "@/lib/lifecycle/startup-context";

export default function PostsLayout() {
  const presented = useStartupPresented();
  const reducedMotion = useReducedMotion();
  const animation = postEnterAnimation(presented, Platform.OS, reducedMotion);
  return (
    <Stack
      screenOptions={{
        animation,
        headerShown: false,
      }}
    >
      <Stack.Screen
        name="[postId]/index"
        options={{
          animation,
        }}
      />
      <Stack.Screen
        name={postMediaRoute}
        options={mediaTransition(presented, reducedMotion)}
      />
    </Stack>
  );
}
