import { expect, test } from "bun:test";
import { X509Certificate } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { chromium } from "playwright-core";

const rootPath = path.resolve(
  import.meta.dir,
  "../../../public/asocialmedia-root.pem"
);
test("the downloadable authority contains exactly one public root", async () => {
  const pem = await readFile(rootPath, "utf-8");
  const root = new X509Certificate(pem);
  expect(pem.trim()).toBe(root.toString().trim());
  expect(root.ca).toBe(true);
  expect(root.verify(root.publicKey)).toBe(true);
  expect(root.subject).toContain("Asocialmedia Media Root CA");
});

const executablePath = process.env.CHROME_PATH;
const fixtures = process.env.ASM_VERIFY_FIXTURES;
test.skipIf(!executablePath || !fixtures)(
  "the browser verifies only the selected authority, signed content and active platform claim",
  async () => {
    if (!fixtures) {
      throw new Error("Missing verifier fixtures");
    }
    const build = await Bun.build({
      entrypoints: [path.join(import.meta.dir, "verify-media.ts")],
      target: "browser",
    });
    expect(build.success).toBe(true);
    const browser = await chromium.launch({ executablePath });
    try {
      const page = await browser.newPage();
      const requests: string[] = [];
      await page.route("**/*", (route) => {
        requests.push(route.request().url());
        return route.fulfill({
          contentType: "text/html",
          body: '<input type="file">',
        });
      });
      await page.goto("http://localhost/");
      const script = await build.outputs[0].text();
      const sdk = await page.evaluate(
        (code) =>
          URL.createObjectURL(new Blob([code], { type: "text/javascript" })),
        script
      );
      const ca = await readFile(path.join(fixtures, "root/root.pem"), "utf-8");
      const check = async (name: string, root = ca) => {
        await page.locator("input").setInputFiles(path.join(fixtures, name));
        return page.evaluate(
          async ({ url, pem }) => {
            const { verifyMedia }: typeof import("./verify-media") =
              await import(url);
            const file = document.querySelector("input")?.files?.[0];
            if (!file) {
              throw new Error("Missing browser fixture");
            }
            return verifyMedia(file, pem, new AbortController().signal);
          },
          { url: sdk, pem: root }
        );
      };
      expect(await check("signed.jpg")).toMatchObject({
        status: "verified",
        username: "tester",
        ai: false,
      });
      expect(await check("signed.mp4")).toMatchObject({
        status: "verified",
        username: "tester",
      });
      expect(await check("ai.jpg")).toMatchObject({
        status: "verified",
        ai: true,
      });
      expect(await check("plain.jpg")).toEqual({ status: "unsigned" });
      expect(await check("changed.jpg")).toEqual({ status: "invalid" });
      expect(
        await check("signed.jpg", await readFile(rootPath, "utf-8"))
      ).toEqual({ status: "untrusted" });
      expect(requests).toEqual(["http://localhost/"]);
    } finally {
      await browser.close();
    }
  },
  60_000
);
