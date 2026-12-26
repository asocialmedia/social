"use client";

import { FeedErrorState } from "@/components/feeds/feed-error-state";

interface GustRetrySource {
  label: string;
  hasError: boolean;
  isFetching: boolean;
  handleRetry: () => void;
}

function retryFailed(sources: readonly GustRetrySource[]) {
  for (const source of sources) {
    if (source.hasError && !source.isFetching) {
      source.handleRetry();
    }
  }
}

export function GustSourceRetries({
  sources,
}: {
  sources: readonly GustRetrySource[];
}) {
  const failed = sources.filter((source) => source.hasError);
  if (!failed.length) {
    return null;
  }
  const label = failed.length === 1 ? failed[0].label : null;
  return (
    <FeedErrorState
      compact
      message={
        label
          ? `${label} videos couldn’t load right now. Please try again.`
          : "Couldn’t load more Gusts. Please try again."
      }
      isRetrying={failed.some((source) => source.isFetching)}
      onRetry={() => retryFailed(failed)}
      retryLabel={label ? `Retry ${label} videos` : "Try again"}
    />
  );
}

export function GustFeedErrorState({
  onRetry,
  sources,
}: {
  onRetry: () => void;
  sources: readonly GustRetrySource[];
}) {
  const failed = sources.filter((source) => source.hasError);
  return (
    <div className="flex h-full w-full flex-col items-center justify-center overflow-y-auto">
      <FeedErrorState
        message="Couldn’t load Gusts. Please try again."
        isRetrying={failed.some((source) => source.isFetching)}
        onRetry={failed.length ? () => retryFailed(failed) : onRetry}
      />
    </div>
  );
}
