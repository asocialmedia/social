import { test, expect } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import app from "../app.json";
import { installNotificationIcons } from "./with-notification-icons";

test("prebuild provides monochrome status icons and retains them in release builds", async () => {
  expect(app.expo.plugins).toContain("./plugins/with-notification-icons");
  const root = await mkdtemp(path.join(tmpdir(), "push-icons-"));
  try {
    await installNotificationIcons(root);
    const res = path.join(root, "app/src/main/res");
    await Promise.all(
      ["alert", "bell", "follow", "message", "mention", "upvote"].map(
        async (name) => {
          const xml = await readFile(
            path.join(res, "drawable", `asm_notice_${name}.xml`),
            "utf-8"
          );
          expect(xml).toContain('android:fillColor="#FFFFFFFF"');
          expect(xml).toContain('android:pathData="M');
        }
      )
    );
    expect(
      await readFile(path.join(res, "raw/asm_notice_keep.xml"), "utf-8")
    ).toContain("@drawable/asm_notice_*");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
