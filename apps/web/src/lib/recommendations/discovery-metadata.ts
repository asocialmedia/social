import { reportRecommendationHealth } from "./health";

// Only optional decorations on already eligible posts may fail independently.
export async function discoveryMetadata<T>(
  source: "bluesky-engagements" | "bluesky-receipts",
  signal: AbortSignal,
  read: () => Promise<T>
): Promise<T | undefined> {
  signal.throwIfAborted();
  try {
    const value = await read();
    reportRecommendationHealth(source, true);
    return value;
  } catch (error) {
    signal.throwIfAborted();
    reportRecommendationHealth(
      source,
      false,
      error instanceof Error ? error.name : "unknown",
      signal
    );
    return undefined;
  }
}
