import { expect, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { SessionContext } from "@/lib/auth/session-context";
import type { SessionContextValue } from "@/lib/auth/session-context";

import {
  CommentsRealtimeProvider,
  useCommentThreadScope,
  useCommentsRealtimeValue,
  useThreadRealtime,
} from "./comments-realtime-context";

function Threads() {
  const composer = useCommentsRealtimeValue("detail");
  const detail = useThreadRealtime("detail");
  const ancestor = useThreadRealtime("ancestor");
  const related = useThreadRealtime("related");
  expect(composer).toBeDefined();
  expect(detail).toBe(composer);
  expect(useCommentsRealtimeValue("ancestor")).toBeNull();
  expect(useCommentsRealtimeValue("related")).toBeNull();
  expect(ancestor.liveStoreRef.current).not.toBe(detail.liveStoreRef.current);
  expect(related.liveStoreRef.current).not.toBe(detail.liveStoreRef.current);
  expect(ancestor.liveStoreRef.current).not.toBe(related.liveStoreRef.current);
  expect(ancestor.applyCreated).not.toBe(detail.applyCreated);
  expect(related.applyDeleted).not.toBe(detail.applyDeleted);
  return null;
}

test("only the detail thread shares live comments and reply controls with the floating composer", () => {
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <CommentsRealtimeProvider postId="detail">
        <Threads />
      </CommentsRealtimeProvider>
    </QueryClientProvider>
  );
});

function ThreadScope({ postId }: { postId: string }) {
  return <span>{useCommentThreadScope(postId)}</span>;
}

function renderScope(session: SessionContextValue | null, postId = "detail") {
  return renderToStaticMarkup(
    <SessionContext.Provider value={session}>
      <ThreadScope postId={postId} />
    </SessionContext.Provider>
  );
}

test("thread keys separate accounts, guest sessions and different posts", () => {
  const first = { session: null, user: { id: "first" } } as SessionContextValue;
  const second = {
    session: null,
    user: { id: "second" },
  } as SessionContextValue;
  const initial = renderScope(first);
  expect(renderScope(first)).toBe(initial);
  expect(renderScope(second)).not.toBe(initial);
  expect(renderScope(null)).not.toBe(initial);
  expect(renderScope(first, "related")).not.toBe(initial);
});
