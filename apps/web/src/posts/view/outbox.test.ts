import { expect, test } from "bun:test";

import { Window } from "happy-dom";

import { createViewOutbox } from "./outbox";

test("a lost acknowledgement survives reload and never follows an account switch", async () => {
  const dom = new Window({ url: "https://example.org" });
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const oldFetch = globalThis.fetch;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: dom,
  });
  const sent: unknown[] = [];
  const counts: Record<string, number>[] = [];
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    value: (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return Promise.resolve(
        sent.length === 1
          ? new Response(null, { status: 503 })
          : Response.json({ results: { post: 2 } })
      );
    },
  });
  const confirm = (result: Record<string, number>) => {
    counts.push(result);
  };
  let box = createViewOutbox("reader", confirm);
  const hide = async () => {
    dom.dispatchEvent(new dom.Event("pagehide"));
    await Bun.sleep(5);
  };
  try {
    box.mark("post");
    box.mark("post");
    await hide();
    box.stop();
    box = createViewOutbox("reader", confirm);
    await hide();
    expect(sent).toEqual(
      Array.from({ length: 2 }, () => ({
        client: "web",
        postIds: ["post"],
        viewerId: "reader",
      }))
    );
    expect(counts).toEqual([{ post: 2 }]);
    box.mark("private");
    box.stop();
    box = createViewOutbox("new-reader", confirm);
    await hide();
    expect(sent).toHaveLength(2);
  } finally {
    box.stop();
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      writable: true,
      value: oldFetch,
    });
    if (oldWindow) {
      Object.defineProperty(globalThis, "window", oldWindow);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
    await dom.happyDOM.close();
  }
});
