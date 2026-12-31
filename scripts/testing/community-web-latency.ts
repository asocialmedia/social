import { launch } from "puppeteer-core";

// Only public pages in fresh guest contexts. No membership or message mutations.
// oxlint-disable no-await-in-loop -- Run one navigation at a time to isolate each sample.
const slug = "asocialmedia";
const origin = new URL(
  process.env.COMMUNITY_BENCH_ORIGIN ?? "https://asocialmedia.cc"
);
if (
  origin.origin !== "https://asocialmedia.cc" &&
  !(
    origin.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(origin.hostname)
  )
) {
  throw new Error("Expected the deployed site or a local fixture");
}
const base = new URL(`/a/${slug}`, origin).href;
const fixtureRoom = process.env.COMMUNITY_BENCH_ROOM;
const directoryOnly = Bun.argv.includes("--directory");

const browser = await launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  headless: true,
});
let failures = 0;
try {
  for (let i = 0; i < 5; i += 1) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    const errors: number[] = [];
    const historyRequests = new Set<string>();
    page.on("response", (response) => {
      if (
        new URL(response.url()).origin === origin.origin &&
        response.status() >= 400
      ) {
        errors.push(response.status());
      }
    });
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (
        url.origin === origin.origin &&
        url.pathname.startsWith("/api/communities/") &&
        url.pathname.endsWith("/messages")
      ) {
        historyRequests.add(url.href);
      }
    });
    await page.setViewport({ width: 1400, height: 900 });
    await page.setCacheEnabled(true);
    async function measure(
      action: "directory" | "feed" | "room" | "back" | "reload" | "return",
      url: string
    ) {
      historyRequests.clear();
      const feed = action === "feed" || action === "back";
      const selector =
        action === "directory"
          ? 'a.sidebar-subcard[href^="/a/"]'
          : feed
            ? "article[data-post-id]"
            : "article[data-chat-message-id]";
      const start =
        action === "room" || action === "return" || action === "back"
          ? await page.evaluate((href) => {
              const anchor = Array.from(document.links).find(
                (link) =>
                  link.href === href && link.getBoundingClientRect().height > 0
              );
              if (!anchor) {
                throw new Error("Missing navigation link");
              }
              const time = performance.now();
              anchor.click();
              return time;
            }, url)
          : 0;
      if (!start) {
        await page.goto(url, {
          waitUntil: "domcontentloaded",
          timeout: 60_000,
        });
      }
      await page.waitForFunction(
        (target, path) =>
          location.pathname === path &&
          Array.from(document.querySelectorAll<HTMLElement>(target)).some(
            (node) => {
              const rect = node.getBoundingClientRect();
              return (
                node.checkVisibility({
                  opacityProperty: true,
                  visibilityProperty: true,
                }) &&
                rect.top < innerHeight &&
                rect.bottom > 0 &&
                rect.height > 12 &&
                node.innerText.trim().length > 8
              );
            }
          ),
        { timeout: 30_000 },
        selector,
        new URL(url).pathname
      );
      const sample = await page.evaluate(
        async (target, begin) => {
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve())
          );
          const end = performance.now();
          const rows = document.querySelectorAll(target);
          const nav = performance.getEntriesByType(
            "navigation"
          )[0] as PerformanceNavigationTiming;
          const requests = (
            performance.getEntriesByType(
              "resource"
            ) as PerformanceResourceTiming[]
          )
            .filter(
              (item) =>
                item.startTime >= begin &&
                new URL(item.name).pathname.startsWith("/api/communities")
            )
            .map((item) => [
              new URL(item.name).pathname.split("/").at(-1),
              Math.round(item.startTime - begin),
              Math.round(item.duration),
            ]);
          return {
            ms: Math.round(end - begin),
            rows: rows.length,
            ttfb: begin ? null : Math.round(nav.responseStart),
            requests,
          };
        },
        selector,
        start
      );
      if (!sample.rows || sample.ms < 0) {
        throw new Error("Navigation did not finish");
      }
      await Bun.sleep(900);
      if (errors.length) {
        failures += 1;
      }
      console.log(
        JSON.stringify({
          i,
          action,
          ...sample,
          historyRequests: historyRequests.size,
          errors: errors.splice(0),
        })
      );
    }
    try {
      if (directoryOnly) {
        await measure("directory", new URL("/communities", base).href);
        continue;
      }
      await measure("feed", base);
      if (fixtureRoom) {
        await measure(
          "reload",
          `${base}/chat/${encodeURIComponent(fixtureRoom)}`
        );
        continue;
      }
      async function showChannels() {
        const target = 'a[href^="/a/asocialmedia/chat/"]';
        if (!(await page.$(target))) {
          await page.evaluate(() =>
            Array.from(document.querySelectorAll("button"))
              .find((button) => button.innerText.trim() === "Channels")
              ?.click()
          );
        }
        const link = await page.waitForSelector(target, {
          visible: true,
          timeout: 8_000,
        });
        if (!link) {
          throw new Error("No channel");
        }
        return link.evaluate((node) => (node as HTMLAnchorElement).href);
      }
      const room = await showChannels();
      await measure("room", room);
      await measure("back", base);
      await measure("return", await showChannels());
      await measure("reload", room);
    } catch (error) {
      failures += 1;
      console.error(i, String(error));
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
if (failures) {
  process.exitCode = 1;
}
