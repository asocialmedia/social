import { readFile } from "node:fs/promises";

export async function verifyBundle(browser, relay, verifyCommand, directory) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://bundle.invalid") {
        return route.abort();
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
        return route.fulfill(
          await relay.signed("bundle-owner", "demo", signed)
        );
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
    await page
      .getByRole("button", { name: "Manage encrypted devices" })
      .click();
    await page
      .getByRole("button", { name: "Set up or open this browser" })
      .click();
    await page.getByText("This browser", { exact: true }).waitFor();
    await page.getByText("Open private test", { exact: true }).click();
    await page.getByLabel("My verification code").waitFor();
    console.log(
      "Next bundle loaded WASM and worker, registered device and opened private DM panel"
    );
  } finally {
    await context.close();
  }
}
