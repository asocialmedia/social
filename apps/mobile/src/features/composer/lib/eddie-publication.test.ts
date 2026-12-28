import { afterAll, afterEach, expect, mock, test } from "bun:test";

const getCookie = mock(() => Promise.resolve("test-cookie"));
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { getCookie },
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://example.test",
}));
mock.module("expo-crypto", () => ({
  randomUUID: () => crypto.randomUUID(),
}));
mock.module("@/lib/lifecycle/telemetry", () => ({
  logError: mock(() => {}),
  logInfo: mock(() => {}),
  logWarn: mock(() => {}),
}));
const { createEddie } = await import("./publish-api");
const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
afterAll(() => mock.restore());

const input = {
  content: "First draft",
  expectedViewerId: "author",
  mediaIds: ["image"],
  submissionId: crypto.randomUUID(),
};

test("native publication sends the original account and the same receipt on a 429 retry", async () => {
  const bodies: unknown[] = [];
  Object.assign(globalThis, {
    fetch: (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return Promise.resolve(
        bodies.length === 1
          ? Response.json({}, { status: 429, headers: { "Retry-After": "0" } })
          : Response.json({ id: "created" })
      );
    },
  });
  await createEddie("post", input);
  expect(bodies).toEqual([input, input]);
});

test("a switch during native cookie lookup stops the comment before dispatch", async () => {
  const cookie = Promise.withResolvers<string>();
  getCookie.mockImplementationOnce(() => cookie.promise);
  const request = mock(() =>
    Promise.resolve(Response.json({ id: "unexpected" }))
  );
  Object.assign(globalThis, { fetch: request });
  const controller = new AbortController();
  const sending = createEddie("post", input, controller.signal);
  controller.abort();
  cookie.resolve("other-account");
  await expect(sending).rejects.toMatchObject({ name: "AbortError" });
  expect(request).not.toHaveBeenCalled();
});
