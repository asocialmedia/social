import * as Network from "expo-network";
import { Wifi, WifiOff } from "lucide-react-native";
import { useEffect, useState } from "react";
import { AppState, Text, View } from "react-native";
import Animated, {
  FadeInUp,
  FadeOutUp,
  useReducedMotion,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { watchFeedConnectivity } from "@/features/feed/lib/feed-connectivity";
import {
  updateConnectivity,
  useConnectivity,
} from "@/lib/network/connectivity";
import { useAppTheme } from "@/theme";

export function ConnectivityIndicator() {
  const { offline, restores } = useConnectivity();
  const [dismissed, setDismissed] = useState(0);
  const reduced = useReducedMotion();
  const { theme } = useAppTheme();
  const { top } = useSafeAreaInsets();
  useEffect(() => {
    const watcher = watchFeedConnectivity(updateConnectivity);
    let revision = 0;
    const check = () => {
      revision += 1;
      const request = revision;
      void Network.getNetworkStateAsync()
        .then((state) => request === revision && watcher.event(state))
        .catch(() => {
          // The next network event can still update the indicator.
        });
    };
    const listener = Network.addNetworkStateListener((state) => {
      revision += 1;
      watcher.event(state);
    });
    const focus = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        check();
      }
    });
    check();
    return () => {
      revision += 1;
      listener.remove();
      focus.remove();
    };
  }, []);
  useEffect(() => {
    if (offline || !restores) {
      return;
    }
    const timer = setTimeout(() => setDismissed(restores), 2400);
    return () => clearTimeout(timer);
  }, [offline, restores]);
  if (!offline && dismissed === restores) {
    return null;
  }
  const Icon = offline ? WifiOff : Wifi;
  return (
    <View
      pointerEvents="none"
      style={{ backgroundColor: theme.containerBg, zIndex: 500, height: 32 }}
    >
      <Animated.View
        key={offline ? "offline" : "online"}
        pointerEvents="none"
        entering={reduced ? undefined : FadeInUp.duration(220)}
        exiting={reduced ? undefined : FadeOutUp.duration(180)}
        className="absolute flex-row items-center justify-center gap-2"
        style={{
          top,
          left: 0,
          right: 0,
          height: 32,
          zIndex: 500,

          backgroundColor: offline ? "#343640" : "#12734a",
        }}
      >
        <Icon size={15} color="white" />
        <Text
          accessibilityLiveRegion="polite"
          style={{ fontFamily: "SofiaProMed", fontSize: 14, color: "white" }}
        >
          {offline ? "Offline" : "Back online"}
        </Text>
      </Animated.View>
    </View>
  );
}
