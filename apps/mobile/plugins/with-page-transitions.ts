import { cp } from "node:fs/promises";
import path from "node:path";

import { withDangerousMod } from "expo/config-plugins";
import type { ConfigPlugin } from "expo/config-plugins";

// App resources take precedence over the four react-native-screens animations
// selected by ios_from_right. That preset keeps the foreground on top on every
// Android version, including pre-33 devices where default has a different order.
const withPageTransitions: ConfigPlugin = (config) =>
  withDangerousMod(config, [
    "android",
    async (mod) => {
      const { projectRoot, platformProjectRoot } = mod.modRequest;
      await cp(
        path.join(projectRoot, "plugins/page-transitions"),
        path.join(platformProjectRoot, "app/src/main/res"),
        { recursive: true }
      );
      return mod;
    },
  ]);

export default withPageTransitions;
