import {
  AndroidConfig,
  withAndroidManifest,
  withStringsXml,
} from "expo/config-plugins";
import type { ConfigPlugin } from "expo/config-plugins";

// Chrome checks the app's reciprocal declaration before exposing its installation.
const withAppChoice: ConfigPlugin = (config) => {
  const sites = ["https://asocialmedia.cc", "https://www.asocialmedia.cc"];
  const statements = sites.map((site) => ({
    relation: ["delegate_permission/common.handle_all_urls"],
    target: { namespace: "web", site },
  }));
  withAndroidManifest(config, (mod) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(
      mod.modResults
    );
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(
      app,
      "asset_statements",
      "@string/asset_statements",
      "resource"
    );
    return mod;
  });
  return withStringsXml(config, (mod) => {
    mod.modResults = AndroidConfig.Strings.setStringItem(
      [
        {
          $: { name: "asset_statements", translatable: "false" },
          _: JSON.stringify(statements).replaceAll('"', '\\"'),
        },
      ],
      mod.modResults
    );
    return mod;
  });
};
export default withAppChoice;
