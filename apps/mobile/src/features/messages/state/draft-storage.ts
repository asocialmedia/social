import * as secure from "expo-secure-store";

import { getApiBaseUrl } from "@/lib/network/api-env";
import { outboxOwner } from "@/lib/offline/outbox";

const name = (id: string) => `${outboxOwner(getApiBaseUrl(), id)}.draft`;
export function readDraft(id: string) {
  try {
    const key = name(id);
    const value = JSON.parse(secure.getItem(key) ?? "null");
    if (
      value &&
      Date.now() - value.time < 604_800_000 &&
      typeof value.text === "string"
    ) {
      return value.text;
    }
  } catch {
    // Never let unavailable storage prevent composing.
  }
  return "";
}
export function saveDraft(id: string, text: string) {
  try {
    secure.setItem(
      name(id),
      text ? JSON.stringify({ text, time: Date.now() }) : "null"
    );
  } catch {
    // Memory still holds the draft when secure storage is unavailable.
  }
}
