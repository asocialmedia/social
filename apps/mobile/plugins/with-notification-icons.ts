import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

import { withDangerousMod } from "expo/config-plugins";
import type { ConfigPlugin } from "expo/config-plugins";

// Expo loads config plugins in Node, outside Metro's extension resolution.
const { toastGlyph }: typeof import("@asm/ui/lib/toast-symbols") =
  createRequire(path.resolve("package.json"))("@asm/ui/lib/toast-symbols.ts");

const icons = {
  alert: toastGlyph("TriangleAlert", false).path,
  bell: toastGlyph("BellRing", false).path,
  follow: toastGlyph("UserPlus", false).path,
  mention: toastGlyph("AtSign", false).path,
  message: toastGlyph("MessageCirclePlus", false).path,
  upvote: toastGlyph("Upvote", false).path,
};

export async function installNotificationIcons(root: string) {
  const res = path.join(root, "app/src/main/res");
  const drawable = path.join(res, "drawable");
  const raw = path.join(res, "raw");
  await Promise.all([
    mkdir(drawable, { recursive: true }),
    mkdir(raw, { recursive: true }),
  ]);
  await Promise.all(
    Object.entries(icons).map(([name, shape]) =>
      writeFile(
        path.join(drawable, `asm_notice_${name}.xml`),
        `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24"><path android:fillColor="#FFFFFFFF" android:fillType="evenOdd" android:pathData="${shape}"/></vector>`
      )
    )
  );
  // Firebase resolves these by resource name at runtime.
  await writeFile(
    path.join(raw, "asm_notice_keep.xml"),
    '<resources xmlns:tools="http://schemas.android.com/tools" tools:keep="@drawable/asm_notice_*"/>'
  );
}

const withNotificationIcons: ConfigPlugin = (config) =>
  withDangerousMod(config, [
    "android",
    async (mod) => {
      await installNotificationIcons(mod.modRequest.platformProjectRoot);
      return mod;
    },
  ]);
export default withNotificationIcons;
