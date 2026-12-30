import { describe, expect, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

import ViewTracker, { usePostViewCount } from "./view-counter";

// View tracking is driven by an IntersectionObserver watching an invisible
// marker inside each post card. For the observer to fire, the marker must stay
// geometrically visible: `sr-only` (used before) clips the element down to zero
// area via clip-path, so `entry.isIntersecting` is always false and views are
// never recorded. The marker must therefore use an unclipped class.
function renderTracker(): string {
  const queryClient = new QueryClient();
  const app = renderToString(
    <QueryClientProvider client={queryClient}>
      <ViewTracker postId="post1" viewerId="reader" />
    </QueryClientProvider>
  );
  return app;
}

describe("ViewTracker", () => {
  test("renders an unclipped invisible marker, not sr-only", () => {
    const html = renderTracker();
    expect(html).toContain("aria-hidden");
    expect(html).not.toContain("sr-only");
    expect(html).not.toContain("clip");
    // The marker must keep a real (unclipped) 1px footprint so the
    // IntersectionObserver can report it intersecting; `sr-only` collapses it
    // to zero area via clip-path, which would break view tracking.
    expect(html).toContain("h-px");
    expect(html).toContain("w-px");
    expect(html).toContain("block");
    expect(html).toContain("opacity-0");
    expect(html).toContain("pointer-events-none");
  });
});

function RetainedCard({ id }: { id: string }) {
  const count = usePostViewCount(id, 3);
  return (
    <article data-post-id={id}>
      <ViewTracker postId={id} viewerId="reader" />
      {count}
    </article>
  );
}

test("a restored card and recycled row send visible IDs on pagehide and refresh detached counts", async () => {
  const dom = new Window({ url: "http://localhost/" });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const sent: unknown[] = [];
  let intersect: (() => void) | undefined;
  class Observer {
    private readonly receive: (entries: unknown[]) => void;
    private target: Element | undefined;
    constructor(receive: (entries: unknown[]) => void) {
      this.receive = receive;
    }
    observe(target: Element) {
      this.target = target;
      expect(target.tagName).toBe("ARTICLE");
      intersect = () =>
        this.receive([
          { target, isIntersecting: true, intersectionRatio: 0.35 },
        ]);
    }
    unobserve(target: Element) {
      if (target === this.target) {
        this.target = undefined;
        intersect = undefined;
      }
    }
  }
  for (const [key, value] of Object.entries({
    IS_REACT_ACT_ENVIRONMENT: true,
    IntersectionObserver: Observer,
    document: dom.document,
    window: dom,
    fetch: (_url: string, options: RequestInit) => {
      sent.push(JSON.parse(String(options.body)));
      return Promise.resolve(
        Response.json({ results: { first: 12, second: 17 } })
      );
    },
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value,
      writable: true,
    });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient();
  const render = (id: string) =>
    act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <RetainedCard id={id} />
        </QueryClientProvider>
      )
    );
  try {
    await render("first");
    await act(async () => {
      intersect?.();
      await Bun.sleep(1);
    });
    await render("second");
    await act(async () => {
      intersect?.();
      await Bun.sleep(1);
    });
    expect(sent).toHaveLength(0);
    await act(async () => {
      dom.dispatchEvent(new dom.Event("pagehide"));
      await Bun.sleep(10);
    });
    expect(sent).toEqual([
      { client: "web", postIds: ["first", "second"], viewerId: "reader" },
    ]);
    expect(host.textContent).toBe("17");
  } finally {
    await act(() => root.unmount());
    client.clear();
    await dom.happyDOM.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
  }
});
