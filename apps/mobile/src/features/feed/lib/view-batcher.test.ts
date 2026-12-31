import { describe, expect, test } from "bun:test";

import { ViewBatcher } from "./view-batcher";

const OPTIONS = { apiBase: "https://api.test", viewerId: "reader" };

function recorder() {
  const batches: string[][] = [];
  const submit = (postIds: string[]) => {
    batches.push([...postIds]);
    return Promise.resolve(Object.fromEntries(postIds.map((id) => [id, 1])));
  };
  return { batches, submit };
}

describe("ViewBatcher", () => {
  test("counts a post once per session, not once per scroll pass", async () => {
    const { batches, submit } = recorder();
    const batcher = new ViewBatcher(submit);

    batcher.mark("post-1", OPTIONS);
    await batcher.flush();

    // Scrolling back up re-marks the same post. The server already recorded it
    // for this viewer, so this must not produce another request.
    batcher.mark("post-1", OPTIONS);
    await batcher.flush();

    expect(batches).toEqual([["post-1"]]);
  });

  test("still counts a post the viewer has not seen yet", async () => {
    const { batches, submit } = recorder();
    const batcher = new ViewBatcher(submit);

    batcher.mark("post-1", OPTIONS);
    batcher.mark("post-2", OPTIONS);
    await batcher.flush();

    expect(batches).toEqual([["post-1", "post-2"]]);
  });

  test("a failed batch stays eligible for the retry", async () => {
    let attempts = 0;
    const submit = (_postIds: string[]) => {
      attempts += 1;
      if (attempts === 1) {
        return Promise.reject(new Error("offline"));
      }
      return Promise.resolve({});
    };
    const batcher = new ViewBatcher(submit);

    batcher.mark("post-1", OPTIONS);
    await batcher.flush();
    // The id was requeued rather than retired, so re-marking it is not
    // suppressed and the view is not silently lost.
    batcher.mark("post-1", OPTIONS);
    await batcher.flush();

    expect(attempts).toBe(2);
  });

  test("the counted set is bounded", async () => {
    const { submit } = recorder();
    const batcher = new ViewBatcher(submit, { maxCounted: 2 });

    batcher.mark("a", OPTIONS);
    await batcher.flush();
    batcher.mark("b", OPTIONS);
    await batcher.flush();
    batcher.mark("c", OPTIONS);
    await batcher.flush();

    // "a" aged out, so it can be counted again; the newer ids stay retired.
    batcher.mark("b", OPTIONS);
    await batcher.flush();
    expect(batcher.size).toBe(0);
  });
});

test("view batches read renewed cookies at flush time rather than scroll time", async () => {
  let cookie = "old";
  const sent: (string | undefined)[] = [];
  const batcher = new ViewBatcher((_ids, options) => {
    sent.push(options.cookie);
    return Promise.resolve({});
  });
  batcher.mark("p1", {
    ...OPTIONS,
    getCookie: () => Promise.resolve(cookie),
  });
  cookie = "renewed";
  await batcher.flush();
  expect(sent).toEqual(["renewed"]);
});

test("a slow batch cannot overlap the next view batch", async () => {
  const response = Promise.withResolvers<Record<string, number>>();
  const batches: string[][] = [];
  const batcher = new ViewBatcher((ids) => {
    batches.push(ids);
    return batches.length === 1 ? response.promise : Promise.resolve({});
  });
  batcher.mark("p1", OPTIONS);
  const first = batcher.flush();
  batcher.mark("p2", OPTIONS);
  await batcher.flush();
  expect(batches).toEqual([["p1"]]);
  response.resolve({ p1: 1 });
  await first;
  await batcher.flush();
  expect(batches).toEqual([["p1"], ["p2"]]);
});

test("view reconciliation reaches independent Gust and post-detail subscribers", async () => {
  const batcher = new ViewBatcher(() =>
    Promise.resolve({ gust: 42, post: 18 })
  );
  let notifications = 0;
  const off = batcher.subscribe(() => {
    notifications += 1;
  });
  batcher.mark("gust", OPTIONS);
  batcher.mark("post", OPTIONS);
  await batcher.flush();
  expect(batcher.count("gust", 3)).toBe(42);
  expect(batcher.count("post", 2)).toBe(18);
  expect(batcher.count("post", 20)).toBe(20);
  expect(notifications).toBe(1);
  off();
  batcher.mark("another", OPTIONS);
  await batcher.flush();
  expect(notifications).toBe(1);
});

test("the client can refresh a displayed count after fifteen minutes", async () => {
  let now = 0;
  const { batches, submit } = recorder();
  const batcher = new ViewBatcher(submit, { now: () => now });
  batcher.mark("gust", OPTIONS);
  await batcher.flush();
  now = 15 * 60 * 1000 - 1;
  batcher.mark("gust", OPTIONS);
  await batcher.flush();
  expect(batches).toHaveLength(1);
  now += 1;
  batcher.mark("gust", OPTIONS);
  await batcher.flush();
  expect(batches).toHaveLength(2);
});

test("sign-out resets counted ids and ignores a late response from the previous account", async () => {
  const response = Promise.withResolvers<Record<string, number>>();
  const batcher = new ViewBatcher(() => response.promise);
  batcher.mark("post", OPTIONS);
  const request = batcher.flush();
  batcher.reset();
  response.resolve({ post: 12 });
  await request;
  expect(batcher.count("post", 0)).toBe(0);
  batcher.mark("post", OPTIONS);
  expect(batcher.size).toBe(1);
  await batcher.flush();
  expect(batcher.count("post", 0)).toBe(12);
});

test("Home and community visibility share one signed-in batch and only retire confirmed rows", async () => {
  const sent: string[][] = [];
  const batcher = new ViewBatcher((ids) => {
    sent.push(ids);
    return Promise.resolve({ shared: 17, unrelated: 4 });
  });
  batcher.markVisible(["guest-only"], undefined, OPTIONS);
  expect(batcher.size).toBe(0);
  batcher.markVisible(["shared"], "reader", OPTIONS);
  batcher.markVisible(["shared", "unconfirmed"], "reader", OPTIONS);
  expect(await batcher.flush()).toEqual({ shared: 17 });
  batcher.markVisible(["shared", "unconfirmed"], "reader", OPTIONS);
  await batcher.flush();
  expect(sent).toEqual([["shared", "unconfirmed"], ["unconfirmed"]]);
  expect(batcher.count("unrelated", 0)).toBe(0);
});

test("changing readers discards queued visibility before using a fresh cookie", async () => {
  const sent: unknown[] = [];
  const batcher = new ViewBatcher((ids, { viewerId }) => {
    sent.push({ ids, viewerId });
    return Promise.resolve({});
  });
  batcher.markVisible(["old"], "first", OPTIONS);
  batcher.markVisible(["new"], "second", OPTIONS);
  await batcher.flush();
  expect(sent).toEqual([{ ids: ["new"], viewerId: "second" }]);
});

test("direct Gust and detail observations cannot inherit a later reader", async () => {
  const { batches, submit } = recorder();
  const batcher = new ViewBatcher(submit);
  batcher.mark("guest-gust", { ...OPTIONS, viewerId: "" });
  expect(batcher.size).toBe(0);
  batcher.mark("first-detail", OPTIONS);
  batcher.markVisible([], undefined, OPTIONS);
  expect(batcher.size).toBe(0);
  batcher.mark("next-gust", { ...OPTIONS, viewerId: "second" });
  batcher.markVisible(["next-feed"], "second", OPTIONS);
  await batcher.flush();
  expect(batches).toEqual([["next-gust", "next-feed"]]);
});

test("a reader switch while getting the cookie discards the old batch before submission", async () => {
  const cookie = Promise.withResolvers<string>();
  const { batches, submit } = recorder();
  const batcher = new ViewBatcher(submit);
  batcher.mark("first-gust", { ...OPTIONS, getCookie: () => cookie.promise });
  const first = batcher.flush();
  batcher.syncViewer("second");
  batcher.mark("second-detail", { ...OPTIONS, viewerId: "second" });
  cookie.resolve("second-cookie");
  await first;
  await batcher.flush();
  expect(batches).toEqual([["second-detail"]]);
});

test("a service restart can span more than four attempts without losing the batch", async () => {
  let offline = true;
  const batcher = new ViewBatcher((ids) =>
    offline
      ? Promise.reject(new Error("offline"))
      : Promise.resolve(Object.fromEntries(ids.map((id) => [id, 7])))
  );
  batcher.mark("post", OPTIONS);
  await batcher.flush();
  await batcher.flush();
  await batcher.flush();
  await batcher.flush();
  expect(batcher.size).toBe(1);
  offline = false;
  expect(await batcher.flush()).toEqual({ post: 7 });
  expect(batcher.size).toBe(0);
});

test("pending mobile observations are bounded and expire during prolonged outages", async () => {
  let now = 0;
  const { batches, submit } = recorder();
  const batcher = new ViewBatcher(submit, { now: () => now });
  batcher.markVisible(
    Array.from({ length: 550 }, (_, i) => String(i)),
    "reader",
    OPTIONS
  );
  expect(batcher.size).toBe(500);
  now += 15 * 60_000;
  batcher.mark("new", OPTIONS);
  await batcher.flush();
  expect(batches).toEqual([["new"]]);
  expect(batcher.size).toBe(0);
});

test("a cold process resumes only fresh observations with the same API and account", async () => {
  let now = 0;
  const { batches, submit } = recorder();
  let snapshot: Awaited<
    ReturnType<import("./view-snapshot").ViewStorage["read"]>
  >;
  const storage: import("./view-snapshot").ViewStorage = {
    read: () => Promise.resolve(snapshot),
    write: (data) => {
      snapshot = data;
      return Promise.resolve();
    },
  };
  const options = { storage, now: () => now };
  const first = new ViewBatcher(
    () => Promise.reject(new Error("offline")),
    options
  );
  first.mark("expired", OPTIONS);
  now = 15 * 60_000;
  first.mark("pending", OPTIONS);
  await first.flush();
  await Bun.sleep(1);
  const saved = snapshot;
  expect(saved?.rows).toEqual([["pending", now]]);
  first.reset();
  await Bun.sleep(1);
  expect(snapshot).toBeUndefined();
  const replay = async (viewer: typeof OPTIONS) => {
    snapshot = saved;
    const next = new ViewBatcher(submit, options);
    await next.resume(viewer);
    await next.flush();
    await Bun.sleep(1);
    expect(snapshot).toBeUndefined();
  };
  await replay({ ...OPTIONS, viewerId: "other" });
  await replay({ ...OPTIONS, apiBase: "other" });
  await replay(OPTIONS);
  expect(batches).toEqual([["pending"]]);
});

test("only unresolved observations survive a partial acknowledgement", async () => {
  const batches: string[][] = [];
  const batcher = new ViewBatcher((ids) => {
    batches.push(ids);
    return Promise.resolve<Record<string, number | null>>(
      batches.length === 1
        ? { found: 0, deleted: null, invalid: -1, extra: 42 }
        : { missing: 2, invalid: 3 }
    );
  });
  batcher.markVisible(
    ["found", "deleted", "missing", "invalid"],
    "reader",
    OPTIONS
  );
  expect(await batcher.flush()).toEqual({ found: 0 });
  expect(batcher.size).toBe(2);
  expect(await batcher.flush()).toEqual({ missing: 2, invalid: 3 });
  expect(batches[1]).toEqual(["missing", "invalid"]);
  expect(batcher.size).toBe(0);
});

test("late acknowledgements cannot retire a newer observation of the same post", async () => {
  let now = 1;
  const response = Promise.withResolvers<Record<string, number>>();
  const batcher = new ViewBatcher(() => response.promise, { now: () => now });
  batcher.mark("post", OPTIONS);
  const first = batcher.flush();
  now += 15 * 60_000;
  batcher.mark("post", OPTIONS);
  response.resolve({ post: 1 });
  await first;
  expect(batcher.size).toBe(1);
  expect(batcher.count("post", 0)).toBe(0);
  batcher.reset();
});

test("pending work cannot cross API origins with identical viewer IDs", async () => {
  const { batches, submit } = recorder();
  const batcher = new ViewBatcher(submit);
  batcher.mark("old", OPTIONS);
  batcher.mark("new", { ...OPTIONS, apiBase: "https://other.test" });
  await batcher.flush();
  expect(batches).toEqual([["new"]]);
});
