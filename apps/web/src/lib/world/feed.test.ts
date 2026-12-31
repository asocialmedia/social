import { expect, test } from "bun:test";

import {
  createReader,
  issueInterval,
  createWorldInventory,
  readMainEditions,
  sectionReader,
  mergeWorldEditions,
} from "./feed";
import { parseFeed } from "./parser";
import { mixStories, sources } from "./stories";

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

const hnXml = xml
  .replace(
    "<description>",
    "<comments>https://news.ycombinator.com/item?id=42</comments><description>"
  )
  .replace("Read &amp; enjoy", "Points: 16 # Comments: 9");

test("HN preserves the numeric bookmark identity and community metrics", () => {
  const stories = parseFeed("hackernews", hnXml);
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

test("a section can contribute its entire issue beyond the old fifty-item cutoff", () => {
  const issue = Array.from(
    { length: 100 },
    (_, index) =>
      `<item><title>Article ${index}</title><link>https://example.org/${index}</link></item>`
  ).join("");
  expect(
    parseFeed("eurogamer", `<rss><channel>${issue}</channel></rss>`)
  ).toHaveLength(100);
});
test("section requests are isolated, coalesced and restored before a replica's first response", async () => {
  const records = new Map<string, string>();
  const store = {
    claim: () => Promise.resolve(true),
    commit: (key: string, _owner: string, value: string) => {
      records.set(key, value);
      return Promise.resolve(true);
    },
    get: (key: string) => Promise.resolve(records.get(key) ?? null),
    release: () => Promise.resolve(),
  };
  const catalog = {
    bbc: ["https://example.org/health", "https://example.org/tech"],
  };
  let calls = 0;
  const reader = createReader((url) => {
    calls += 1;
    return new Response(xml.replace("https://example.org/story", url));
  }, store);
  const read = sectionReader(reader, catalog, store);
  const tasks: (() => Promise<void>)[] = [];
  const first = await read((task) => tasks.push(task));
  await read((task) => tasks.push(task));
  await Promise.all(tasks.map((task) => task()));
  expect(calls).toBe(2);
  expect(first.get("bbc")?.map((snapshot) => snapshot.stories[0].url)).toEqual(
    catalog.bbc
  );
  const replica = sectionReader(
    createReader(() => new Response(null, { status: 503 }), store),
    catalog,
    store
  );
  const restored = await replica((task) => tasks.push(task));
  expect(restored.get("bbc")).toEqual(first.get("bbc"));
});

const parseViewCount = (metadata: string) =>
  parseFeed(
    "bbc",
    `<rss><channel><views>999</views><item><title>News</title><link>https://example.org/story</link>${metadata}</item></channel></rss>`
  )[0]?.viewCount;

test("publisher views come only from explicit entry counters, including zero", () => {
  expect(parseViewCount("<views>0</views>")).toBe(0);
  expect(parseViewCount("<viewCount>12,345</viewCount>")).toBe(12_345);
  expect(
    parseViewCount(
      '<media:community><media:statistics views="83" /></media:community>'
    )
  ).toBe(83);
  expect(parseViewCount('<yt:statistics viewCount="27"/>')).toBe(27);
  expect(
    parseViewCount(
      '<comments>9</comments><description>Views: 400</description><media:statistics favorites="23"/>'
    )
  ).toBeUndefined();
  for (const invalid of [
    "",
    "-1",
    "20.5",
    "1,2",
    "10K",
    "9007199254740992",
    "1e5",
  ]) {
    expect(parseViewCount(`<views>${invalid}</views>`)).toBeUndefined();
  }
  const [entry] = parseFeed(
    "nasa",
    '<feed><entry><title>Moon</title><link href="https://example.org/moon"/><media:group><media:statistics views="47"/></media:group></entry></feed>'
  );
  expect(entry.viewCount).toBe(47);
});

test("publisher keywords qualify without deriving categories from prose or outlet names", () => {
  const [story] = parseFeed(
    "bbc",
    xml.replace(
      "<description>",
      "<media:keywords>Space, Science</media:keywords><description>"
    )
  );
  expect(story.tags).toEqual(["Space", "Science"]);
  expect(() =>
    parseFeed("bbc", xml.replace("<channel>", "<!DOCTYPE rss><channel>"))
  ).toThrow();
});

test("a publisher lease lost during the fetch cannot overwrite the winning edition locally", async () => {
  const first = await createReader(() => new Response(xml))("nasa");
  let finished = false;
  const read = createReader(
    () => new Response(xml.replace("First", "Obsolete")),
    {
      get: () => Promise.resolve(finished ? JSON.stringify(first) : null),
      claim: () => Promise.resolve(true),
      commit: () => {
        finished = true;
        return Promise.resolve(false);
      },
      release: () => Promise.resolve(),
    }
  );
  expect(await read("nasa")).toEqual(first);
});

test("a full new edition keeps prior coverage through day 90 within the same bound", async () => {
  const day = 86_400_000;
  const now = Date.now();
  const older = [1, 18, 46, 89, 93].map((age) => ({
    ...parseFeed("bbc", xml)[0],
    key: String(age),
    url: `https://example.org/old/${age}`,
    published: now - age * day,
  }));
  const fresh = Array.from(
    { length: 1000 },
    (_, index) =>
      `<item><title>Issue ${index}</title><link>https://example.org/today/${index}</link><pubDate>${new Date(now).toUTCString()}</pubDate></item>`
  ).join("");
  let ttl = 0;
  const read = createReader(
    () => new Response(`<rss><channel>${fresh}</channel></rss>`),
    {
      get: () =>
        Promise.resolve(
          JSON.stringify({
            refresh: 1,
            checked: now - day,
            headers: {},
            failures: 0,
            stories: older,
          })
        ),
      claim: () => Promise.resolve(true),
      release: () => Promise.resolve(),
      commit: (_key, _owner, _data, expiry) => {
        ttl = expiry;
        return Promise.resolve(true);
      },
    }
  );
  const { stories } = await read("bbc");
  expect(ttl).toBeGreaterThanOrEqual(90 * day);
  expect(stories).toHaveLength(1000);
  expect(stories.slice(-4).map((item) => item.key)).toEqual([
    "1",
    "18",
    "46",
    "89",
  ]);
  expect(stories[0].title).toBe("Issue 0");
});

test("only the publishing replica enqueues articles and queue failure preserves the issue", async () => {
  let snapshot: string | null = null;
  const store = {
    claim: () => Promise.resolve(true),
    commit: (_key: string, _owner: string, value: string) => {
      snapshot = value;
      return Promise.resolve(true);
    },
    get: () => Promise.resolve(snapshot),
    release: () => Promise.resolve(),
  };
  const queued: number[] = [];
  const reader = () =>
    createReader(
      () => new Response(xml),
      store,
      (rows) => {
        queued.push(rows.length);
        return Promise.reject(new Error("queue temporarily unavailable"));
      }
    );
  const first = await reader()("science");
  const second = await reader()("science");
  expect(first.stories.length).toBeGreaterThan(0);
  expect(second.stories).toEqual(first.stories);
  expect(queued).toEqual([first.stories.length]);
});

test("multi-size media:content entries pick the widest image instead of the first thumbnail", () => {
  const [story] = parseFeed(
    "guardian",
    `<rss><channel><item><title>Wide photo</title>
<link>https://www.theguardian.com/world/2026/dec/27/example</link>
<media:content width="140" url="https://i.guim.co.uk/img/140.jpg?width=140"/>
<media:content width="460" url="https://i.guim.co.uk/img/460.jpg?width=460"/>
<media:content width="700" url="https://i.guim.co.uk/img/700.jpg?width=700"/>
</item></channel></rss>`
  );
  expect(story.image).toBe("https://i.guim.co.uk/img/700.jpg?width=700");
});

test("publisher requests identify the reader, negotiate feeds and retain redirect protection", async () => {
  const calls: RequestInit[] = [];
  const reader = createReader((_url, options) => {
    calls.push(options);
    return new Response(xml);
  });
  const [main, section, lobsters] = await Promise.all([
    reader("bandcamp"),
    reader("nasa", undefined, "https://science.nasa.gov/feed/"),
    reader("lobsters"),
  ]);
  expect(main.refresh - main.checked).toBe(180_000);
  expect(section.refresh - section.checked).toBe(600_000);
  expect(lobsters.refresh - lobsters.checked).toBe(7_200_000);
  for (const options of calls) {
    const headers = new Headers(options.headers);
    expect(headers.get("user-agent")).toContain("Asocialmedia/");
    expect(headers.get("accept")).toContain("application/rss+xml");
    expect(headers.get("accept")).toContain("application/atom+xml");
    expect(options.redirect).toBe("error");
  }
});

test("NASA article HTML declarations inside CDATA cannot hide an XML DTD or entity", () => {
  const declaration =
    '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.0 Transitional//EN" "http://www.w3.org/TR/REC-html40/loose.dtd">';
  const issue = xml.replace("<p>Read", `${declaration}<p>Read`);
  expect(parseFeed("nasa", issue)[0].summary).toBe("Read & enjoy");
  expect(() => parseFeed("nasa", declaration + issue)).toThrow();
  expect(() => parseFeed("nasa", `${issue}<!ENTITY attack "bad">`)).toThrow();
  expect(() =>
    parseFeed(
      "nasa",
      issue.replace(declaration, '<!DOCTYPE html [<!ENTITY attack "bad">]>')
    )
  ).toThrow();
  expect(() => parseFeed("nasa", issue.replace("]]>", ""))).toThrow();
});

test("slow publishers cannot hold back healthy editions and finish after the response", async () => {
  const slow = Promise.withResolvers<Response>();
  const issue = xml.replace(
    "<description>",
    "<comments>https://news.ycombinator.com/item?id=42</comments><description>"
  );
  const read = createReader((url) =>
    url.includes("lithub") ? slow.promise : new Response(issue)
  );
  const tasks: (() => Promise<void>)[] = [];
  const snapshots = await readMainEditions(read, (task) => tasks.push(task));
  expect(snapshots.filter((entry) => entry.stories.length)).toHaveLength(
    sources.length - 1
  );
  expect(tasks).toHaveLength(1);
  slow.resolve(new Response(issue));
  await Promise.all(tasks.map((task) => task()));
  const complete = await readMainEditions(read);
  expect(complete.filter((entry) => entry.stories.length)).toHaveLength(
    sources.length
  );
});

test("a continuation joins missing editions even when other publishers are already warm", async () => {
  const slow = Promise.withResolvers<Response>();
  const tasks: (() => Promise<void>)[] = [];
  const schedule = (task: () => Promise<void>) => tasks.push(task);
  let requests = 0;
  const read = createReader((url) => {
    if (url.includes("lithub")) {
      requests += 1;
      return slow.promise;
    }
    return new Response(xml);
  });
  const first = await readMainEditions(read, schedule);
  const index = sources.indexOf("lithub");
  expect(first[index].stories).toHaveLength(0);
  const continuation = readMainEditions(read, schedule, true);
  slow.resolve(new Response(xml));
  const restored = await continuation;
  expect(restored[index].stories[0]?.title).toBe("First & best");
  expect(requests).toBe(1);
  await Promise.all(tasks.map((task) => task()));
});

test("a stale shared issue remains readable while the first revalidation is in flight", async () => {
  const previous = await createReader(() => new Response(xml))("nasa");
  previous.refresh = Date.now() - 100;
  const slow = Promise.withResolvers<Response>();
  const store = {
    claim: () => Promise.resolve(true),
    commit: () => Promise.resolve(true),
    get: (key: string) =>
      Promise.resolve(key.includes("{nasa}") ? JSON.stringify(previous) : null),
    release: () => Promise.resolve(),
  };
  const read = createReader(
    (url) => (url.includes("nasa") ? slow.promise : new Response(xml)),
    store
  );
  const tasks: (() => Promise<void>)[] = [];
  const snapshots = await readMainEditions(read, (task) => tasks.push(task));
  expect(snapshots[sources.indexOf("nasa")].stories).toEqual(previous.stories);
  slow.resolve(new Response(xml.replace("First", "Updated")));
  await Promise.all(tasks.map((task) => task()));
  expect(read.current("nasa")?.stories[0].title).toBe("Updated & best");
});

test("a publisher HTML response with status 200 cannot replace an earlier issue", async () => {
  let calls = 0;
  const read = createReader(
    () =>
      new Response(
        (calls += 1) === 1 ? xml : "<!doctype html><html>Unavailable</html>",
        { status: 200 }
      )
  );
  const first = await read("bandcamp");
  first.refresh = 0;
  const retried = await read("bandcamp");
  expect(retried.stories).toEqual(first.stories);
  expect(retried.failures).toBe(1);
});

test("publisher media categories and repeated keyword fields survive as evidence without adding an outlet label", () => {
  const [story] = parseFeed(
    "anime",
    xml.replace(
      "<description>",
      "<media:category>Culture</media:category><media:keywords>Film, Reviews</media:keywords><media:keywords>Japan</media:keywords><description>"
    )
  );
  expect(story.tags).toEqual(["Culture", "Film", "Reviews", "Japan"]);
});

test("a busy main edition retains a quieter section without duplicating syndicated links or inflating storage", () => {
  const [sample] = parseFeed("guardian", xml);
  const now = Date.UTC(2026, 11, 27, 12);
  const wire = Array.from({ length: 1600 }, (_, index) => ({
    ...sample,
    key: String(index),
    url: `https://example.org/${index}`,
    published: now - index,
  }));
  const section = { ...sample, key: "section", published: now - 600_000 };
  const result = mergeWorldEditions([wire, [section, wire[0]]], now);
  expect(result).toHaveLength(1500);
  expect(result[0]).toBe(wire[0]);
  expect(result.at(-1)).toBe(section);
  expect(new Set(result.map((story) => story.key)).size).toBe(1500);
});

test("an unchanged edition renews the sidebar lease but never outlives a publisher", () => {
  const inventory = createWorldInventory();
  const start = Date.now();
  const main = {
    checked: start,
    refresh: start,
    stories: parseFeed(sources[0], xml),
    failures: 0,
    headers: {},
  };
  const first = inventory.update([main], new Map(), start);
  expect(inventory.current(start + 60_001)).toEqual([]);
  expect(inventory.update([{ ...main }], new Map(), start + 60_002)).toBe(
    first
  );
  expect(inventory.current(start + 60_003)).toBe(first);
  const expiry = start + 86_400_000;
  expect(inventory.update([main], new Map(), expiry - 1)).toBe(first);
  expect(inventory.current(expiry)).toEqual([]);
  expect(inventory.update([main], new Map(), expiry)).toEqual([]);
  const updated = {
    ...main,
    checked: expiry,
    stories: [{ ...main.stories[0], title: "Revised" }],
  };
  const next = inventory.update(
    [main],
    new Map([[sources[0], [updated]]]),
    expiry
  );
  expect(next[0].title).toBe("Revised");
  expect(
    inventory.update(
      [main],
      new Map([[sources[0], [{ ...updated }]]]),
      expiry + 1
    )
  ).toBe(next);
});

test("publisher cadence ignores future dates and duplicate dates, bounds backoff", () => {
  expect(issueInterval([50, 40, 30, 20, 20, 1000], false, 50)).toBe(120_000);
  expect(issueInterval([50, 40, 30, 20], true, 50)).toBe(300_000);
  expect(issueInterval([1, 10_000_000, 20_000_000], true, 20_000_000)).toBe(
    1_200_000
  );
});

test("HTML can recover through the same publisher without trusting supplied HTML links or validators", async () => {
  const urls: string[] = [];
  const read = createReader((url, options) => {
    expect(new Headers(options.headers).get("accept")).toBe(
      "application/rss+xml,application/atom+xml,application/xml,text/xml"
    );
    urls.push(url);
    return urls.length === 1
      ? new Response('<html><a href="https://example.com">rss</a></html>')
      : new Response(xml, { headers: { etag: "different-resource" } });
  });
  const result = await read("bandcamp");
  expect(urls).toEqual([
    "https://daily.bandcamp.com/feed",
    "https://daily.bandcamp.com/feed/",
  ]);
  expect(result.headers).toEqual({});
  expect(result.stories).toHaveLength(1);
});

test("a publisher can recover its smaller issue within one deadline and retry-after still wins", async () => {
  const urls: string[] = [];
  const signals = new Set<AbortSignal | null | undefined>();
  const read = createReader((url, options) => {
    urls.push(url);
    signals.add(options.signal);
    return urls.length === 1
      ? new Response(null, { status: 502 })
      : new Response(xml);
  });
  const result = await read(
    "nasa",
    undefined,
    "https://example.org/best?count=100"
  );
  expect(urls).toEqual([
    "https://example.org/best?count=100",
    "https://example.org/best",
  ]);
  expect(signals.size).toBe(1);
  expect(result.stories).toHaveLength(1);
  const paused = createReader((url) => {
    urls.push(url);
    return new Response(null, {
      status: 503,
      headers: { "retry-after": "90" },
    });
  });
  await paused("nasa", undefined, "https://example.org/best?count=100");
  expect(urls).toHaveLength(3);
});

test("a slow Hacker News section gets one smaller issue under the remaining deadline", async () => {
  const addresses: string[] = [];
  const read = createReader((url, options) => {
    addresses.push(url);
    expect(options.signal?.aborted).toBe(false);
    if (addresses.length === 1) {
      throw new DOMException("Slow issue", "TimeoutError");
    }
    return new Response(hnXml, { headers: { etag: "smaller" } });
  });
  const result = await read(
    "hackernews",
    undefined,
    "https://hnrss.org/show?count=100"
  );
  expect(addresses).toEqual([
    "https://hnrss.org/show?count=100",
    "https://hnrss.org/show",
  ]);
  expect(result.stories).toHaveLength(1);
  expect(result.headers).toEqual({});
});

test("broken publisher cache entries are repaired under lease without forwarding headers", async () => {
  const good = await createReader(() => new Response(xml))("nasa");
  const [first] = good.stories;
  const corrupt = [
    "{",
    ...[
      { stories: null },
      { stories: [] },
      { stories: [null] },
      { stories: [{ ...first, source: "bbc" }] },
      { stories: [{ ...first, tags: [null] }] },
      { stories: [{ ...first, image: "data:text/html,bad" }] },
      {
        stories: [
          { ...first, media: { kind: "audio", url: "file:///tmp/foo" } },
        ],
      },
      { stories: [{ ...first, url: "data:text/html,bad" }] },
      { stories: [{ ...first, published: "tomorrow" }] },
      { stories: [{ ...first, imageStatus: "ready" }] },
      { refresh: Date.now() + 2 * 86_400_000 },
      { checked: Date.now() + 86_400_000 },
      { failures: -1 },
      { headers: { "If-None-Match": "bad\nheader" } },
      { headers: { Authorization: "untrusted" }, refresh: 1 },
    ].map((fields) => JSON.stringify({ ...good, ...fields })),
  ];
  await Promise.all(
    corrupt.map(async (value) => {
      let writes = 0;
      let sent: Headers | undefined;
      const read = createReader(
        (_url, options) => {
          sent = new Headers(options.headers);
          return new Response(xml);
        },
        {
          claim: () => Promise.resolve(true),
          commit: () => {
            writes += 1;
            return Promise.resolve(true);
          },
          get: () => Promise.resolve(value),
          release: () => Promise.resolve(),
        }
      );
      const repaired = await read("nasa");
      expect(repaired.stories).toEqual(good.stories);
      expect(writes).toBe(1);
      expect(sent?.has("authorization")).toBe(false);
    })
  );
});

test("a damaged lease winner cannot replace the previous usable issue", async () => {
  const prior = await createReader(
    () => new Response(xml, { headers: { etag: '"good"' } })
  )("nasa");
  const previous = { ...prior, refresh: 1 };
  let finished = false;
  let conditional: string | null = null;
  const read = createReader(
    (_url, options) => {
      conditional = new Headers(options.headers).get("If-None-Match");
      return new Response(xml.replace("First", "Obsolete"));
    },
    {
      claim: () => Promise.resolve(true),
      commit: () => {
        finished = true;
        return Promise.resolve(false);
      },
      get: () => Promise.resolve(finished ? "{" : JSON.stringify(previous)),
      release: () => Promise.resolve(),
    }
  );
  expect(await read("nasa")).toEqual(previous);
  expect(conditional).toBe('"good"');
});

test("cold sections isolate a damaged neighbor before the first response", async () => {
  const issue = await createReader(() => new Response(xml))("bbc");
  const shared = {
    get: (key: string) =>
      Promise.resolve(
        JSON.stringify(
          key.endsWith("good") ? issue : { ...issue, stories: null }
        )
      ),
    claim: () => Promise.resolve(false),
    commit: () => Promise.resolve(false),
    release: () => Promise.resolve(),
  };
  const read = sectionReader(
    createReader(() => new Response(null, { status: 503 }), shared),
    { bbc: ["https://example.org/bad", "https://example.org/good"] },
    shared
  );
  const sections = await read(() => null);
  expect(sections.get("bbc")).toEqual([issue]);
});

test("lease acquisition retains a late stale issue through an outage only until its original expiry", async () => {
  const [source] = sources;
  const issue = await createReader(() => new Response(xml))(source);
  const checked = Date.now() - 86_390_000;
  let claimed = false;
  const read = createReader(() => new Response(null, { status: 503 }), {
    claim: () => {
      claimed = true;
      return Promise.resolve(true);
    },
    get: () =>
      Promise.resolve(
        claimed ? JSON.stringify({ ...issue, checked, refresh: 1 }) : null
      ),
    commit: () => Promise.resolve(true),
    release: () => Promise.resolve(),
  });
  const restored = await read(source);
  expect(restored.checked).toBe(checked);
  expect(restored.failures).toBe(1);
  const inventory = createWorldInventory();
  expect(inventory.update([restored], new Map(), checked + 86_399_999)).toEqual(
    issue.stories
  );
  expect(inventory.update([restored], new Map(), checked + 86_400_000)).toEqual(
    []
  );
});
