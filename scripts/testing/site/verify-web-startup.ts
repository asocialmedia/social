// Run with Bun after next build. Inspect the emitted HTML, including preloads,
// without treating scripts inside React's serialized payload as requests.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const dist = path.resolve(
  import.meta.dir,
  "../../../apps/web",
  process.env.ASM_NEXT_DIST_DIR ?? ".next"
);
const app = path.resolve(dist, "server/app");
const sizes = new Map<string, number>();

function initialScripts(page: string) {
  const files = new Set<string>();
  new HTMLRewriter()
    .on("script[src], link[href]", {
      element(element) {
        const src = element.getAttribute("src") ?? element.getAttribute("href");
        if (!src || element.hasAttribute("nomodule")) {
          return;
        }
        assert.notEqual(
          new URL(src, "https://asocialmedia.cc").hostname,
          "tracking.przknv.cc",
          `${page} starts analytics before load`
        );
        if (
          !src.startsWith("/_next/static/") ||
          !src.split("?")[0].endsWith(".js")
        ) {
          return;
        }
        assert.ok(
          src.startsWith("/_next/static/immutable/") && !src.includes("?dpl="),
          src
        );
        files.add(src);
      },
    })
    .transform(readFileSync(path.resolve(app, page), "utf-8"));
  let bytes = 0;
  for (const src of files) {
    let size = sizes.get(src);
    if (size === undefined) {
      const code = readFileSync(
        path.resolve(dist, src.slice("/_next/".length))
      );
      assert.ok(
        !code.includes("wbgetentities"),
        `${page} loads the Wikibase SDK`
      );
      assert.ok(
        !code.includes("hlsManifestParsed"),
        `${page} loads the adaptive video decoder before a clip is selected`
      );
      size = gzipSync(code).length;
      sizes.set(src, size);
    }
    bytes += size;
  }
  return { bytes, requests: files.size };
}

const pages = [...new Bun.Glob("**/*.html").scanSync({ cwd: app })].filter(
  (page) => !page.startsWith("_")
);
assert.ok(
  pages.includes("index.html"),
  "Build the web app before checking startup"
);
for (const page of pages.toSorted()) {
  const { bytes, requests } = initialScripts(page);
  console.log(page, requests, bytes);
  if (page === "index.html") {
    // Leave room for normal variation while protecting both sides of the
    // tradeoff. The previous Home shell shipped 57 modern scripts and about 740 KiB.
    assert.ok(
      requests > 0 && requests <= 42,
      "Home startup request budget exceeded"
    );
    assert.ok(bytes <= 740 * 1024, "Home startup gzip budget exceeded");
  }
}
