import { expect, test } from "bun:test";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { CARD_QUERY_POLICY } from "./cards/query-policy";
import { linkPreviewQueryOptions } from "./link-embeds/preview-query";
import { FEED_QUERY_BEHAVIOR } from "./posts/feed-cache";
import { browserGcTime } from "./query-retention";

test("SSR query observers never arm retention timers, even for disabled queries", () => {
  const client = new QueryClient();
  for (const [index, gcTime] of [
    CARD_QUERY_POLICY.gcTime,
    FEED_QUERY_BEHAVIOR.gcTime,
    linkPreviewQueryOptions("https://example.org").gcTime,
    browserGcTime(0),
    browserGcTime(60_000),
  ].entries()) {
    const observer = new QueryObserver(client, {
      enabled: false,
      queryKey: ["ssr", index],
      gcTime,
    });
    expect(observer.getCurrentQuery().gcTime).toBe(Infinity);
  }
  client.clear();
});
