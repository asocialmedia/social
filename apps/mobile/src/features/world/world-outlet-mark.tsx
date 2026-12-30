import type { Outlet } from "@asm/ui/lib/world-stories";
import { Image } from "expo-image";
import { Text, View } from "react-native";

import { getApiBaseUrl } from "@/lib/network/api-env";

import { logoFiles } from "./world-card";

export function WorldOutletMark({
  outlet,
  size,
}: {
  outlet: Outlet;
  size: number;
}) {
  return (
    <View
      style={{
        alignItems: "center",
        backgroundColor: "rgba(255,255,255,0.95)",
        borderRadius: size / 4,
        height: size,
        justifyContent: "center",
        overflow: "hidden",
        padding: size / 12,
        width: size,
      }}
    >
      {outlet === "toi" ? (
        <Text
          style={{
            color: "#dc2626",
            fontFamily: "SofiaProBold",
            fontSize: size / 3,
          }}
        >
          TOI
        </Text>
      ) : (
        <Image
          contentFit="contain"
          source={{
            uri: `${getApiBaseUrl()}/world/${logoFiles[outlet] ?? `${outlet}.png`}`,
          }}
          style={{ borderRadius: 2, height: "100%", width: "100%" }}
        />
      )}
    </View>
  );
}
