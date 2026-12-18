import { test, expect } from "bun:test";

import { watchFeedConnectivity } from "./feed-connectivity";

test("offline startup and repeated network notifications produce one reconnect", () => {
  const changes: boolean[] = [];
  const watcher = watchFeedConnectivity((value) => changes.push(value));
  watcher.initial({ isConnected: false });
  watcher.event({ isConnected: true, isInternetReachable: false });
  watcher.event({ isInternetReachable: true });
  watcher.event({ isConnected: true });
  watcher.initial({ isConnected: false });
  expect(changes).toEqual([false, true]);
});
