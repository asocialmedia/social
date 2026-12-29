import dns from "node:dns";

import { loadRootEnv } from "@asm/next";

import { startRuntimeMetrics } from "./runtime-metrics";

export async function registerNodeInstrumentation() {
  // Prefer IPv4 first in containers without IPv6 egress so external CDN fetches
  // do not fail with ENETUNREACH/ETIMEDOUT before falling back.
  dns.setDefaultResultOrder("ipv4first");
  loadRootEnv();
  if (
    process.env.ASM_FEED_REFRESH === "1" &&
    process.env.ASM_SCHEDULER_URL &&
    process.env.ASM_SCHEDULER_TOKEN
  ) {
    const {
      startTopicLearning,
      startFeedRefreshWorker,
      preparePersonalizedFeed,
    } = await import("@asm/db");
    startTopicLearning();
    startFeedRefreshWorker(async (options) => {
      if (options.bluesky) {
        const { prepareDiscovery } =
          await import("./src/lib/protocols/prepared-discovery");
        return prepareDiscovery(options);
      }
      if (options.nativeQuery !== undefined) {
        const { prepareNetworkHead } =
          await import("./src/lib/recommendations/network-native-feed");
        return prepareNetworkHead(options);
      }
      return preparePersonalizedFeed(options);
    });
  }
  if (process.env.NODE_ENV === "production") {
    startRuntimeMetrics();
  }
  if (process.env.NODE_ENV === "development") {
    let shuttingDown = false;
    const shutdown = () => {
      if (shuttingDown) {
        process.exit(0);
      }
      shuttingDown = true;
      // Give Next.js time to close listeners before terminating lingering watchers.
      const timer = setTimeout(() => {
        process.exit(0);
      }, 1500);
      timer.unref();
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  }
  const { initWebTelemetry } = await import("./src/lib/otel");
  const shutdownTelemetry = await initWebTelemetry();
  if (process.env.ASM_FEED_REFRESH === "1") {
    const { startWorldRefresh } = await import("./src/lib/world/live");
    startWorldRefresh();
    const { startCaptionRefresh } =
      await import("./src/lib/protocols/caption-worker");
    startCaptionRefresh();
    if (process.env.ASM_MASTODON_READS !== "0") {
      const { startMastodonReview } =
        await import("./src/lib/protocols/mastodon-review");
      startMastodonReview();
    }
  }
  if (shutdownTelemetry) {
    process.once("exit", () => {
      void shutdownTelemetry();
    });
  }
}
