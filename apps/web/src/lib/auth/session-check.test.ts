import { afterEach, expect, mock, spyOn, test } from "bun:test";

const headers = new Headers();
mock.module("next/headers", () => ({
  headers: () => Promise.resolve(headers),
}));
mock.module("next/server", () => ({ connection: () => Promise.resolve() }));
const { getSessionCheckFromApi, getSessionFromApi } = await import("./session");

afterEach(() => {
  mock.restore();
  headers.delete("cookie");
});

test("the session check preserves rate limits and never authenticates unavailable sessions", async () => {
  const transport = spyOn(globalThis, "fetch");
  transport
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "retry-after": "3" } })
    )
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "retry-after": "invalid" } })
    )
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(
      Response.json({ session: { id: "s" }, user: { id: "u" } })
    )
    .mockResolvedValueOnce(Response.json(null));
  expect(await getSessionCheckFromApi()).toEqual({ result: null });
  expect(transport).not.toHaveBeenCalled();
  headers.set("cookie", "session_token=fixture");
  expect(await getSessionCheckFromApi()).toEqual({
    status: 429,
    retryAfter: "3",
  });
  expect(await getSessionCheckFromApi()).toEqual({ status: 429 });
  expect(await getSessionCheckFromApi()).toEqual({ status: 503 });
  expect(await getSessionCheckFromApi()).toEqual({ status: 503 });
  expect(await getSessionCheckFromApi()).toEqual({ result: null });
  expect(await getSessionFromApi()).toBeNull();
  expect(await getSessionFromApi()).toMatchObject({ user: { id: "u" } });
  expect(await getSessionFromApi()).toBeNull();
  expect(transport).toHaveBeenCalledTimes(8);
});

test("an auth request timeout is retryable and does not invalidate credentials", async () => {
  headers.set("cookie", "session_token=fixture");
  spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  spyOn(globalThis, "fetch").mockImplementationOnce((_url, init) => {
    init?.signal?.throwIfAborted();
    return Promise.resolve(Response.json(null));
  });
  expect(await getSessionCheckFromApi()).toEqual({ status: 503 });
});
