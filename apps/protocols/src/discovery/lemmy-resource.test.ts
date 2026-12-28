import { expect, test } from "bun:test";

import { createLemmyResource } from "./lemmy-resource";

const request = (params: string, seed = "lemmy.world") =>
  new Request(`http://localhost/v1/lemmy?seed=${seed}&${params}`);
const budget = { eval: () => Promise.resolve(0) };

test("a single v4 probe selects v3 on missing list, coalesces and caches public reads", async () => {
  const urls: string[] = [];
  const read = createLemmyResource(budget, undefined, (url, init) => {
    urls.push(url);
    expect(init.redirect).toBe("error");
    expect(new Headers(init.headers).has("authorization")).toBe(false);
    return Promise.resolve(
      url.includes("/v4/")
        ? new Response(null, { status: 404 })
        : Response.json({ communities: [] })
    );
  });
  const first = await Promise.all(
    Array.from({ length: 6 }, () => read(request("kind=directory")))
  );
  expect(first[0]).toEqual({ result: { communities: [] } });
  await read(request("kind=directory"));
  await read(request("kind=post&id=7"));
  expect(urls.map((url) => new URL(url).pathname)).toEqual([
    "/api/v4/community/list",
    "/api/v3/community/list",
    "/api/v3/post",
  ]);
});

test("v4 withdrawals never fall through to v3 and invalid targets never reach the transport", async () => {
  const urls: string[] = [];
  const read = createLemmyResource(budget, undefined, (url) => {
    urls.push(url);
    return Promise.resolve(
      url.includes("community/list")
        ? Response.json({ items: [] })
        : new Response(null, { status: 404 })
    );
  });
  expect(await read(request("kind=post&id=7"))).toEqual({ result: null });
  for (const bad of [
    request("kind=community&id=0"),
    request("kind=directory", "localhost"),
    request("kind=directory&url=https://example.org"),
    request("kind=curated&name=attacker"),
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- Check each malformed request independently.
    await expect(read(bad)).rejects.toMatchObject({ code: "invalid_input" });
  }
  expect(urls).toHaveLength(2);
  expect(
    urls.every((url) => url.startsWith("https://lemmy.world/api/v4/"))
  ).toBe(true);
});

test("rate limits isolate each seed, and failed budgets never start upstream I/O", async () => {
  let calls = 0;
  const fetchPage = (url: string) => {
    calls += 1;
    return Promise.resolve(
      url.includes("lemmy.world")
        ? new Response(null, { status: 429 })
        : Response.json({ items: [] })
    );
  };
  const read = createLemmyResource(budget, undefined, fetchPage);
  await expect(read(request("kind=directory"))).rejects.toMatchObject({
    code: "rate_limited",
  });
  await expect(read(request("kind=post&id=7"))).rejects.toMatchObject({
    code: "rate_limited",
  });
  await read(request("kind=directory", "lemmy.zip"));
  const denied = createLemmyResource(
    { eval: () => Promise.resolve(5) },
    undefined,
    fetchPage
  );
  await expect(denied(request("kind=directory"))).rejects.toMatchObject({
    code: "rate_limited",
  });
  expect(calls).toBe(2);
});
