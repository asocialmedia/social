import { expect, mock, test } from "bun:test";

import { createSourcePersistence } from "./source-persistence";

test("a delayed startup read cannot replace a manual feed selection", async () => {
  const read = Promise.withResolvers<string>();
  const restore = mock(() => {});
  const store = createSourcePersistence(
    () => read.promise,
    () => Promise.resolve(),
    restore
  );
  const initial = store.hydrate();
  expect(store.hydrate()).toBe(initial);
  await store.select("asm");
  read.resolve("bluesky");
  await initial;
  expect(restore).not.toHaveBeenCalled();
});

test("rapid preferences persist in order even if an earlier write fails", async () => {
  const writes: string[] = [];
  const first = Promise.withResolvers<undefined>();
  const store = createSourcePersistence(
    () => Promise.resolve(null),
    (source) => {
      writes.push(source);
      return writes.length === 1 ? first.promise : Promise.resolve();
    },
    () => {}
  );
  void store.select("bluesky");
  const last = store.select("all");
  await Promise.resolve();
  expect(writes).toEqual(["bluesky"]);
  first.reject(new Error("Unavailable"));
  await last;
  expect(writes).toEqual(["bluesky", "all"]);
});

test("a persisted Mastodon selection is restored on Android", async () => {
  const restore = mock(() => {});
  const store = createSourcePersistence(
    () => Promise.resolve("mastodon"),
    () => Promise.resolve(),
    restore
  );
  await store.hydrate();
  expect(restore).toHaveBeenCalledWith("mastodon");
});
