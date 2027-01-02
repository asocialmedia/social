import { expect, mock, spyOn, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";
import { feedHeadFreshMs, readDiscoveryPage } from "@asm/protocols/discovery";

import { createBlueskyFeed } from "./bluesky-feed";

const page = { cursor: "next", items: [external("baseline")], partial: false };

test("a slow opening read preserves an exposed preview and adopts the live cursor", async () => {
  const response = Promise.withResolvers<Response>();
  const store = createBlueskyFeed(
    "https://asm.test",
    "latest",
    () => response.promise
  );
  const saved = external("saved");
  const arrival = external("arrival");
  try {
    store.activate(0);
    store.showPreview([saved]);
    expect(store.snapshot().pages[0]?.items).toEqual([saved]);
    response.resolve(Response.json({ ...page, items: [arrival, saved] }));
    await Bun.sleep(0);
    expect(store.snapshot().pages[0]?.items).toEqual([saved]);
    expect(store.snapshot().newItems).toEqual([arrival]);
    expect(store.snapshot().pages[0]?.cursor).toBe("next");
    store.acceptNew();
    expect(store.snapshot().pages[0]?.items).toEqual([arrival, saved]);
  } finally {
    store.dispose();
  }
});

test("a preview arriving after the live result cannot replace it", async () => {
  const store = createBlueskyFeed("https://asm.test", "latest", () =>
    Promise.resolve(Response.json(page))
  );
  try {
    store.activate(0);
    await Bun.sleep(0);
    store.showPreview([external("stale")]);
    expect(store.snapshot().pages).toEqual([page]);
    expect(store.snapshot().newItems).toEqual([]);
  } finally {
    store.dispose();
  }
});

test("resuming with an unchanged follow revision keeps the feed and never starts a pull", async () => {
  const fetchFeed = mock(() => Promise.resolve(Response.json(page)));
  const store = createBlueskyFeed("https://asm.test", "latest", fetchFeed);
  try {
    store.activate(7);
    await Bun.sleep(0);
    const { pages } = store.snapshot();
    store.pause();
    store.activate(7);
    store.activate();
    expect(fetchFeed).toHaveBeenCalledTimes(1);
    expect(store.snapshot().pages).toBe(pages);
    store.activate(8);
    expect(store.snapshot().refreshing).toBe(false);
    await Bun.sleep(0);
    store.pause();
    store.activate(8);
    expect(fetchFeed).toHaveBeenCalledTimes(2);
    const pull = store.refresh();
    expect(store.snapshot().refreshing).toBe(true);
    await pull;
    expect(store.snapshot().refreshing).toBe(false);
  } finally {
    store.dispose();
  }
});

test("suspending during a follow change resumes the interrupted read silently", async () => {
  const fetchFeed = mock()
    .mockResolvedValueOnce(Response.json(page))
    .mockReturnValueOnce(Promise.withResolvers<Response>().promise)
    .mockResolvedValueOnce(
      Response.json({ ...page, items: [external("updated")] })
    );
  const store = createBlueskyFeed("https://asm.test", "latest", fetchFeed);
  try {
    store.activate(1);
    await Bun.sleep(0);
    store.activate(2);
    store.pause();
    store.activate(2);
    expect(store.snapshot().refreshing).toBe(false);
    await Bun.sleep(0);
    expect(store.snapshot().pages[0]?.items[0]?.id).toBe(
      external("updated").id
    );
    store.activate(2);
    expect(fetchFeed).toHaveBeenCalledTimes(3);
  } finally {
    store.dispose();
  }
});

test("foreground activation buffers an expired Bluesky head without replacing earlier cursors", async () => {
  const start = Date.now();
  const now = spyOn(Date, "now").mockReturnValue(start);
  const fresh = external("fresh-on-return");
  const deep = external("deep");
  const older = external("older");
  const queries: URLSearchParams[] = [];
  const responses = [
    page,
    { ...page, cursor: "tail", items: [deep] },
    { ...page, cursor: "new-session", items: [fresh, deep] },
    { ...page, cursor: null, items: [older] },
  ];
  const store = createBlueskyFeed("https://asm.test", "personalized", (url) => {
    queries.push(new URL(url).searchParams);
    return Promise.resolve(Response.json(responses.shift()));
  });
  try {
    await store.refresh();
    await store.fetchNext();
    const [, tail] = store.snapshot().pages;
    store.activate();
    expect(queries).toHaveLength(2);
    now.mockReturnValue(start + feedHeadFreshMs);
    const arrival = Promise.withResolvers<boolean>();
    const unsubscribe = store.subscribe(() => {
      if (store.snapshot().newItems[0]?.id === fresh.id) {
        arrival.resolve(true);
      }
    });
    store.activate();
    store.activate();
    await arrival.promise;
    unsubscribe();
    expect(queries).toHaveLength(3);
    expect(queries[2]?.get("mode")).toBe("personalized");
    expect(store.snapshot().pages[0]?.items).toEqual(page.items);
    expect(store.snapshot().newItems).toEqual([fresh]);
    store.acceptNew();
    expect(store.snapshot().pages[0]?.items).toEqual([fresh, ...page.items]);
    expect(store.snapshot().pages[0]?.cursor).toBe("next");
    expect(store.snapshot().pages[1]).toBe(tail);
    await store.fetchNext();
    expect(queries[3]?.get("cursor")).toBe("tail");
    expect(store.snapshot().pages[2]?.items).toEqual([older]);
  } finally {
    now.mockRestore();
    store.dispose();
  }
});

test.each([
  { manual: false, status: 503 },
  { manual: true, status: 503 },
  { manual: true, status: 400 },
])(
  "an expired Bluesky head respects a failed $status read on activation",
  async ({ manual, status }) => {
    const start = Date.now();
    const now = spyOn(Date, "now").mockReturnValue(start);
    const fresh = external("recovered-head");
    const fetchFeed = mock()
      .mockResolvedValueOnce(Response.json(page))
      .mockResolvedValueOnce(
        new Response(null, { headers: { "Retry-After": "60" }, status })
      )
      .mockResolvedValueOnce(Response.json({ ...page, items: [fresh] }));
    const store = createBlueskyFeed(
      "https://asm.test",
      "personalized",
      fetchFeed
    );
    try {
      await store.refresh();
      now.mockReturnValue(start + feedHeadFreshMs);
      if (manual) {
        await store.refresh();
      } else {
        store.activate();
        await Bun.sleep(0);
      }
      now.mockReturnValue(start + feedHeadFreshMs + 30_000);
      store.activate();
      expect(fetchFeed).toHaveBeenCalledTimes(2);
      expect(store.snapshot().pages[0]?.items).toEqual(page.items);

      now.mockReturnValue(start + feedHeadFreshMs + 60_000);
      if (status === 400) {
        store.activate();
        expect(fetchFeed).toHaveBeenCalledTimes(2);
        await store.retry();
      } else if (manual) {
        await store.recover();
      } else {
        store.activate();
        await Bun.sleep(0);
      }
      expect(fetchFeed).toHaveBeenCalledTimes(3);
      if (status === 503) {
        expect(store.snapshot().pages[0]?.items).toEqual(page.items);
        expect(store.snapshot().newItems).toEqual([fresh]);
        store.acceptNew();
        expect(store.snapshot().pages[0]?.items).toEqual([
          fresh,
          ...page.items,
        ]);
      }
      expect(store.snapshot().pages[0]?.items[0]).toEqual(fresh);
    } finally {
      now.mockRestore();
      store.dispose();
    }
  }
);

test("repeated Bluesky cursors stop the skeleton and retain posts until manual retry", async () => {
  let calls = 0;
  let recover = false;
  const store = createBlueskyFeed("https://asm.test", "latest", () => {
    calls += 1;
    return Promise.resolve(
      Response.json(
        recover
          ? { ...page, cursor: null, items: [external("recovered")] }
          : page
      )
    );
  });
  await store.refresh();
  const [first] = store.snapshot().pages;
  await store.fetchNext();
  expect(store.snapshot().status).toBe("error");
  expect(store.snapshot().loadingMore).toBe(false);
  expect(store.snapshot().pages).toEqual([first]);
  const stoppedAt = calls;
  await store.fetchNext();
  expect(calls).toBe(stoppedAt);
  recover = true;
  await store.retry();
  expect(store.snapshot().status).toBe("success");
  expect(store.snapshot().pages).toHaveLength(2);
  expect(store.snapshot().pages[0]).toBe(first);
  store.dispose();
});

test("a stalled continuation has a whole-read deadline and remains retryable", async () => {
  let calls = 0;
  const pending = Promise.withResolvers<Response>();
  const store = createBlueskyFeed(
    "https://asm.test",
    "latest",
    () => {
      calls += 1;
      if (calls === 1) {
        return Promise.resolve(Response.json(page));
      }
      if (calls === 2) {
        return pending.promise;
      }
      return Promise.resolve(
        Response.json({ ...page, cursor: null, items: [external("retry")] })
      );
    },
    false,
    { timeoutMs: 20 }
  );
  await store.refresh();
  const [first] = store.snapshot().pages;
  await store.fetchNext();
  expect(store.snapshot().status).toBe("error");
  expect(store.snapshot().loadingMore).toBe(false);
  expect(store.snapshot().pages).toEqual([first]);
  pending.resolve(Response.json({ ...page, items: [external("too-late")] }));
  await Promise.resolve();
  expect(store.snapshot().pages).toEqual([first]);
  await store.retry();
  expect(store.snapshot().status).toBe("success");
  expect(store.snapshot().pages.at(-1)?.items[0]?.id).toBe(
    external("retry").id
  );
  store.dispose();
});

test("an empty initial Bluesky page advances its cursor without requiring a scroll", async () => {
  const urls: string[] = [];
  const store = createBlueskyFeed("https://asm.test", "latest", (url) => {
    urls.push(url);
    return Promise.resolve(
      Response.json(
        urls.length === 1
          ? { ...page, cursor: "filtered-page", items: [] }
          : { ...page, cursor: null, items: [external("visible")] }
      )
    );
  });
  await store.refresh();
  expect(urls).toHaveLength(2);
  expect(urls[1]).toContain("cursor=filtered-page");
  expect(store.snapshot().status).toBe("success");
  expect(store.snapshot().pages[0]?.items[0]?.id).toBe(external("visible").id);
  store.dispose();
});

test("empty cursor chains stay bounded when Bluesky has nothing visible", async () => {
  let calls = 0;
  const store = createBlueskyFeed("https://asm.test", "latest", () => {
    calls += 1;
    return Promise.resolve(
      Response.json({ ...page, cursor: `empty-${calls}`, items: [] })
    );
  });
  await store.refresh();
  expect(calls).toBe(3);
  expect(store.snapshot().status).toBe("error");
  expect(store.snapshot().loadingMore).toBe(false);
  expect(store.snapshot().pages).toEqual([]);
  store.dispose();
});

function external(id: string): ExternalPost {
  return {
    author: {
      displayName: "Example",
      handle: "example.test",
      id: "did:web:example.test",
      labels: [],
      source: "bluesky",
      upstreamCounts: {},
      url: "https://bsky.app/profile/example.test",
    },
    createdAt: "2026-10-17T10:00:00.000Z",
    id: `at://did:web:example.test/app.bsky.feed.post/${id}`,
    indexedAt: "2026-10-17T10:00:01.000Z",
    labels: [],
    languages: [],
    media: [],
    revision: "cid",
    segments: [{ text: id }],
    source: "bluesky",
    text: id,
    upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
    url: `https://bsky.app/profile/example.test/post/${id}`,
  };
}

test("event reads buffer new rows until acceptance without replacing loaded pages or continuation cursors", async () => {
  const old = external("old");
  const older = external("older");
  const fresh = external("new");
  const responses = [
    { ...page, items: [old] },
    { ...page, cursor: "tail", items: [older] },
    { ...page, cursor: "new-session", items: [fresh, old] },
  ];
  const store = createBlueskyFeed("https://asm.test", "latest", () =>
    Promise.resolve(Response.json(responses.shift()))
  );
  await store.refresh();
  await store.fetchNext();
  const [, tail] = store.snapshot().pages;
  await store.probe();
  expect(store.snapshot().pages[0]?.items.map((item) => item.id)).toEqual([
    old.id,
  ]);
  expect(store.snapshot().newItems.map((item) => item.id)).toEqual([fresh.id]);
  store.acceptNew();
  expect(store.snapshot().newItems).toEqual([]);
  expect(store.snapshot().pages[0]?.items.map((item) => item.id)).toEqual([
    fresh.id,
    old.id,
  ]);
  expect(store.snapshot().pages[0]?.cursor).toBe("next");
  expect(store.snapshot().pages[1]).toBe(tail);
  expect(store.snapshot().pages[1]?.cursor).toBe("tail");
  store.dispose();
});

test("a deferred mixed continuation preserves visible posts and resumes the same cursor after recovery", async () => {
  const old = external("old");
  const fresh = external("fresh");
  const urls: string[] = [];
  const responses = [
    { ...page, cursor: "tail", items: [old] },
    {
      ...page,
      cursor: null,
      items: [],
      sourceStatus: { reason: "rate_limited", retryAt: Date.now() - 1 },
    },
    { ...page, cursor: "new-head", items: [fresh] },
    { ...page, cursor: null, items: [] },
  ];
  const store = createBlueskyFeed(
    "https://asm.test",
    "personalized",
    (url) => {
      urls.push(url);
      return Promise.resolve(Response.json(responses.shift()));
    },
    false,
    { mixed: true }
  );
  await store.refresh();
  await store.fetchNext();
  expect(store.snapshot().pages[0]?.items).toEqual([old]);
  expect(store.snapshot().pages[0]?.cursor).toBe("tail");
  expect(store.snapshot().sourceStatus?.reason).toBe("rate_limited");
  await store.probe();
  expect(store.snapshot().sourceStatus).toBeUndefined();
  expect(store.snapshot().newItems).toEqual([fresh]);
  await store.fetchNext();
  expect(
    urls.every((url) => new URL(url).searchParams.get("mixed") === "1")
  ).toBe(true);
  expect(
    new URL(urls[3] ?? "https://asm.test").searchParams.get("cursor")
  ).toBe("tail");
});

test("a cached mixed head regains personalized pagination after Bluesky recovers", async () => {
  const old = external("cached");
  const fresh = external("fresh");
  const older = external("older");
  const deferred = {
    ...page,
    cursor: null,
    items: [old],
    sourceStatus: { reason: "upstream_unavailable", retryAt: Date.now() - 1 },
  };
  const queries: URLSearchParams[] = [];
  const responses = [
    deferred,
    deferred,
    { ...page, cursor: "recovered-tail", items: [fresh, old] },
    { ...page, cursor: null, items: [old, older] },
  ];
  const store = createBlueskyFeed(
    "https://asm.test",
    "personalized",
    (url) => {
      queries.push(new URL(url).searchParams);
      return Promise.resolve(Response.json(responses.shift()));
    },
    false,
    { mixed: true }
  );
  await store.refresh();
  await store.probe();
  expect(store.snapshot().sourceStatus?.reason).toBe("upstream_unavailable");
  expect(store.snapshot().pages[0]?.cursor).toBeNull();
  await store.probe();
  expect(queries[2]?.get("mode")).toBe("personalized");
  expect(queries[2]?.get("refresh")).toBe("1");
  expect(store.snapshot().sourceStatus).toBeUndefined();
  expect(store.snapshot().pages[0]?.items).toEqual([old]);
  expect(store.snapshot().newItems).toEqual([fresh]);
  store.acceptNew();
  await store.fetchNext();
  expect(queries[3]?.get("cursor")).toBe("recovered-tail");
  expect(store.snapshot().pages.flatMap((entry) => entry.items)).toEqual([
    fresh,
    old,
    older,
  ]);
  store.dispose();
});

test("accepting new head posts keeps downward pagination on its existing cursor", async () => {
  const urls: string[] = [];
  const old = external("anchor");
  const fresh = external("above-anchor");
  const older = external("below-anchor");
  const responses = [
    { ...page, items: [old] },
    { ...page, cursor: "head-only-cursor", items: [fresh, old] },
    { ...page, cursor: null, items: [older] },
  ];
  const store = createBlueskyFeed("https://asm.test", "latest", (url) => {
    urls.push(String(url));
    return Promise.resolve(Response.json(responses.shift()));
  });
  await store.refresh();
  await store.probe();
  store.acceptNew();
  store.acceptNew();
  await store.fetchNext();
  expect(new URL(urls[2] ?? "").searchParams.get("cursor")).toBe("next");
  expect(
    store
      .snapshot()
      .pages.flatMap((entry) => entry.items.map((post) => post.id))
  ).toEqual([fresh.id, old.id, older.id]);
  expect(store.snapshot().newItems).toEqual([]);
  store.dispose();
});

test("pausing retains loaded pages so returning paints without a refetch", async () => {
  let reads = 0;
  const store = createBlueskyFeed("https://asm.test", "latest", () => {
    reads += 1;
    return Promise.resolve(
      Response.json({ ...page, items: [external("kept")] })
    );
  });
  await store.refresh();
  expect(store.snapshot().pages).toHaveLength(1);
  store.pause();
  store.activate();
  expect(store.snapshot().pages).toHaveLength(1);
  expect(store.snapshot().pages[0]?.items.map((item) => item.id)).toEqual([
    external("kept").id,
  ]);
  expect(store.snapshot().status).toBe("success");
  expect(reads).toBe(1);
  store.dispose();
});

test("pausing cancels a pending head read before it can repopulate a tab", async () => {
  const pending = Promise.withResolvers<Response>();
  let reads = 0;
  const store = createBlueskyFeed("https://asm.test", "latest", () => {
    reads += 1;
    return reads === 1 ? Promise.resolve(Response.json(page)) : pending.promise;
  });
  await store.refresh();
  const head = store.probe();
  store.pause();
  pending.resolve(Response.json({ ...page, items: [external("new")] }));
  await head;
  expect(store.snapshot().pages[0]?.items).toEqual(page.items);
  store.dispose();
});

test("React Native signals need no throwIfAborted method to read or cancel", async () => {
  const controller = new AbortController();
  Object.defineProperty(controller.signal, "throwIfAborted", {
    value: undefined,
  });
  let calls = 0;
  const read = () =>
    readDiscoveryPage({
      cursor: null,
      fetch: () => {
        calls += 1;
        return Promise.resolve(Response.json(page));
      },
      mode: "latest",
      signal: controller.signal,
    });
  expect(await read()).toEqual(page);
  controller.abort();
  await expect(read()).rejects.toMatchObject({ name: "AbortError" });
  expect(calls).toBe(1);
});

test("failed pagination retains rendered data and refresh can recover an expired cursor", async () => {
  let calls = 0;
  const store = createBlueskyFeed("https://asm.example", "latest", () => {
    calls += 1;
    return Promise.resolve(
      calls === 2
        ? Response.json({ error: "expired" }, { status: 410 })
        : Response.json({ ...page, items: [external(`page-${calls}`)] })
    );
  });
  await store.refresh();
  expect(store.snapshot().pages).toHaveLength(1);
  await store.fetchNext();
  expect(store.snapshot().pages).toHaveLength(2);
  expect(store.snapshot().error).toBeNull();
  await store.refresh();
  expect(store.snapshot().error).toBeNull();
  expect(store.snapshot().status).toBe("success");
});

test("a disposed request cannot repopulate external content", async () => {
  const pending = Promise.withResolvers<Response>();
  const store = createBlueskyFeed(
    "https://asm.example",
    "latest",
    () => pending.promise
  );
  const request = store.refresh();
  store.dispose();
  pending.resolve(Response.json(page));
  await request;
  expect(store.snapshot().pages).toEqual([]);
  expect(store.snapshot().status).toBe("loading");
});

test("simultaneous pagination attempts share the current request", async () => {
  const pending = Promise.withResolvers<Response>();
  let calls = 0;
  const store = createBlueskyFeed("https://asm.example", "latest", () => {
    calls += 1;
    return calls === 1 ? Promise.resolve(Response.json(page)) : pending.promise;
  });
  await store.refresh();
  const next = store.fetchNext();
  await store.fetchNext();
  expect(calls).toBe(2);
  pending.resolve(Response.json({ ...page, cursor: null }));
  await next;
  expect(store.snapshot().pages).toHaveLength(2);
});

test("Following uses its authenticated endpoint for initial, continuation, and event head reads", async () => {
  const urls: string[] = [];
  const store = createBlueskyFeed(
    "https://asm.test",
    "latest",
    (url) => {
      urls.push(url);
      return Promise.resolve(
        Response.json({
          cursor: "tail",
          items: [external(String(urls.length))],
          partial: false,
        })
      );
    },
    true
  );
  await store.refresh();
  await store.fetchNext();
  await store.probe();
  expect(urls).toHaveLength(3);
  expect(urls.every((url) => url.includes("/bluesky/following?"))).toBe(true);
  store.dispose();
});

test("retry re-reads the failed page and keeps the loaded pages", async () => {
  const urls: string[] = [];
  const store = createBlueskyFeed("https://asm.example", "latest", (url) => {
    urls.push(url);
    if (urls.length === 1) {
      return Promise.resolve(
        Response.json({ ...page, items: [external("first")] })
      );
    }
    if (urls.length === 2) {
      return Promise.resolve(Response.json({ error: "bad" }, { status: 400 }));
    }
    return Promise.resolve(
      Response.json({
        cursor: null,
        items: [external("second")],
        partial: false,
      })
    );
  });
  await store.refresh();
  await store.fetchNext();
  expect(store.snapshot().status).toBe("error");
  expect(store.snapshot().pages).toHaveLength(1);
  await store.retry();
  expect(store.snapshot().status).toBe("success");
  expect(store.snapshot().error).toBeNull();
  expect(store.snapshot().pages).toHaveLength(2);
  expect(urls.at(-1)).toContain("cursor=next");
  store.dispose();
});

for (const initial of [true, false]) {
  test(`retry advances beyond three empty windows (initial: ${initial})`, async () => {
    const cursors: (string | null)[] = [];
    const store = createBlueskyFeed("https://asm.test", "latest", (url) => {
      const cursor = new URL(url).searchParams.get("cursor");
      cursors.push(cursor);
      if (!initial && cursor === null) {
        return Promise.resolve(Response.json(page));
      }
      const index = cursor?.startsWith("empty-") ? Number(cursor.slice(6)) : 0;
      return Promise.resolve(
        Response.json(
          index < 3
            ? { ...page, cursor: `empty-${index + 1}`, items: [] }
            : { ...page, cursor: null, items: [external("after-empty")] }
        )
      );
    });
    await store.refresh();
    if (!initial) {
      await store.fetchNext();
    }
    expect(store.snapshot().status).toBe("error");
    const [loaded] = store.snapshot().pages;
    await store.retry();
    expect(cursors.at(-1)).toBe("empty-3");
    expect(store.snapshot().status).toBe("success");
    expect(store.snapshot().pages.at(-1)?.items[0]?.id).toBe(
      external("after-empty").id
    );
    if (!initial) {
      expect(store.snapshot().pages[0]).toBe(loaded);
    }
    store.dispose();
  });
}

test("a paid guide on a Bluesky-only page cannot strand the reader before the next cursor", async () => {
  const ad = {
    ...external("offer"),
    text: "Full pack is in the paid prompt engineering guide ($14.99)",
    externalLink: {
      url: "https://example.com/guide",
      title: "Paid digital guide",
      description: "USD 14.99",
    },
  };
  const responses = [
    { ...page, items: [ad] },
    { ...page, items: [external("visible")], cursor: "after" },
  ];
  const store = createBlueskyFeed("https://asm.test", "latest", () =>
    Promise.resolve(Response.json(responses.shift()))
  );
  await store.refresh();
  expect(store.snapshot().pages[0]?.items.map((post) => post.id)).toEqual([
    external("visible").id,
  ]);
  expect(store.snapshot().pages[0]?.cursor).toBe("after");
  store.dispose();
});

test("a recovered cursor overlapping the new-post pill admits each ID once", async () => {
  const fresh = external("overlap");
  const responses = [
    page,
    { ...page, items: [fresh, fresh] },
    { ...page, items: [fresh], cursor: null },
  ];
  const store = createBlueskyFeed("https://asm.test", "latest", () =>
    Promise.resolve(Response.json(responses.shift()))
  );
  await store.refresh();
  await store.probe();
  expect(store.snapshot().newItems).toEqual([fresh]);
  await store.fetchNext();
  expect(store.snapshot().newItems).toEqual([]);
  store.acceptNew();
  expect(store.snapshot().pages.flatMap((entry) => entry.items)).toEqual([
    ...page.items,
    fresh,
  ]);
  store.dispose();
});

test("a stalled background read respects the mixed deadline and keeps the cursor", async () => {
  const pending = Promise.withResolvers<Response>();
  const fetchPage = mock()
    .mockResolvedValueOnce(Response.json(page))
    .mockReturnValueOnce(pending.promise);
  const store = createBlueskyFeed(
    "https://asm.test",
    "latest",
    fetchPage,
    false,
    { timeoutMs: 30 }
  );
  await store.refresh();
  await store.probe();
  expect(store.snapshot().pages).toEqual([page]);
  await store.probe();
  expect(fetchPage).toHaveBeenCalledTimes(2);
  store.dispose();
  pending.resolve(Response.json(page));
}, 2000);

test("an empty feed publishes the first recovered window without a hidden pill", async () => {
  const responses = [{ ...page, cursor: null, items: [] }, page];
  const store = createBlueskyFeed("https://asm.test", "latest", () =>
    Promise.resolve(Response.json(responses.shift()))
  );
  await store.refresh();
  await store.probe();
  expect(store.snapshot().pages).toEqual([page]);
  expect(store.snapshot().newItems).toEqual([]);
  store.dispose();
});

test("deferred refresh retains the visible window and respects the upstream cooldown even with a cursor", async () => {
  const sourceStatus = {
    reason: "rate_limited",
    retryAt: Date.now() + 60_000,
  } as const;
  const fetchPage = mock()
    .mockResolvedValueOnce(Response.json(page))
    .mockResolvedValueOnce(
      Response.json({ ...page, items: [], cursor: "unavailable", sourceStatus })
    );
  const store = createBlueskyFeed("https://asm.test", "latest", fetchPage);
  await store.refresh();
  await store.refresh();
  await store.probe();
  await store.fetchNext();
  expect(fetchPage).toHaveBeenCalledTimes(2);
  expect(store.snapshot().pages).toEqual([page]);
  expect(store.snapshot().sourceStatus).toEqual(sourceStatus);
  expect(store.snapshot().status).toBe("success");
  store.dispose();
});

test("a partial continuation retains returned posts and its original recovery cursor", async () => {
  const partial = external("partial");
  const sourceStatus = {
    reason: "upstream_unavailable",
    retryAt: Date.now() - 1,
  };
  const responses = [
    page,
    { ...page, cursor: null, items: [partial], sourceStatus },
    page,
    { ...page, cursor: null, items: [partial, external("remaining")] },
  ];
  const store = createBlueskyFeed("https://asm.test", "latest", () =>
    Promise.resolve(Response.json(responses.shift()))
  );
  await store.refresh();
  await store.fetchNext();
  expect(store.snapshot().pages.at(-1)?.cursor).toBe(page.cursor);
  expect(store.snapshot().pages.at(-1)?.items).toEqual([partial]);
  await store.probe();
  await store.fetchNext();
  expect(store.snapshot().pages.flatMap((entry) => entry.items)).toEqual([
    ...page.items,
    partial,
    external("remaining"),
  ]);
  store.dispose();
});

test("mobile Gusts paint sparse exact matches immediately and continue into the active profile's related inventory", async () => {
  const queries: URLSearchParams[] = [];
  const store = createBlueskyFeed(
    "https://asm.test",
    "personalized",
    (url) => {
      const query = new URL(url).searchParams;
      queries.push(query);
      const id = query.has("level") ? "neighbor" : "exact";
      return Promise.resolve(
        Response.json({ ...page, cursor: null, items: [external(id)] })
      );
    },
    false,
    { content: "video", maximumLevel: 1 }
  );
  await store.refresh();
  expect(queries).toHaveLength(1);
  expect(store.snapshot().pages[0]?.nextPosition?.level).toBe(1);
  await store.fetchNext();
  await store.fetchNext();
  expect(queries).toHaveLength(2);
  expect(queries[1]?.get("level")).toBe("1");
  expect(
    store
      .snapshot()
      .pages.flatMap((entry) => entry.items.map((item) => item.id))
  ).toEqual([external("exact").id, external("neighbor").id]);
  store.dispose();
});

test.each([true, false])(
  "an untouched preview yields to live posts with overlap %s",
  async (overlap) => {
    const response = Promise.withResolvers<Response>();
    const store = createBlueskyFeed(
      "https://asm.test",
      "latest",
      () => response.promise
    );
    const saved = external("old");
    const items = [external("fresh"), overlap ? saved : external("different")];
    store.activate(0);
    store.showPreview([saved], () => true);
    response.resolve(Response.json({ ...page, items }));
    await Bun.sleep(0);
    expect(store.snapshot().pages[0].items).toEqual(items);
    expect(store.snapshot().newItems).toEqual([]);
    store.dispose();
  }
);

test("a scroll during a delayed opening protects the exposed preview", async () => {
  let untouched = true;
  const response = Promise.withResolvers<Response>();
  const store = createBlueskyFeed(
    "https://asm.test",
    "latest",
    () => response.promise
  );
  const saved = external("saved");
  store.activate();
  store.showPreview([saved], () => untouched);
  untouched = false;
  response.resolve(Response.json(page));
  await Bun.sleep(0);
  expect(store.snapshot().pages[0].items).toEqual([saved]);
  expect(store.snapshot().newItems).toEqual(page.items);
  store.dispose();
});

test("a tail that overlaps a locally accepted probe keeps one copy and its cursor", async () => {
  const fresh = external("arrived");
  const tail = external("tail");
  const response = Promise.withResolvers<Response>();
  const responses = [
    Response.json(page),
    Response.json({ ...page, items: [fresh] }),
  ];
  const store = createBlueskyFeed("https://asm.test", "latest", () =>
    Promise.resolve(responses.shift() ?? response.promise)
  );
  await store.refresh();
  await store.probe();
  const read = store.fetchNext();
  store.acceptNew();
  store.acceptNew();
  expect(store.snapshot().pages[0].items[0]).toEqual(fresh);
  response.resolve(
    Response.json({ ...page, items: [fresh, tail], cursor: "later" })
  );
  await read;
  expect(store.snapshot().pages.flatMap((p) => p.items)).toEqual([
    fresh,
    ...page.items,
    tail,
  ]);
  expect(store.snapshot().pages.at(-1)?.cursor).toBe("later");
  store.dispose();
});

test("pulling one card leaves the rest queued until the pill is pressed", async () => {
  const response = Promise.withResolvers<Response>();
  const store = createBlueskyFeed(
    "https://asm.test",
    "latest",
    () => response.promise
  );
  const saved = external("saved");
  const nearest = external("nearest");
  const newest = external("newest");
  try {
    store.activate(0);
    store.showPreview([saved]);
    response.resolve(
      Response.json({ ...page, items: [newest, nearest, saved] })
    );
    await Bun.sleep(0);
    store.acceptNew(new Set([nearest.id]));
    store.acceptNew(new Set([nearest.id]));
    expect(store.snapshot().pages[0]?.items).toEqual([nearest, saved]);
    expect(store.snapshot().newItems).toEqual([newest]);
    store.acceptNew();
    expect(store.snapshot().pages[0]?.items).toEqual([newest, nearest, saved]);
  } finally {
    store.dispose();
  }
});

const openingContext = {
  openWithLatest: true,
  surface: "home",
  mixed: true,
} as const;

test("a fresh opening is bounded, unique, and retains the personalized continuation", async () => {
  const calls: URL[] = [];
  const recent = [2, 1, 5, 3, 4, 5].map((day) => ({
    ...external(String(day)),
    createdAt: `2026-11-0${day}T00:00:00Z`,
  }));
  const store = createBlueskyFeed(
    "https://asm.test",
    "personalized",
    (url) => {
      const query = new URL(url);
      calls.push(query);
      return Promise.resolve(
        Response.json(
          query.searchParams.get("mode") === "latest"
            ? { ...page, items: [...recent, ...page.items], cursor: "other" }
            : page
        )
      );
    },
    false,
    openingContext
  );
  store.activate();
  await Bun.sleep(10);
  expect(calls.length).toBe(2);
  expect(calls.filter((url) => url.searchParams.has("refresh"))).toHaveLength(
    1
  );
  expect(store.snapshot().pages[0]?.items.map((item) => item.id)).toEqual(
    ["5", "4", "3", "baseline"].map((id) => external(id).id)
  );
  expect(store.snapshot().pages[0]?.cursor).toBe("next");
  expect(store.snapshot().newItems).toHaveLength(0);
  store.dispose();
});

test("a slow freshness check is cancelled without a late replacement", async () => {
  const slow = Promise.withResolvers<Response>();
  const signals: AbortSignal[] = [];
  const store = createBlueskyFeed(
    "https://asm.test",
    "personalized",
    (url, init) => {
      if (url.includes("mode=latest") && init.signal) {
        signals.push(init.signal);
        return slow.promise;
      }
      return Promise.resolve(Response.json(page));
    },
    false,
    openingContext
  );
  store.activate();
  await Bun.sleep(170);
  expect(signals[0]?.aborted).toBe(true);
  const settled = store.snapshot();
  expect(settled.pages[0]?.items).toEqual(page.items);
  slow.resolve(Response.json({ ...page, items: [external("late")] }));
  await Bun.sleep(1);
  expect(store.snapshot()).toBe(settled);
  store.dispose();
});

test("a touched opening preview receives fresh items only in its queue", async () => {
  const fresh = { ...external("fresh"), createdAt: "2026-11-11T00:00:00Z" };
  const store = createBlueskyFeed(
    "https://asm.test",
    "personalized",
    (url) =>
      Promise.resolve(
        Response.json(
          url.includes("mode=latest") ? { ...page, items: [fresh] } : page
        )
      ),
    false,
    openingContext
  );
  store.activate();
  store.showPreview([external("reading")], () => false);
  await Bun.sleep(10);
  expect(store.snapshot().pages[0]?.items).toEqual([external("reading")]);
  expect(store.snapshot().newItems).toEqual([fresh, ...page.items]);
  store.dispose();
});

test("the extra opening read stays out of Explore, Following, unmixed and explicit refreshes", async () => {
  const requests: URL[] = [];
  const read = (url: string) => {
    requests.push(new URL(url));
    return Promise.resolve(Response.json(page));
  };
  await Promise.all(
    [
      { ...openingContext, surface: "explore" as const },
      { ...openingContext, mixed: false },
      { ...openingContext, openWithLatest: false },
    ].map(async (context) => {
      const store = createBlueskyFeed(
        "https://asm.test",
        "personalized",
        read,
        false,
        context
      );
      store.activate();
      await Bun.sleep(0);
      store.dispose();
    })
  );
  const following = createBlueskyFeed(
    "https://asm.test",
    "personalized",
    read,
    true,
    openingContext
  );
  following.activate();
  await Bun.sleep(0);
  following.dispose();
  const home = createBlueskyFeed(
    "https://asm.test",
    "personalized",
    read,
    false,
    openingContext
  );
  await home.refresh();
  home.dispose();
  expect(requests).toHaveLength(5);
  expect(
    requests.some((url) => url.searchParams.get("mode") === "latest")
  ).toBe(false);
});

test("pausing while the ranked read is pending cancels both opening requests", async () => {
  const pending = Promise.withResolvers<Response>();
  const signals: AbortSignal[] = [];
  const store = createBlueskyFeed(
    "https://asm.test",
    "personalized",
    (_url, init) => {
      if (init.signal) {
        signals.push(init.signal);
      }
      return pending.promise;
    },
    false,
    openingContext
  );
  store.activate();
  store.pause();
  await Bun.sleep(0);
  expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
  pending.resolve(Response.json(page));
  await Bun.sleep(0);
  expect(store.snapshot().pages).toHaveLength(0);
  store.dispose();
});

test("a recent comment on an old quote cannot hide a fresher visible lead from Latest", async () => {
  const original = external("original");
  const quoted = {
    ...external("comment"),
    quote: original,
    createdAt: "2026-12-30T20:00:00Z",
  };
  const recent = { ...external("recent"), createdAt: "2026-12-30T19:59:00Z" };
  const store = createBlueskyFeed(
    "https://asm.test",
    "personalized",
    (url) =>
      Promise.resolve(
        Response.json({
          ...page,
          items: url.includes("mode=latest") ? [recent] : [quoted],
        })
      ),
    false,
    openingContext
  );
  store.activate();
  await Bun.sleep(0);
  expect(store.snapshot().pages[0]?.items).toEqual([recent, quoted]);
  store.dispose();
});

test("a failed Latest check leaves the ranked opening usable", async () => {
  const store = createBlueskyFeed(
    "https://asm.test",
    "personalized",
    (url) =>
      Promise.resolve(
        url.includes("mode=latest")
          ? new Response(null, { status: 403 })
          : Response.json(page)
      ),
    false,
    openingContext
  );
  store.activate();
  await Bun.sleep(0);
  expect(store.snapshot().pages[0]?.items).toEqual(page.items);
  expect(store.snapshot().error).toBeNull();
  store.dispose();
});

test("a fresh held destination survives older backfill and matches the locally admitted lead", async () => {
  const old = external("backfill");
  const quoted = {
    ...external("quote"),
    quote: old,
    createdAt: "2026-11-05T12:00:00Z",
  };
  const recent = { ...external("recent"), createdAt: "2026-11-05T11:58:00Z" };
  const nearest = external("nearest");
  const store = createBlueskyFeed(
    "https://asm.test",
    "personalized",
    () => Promise.resolve(Response.json({ ...page, items })),
    false,
    openingContext
  );
  let { items } = page;
  store.activate();
  await Bun.sleep(0);
  items = [quoted, recent, nearest];
  await store.probe();
  expect(store.snapshot().newItems).toEqual([recent, quoted, nearest]);
  items = [old, recent];
  await store.probe();
  expect(store.snapshot().newItems).toEqual([recent, old, quoted, nearest]);
  expect(store.snapshot().pages[0]?.items).toEqual(page.items);
  store.acceptNew(new Set([nearest.id]));
  expect(store.snapshot().newItems.map((item) => item.id)).toEqual([
    recent.id,
    old.id,
    quoted.id,
  ]);
  store.acceptNew();
  expect(store.snapshot().pages[0]?.items).toEqual([
    recent,
    old,
    quoted,
    nearest,
    ...page.items,
  ]);
  store.dispose();
});

test("a repeated probe row is held once and accepting a filtered set cannot prepend hidden rows", async () => {
  let opening = true;
  const old = external("seen");
  const next = external("next");
  const store = createBlueskyFeed("https://asm.test", "latest", () =>
    Promise.resolve(
      Response.json(opening ? page : { ...page, items: [next, next, old] })
    )
  );
  try {
    store.activate();
    await Bun.sleep(0);
    opening = false;
    await store.probe();
    await store.probe();
    expect(store.snapshot().newItems.map((item) => item.id)).toEqual([
      next.id,
      old.id,
    ]);
    store.acceptNew(new Set([next.id]));
    expect(store.snapshot().pages[0]?.items).toEqual([next, ...page.items]);
    expect(store.snapshot().newItems).toEqual([old]);
  } finally {
    store.dispose();
  }
});

test("a restored Home tail continues where reading stopped while fresh rows wait in the pill", async () => {
  const { continuationAfter } = await import("./bluesky-feed");
  const old = external("tail");
  const fresh = external("new");
  const overlap = external("overlap");
  const updated = { ...overlap, text: "updated" };
  const older = external("older");
  continuationAfter.set(old, { cursor: "saved-tail" });
  const cursors: (string | null)[] = [];
  const store = createBlueskyFeed(
    "https://asm.test",
    "latest",
    (url) => {
      const cursor = new URL(url).searchParams.get("cursor");
      cursors.push(cursor);
      return Promise.resolve(
        Response.json(
          cursor
            ? { ...page, items: [older], cursor: null }
            : { ...page, items: [fresh, updated] }
        )
      );
    },
    false,
    { surface: "home" }
  );
  try {
    store.showPreview([overlap, old], () => false);
    store.activate(0);
    await Bun.sleep(0);
    expect(store.snapshot().pages[0].items).toEqual([updated, old]);
    expect(store.snapshot().newItems).toEqual([fresh]);
    await store.fetchNext();
    expect(cursors).toEqual([null, "saved-tail"]);
    expect(store.snapshot().pages.flatMap((item) => item.items)).toEqual([
      updated,
      old,
      older,
    ]);
  } finally {
    store.dispose();
  }
});
