import type { ExternalPost } from "@asm/protocols/contracts";
import { filterExternalRecommendations } from "@asm/protocols/discovery";
import { useEffect, useRef, useState } from "react";

import { useSessionContext } from "@/features/auth/state/session";

import { readExternalDetail } from "../lib/external-interactions";
import type { FeedPost } from "../lib/feed-types";
import { useExternalExclusions } from "../state/feed-source-store";
import { BlueskyUnavailable } from "./bluesky-unavailable";
import { BlueskyWarning } from "./bluesky-warning";
import { ResponseParentRow } from "./post-embeds";

// An unavailable embed can lack a quote URI. Re-read the containing post so
// the provider still applies its visibility rules and verifies the relationship.
export function UnavailableQuote({
  post,
  source,
}: {
  post: FeedPost;
  source: ExternalPost;
}) {
  const { user } = useSessionContext();
  const excluded = useExternalExclusions(user?.id ?? "guest");
  const request = useRef<AbortController | null>(null);
  const [state, setState] = useState<
    "idle" | "loading" | "missing" | "error" | ExternalPost
  >("idle");
  useEffect(() => () => request.current?.abort(), []);
  const retry = async () => {
    if (request.current) {
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setState("loading");
    try {
      const { post: fresh } = await readExternalDetail(
        source.id,
        controller.signal
      );
      if (!controller.signal.aborted) {
        setState(
          fresh?.id === source.id &&
            !fresh.unavailableQuote &&
            (fresh.quotedUri || ("quote" in fresh && fresh.quote))
            ? fresh
            : "missing"
        );
      }
    } catch {
      if (!controller.signal.aborted) {
        setState("error");
      }
    }
    request.current = null;
  };
  if (typeof state !== "string") {
    if (
      state.quote &&
      filterExternalRecommendations([state.quote], excluded).length
    ) {
      return (
        <BlueskyWarning item={state.quote} contentKey={state.quote.id}>
          <ResponseParentRow post={post} externalSource={state.quote} />
        </BlueskyWarning>
      );
    }
    if (state.quotedUri && !state.quote) {
      return (
        <ResponseParentRow
          post={{
            ...post,
            external: state,
            externalParent: { uri: state.quotedUri },
          }}
        />
      );
    }
  }
  let message = "The post is still unavailable.";
  if (state === "idle") {
    message = "It may be private or removed.";
  } else if (state === "error") {
    message = "Couldn’t reach the original.";
  }
  return (
    <BlueskyUnavailable
      source={source.source}
      retrying={state === "loading"}
      message={message}
      onRetry={retry}
    />
  );
}
