import { existsSync } from "node:fs";
import path from "node:path";

import { assertDirectoryPin } from "@asm/config/directory-pin.cjs";

import appJson from "./app.json";

const pilotBuild = process.env.ASM_ANDROID_SECURE_DELIVERY === "pilot";
assertDirectoryPin(process.env.EXPO_PUBLIC_ASM_DIRECTORY_KEY, pilotBuild);
if (pilotBuild) {
  const base = process.env.EXPO_PUBLIC_API_URL;
  if (
    !base ||
    !URL.canParse(base) ||
    new URL(base).origin !== base ||
    !base.startsWith("https://")
  ) {
    throw new Error("Set EXPO_PUBLIC_API_URL to the exact HTTPS pilot origin.");
  }
}

type AppConfig = Record<string, unknown> & {
  android?: Record<string, unknown>;
};

const { version } = appJson.expo;
const [major = 0, minor = 0, patch = 0] = version
  .split(".")
  .map((part) => Math.trunc(Number(part)) || 0);

// Android needs a monotonically increasing integer versionCode for upgrades,
// but `expo prebuild` otherwise stamps a constant 1. Derive it from the
// semantic version so successive APK releases are distinguishable; allow a CI
// override for out-of-band builds.
const derivedVersionCode = major * 10_000 + minor * 100 + patch;

// CI run numbers advance even when parallel branches share a display version.
// A retry of the same workflow keeps its original code.
export function androidVersionCode(run?: string, override?: string) {
  const value =
    override ??
    (run === undefined ? derivedVersionCode : 1_000_000 + Number(run));
  const code = Number(value);
  if (
    (run !== undefined && !/^[1-9]\d*$/.test(run)) ||
    !Number.isSafeInteger(code) ||
    code < 1 ||
    code > 2_100_000_000
  ) {
    throw new Error("Invalid Android version code");
  }
  return code;
}

// Relative to the Expo project root (apps/mobile); the Google Services plugin
// resolves it against that root.
const GOOGLE_SERVICES_FILE = "./google-services.json";

// `expo prebuild` hard-fails when android.googleServicesFile is declared but
// the file is absent (@expo/config-plugins throws rather than skipping). The
// file is gitignored and project-specific, so declaring it unconditionally
// would break every Firebase-less checkout - including a dev client built
// before Firebase exists. Only reference it when it is actually present; with
// no file the Google Services plugin is never applied and native push stays
// off, which the app already handles.
//
// process.cwd() is the Expo project root for every entry point here: the
// package scripts run from apps/mobile, and build-android-apk.ts sets that cwd
// before invoking prebuild (the file is provisioned there first).
const hasGoogleServices = existsSync(
  path.resolve(process.cwd(), GOOGLE_SERVICES_FILE)
);

const appConfig = ({ config }: { config: AppConfig }): AppConfig => ({
  ...config,
  ...((process.env.ASM_ANDROID_SECURE_DELIVERY === "1" ||
    process.env.ASM_ANDROID_SECURE_DELIVERY === "pilot") &&
  Array.isArray(config.plugins)
    ? {
        plugins: config.plugins.map((plugin: unknown) => {
          if (!Array.isArray(plugin) || plugin[0] !== "expo-build-properties") {
            return plugin;
          }
          const [name, options] = plugin;
          return [
            name,
            {
              ...options,
              android: {
                ...options.android,
                minSdkVersion: Math.max(
                  options.android.minSdkVersion ?? 24,
                  26
                ),
              },
            },
          ];
        }),
      }
    : {}),
  android: {
    ...config.android,
    versionCode: androidVersionCode(
      process.env.ASM_ANDROID_RELEASE_RUN,
      process.env.ANDROID_VERSION_CODE
    ),
    ...(hasGoogleServices ? { googleServicesFile: GOOGLE_SERVICES_FILE } : {}),
  },
});

export default appConfig;
