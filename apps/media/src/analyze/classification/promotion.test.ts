import { afterAll, expect, mock, test } from "bun:test";

mock.module("../../observability/log", () => ({
  mediaLogger: { warn: mock() },
  withSpan: <T>(_: string, run: () => Promise<T>) => run(),
}));

const origin = "http://127.0.0.1:3050";
mock.module("../../runtime/env", () => ({
  workerEnv: {
    CLASSIFIER_URL: origin,
    CLASSIFIER_API_TOKEN: crypto.randomUUID(),
  },
}));
const { classifyPromotions, parsePromotionResults, promotionInput } =
  await import("./promotion");
const original = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = original;
});
const candidate = {
  id: "private-id",
  userId: "private-author",
  content:
    "We provide maintenance services. Contact us today! @example https://service.test/contact?secret=abc",
  embeds: [
    {
      url: "https://service.test/home?secret=abc",
      title: "Maintenance services",
    },
  ],
};

test("bounded scoring never sends identifiers, destinations or handles", async () => {
  const input = promotionInput(candidate);
  expect(input?.text).toBe(
    "We provide maintenance services. Contact us today!"
  );
  const seen: number[] = [];
  globalThis.fetch = Object.assign(
    (url: URL | string | Request, init?: RequestInit) => {
      expect(String(url)).toBe(`${origin}/v1/promotion/batch`);
      expect(init?.redirect).toBe("error");
      const body = String(init?.body);
      expect(body).not.toMatch(/private|service\.test|secret|@example/);
      const { items }: { items: { key: number }[] } = JSON.parse(body);
      seen.push(items.length);
      const results = JSON.stringify({
        version: 1,
        items: items
          .map(({ key }) => ({ key, evidence: "service_offer" }))
          .toReversed(),
      });
      return Promise.resolve(
        new Response(results, {
          headers: { "content-length": String(Buffer.byteLength(results)) },
        })
      );
    },
    original
  );
  const rows = Array.from({ length: 18 }, () => ({
    ...candidate,
    id: crypto.randomUUID(),
  }));
  const result = await classifyPromotions(rows);
  expect(seen).toEqual([16, 2]);
  expect(result.size).toBe(18);
  expect(result.get(rows[0])).toBe("service_offer");
  globalThis.fetch = Object.assign(
    () => Promise.resolve(new Response("", { status: 503 })),
    original
  );
  const missing = await classifyPromotions(rows);
  expect(missing.size).toBe(0);
});

test("reject malformed, partial, duplicated, out-of-range or incompatible answers", () => {
  const row = { key: 0, evidence: "service_offer" };
  for (const items of [
    [row],
    [row, row],
    [row, { ...row, key: 2 }],
    [row, { key: 1, evidence: "force" }],
  ]) {
    expect(() => parsePromotionResults({ version: 1, items }, 2)).toThrow();
  }
  expect(() =>
    parsePromotionResults({ version: 2, items: [row] }, 1)
  ).toThrow();
});

test("schemeless destinations in authored text and preview titles never reach the classifier", () => {
  const input = promotionInput({
    ...candidate,
    content: "Version 2.3 at studio.example/contact (商店。中国) //host/path",
    embeds: [
      {
        ...candidate.embeds[0],
        title: "Support: studio.example:443/book 192.0.2.1/path [::1]/info",
      },
    ],
  });
  expect(input?.text).toBe("Version 2.3 at");
  expect(input?.card).toBe("Support:");
  expect(
    promotionInput({ ...candidate, content: "studio.example" })
  ).toBeNull();
});
