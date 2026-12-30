import { expect, test } from "bun:test";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import {
  conversationListQuery,
  refreshConversationList,
} from "./conversation-list-query";

test("bursts share one inbox fetch and a single follow-up includes events received mid-request", async () => {
  const client = new QueryClient();
  const requests: (() => void)[] = [];
  function subscribe(userId: string) {
    return new QueryObserver(client, {
      initialData: 0,
      queryFn: () => {
        const { promise, resolve } = Promise.withResolvers<number>();
        const revision = requests.length + 1;
        requests.push(() => resolve(revision));
        return promise;
      },
      queryKey: conversationListQuery(userId).queryKey,
      staleTime: Infinity,
    }).subscribe(() => {});
  }
  const unsubscribe = [subscribe("a"), subscribe("b")];
  try {
    const first = refreshConversationList(client, "a");
    const duplicate = refreshConversationList(client, "a");
    await Bun.sleep(0);
    expect(requests).toHaveLength(1);
    const events = Array.from({ length: 5 }, () =>
      refreshConversationList(client, "a")
    );
    const other = refreshConversationList(client, "b");
    await Bun.sleep(0);
    expect(requests).toHaveLength(2);
    requests[0]();
    requests[1]();
    await Bun.sleep(0);
    expect(requests).toHaveLength(3);
    requests[2]();
    await Promise.all([first, duplicate, other, ...events]);
    expect(client.getQueryData(conversationListQuery("a").queryKey)).toBe(3);
    expect(client.getQueryData(conversationListQuery("b").queryKey)).toBe(2);
  } finally {
    for (const stop of unsubscribe) {
      stop();
    }
    client.clear();
  }
});
