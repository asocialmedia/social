import { expect, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { trendingFeedQueryKey } from "@/lib/recommendations/trending-query";

import TrendingTopics from "./trending-topics";

test("ASM rows render while the independent Bluesky request is pending", () => {
  const client = new QueryClient();
  client.setQueryData([...trendingFeedQueryKey(), "asm"], {
    items: [{ count: 5, hashtag: "#asm", type: "hashtag" }],
    topAura: [],
    unavailable: [],
  });
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <TrendingTopics />
    </QueryClientProvider>
  );
  expect(html).toContain("#asm");
  expect(html).not.toContain("temporarily unavailable");
  client.clear();
});
