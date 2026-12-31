import { mkdir } from "node:fs/promises";
import path from "node:path";

export function sitemapLocations(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/g)].map((match) =>
    (match[1] ?? "").trim().replaceAll("&amp;", "&")
  );
}

export function inspectSeoHtml(html: string): {
  canonicals: string[];
  description: string | null;
  hasArticle: boolean;
  noindex: boolean;
  postLinks: string[];
  robots: string[];
  title: string | null;
} {
  const canonicals: string[] = [];
  const robots: string[] = [];
  const postLinks = new Set<string>();
  let hasArticle = false;
  let description: string | null = null;
  let title: string | null = null;
  let readingTitle = false;
  new HTMLRewriter()
    .on("title", {
      element(element) {
        if (title === null) {
          title = "";
          readingTitle = true;
          element.onEndTag(() => {
            readingTitle = false;
          });
        }
      },
      text(chunk) {
        if (readingTitle) {
          title += chunk.text;
        }
      },
    })
    .on("meta", {
      element(element) {
        const name = element.getAttribute("name")?.toLowerCase();
        const content = element.getAttribute("content");
        if (name === "robots" || name === "googlebot") {
          robots.push(content ?? "");
        } else if (name === "description") {
          description ??= content;
        }
      },
    })
    .on("link", {
      element(element) {
        if (element.getAttribute("rel")?.toLowerCase() === "canonical") {
          canonicals.push(element.getAttribute("href") ?? "");
        }
      },
    })
    .on("article", {
      element() {
        hasArticle = true;
      },
    })
    .on("a[href]", {
      element(element) {
        const href = element.getAttribute("href");
        if (href && !href.includes("#") && /\/posts(?:\/|$)/i.test(href)) {
          postLinks.add(href);
        }
      },
    })
    .transform(html);
  return {
    canonicals,
    description,
    hasArticle,
    noindex: robots.some((value) => /\bnoindex\b|\bnone\b/i.test(value)),
    postLinks: [...postLinks],
    robots,
    title,
  };
}

async function audit(base: string, output: string) {
  const origin = new URL(base).origin;
  const results: Record<string, unknown>[] = [];
  const read = async (url: string) => {
    const started = performance.now();
    const response = await fetch(url, {
      headers: {
        "user-agent":
          "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      },
      signal: AbortSignal.timeout(30_000),
    });
    const body = await response.text();
    results.push({
      bytes: Buffer.byteLength(body),
      contentType: response.headers.get("content-type"),
      elapsedMs: Math.round(performance.now() - started),
      finalUrl: response.url,
      status: response.status,
      url,
      xRobotsTag: response.headers.get("x-robots-tag"),
      ...(response.headers.get("content-type")?.includes("text/html")
        ? inspectSeoHtml(body)
        : { locations: sitemapLocations(body) }),
    });
    return body;
  };
  const index = await read(`${origin}/sitemap.xml`);
  const children = sitemapLocations(index);
  const samples: string[] = [];
  for (const child of children) {
    if (new URL(child).origin !== origin) {
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- keep the public crawl deliberately sequential and bounded.
    const xml = await read(child);
    samples.push(
      ...sitemapLocations(xml)
        .filter((url) => new URL(url).origin === origin)
        .slice(0, 3)
    );
  }
  const urls = [
    ...new Set([
      `${origin}/`,
      `${origin}/discover`,
      `${origin}/about`,
      `${origin}/robots.txt`,
      `${origin}/gusts?id=seo-audit-missing-post`,
      `${origin}/network/bluesky`,
      ...samples,
    ]),
  ].slice(0, 30);
  for (const url of urls) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- avoid adding a concurrent crawler load to production.
      await read(url);
    } catch (error) {
      results.push({
        error: error instanceof Error ? error.message : String(error),
        url,
      });
    }
  }
  await mkdir(path.dirname(output), { recursive: true });
  await Bun.write(
    output,
    `${JSON.stringify({ base: origin, checkedAt: new Date().toISOString(), note: "Read-only HTTP audit using a Googlebot user agent. This does not establish Google's indexing status or test JavaScript rendering.", results }, null, 2)}\n`
  );
  console.log(`Saved ${results.length} HTTP checks to ${output}`);
}

if (import.meta.main) {
  await audit(
    process.argv[2] ?? "https://asocialmedia.cc",
    process.argv[3] ?? "artifacts/seo-audit/report.json"
  );
}
