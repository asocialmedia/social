import { reportRecommendationHealth } from "./health";
import { ObservationValidationError } from "./network-observation";

// Only optional decorations on already eligible posts may fail independently.
export async function discoveryMetadata<T>(
  source: "external-engagements" | "bluesky-receipts",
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
    let detail = error instanceof Error ? error.name : "unknown";
    if (error instanceof ObservationValidationError) {
      detail = error.message;
    }
    reportRecommendationHealth(source, false, detail, signal);
    return undefined;
  }
}
