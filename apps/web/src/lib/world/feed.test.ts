import { expect, test } from "bun:test";

import { createReader } from "./feed";
import { parseFeed } from "./parser";
import { mixStories } from "./stories";

const xml = `<rss><channel><item><title>First &amp; best</title>
<link>https://example.org/story?utm_source=rss</link>
<description><![CDATA[<p>Read &amp; enjoy</p><img src="https://example.org/photo.jpg">]]></description>
<enclosure type="audio/mpeg" url="https://example.org/audio.mp3"/>
<pubDate>Sat, 26 Dec 2026 18:00:00 GMT</pubDate></item>
<item><title>Unsafe</title><link>javascript:alert(1)</link></item></channel></rss>`;

test("RSS extracts safe links, plain text, image and audio without rendering HTML", () => {
  const stories = parseFeed("nasa", xml);
  expect(stories).toHaveLength(1);
  expect(stories[0]).toMatchObject({
    title: "First & best",
    url: "https://example.org/story",
    image: "https://example.org/photo.jpg",
    summary: "Read & enjoy",
    media: { kind: "audio", url: "https://example.org/audio.mp3" },
  });
  expect(() => parseFeed("bbc", `<!DOCTYPE rss>${xml}`)).toThrow();
});

test("Atom supports alternate links, author, summary and video", () => {
  const stories = parseFeed(
    "atlantic",
    `<feed><entry><title type="html">An essay</title>
  <link rel="self" href="https://example.org/feed"/><link rel="alternate" href="https://example.org/read"/>
  <author><name>Editor</name></author><summary type="html">A story</summary>
  <media:content medium="video" url="https://example.org/movie.mp4"/></entry></feed>`
  );
  expect(stories[0]).toMatchObject({
    url: "https://example.org/read",
    author: "Editor",
    summary: "A story",
    media: { kind: "video", url: "https://example.org/movie.mp4" },
  });
});

test("HN preserves the numeric bookmark identity and community metrics", () => {
  const stories = parseFeed(
    "hackernews",
    xml
      .replace(
        "<description>",
        "<comments>https://news.ycombinator.com/item?id=42</comments><description>"
      )
      .replace("Read &amp; enjoy", "Points: 16 # Comments: 9")
  );
  expect(stories[0]).toMatchObject({ hnId: 42, points: 16, comments: 9 });
});

test("a busy outlet cannot dominate the first round and duplicates disappear", () => {
  const [lead] = parseFeed("bbc", xml);
  const result = mixStories([
    lead,
    { ...lead, url: "https://example.org/2", published: 2 },
    { ...lead, source: "nasa", url: "https://example.org/3", published: 1 },
    { ...lead, source: "science" },
  ]);
  expect(result.map((story) => story.source)).toEqual(["bbc", "nasa", "bbc"]);
});

test("readers coalesce requests, conditionally revalidate and retain stories during a 429", async () => {
  let calls = 0;
  const read = createReader((_url, options) => {
    calls += 1;
    if (calls === 1) {
      return new Response(xml, { headers: { etag: "v1" } });
    }
    expect(new Headers(options?.headers).get("if-none-match")).toBe("v1");
    if (calls === 2) {
      return new Response(null, { status: 304 });
    }
    return new Response(null, {
      status: 429,
      headers: { "retry-after": "7200" },
    });
  });
  const [first, concurrent] = await Promise.all([read("bbc"), read("bbc")]);
  expect(first).toBe(concurrent);
  expect(calls).toBe(1);
  first.refresh = 0;
  const validated = await read("bbc");
  expect(validated.stories).toEqual(first.stories);
  validated.refresh = 0;
  const retry = await read("bbc");
  expect(retry.stories).toEqual(first.stories);
  expect(retry.refresh).toBeGreaterThan(Date.now() + 7_100_000);
  await read("bbc");
  expect(calls).toBe(3);
});

test("an APOD excerpt starts at the explanation and keeps the longer description", () => {
  const [entry] = parseFeed(
    "nasa",
    xml
      .replace("First &amp; best", "APOD: A star")
      .replace(
        "Read &amp; enjoy",
        `Archive Submit Explanation:</strong> ${"A star shines. ".repeat(60)}`
      )
  );
  expect(entry.summary.startsWith("A star shines.")).toBe(true);
  expect(entry.summary.length).toBeGreaterThan(440);
});

test("a second web replica reuses a shared snapshot and its upstream backoff", async () => {
  let snapshot: string | null = null;
  let calls = 0;
  const store = {
    claim: () => Promise.resolve(true),
    commit: (_key: string, _owner: string, value: string) => {
      snapshot = value;
      return Promise.resolve(true);
    },
    get: () => Promise.resolve(snapshot),
    release: () => Promise.resolve(),
  };
  const request = () => {
    calls += 1;
    return new Response(null, {
      status: 429,
      headers: { "retry-after": "600" },
    });
  };
  await createReader(request, store)("science");
  const result = await createReader(request, store)("science");
  expect(result.failures).toBe(1);
  expect(calls).toBe(1);
});

test("Lobsters bylines retain just the submitter", () => {
  const [story] = parseFeed(
    "lobsters",
    xml.replace(
      "<description>",
      "<author>example.org by contributor</author><description>"
    )
  );
  expect(story.author).toBe("contributor");
});

test("expired stories render immediately while one background refresh serves concurrent readers", async () => {
  let calls = 0;
  const read = createReader(() => {
    calls += 1;
    return new Response(
      xml.replace("First", calls === 1 ? "First" : "Updated"),
      { headers: { "cache-control": "public, max-age=14400" } }
    );
  });
  const original = await read("anime");
  expect(original.refresh - original.checked).toBe(14_400_000);
  original.refresh = 0;
  const work: (() => Promise<void>)[] = [];
  const schedule = (task: () => Promise<void>) => work.push(task);
  expect(read("anime", schedule)).toBe(original);
  expect(read("anime", schedule)).toBe(original);
  expect(work).toHaveLength(1);
  await work[0]();
  const latest = await read("anime");
  expect(latest.stories[0].title).toBe("Updated & best");
  expect(calls).toBe(2);
});

test("a snapshot published during lease acquisition prevents a duplicate fetch", async () => {
  let calls = 0;
  let released = false;
  const snapshot = await createReader(() => new Response(xml))("nasa");
  let claimed = false;
  const store = {
    get: () => Promise.resolve(claimed ? JSON.stringify(snapshot) : null),
    claim: () => {
      claimed = true;
      return Promise.resolve(true);
    },
    release: () => {
      released = true;
      return Promise.resolve(true);
    },
    commit: () => Promise.resolve(false),
  };
  const read = createReader(() => {
    calls += 1;
    return new Response(xml);
  }, store);
  const result = await read("nasa");
  expect(result.stories[0].title).toBe("First & best");
  expect(calls).toBe(0);
  expect(released).toBe(true);
});
