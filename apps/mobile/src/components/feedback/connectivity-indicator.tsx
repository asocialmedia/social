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

import { RAIL_BUTTON } from "@/components/surface/recipes";
import {
  updateConnectivity,
  useConnectivity,
} from "@/lib/network/connectivity";
import { foregroundConnectivity } from "@/lib/network/foreground-connectivity";

export function ConnectivityIndicator() {
  const offline = useConnectivity((state) => state.offline);
  const [notice, setNotice] = useState<"online" | "offline" | null>(null);
  const reduced = useReducedMotion();
  const { top } = useSafeAreaInsets();
  useEffect(() => {
    const watcher = foregroundConnectivity({
      initiallyOffline: useConnectivity.getState().offline,
      read: Network.getNetworkStateAsync,
      onChange(online, announce) {
        updateConnectivity(online);
        const message = online ? "online" : "offline";
        setNotice(announce ? message : null);
      },
    });
    const listener = Network.addNetworkStateListener(watcher.event);
    const focus = AppState.addEventListener("change", (state) => {
      watcher.setActive(state === "active");
      if (state !== "active") {
        setNotice(null);
      }
    });
    watcher.setActive(AppState.currentState === "active");
    return () => {
      watcher.setActive(false);
      listener.remove();
      focus.remove();
    };
  }, []);
  useEffect(() => {
    if (!notice) {
      return;
    }
    const timer = setTimeout(
      () => setNotice(null),
      notice === "offline" ? 4000 : 2400
    );
    return () => clearTimeout(timer);
  }, [notice]);
  if (!offline && !notice) {
    return null;
  }
  // The navigator must keep the same bounds through a disconnect and recovery.
  // Leave a thin status line while offline without obscuring the header controls.
  if (offline && !notice) {
    return (
      <View
        accessibilityLabel="Offline"
        accessible
        pointerEvents="none"
        className="absolute inset-x-0 h-0.5 bg-orange-500"
        style={{ top, zIndex: 500 }}
      />
    );
  }
  const Icon = offline ? WifiOff : Wifi;
  return (
    <View
      pointerEvents="none"
      className="absolute inset-x-0 items-center"
      style={{ top: top + 8, zIndex: 500 }}
    >
      <Animated.View
        key={offline ? "offline" : "online"}
        pointerEvents="none"
        entering={reduced ? undefined : FadeInUp.duration(220)}
        exiting={reduced ? undefined : FadeOutUp.duration(180)}
        className="h-8 flex-row items-center justify-center gap-2 rounded-full px-4"
        style={{
          boxShadow: RAIL_BUTTON.shadows,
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
