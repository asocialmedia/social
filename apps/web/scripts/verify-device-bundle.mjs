import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { Decrypter } from "age-encryption";

export async function verifyBundle(browser, relay, verifyCommand, directory) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    let exportsRequested = 0;
    let substituteDevice = false;
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://bundle.invalid") {
        return route.abort();
      }
      if (url.pathname === "/api/users/me/export") {
        exportsRequested += 1;
        assert.equal(
          route.request().headers()["x-export-account"],
          "bundle-owner"
        );
        return route.fulfill({
          json: {
            format: "asm-account-export-v1",
            account: { id: "bundle-owner", email: "private@example.test" },
            memberships: [],
          },
        });
      }
      if (url.pathname === "/api/messages/conversations/demo/secure") {
        const signed = await verifyCommand(
          route.request().postDataJSON(),
          "bundle-owner",
          "demo"
        );
        if (!signed) {
          return route.fulfill({ status: 403 });
        }
        const result = await relay.signed("bundle-owner", "demo", signed);
        if (substituteDevice && signed.command.op === "devices") {
          const directoryResult = JSON.parse(result.body);
          directoryResult.devices[0].key = "a".repeat(43);
          result.body = JSON.stringify(directoryResult);
        }
        return route.fulfill(result);
      }
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      if (!path.startsWith("/_next/static/") && path !== "/index.html") {
        return route.abort();
      }
      const bytes = await readFile(`${directory}${path}`);
      const contentType = path.endsWith(".wasm")
        ? "application/wasm"
        : "text/javascript";
      return route.fulfill({
        body: bytes,
        contentType: path.endsWith(".html") ? "text/html" : contentType,
      });
    });
    await page.goto("https://bundle.invalid");
    await page.evaluate(() => {
      Object.defineProperty(window, "showSaveFilePicker", { value: undefined });
      localStorage.setItem("asm:privacy:recommendations", "off");
    });
    await page.getByText("Create export key").click();
    const key = page.getByRole("textbox", { name: "Private export key" });
    const first = await key.inputValue();
    await page.getByText("Discard key").click();
    await page.getByText("Create export key").click();
    const identity = await key.inputValue();
    assert.notEqual(first, identity);
    const save = page.getByText("Download encrypted account data");
    assert.equal(await save.isDisabled(), true);
    assert.equal(exportsRequested, 0);
    await page.getByRole("checkbox").click();
    const downloading = page.waitForEvent("download");
    await save.click();
    const file = await downloading;
    assert.equal(file.suggestedFilename(), "asocialmedia-account.json.age");
    const reader = new Decrypter();
    reader.addIdentity(identity);
    const snapshot = JSON.parse(
      await reader.decrypt(await readFile(await file.path()), "text")
    );
    assert.equal(snapshot.account.email, "private@example.test");
    assert.equal(snapshot.browserPreferences.recommendations, false);
    assert.equal(exportsRequested, 1);
    assert.equal(await key.count(), 0);
    console.log(
      "Account download required key confirmation and decrypted with the retained key"
    );
    await page
      .getByRole("button", { name: "Manage encrypted devices" })
      .click();
    await page
      .getByRole("button", { name: "Set up or open this browser" })
      .click();
    await page.getByText("This browser", { exact: true }).waitFor();
    substituteDevice = true;
    await page.getByRole("button", { name: "Refresh devices" }).click();
    await page.getByText(/Couldn’t verify this browser/u).waitFor();
    assert.equal(
      await page.getByText("Open private test", { exact: true }).count(),
      0
    );
    assert.equal(
      await page.getByLabel("This browser’s linking code").count(),
      0
    );
    assert.equal(
      await page.getByText("Approve device", { exact: true }).count(),
      0
    );
    substituteDevice = false;
    await page
      .getByRole("button", { name: "Set up or open this browser" })
      .click();
    await page.getByText("Open private test", { exact: true }).click();
    await page.getByLabel("My verification code").waitFor();
    console.log(
      "Next bundle loaded WASM and worker, registered device and opened private DM panel"
    );
  } finally {
    await context.close();
  }
}
