import { randomUUID } from "expo-crypto";
import * as secure from "expo-secure-store";
import { create } from "zustand";

import { getApiBaseUrl } from "../network/api-env";
import { coalesce, outboxOwner } from "./outbox";
import type { Pending, Intent } from "./outbox";

export const usePending = create<{
  count: number;
  owner: string;
  threads: Record<string, number>;
}>(() => ({ count: 0, owner: "", threads: {} }));
export function publishPending(owner: string, items: Pending[]) {
  const threads: Record<string, number> = {};
  for (const item of items) {
    if (item.kind === "message") {
      threads[item.conversationId] = (threads[item.conversationId] ?? 0) + 1;
    }
  }
  usePending.setState({ owner, count: items.length, threads });
}
const key = (user: string) => outboxOwner(getApiBaseUrl(), user);
export function readPending(user: string): Pending[] {
  return JSON.parse(secure.getItem(key(user)) ?? "[]");
}
function write(user: string, items: Pending[]) {
  const data = JSON.stringify(items);
  if (data.length > 64_000) {
    throw new Error("Connect before adding more offline changes.");
  }
  secure.setItem(key(user), data);
  publishPending(user, items);
}
export function enqueue(user: string, intent: Intent, messageId?: string) {
  write(
    user,
    coalesce(readPending(user), {
      ...intent,
      id: intent.kind === "message" && messageId ? messageId : randomUUID(),
      created: Date.now(),
    })
  );
}
export function removePending(user: string, id: string) {
  write(
    user,
    readPending(user).filter((item) => item.id !== id)
  );
}
export function forgetPending(user: string) {
  write(user, []);
}
