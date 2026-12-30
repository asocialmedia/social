import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { ExportedConfig } from "expo/config-plugins";
import { XML } from "expo/config-plugins";

import app from "../app.json";
import { pageTransition } from "../src/lib/interaction/navigation-motion";
import withPageTransitions from "./with-page-transitions";

test("prebuild overrides all four native stack animations with matching push and pop pairs", async () => {
  expect(app.expo.plugins).toContain("./plugins/with-page-transitions");
  const base = { name: "test", slug: "test" };
  const config: ExportedConfig = withPageTransitions(base);
  const install = config.mods?.android?.dangerous;
  if (!install) {
    throw new Error("Missing Android resource installer");
  }
  const platformProjectRoot = await mkdtemp(
    path.join(tmpdir(), "page-motion-")
  );
  try {
    const props = {
      ...config,
      modRawConfig: base,
      modResults: {},
      modRequest: {
        introspect: false,
        modName: "dangerous",
        platform: "android" as const,
        platformProjectRoot,
        projectRoot: path.resolve(import.meta.dir, ".."),
      },
    };
    await install(props);
    await install(props);
    const resources = path.join(platformProjectRoot, "app/src/main/res");
    const preset = `rns_${pageTransition(true, "android", false).animation}`;
    // A renamed dependency resource would silently bring back a full-width slide.
    const library = new URL(
      "android/src/main/res/base/anim/",
      import.meta.resolve("react-native-screens/package.json")
    );
    await Promise.all(
      [
        "foreground_open",
        "background_open",
        "foreground_close",
        "background_close",
      ].map(async (part) => {
        const name = `${preset}_${part}.xml`;
        expect(existsSync(new URL(name, library))).toBe(true);
        const xml = await readFile(path.join(resources, "anim", name), "utf-8");
        const foreground = part.startsWith("foreground");
        const duration = part.endsWith("open") ? 250 : 190;
        const parsed = await XML.parseXMLAsync(xml);
        expect(parsed.set).toMatchObject({
          scale: [{ $: { "android:duration": String(duration) } }],
        });
        expect(xml.includes("<alpha")).toBe(foreground);
        expect(xml).not.toContain("XDelta");
        for (const match of xml.matchAll(/"@interpolator\/(?<curve>\w+)"/g)) {
          expect(
            existsSync(
              path.join(resources, "interpolator", `${match.groups?.curve}.xml`)
            )
          ).toBe(true);
        }
      })
    );
  } finally {
    await rm(platformProjectRoot, { recursive: true, force: true });
  }
});
