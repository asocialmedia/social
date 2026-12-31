import { afterEach, expect, test } from "bun:test";

import { createThreadOpening } from "./thread-opening";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function setup() {
  const lifecycle = Promise.withResolvers<Response>();
  const requests: string[] = [];
  const signals: AbortSignal[] = [];
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace("/api/messages/conversations/room", "");
    requests.push(path);
    if (path === "/lifecycle") {
      return lifecycle.promise;
    }
    if (init?.signal) {
      signals.push(init.signal);
    }
    if (path === "") {
      return Promise.resolve(
        Response.json({ conversation: { id: "room", members: [] } })
      );
    }
    return Promise.resolve(
      Response.json({ messages: [], nextCursor: null, previousCursor: null })
    );
  }) as typeof fetch;
  const opening = createThreadOpening("room");
  const controller = new AbortController();
  const load = opening.load(controller.signal);
  return { opening, controller, lifecycle, requests, signals, load };
}

test("a cold open starts detail and ciphertext alongside lifecycle and consumes them once", async () => {
  const { opening, lifecycle, requests, load } = setup();
  expect(requests.toSorted()).toEqual([
    "",
    "/lifecycle",
    "/messages?limit=100",
  ]);
  lifecycle.resolve(Response.json({ activeSession: null, clearedAt: null }));
  await load;
  const { signal } = new AbortController();
  const detail = await opening.detail(signal);
  const page = await opening.page(signal);
  expect(detail.conversation.id).toBe("room");
  expect(page.messages).toEqual([]);
  expect(requests).toHaveLength(3);
  await opening.page(signal);
  await opening.detail(signal);
  expect(requests).toHaveLength(5);
});

for (const snapshot of [
  { clearedAt: "today" },
  { activeSession: { id: "new" } },
  { privateDeliveryVersion: 1 },
]) {
  test(`discard speculative reads after ${Object.keys(snapshot)[0]}`, async () => {
    const { opening, lifecycle, requests, signals, load } = setup();
    lifecycle.resolve(Response.json(snapshot));
    await load;
    expect(signals.filter((signal) => signal.aborted)).toHaveLength(2);
    await opening.page(new AbortController().signal);
    expect(requests.filter((path) => path.includes("limit"))).toHaveLength(2);
  });
}

test("a failed lifecycle read aborts both speculative requests", async () => {
  const { signals, lifecycle, load } = setup();
  lifecycle.resolve(Response.json({ error: "revoked" }, { status: 401 }));
  await expect(load).rejects.toThrow("revoked");
  expect(signals.filter((signal) => signal.aborted)).toHaveLength(2);
});
