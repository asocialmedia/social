import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";

import {
  feedHeadIdIsChangeSignal,
  fetchCaptionsVtt,
  fetchFeedHead,
  fetchFeedHeadId,
  fetchFeedPage,
  isRankedFeed,
  submitShareClick,
  submitViewBatch,
  submitVote,
} from "./feed-api";
import { parseWebVttCues } from "./transcript-cues";

// The new-content probe runs every 45 seconds per open client, so what it costs
// when nothing has happened is the whole point of these: a page of twenty
// viewer-resolved posts, or one row.
function jsonResponse(payload: unknown): Response {
  return Response.json(payload, {
    headers: { "content-type": "application/json" },
    status: 200,
  });
}

function recordingFetch(body: unknown) {
  const calls: string[] = [];
  const baseFetch = ((input: RequestInfo | URL) => {
    calls.push(String(input));
    return Promise.resolve(jsonResponse(body));
  }) as unknown as typeof fetch;
  return { baseFetch, calls };
}

const OPTIONS = { apiBase: "https://api.test" };

test("native response clones keep multilingual WebVTT and feed JSON readable", async () => {
  // Expo installs its fetch implementation but keeps React Native's Response constructor.
  const nativeRequire = createRequire(
    import.meta.resolve("react-native/package.json")
  );
  const native = nativeRequire("whatwg-fetch") as Pick<
    typeof globalThis,
    "Response"
  >;
  const original = globalThis.Response;
  const text = "こんにちは नमस्ते مرحبًا café 🎬";
  const track = `WEBVTT\n\n00:01.000 --> 00:04.000\n${text}\n`;
  const baseFetch = ((input: RequestInfo | URL) => {
    const captions = String(input).includes("captions=1");
    const content = captions
      ? track
      : JSON.stringify({ posts: [{ id: "p1", content: text }] });
    return Promise.resolve(
      new original(new TextEncoder().encode(content), {
        headers: {
          "content-type": captions
            ? "text/vtt; charset=utf-8"
            : "application/json",
        },
      })
    );
  }) as typeof fetch;
  try {
    globalThis.Response = native.Response;
    const options = { ...OPTIONS, baseFetch };
    const [inline, fullscreen, page] = await Promise.all([
      fetchCaptionsVtt("clip", options),
      fetchCaptionsVtt("clip", options),
      fetchFeedPage("latest", null, options),
    ]);
    expect(inline).toBe(track);
    expect(parseWebVttCues(fullscreen ?? "")).toEqual([
      { start: 1, end: 4, text },
    ]);
    expect(page.posts[0]?.content).toBe(text);
  } finally {
    globalThis.Response = original;
  }
});

test("ASM eddies on Bluesky use the external vote store for votes and undo", async () => {
  const { baseFetch, calls } = recordingFetch({ aura: 2, userVote: 1 });
  const options = { ...OPTIONS, baseFetch };
  await submitVote(
    "at://did:plc:author/app.bsky.feed.post/key",
    1,
    false,
    options,
    "eddie"
  );
  await submitVote(
    "at://did:plc:author/app.bsky.feed.post/key",
    0,
    true,
    options,
    "eddie"
  );
  await submitVote("native", 1, false, options, "eddie");
  expect(calls).toEqual([
    "https://api.test/api/comments/eddie/vote?external=1",
    "https://api.test/api/comments/eddie/vote?external=1",
    "https://api.test/api/comments/eddie/vote",
  ]);
});

test("a stalled response body cannot leave native feed pagination loading forever", async () => {
  let aborted = false;
  const baseFetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        init?.signal?.addEventListener(
          "abort",
          () => {
            aborted = true;
            controller.error(new DOMException("Aborted", "AbortError"));
          },
          { once: true }
        );
      },
    });
    return Promise.resolve(new Response(body));
  }) as typeof fetch;
  await expect(
    fetchFeedPage("latest", "next", { ...OPTIONS, baseFetch, timeoutMs: 10 })
  ).rejects.toMatchObject({ name: "RequestTimeoutError" });
  expect(aborted).toBe(true);
});

// A feed route that is down. The probe swallows this; the helper still has to
// reject rather than report an empty head as "nothing new".
const failingFetch = (() =>
  Promise.resolve(
    new Response("nope", { status: 503 })
  )) as unknown as typeof fetch;

describe("fetchFeedHeadId", () => {
  test("asks the route for a single row on the variants that support it", async () => {
    const { baseFetch, calls } = recordingFetch({ posts: [{ id: "p-1" }] });

    const id = await fetchFeedHeadId("latest", { ...OPTIONS, baseFetch });

    expect(id).toBe("p-1");
    expect(calls[0]).toBe("https://api.test/api/posts/latest?take=1");
  });

  test("does not add a parameter a route would ignore", async () => {
    // trending and following do not read ?take=, so sending it would imply a
    // cheap probe that is not actually cheap.
    const { baseFetch, calls } = recordingFetch({ posts: [{ id: "p-1" }] });
    const variants = [
      ["trending", "/api/posts/trending"],
      ["following", "/api/posts/following"],
    ] as const;

    const ids = await Promise.all(
      variants.map(([variant]) =>
        fetchFeedHeadId(variant, { ...OPTIONS, baseFetch })
      )
    );

    expect(ids).toEqual(["p-1", "p-1"]);
    expect(calls).toEqual([
      "https://api.test/api/posts/trending",
      "https://api.test/api/posts/following",
    ]);
  });

  test("does not take the one-row shortcut on a ranked feed", async () => {
    // /api/posts/for-you DOES read ?take=, but it orders by score: a post that
    // arrives now can land eighth, leaving the top row untouched. Asking for
    // one row there would make the probe report "nothing new" for exactly the
    // arrival it exists to catch.
    const { baseFetch, calls } = recordingFetch({ posts: [{ id: "p-1" }] });

    await fetchFeedHeadId("personalized", { ...OPTIONS, baseFetch });

    expect(calls[0]).toBe("https://api.test/api/posts/for-you");
    expect(feedHeadIdIsChangeSignal("personalized")).toBe(false);
    expect(feedHeadIdIsChangeSignal("latest")).toBe(true);
    expect(isRankedFeed("personalized")).toBe(true);
    expect(isRankedFeed("trending")).toBe(true);
    expect(isRankedFeed("latest")).toBe(false);
    expect(isRankedFeed("following")).toBe(false);
  });

  test("returns null when the viewer can see nothing, which is a real answer", async () => {
    const { baseFetch } = recordingFetch({ posts: [] });
    expect(
      await fetchFeedHeadId("latest", { ...OPTIONS, baseFetch })
    ).toBeNull();
  });

  test("survives a malformed payload instead of throwing", async () => {
    const { baseFetch } = recordingFetch({ posts: "not-an-array" });
    expect(
      await fetchFeedHeadId("latest", { ...OPTIONS, baseFetch })
    ).toBeNull();
  });

  test("rejects on a failed request, so the probe can stay silent about it", async () => {
    await expect(
      fetchFeedHeadId("latest", { ...OPTIONS, baseFetch: failingFetch })
    ).rejects.toThrow("Feed request failed (503)");
  });

  test("still returns a whole page from fetchFeedHead, for the fetch-on-change tier", async () => {
    const { baseFetch, calls } = recordingFetch({
      posts: [{ id: "p-1" }, { id: "p-2" }],
    });

    const posts = await fetchFeedHead("latest", { ...OPTIONS, baseFetch });

    expect(posts).toHaveLength(2);
    expect(calls[0]).toBe("https://api.test/api/posts/latest");
  });
});

describe("submitShareClick", () => {
  test("posts the platform to the click counter like web's trackClick", async () => {
    const calls: { body: unknown; method: string; url: string }[] = [];
    const baseFetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        body: init?.body,
        method: init?.method ?? "GET",
        url: String(input),
      });
      return Promise.resolve(jsonResponse({ clicks: 1 }));
    }) as unknown as typeof fetch;
    await submitShareClick("post 1", "facebook", { ...OPTIONS, baseFetch });
    expect(calls).toEqual([
      {
        body: '{"platform":"facebook"}',
        method: "POST",
        url: "https://api.test/api/posts/post%201/share/click",
      },
    ]);
  });

  test("a failed counter rejects so the caller can log it", async () => {
    await expect(
      submitShareClick("p", "x", { ...OPTIONS, baseFetch: failingFetch })
    ).rejects.toThrow("503");
  });
});

test("filtered pages advance without another scroll and stop on cursor cycles", async () => {
  const replies = [
    { posts: [], nextCursor: "b" },
    { posts: [{ id: "visible" }], nextCursor: "a" },
  ];
  const baseFetch = (() =>
    jsonResponse(replies.shift())) as unknown as typeof fetch;
  expect(
    await fetchFeedPage("latest", "a", { ...OPTIONS, baseFetch })
  ).toMatchObject({
    posts: [{ id: "visible" }],
    nextCursor: null,
  });
});

test("sparse feeds retain a continuation after three reads", async () => {
  let count = 0;
  const baseFetch = (() =>
    jsonResponse({
      posts: [],
      nextCursor: String((count += 1)),
    })) as unknown as typeof fetch;
  const page = await fetchFeedPage("latest", null, { ...OPTIONS, baseFetch });
  expect(page.nextCursor).toBe("3");
  expect(count).toBe(3);
});

test("a filtered latest head probes through its cursor without losing scope", async () => {
  const calls: string[] = [];
  const baseFetch = ((url: RequestInfo | URL) => {
    calls.push(String(url));
    return Promise.resolve(
      jsonResponse(
        calls.length === 1
          ? { posts: [], nextCursor: "hidden+row" }
          : { posts: [{ id: "arrival" }] }
      )
    );
  }) as unknown as typeof fetch;
  const id = await fetchFeedHeadId("latest", {
    ...OPTIONS,
    baseFetch,
    network: { locale: "hi-IN", profile: "main", scope: "reader" },
  });
  expect(id).toBe("arrival");
  expect(calls).toHaveLength(2);
  expect(new URL(calls[0] ?? "").searchParams.get("refresh")).toBe("1");
  const next = new URL(calls[1] ?? "");
  expect(next.searchParams.has("refresh")).toBe(false);
  expect(next.searchParams.get("cursor")).toBe("hidden+row");
  expect(next.searchParams.get("locale")).toBe("hi-IN");
  expect(next.searchParams.get("network")).toBe("reader");
});

test("only explicit Latest head reads bypass the network head cache", async () => {
  const { calls, baseFetch } = recordingFetch({ posts: [] });
  const options = {
    ...OPTIONS,
    baseFetch,
    network: { locale: "en", profile: "default", scope: "guest" },
  };
  await fetchFeedPage("latest", null, options);
  await fetchFeedHead("latest", options);
  await fetchFeedPage("latest", null, { ...options, refreshHead: true });
  await fetchFeedPage("latest", "next", { ...options, refreshHead: true });
  expect(calls.map((url) => new URL(url).searchParams.get("refresh"))).toEqual([
    null,
    "1",
    "1",
    null,
  ]);
});

test("archive continuation bypasses network ranking and keeps opaque cursors", async () => {
  const { baseFetch, calls } = recordingFetch({ posts: [], nextCursor: null });
  await fetchFeedPage("latest", "abc+123", {
    ...OPTIONS,
    baseFetch,
    archive: true,
    network: { locale: "en", profile: "default", scope: "all" },
  });
  expect(calls).toEqual([
    "https://api.test/api/posts/latest?archive=1&cursor=abc%2B123",
  ]);
});

test("a promotional page from an older server advances to the next readable post", async () => {
  const replies = [
    {
      posts: [
        {
          id: "supplier",
          content: "Industrial tape supplier https://maps.app.goo.gl/example",
        },
      ],
      nextCursor: "more",
    },
    { posts: [{ id: "normal", content: "A good day" }], nextCursor: "after" },
  ];
  const baseFetch = (() =>
    jsonResponse(replies.shift())) as unknown as typeof fetch;
  expect(
    await fetchFeedPage("latest", null, { ...OPTIONS, baseFetch })
  ).toMatchObject({ posts: [{ id: "normal" }], nextCursor: "after" });
});

test("view acknowledgements distinguish a zero count, unavailability and missing rows", async () => {
  const { baseFetch } = recordingFetch({
    results: { zero: 0, malformed: "3", negative: -1, extra: 17 },
    unavailableIds: ["gone", "other"],
  });
  expect(
    await submitViewBatch(
      ["zero", "gone", "malformed", "negative", "pending"],
      {
        ...OPTIONS,
        baseFetch,
        viewerId: "reader",
      }
    )
  ).toEqual({ zero: 0, gone: null });
});
