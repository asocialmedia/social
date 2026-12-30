import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { sources } from "@asm/ui/lib/world-stories";

import { parseFeed } from "../src/lib/world/parser";
import { readXml, urls } from "../src/lib/world/publisher-input";

// Public editions only. The release cache never includes cookies or viewer state.
const directory = path.join(process.cwd(), ".next", "publisher-cache");
await mkdir(directory, { recursive: true });
const deadline = AbortSignal.timeout(15_000);
const requested = new Set(process.argv.slice(2));
const pending = sources.filter(
  (source) => !requested.size || requested.has(source)
);
async function save() {
  while (!deadline.aborted) {
    const source = pending.shift();
    if (!source) {
      return;
    }
    const address = urls[source];
    try {
      // oxlint-disable-next-line no-await-in-loop -- Bound publisher concurrency across the catalog.
      const response = await fetch(address, {
        headers: {
          Accept:
            "application/rss+xml,application/atom+xml,application/xml,text/xml",
          "User-Agent": "Asocialmedia/1.0 (+https://asocialmedia.cc)",
        },
        redirect: "error",
        signal: AbortSignal.any([deadline, AbortSignal.timeout(5000)]),
      });
      if (
        !response.ok ||
        /\b(?:no-store|private)\b/iu.test(
          response.headers.get("cache-control") ?? ""
        )
      ) {
        // oxlint-disable-next-line no-await-in-loop -- Close this response before starting another.
        await response.body?.cancel();
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- Apply the same byte limit as live reads.
      const xml = await readXml(response);
      const stories = parseFeed(source, xml);
      if (stories.length) {
        // oxlint-disable-next-line no-await-in-loop -- Only complete validated issues are published.
        await writeFile(
          path.join(directory, `${source}.json`),
          JSON.stringify({ address, checked: Date.now(), xml })
        );
        console.log(source, stories.length);
      }
    } catch {
      // Upstream availability never gates the application build.
      console.warn("Publisher issue unavailable during build", source);
    }
  }
}
await Promise.all(Array.from({ length: 4 }, save));
