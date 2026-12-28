import { expect, test } from "bun:test";

import { QueryClient } from "@tanstack/react-query";

import { resetBlockedContent } from "./block-refresh";

test("a block drops personalized pages without discarding settings or message history", async () => {
  const client = new QueryClient();
  const keys = [
    "post-feed",
    "bluesky-discovery",
    "lemmy",
    "community-chat",
    "notifications",
    "search-suggestions",
  ];
  for (const key of [...keys, "network-settings", "messages"]) {
    client.setQueryData([key, "viewer"], "cached");
  }
  await resetBlockedContent(client);
  for (const key of keys) {
    expect(client.getQueryData([key, "viewer"])).toBeUndefined();
  }
  for (const key of ["network-settings", "messages"]) {
    expect(client.getQueryData([key, "viewer"])).toBe("cached");
  }
  client.clear();
});
