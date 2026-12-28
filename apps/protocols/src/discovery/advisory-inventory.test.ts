import { expect, test } from "bun:test";

import type { ExternalPost } from "@asm/protocols/contracts";

import { advisoryDiscovery } from "./advisory-inventory";
import { inventoryPost } from "./discovery-fixtures";
import { MemoryDiscoveryStore } from "./discovery-store";

function store(initial: ExternalPost[] = []) {
  const items = new Map(initial.map((post) => [post.id, post]));
  return {
    read: (ids?: string[]) =>
      Promise.resolve(
        [...items.values()].filter((post) => !ids || ids.includes(post.id))
      ),
    invalidate: (target: string) => {
      items.delete(target);
      return Promise.resolve();
    },
    put: (rows: ExternalPost[]) => {
      for (const post of rows) {
        items.set(post.id, post);
      }
      return Promise.resolve();
    },
  };
}
test("a warmed public page is immediately available without routing advisory writes or cursors to the public store", async () => {
  const shared = store(Array.from({ length: 50 }, (_, i) => inventoryPost(i)));
  const privateRows = store();
  const replacement = { ...inventoryPost(0), revision: "current" };
  await privateRows.put([replacement]);
  let reads = 0;
  const read = advisoryDiscovery(
    shared,
    privateRows,
    new MemoryDiscoveryStore(),
    () => {
      reads += 1;
      return Promise.resolve({ cursor: null, partial: false, items: [] });
    },
    false
  );
  const page = await read("latest", undefined, "en", ["typescript"], "all");
  expect(page.items).toHaveLength(20);
  expect(page.items.find((item) => item.id === replacement.id)?.revision).toBe(
    "current"
  );
  const original = await shared.read();
  expect(original[0]?.revision).toBe("cid");
  expect(reads).toBe(0);
  const more = await read(
    "latest",
    page.cursor ?? undefined,
    "en",
    ["typescript"],
    "all"
  );
  expect(
    new Set([...page.items, ...more.items].map((post) => post.id)).size
  ).toBe(40);
});
test("cold advisory hits hydrate only their own store and old cursors remain readable", async () => {
  const shared = store();
  const scoped = store();
  const positions: (string | undefined)[] = [];
  const read = advisoryDiscovery(
    shared,
    scoped,
    new MemoryDiscoveryStore(),
    (_mode, cursor) => {
      positions.push(cursor);
      return Promise.resolve({
        items: [inventoryPost(1)],
        cursor: null,
        partial: false,
      });
    },
    true
  );
  const old = crypto.randomUUID();
  await read("latest", old, "en", ["typescript"], "all");
  expect(positions).toEqual([old]);
  expect(await shared.read()).toEqual([]);
  expect(await scoped.read()).toHaveLength(1);
});
