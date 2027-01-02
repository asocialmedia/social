import type { ChatLifecycleSnapshot } from "@asm/messages";

import type { ApiCallOptions } from "@/features/feed/lib/feed-api";

import { fetchConversationDetail, fetchMessages } from "../lib/client";
import { MESSAGE_PAGE_SIZE, transcriptStore } from "./transcript-store";

function stage<T>(request: Promise<T>) {
  // Observe errors even if access is denied before the screen can consume the read.
  void request.catch(() => null);
  return request;
}

export function stageThreadReads(id: string, options: ApiCallOptions) {
  const controller = new AbortController();
  const { signal } = controller;
  const started = Date.now();
  const current = transcriptStore.getSnapshot(id);
  const fresh =
    current.initialLoaded &&
    !current.error &&
    started - transcriptStore.getUpdatedAt(id) < 30_000;
  let detail: ReturnType<typeof fetchConversationDetail> | undefined = stage(
    fetchConversationDetail(id, options, false, signal)
  );
  let page = fresh
    ? undefined
    : stage(
        fetchMessages(id, undefined, options, MESSAGE_PAGE_SIZE, { signal })
      );
  const discard = () => {
    detail = undefined;
    page = undefined;
    controller.abort();
  };
  const matches = (request: ApiCallOptions) =>
    !signal.aborted &&
    request.cookie === options.cookie &&
    request.apiBase === options.apiBase &&
    Date.now() - started < 15_000;
  return {
    discard,
    authorize(
      snapshot: Pick<
        ChatLifecycleSnapshot,
        "clearedAt" | "activeSession" | "privateDeliveryVersion"
      >
    ) {
      if (
        signal.aborted ||
        snapshot.clearedAt ||
        snapshot.activeSession ||
        snapshot.privateDeliveryVersion
      ) {
        discard();
        return null;
      }
      return {
        takeDetail(request: ApiCallOptions) {
          const result = detail;
          detail = undefined;
          return matches(request) ? result : undefined;
        },
        takePage(request: ApiCallOptions) {
          const result = page;
          page = undefined;
          return matches(request) ? result : undefined;
        },
      };
    },
  };
}

export type ThreadOpeningReads = ReturnType<
  ReturnType<typeof stageThreadReads>["authorize"]
>;
