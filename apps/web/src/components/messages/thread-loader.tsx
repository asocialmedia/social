"use client";

import dynamic from "next/dynamic";

import { MessageThreadSkeleton } from "./messages-skeleton";

const loadThread = () =>
  import("./message-thread").then((module) => module.MessageThread);

// Warm code only. Identity checks, history reads and receipts remain owned by
// the selected conversation and never run for a row under the pointer.
export function warmThread() {
  void loadThread().catch(() => null);
}

export const MessageThread = dynamic(loadThread, {
  loading: MessageThreadSkeleton,
});
