import { expect, mock, test } from "bun:test";

const options = { apiBase: "https://fixture.invalid", cookie: "fixture" };
const detail = mock(
  (_id: string, _options: unknown, _fresh: boolean, _signal: AbortSignal) =>
    Promise.resolve({ conversation: { id: "thread" } })
);
const page = mock(() => Promise.resolve({ messages: [] }));
let fresh = false;
mock.module("../lib/client", () => ({
  fetchConversationDetail: detail,
  fetchMessages: page,
}));
mock.module("./transcript-store", () => ({
  MESSAGE_PAGE_SIZE: 30,
  transcriptStore: {
    getSnapshot: () => ({ initialLoaded: fresh, error: null }),
    getUpdatedAt: () => Date.now(),
  },
}));
const { stageThreadReads } = await import("./thread-opening-reads");
const normal = { activeSession: null, clearedAt: null };

test("staged reads are only consumed once by the opening session", async () => {
  const staged = stageThreadReads("thread", options);
  const open = staged.authorize(normal);
  const [conversation, history] = await Promise.all([
    open?.takeDetail(options),
    open?.takePage(options),
  ]);
  expect(conversation?.conversation.id).toBe("thread");
  expect(history?.messages).toEqual([]);
  expect(open?.takeDetail(options)).toBeUndefined();
  expect(open?.takePage(options)).toBeUndefined();
  const other = stageThreadReads("thread", options).authorize(normal);
  expect(other?.takeDetail({ ...options, cookie: "rotated" })).toBeUndefined();
  expect(
    other?.takePage({ ...options, apiBase: "https://other.invalid" })
  ).toBeUndefined();
});

test("failed access, cleared history, private delivery and incognito cancel speculative reads", () => {
  const closed = stageThreadReads("thread", options);
  closed.discard();
  expect(closed.authorize(normal)).toBeNull();
  for (const outcome of [
    { ...normal, clearedAt: "2027-01-02" },
    { ...normal, privateDeliveryVersion: 1 },
    {
      ...normal,
      activeSession: {
        id: "session",
        conversationId: "thread",
        startedById: null,
        startedByName: "viewer",
        startedAt: "2027-01-02",
        expiresAt: null,
        endedAt: null,
        endedById: null,
        endedByName: null,
        endReason: null,
        nextSequence: 1,
      },
    },
  ]) {
    const staged = stageThreadReads("thread", options);
    expect(staged.authorize(outcome)).toBeNull();
    expect(detail.mock.calls.at(-1)?.[3].aborted).toBe(true);
  }
});

test("a warm thread refreshes its details without fetching a redundant first page", () => {
  const requests = page.mock.calls.length;
  fresh = true;
  try {
    const staged = stageThreadReads("thread", options);
    expect(page.mock.calls.length).toBe(requests);
    const open = staged.authorize(normal);
    expect(open?.takePage(options)).toBeUndefined();
    staged.discard();
    expect(open?.takeDetail(options)).toBeUndefined();
  } finally {
    fresh = false;
  }
});
