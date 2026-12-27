import { expect, test } from "bun:test";

import { topicFeatures } from "./topic-store";

test("only changed public inputs are recomputed across readers and corrupt entries recover", async () => {
  const values = new Map<string, string>();
  let writes = 0;
  const store = {
    mget: (...keys: string[]) =>
      Promise.resolve(keys.map((k) => values.get(k) ?? null)),
    pipeline: () => ({
      set: (k: string, v: string) => {
        writes += 1;
        values.set(k, v);
      },
      exec: () => Promise.resolve(),
    }),
  };
  const item = { id: "p", text: "my #cats", declared: ["pets"], shared: true };
  const inputs = [
    item,
    { ...item, id: "clone" },
    { ...item, id: "private", shared: false, text: "private" },
  ];
  const first = await topicFeatures(inputs, store);
  expect(writes).toBe(1);
  expect(await topicFeatures(inputs, store)).toEqual(first);
  expect(writes).toBe(1);
  await topicFeatures([{ ...item, declared: ["dogs"] }], store);
  expect(writes).toBe(2);
  for (const key of values.keys()) {
    values.set(key, "[3]");
  }
  expect(await topicFeatures(inputs, store)).toEqual(first);
  expect(writes).toBe(3);
  expect(
    await topicFeatures(inputs, {
      ...store,
      mget: () => Promise.reject(new Error("down")),
    })
  ).toEqual(first);
});

test("stale single-code-point topics are recomputed and never replace valid multilingual tags", async () => {
  let cached = JSON.stringify(["🎨", "old"]);
  const store = {
    mget: () => Promise.resolve([cached]),
    pipeline: () => ({
      set: (_key: string, value: string) => {
        cached = value;
      },
      exec: () => Promise.resolve([]),
    }),
  };
  const inputs = [
    {
      id: "unicode",
      text: "",
      declared: ["🎨", "漫画", "🚀🌙", "𠀀", "𠀀文"],
      languages: ["ja"],
      shared: true,
    },
  ];
  const fresh = await topicFeatures(inputs, store);
  expect(fresh.get("unicode")).toEqual(["漫画", "🚀🌙", "𠀀文"]);
  expect(JSON.parse(cached)).toEqual(fresh.get("unicode"));
  expect(await topicFeatures(inputs, store)).toEqual(fresh);
});
