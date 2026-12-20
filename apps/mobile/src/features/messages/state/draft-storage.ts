import * as secure from "expo-secure-store";

import { getApiBaseUrl } from "@/lib/network/api-env";
import { outboxOwner } from "@/lib/offline/outbox";

const index = "asm.draft.keys.v1";
const cutoff = "asm.draft.cutoff.v1";
function keys(): string[] {
  return JSON.parse(secure.getItem(index) ?? "[]");
}
export async function clearDrafts() {
  secure.setItem(cutoff, String(Date.now()));
  const existing = keys();
  await Promise.all(existing.map((key) => secure.deleteItemAsync(key)));
  secure.setItem(index, "[]");
}
const name = (id: string) => `${outboxOwner(getApiBaseUrl(), id)}.draft`;
export function readDraft(id: string) {
  try {
    const key = name(id);
    const value = JSON.parse(secure.getItem(key) ?? "null");
    if (
      value &&
      value.time > Number(secure.getItem(cutoff)) &&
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
    const key = name(id);
    const tracked = keys();
    if (text && !tracked.includes(key)) {
      secure.setItem(index, JSON.stringify([...tracked, key]));
    }
    secure.setItem(
      key,
      text ? JSON.stringify({ text, time: Date.now() }) : "null"
    );
  } catch {
    // Memory still holds the draft when secure storage is unavailable.
  }
}
