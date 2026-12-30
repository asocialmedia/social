import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let network = { offline: false, restores: 0 };
function Container({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={className}>{children}</div>;
}
mock.module("expo-network", () => ({}));
mock.module("lucide-react-native", () => ({
  Wifi: () => null,
  WifiOff: () => null,
}));
mock.module("react-native", () => ({
  AppState: {},
  Text: Container,
  View: Container,
}));
mock.module("react-native-reanimated", () => ({
  default: { View: Container },
  useReducedMotion: () => true,
}));
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44 }),
}));
mock.module("@/components/surface/recipes", () => ({
  RAIL_BUTTON: { shadows: "" },
}));
mock.module("@/lib/network/connectivity", () => ({
  updateConnectivity: () => null,
  useConnectivity: (select: (value: typeof network) => boolean) =>
    select(network),
}));

const { ConnectivityIndicator } = await import("./connectivity-indicator");
test("mounting uses the offline line without replaying an earlier reconnect", () => {
  expect(renderToStaticMarkup(<ConnectivityIndicator />)).toBe("");
  network = { offline: true, restores: 0 };
  const disconnected = renderToStaticMarkup(<ConnectivityIndicator />);
  expect(disconnected).toStartWith('<div class="absolute ');
  network = { offline: false, restores: 1 };
  const restored = renderToStaticMarkup(<ConnectivityIndicator />);
  expect(restored).toBe("");
});
