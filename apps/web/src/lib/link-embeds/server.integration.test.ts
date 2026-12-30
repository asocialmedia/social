import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { createHash } from "node:crypto";

import { redis } from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run link embed cache tests with bun run test --integration."
  );
}

// HTTP and DNS fixtures keep external providers deterministic.
const cacheKey = (url: string) =>
  `linkembed:v1:${createHash("sha256").update(url).digest("hex")}`;
const fixtureUrls = new Set<string>();

let dnsRecords: { address: string }[] = [];
let fetchCalls: string[] = [];
const responses = new Map<
  string,
  {
    body?: string | Record<string, unknown>;
    status?: number;
    contentType?: string;
    location?: string;
  }
>();

const realFetch = globalThis.fetch;

mock.module("./public-http-fetch", () => ({
  fetchPublicUrl: (url: URL, init: RequestInit) =>
    globalThis.fetch(url.href, init),
}));

mock.module("node:dns/promises", () => ({
  lookup: (_host: string, _options: unknown) =>
    Promise.resolve(
      dnsRecords.length > 0 ? dnsRecords : [{ address: "93.184.216.34" }]
    ),
}));

beforeEach(() => {
  dnsRecords = [{ address: "93.184.216.34" }];
  fetchCalls = [];
  responses.clear();
  globalThis.fetch = ((input: string | URL | Request) => {
    const url = typeof input === "string" ? input : String(input);
    fetchCalls.push(url);
    const config = responses.get(url) ?? responses.get("*");
    if (!config) {
      return new Response("not found", { status: 404 });
    }
    const body =
      typeof config.body === "string"
        ? config.body
        : JSON.stringify(config.body ?? {});
    if (config.location) {
      return new Response(null, {
        headers: { location: config.location },
        status: config.status ?? 302,
      });
    }
    return new Response(body, {
      headers: { "content-type": config.contentType ?? "text/html" },
      status: config.status ?? 200,
    });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

afterAll(async () => {
  try {
    if (fixtureUrls.size > 0) {
      await redis.del(...[...fixtureUrls].map(cacheKey));
    }
  } finally {
    redis.disconnect();
  }
});

const { resolveLinkEmbed, fetchEmbedImage } = await import("./server");

function resolve(rawUrl: string, normalizedUrl = rawUrl) {
  fixtureUrls.add(normalizedUrl);
  return resolveLinkEmbed(rawUrl);
}

test("an already timed out error response resolves as a missing image", async () => {
  globalThis.fetch = (() =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new DOMException("Body timed out", "TimeoutError"));
        },
      }),
      { status: 503 }
    )) as unknown as typeof fetch;

  expect(await fetchEmbedImage("https://example.com/image.jpg")).toBeNull();
});

test("image body timeouts fail before a successful response can be streamed", async () => {
  globalThis.fetch = (() =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3]));
          controller.error(new DOMException("Body timed out", "TimeoutError"));
        },
      }),
      { headers: { "content-type": "image/jpeg" } }
    )) as unknown as typeof fetch;
  expect(await fetchEmbedImage("https://example.com/image.jpg")).toBeNull();
});

test("images reject unsolicited partial responses, including after redirects", async () => {
  const image = "https://example.com/image.png";
  const alias = "https://example.com/alias";
  responses.set(alias, { location: "/image.png" });
  responses.set(image, {
    status: 206,
    contentType: "image/png",
    body: "partial",
  });
  expect(await fetchEmbedImage(image)).toBeNull();
  expect(await fetchEmbedImage(alias)).toBeNull();
  responses.set(image, { contentType: "image/png", body: "complete" });
  const result = await fetchEmbedImage(alias);
  expect(new TextDecoder().decode(result?.body)).toBe("complete");
  expect(fetchCalls).toEqual([image, alias, image, alias, image]);
});

test("images reject overflow, empty bodies and active SVG while preserving complete raster bytes", async () => {
  responses.set("https://example.com/image", {
    body: "raster",
    contentType: "image/webp",
  });
  const image = await fetchEmbedImage("https://example.com/image");
  expect(new TextDecoder().decode(image?.body)).toBe("raster");
  responses.set("https://example.com/image", {
    body: "",
    contentType: "image/png",
  });
  expect(await fetchEmbedImage("https://example.com/image")).toBeNull();
  responses.set("https://example.com/image", {
    body: "<svg/>",
    contentType: "image/svg+xml",
  });
  expect(await fetchEmbedImage("https://example.com/image")).toBeNull();
  responses.set("https://example.com/image", {
    body: "a".repeat(8 * 1024 * 1024 + 1),
    contentType: "image/png",
  });
  expect(await fetchEmbedImage("https://example.com/image")).toBeNull();
});

function ytVideoUrl(id: string): string {
  return `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`;
}

describe("resolveLinkEmbed", () => {
  test("youtube links resolve through oEmbed with title + author", async () => {
    responses.set(ytVideoUrl("dQw4w9WgXcQ"), {
      body: {
        author_name: "Rick Astley",
        title: "Never Gonna Give You Up",
      },
      contentType: "application/json",
    });
    const embed = await resolve(
      "https://youtu.be/dQw4w9WgXcQ?si=x",
      "https://youtu.be/dQw4w9WgXcQ"
    );
    expect(embed?.type).toBe("youtube");
    expect(embed?.videoId).toBe("dQw4w9WgXcQ");
    expect(embed?.title).toBe("Never Gonna Give You Up");
    expect(embed?.videoAuthor).toBe("Rick Astley");
    expect(embed?.url).toBe("https://youtu.be/dQw4w9WgXcQ");
  });

  test("generic sites resolve through the OpenGraph scrape", async () => {
    responses.set("https://example.com/article", {
      body: `<meta property="og:title" content="An Article"><meta property="og:description" content="Text"><meta property="og:image" content="/img.png">`,
      contentType: "text/html",
    });
    const embed = await resolve(
      "https://example.com/article?utm_source=spam",
      "https://example.com/article"
    );
    expect(embed?.type).toBe("link");
    expect(embed?.title).toBe("An Article");
    expect(embed?.imageUrl).toBe("https://example.com/img.png");
    // Tracking params were stripped before the fetch.
    expect(fetchCalls[0]).toBe("https://example.com/article");
  });

  test("redirect targets are re-validated (SSRF hop guard)", async () => {
    responses.set("https://public.example.com/redirect", {
      contentType: "text/html",
      location: "http://169.254.169.254/latest/meta-data/",
      status: 302,
    });
    const embed = await resolve("https://public.example.com/redirect");
    expect(embed).toBeNull();
    // Only the first hop ever hit fetch; the private target was refused.
    expect(fetchCalls).toHaveLength(1);
  });

  test("private hostnames and private IP literals fail closed", async () => {
    expect(await resolve("http://localhost:6379/")).toBeNull();
    expect(await resolve("http://10.0.0.15/admin")).toBeNull();
    expect(
      await resolve("http://metadata.google.internal/computeMetadata")
    ).toBeNull();
    expect(fetchCalls).toHaveLength(0);
  });

  test("DNS pointing at a private address fails closed", async () => {
    dnsRecords = [{ address: "192.168.0.10" }];
    expect(await resolve("https://rebind.example.com/")).toBeNull();
    expect(fetchCalls).toHaveLength(0);
  });

  test("unresolvable/unknown URLs return null without throwing", async () => {
    expect(await resolveLinkEmbed("not a url at all")).toBeNull();
    expect(await resolve("https://dead.example.net/nope")).toBeNull();
  });

  test("reuses a normalized positive cache hit and expires failures sooner", async () => {
    const available = `https://example.com/cached-${crypto.randomUUID()}`;
    const missing = `https://example.com/missing-${crypto.randomUUID()}`;
    responses.set(available, {
      body: '<meta property="og:title" content="Cached">',
    });
    const first = await resolve(available);
    expect(first?.title).toBe("Cached");
    expect(await resolve(missing)).toBeNull();
    responses.clear();

    expect(await resolve(`${available}?utm_source=feed`, available)).toEqual(
      first
    );
    expect(await resolve(missing)).toBeNull();
    expect(fetchCalls).toEqual([available, missing]);

    const [positiveTtl, negativeTtl] = await Promise.all([
      redis.ttl(cacheKey(available)),
      redis.ttl(cacheKey(missing)),
    ]);
    expect(positiveTtl).toBeGreaterThan(negativeTtl);
    expect(negativeTtl).toBeGreaterThan(0);
  });
});
