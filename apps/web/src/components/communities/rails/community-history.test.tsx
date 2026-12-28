import { afterAll, expect, mock, test } from "bun:test";

import {
  recordLemmyVisit,
  recordNativeCommunityPost,
  useCommunityHistory,
  useNativePostPreviews,
  visibleCommunityHistory,
} from "@asm/ui/lib/community-history";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";

const dom = new Window();
const initial = { document: globalThis.document, window: globalThis.window };
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  document: dom.document,
  window: dom,
});
afterAll(async () => {
  await dom.happyDOM.close();
  Object.assign(globalThis, initial, { IS_REACT_ACT_ENVIRONMENT: false });
});

const group = { id: "foreign", handle: "!tech@example.test", nsfw: false };
const read = mock((_path: string, _signal: AbortSignal) =>
  Promise.resolve(
    Response.json({
      viewer: "reader",
      posts: [{ id: "native", slug: "now", title: "Current excerpt" }],
    })
  )
);

function Probe({
  viewer = "reader",
  visible = true,
  scope = "ordinary",
}: {
  viewer?: string;
  visible?: boolean;
  scope?: string;
}) {
  const history = useCommunityHistory(viewer);
  const previews = useNativePostPreviews(history, scope, visible, read);
  const { posts } = visibleCommunityHistory(history, [group], scope, previews);
  return (
    <>
      <output>{JSON.stringify(history)}</output>
      <aside>{posts.map((row) => row.title).join(",")}</aside>
    </>
  );
}

test("only fresh authorized native titles enter the panel and every reopen rechecks the reader", async () => {
  recordNativeCommunityPost("reader", {
    id: "native",
    community: { slug: "private-slug" },
    content: "Saved excerpt",
  });
  recordNativeCommunityPost("reader", {
    id: "mature",
    community: { slug: "restricted", mature: true },
    content: "Mature excerpt",
  });
  recordLemmyVisit("reader", "ordinary", group, {
    id: "other",
    ref: "ref",
    title: "Federated",
    nsfw: false,
  });
  const root = createRoot(dom.document.body as unknown as HTMLElement);
  const shown = () => dom.document.querySelector("aside")?.textContent;
  const open = async (props: Parameters<typeof Probe>[0]) => {
    await act(() => root.render(<Probe {...props} />));
  };
  try {
    await open({ visible: false });
    expect(read).not.toHaveBeenCalled();
    const stored = dom.document.querySelector("output")?.textContent;
    expect(stored).not.toContain("private-slug");
    expect(stored).not.toContain("Saved excerpt");
    expect(stored).not.toContain("mature");
    expect(shown()).toBe("Federated");
    await open({});
    expect(read).toHaveBeenCalledWith(
      "/api/posts/history/communities?postId=native",
      expect.any(AbortSignal)
    );
    expect(shown()).toBe("Federated,Current excerpt");
    await open({ visible: false });
    const pending = Promise.withResolvers<Response>();
    read.mockImplementationOnce(() => pending.promise);
    await open({});
    expect(shown()).toBe("Federated");
    await act(async () => {
      pending.resolve(Response.json({ viewer: "reader", posts: [] }));
      await pending.promise;
    });
    expect(shown()).toBe("Federated");
    read.mockImplementationOnce(() =>
      Promise.resolve(
        Response.json({
          viewer: "other",
          posts: [{ id: "native", slug: "other", title: "Wrong viewer" }],
        })
      )
    );
    await open({ scope: "restricted" });
    expect(shown()).toBe("");
    await open({ viewer: "other" });
    expect(shown()).toBe("");
    read.mockImplementationOnce(() => Promise.reject(new Error("offline")));
    await open({});
    expect(shown()).toBe("Federated");
  } finally {
    await act(() => root.unmount());
  }
});
