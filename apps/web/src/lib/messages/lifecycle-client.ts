import { LIFECYCLE_CAPABILITY } from "@asm/messages";
import type { ChatLifecycleSnapshot, IncognitoMessage } from "@asm/messages";

export class ChatControlError extends Error {
  readonly status: number;
  readonly expectedIndex?: number;
  constructor(message: string, status: number, expectedIndex?: number) {
    super(message);
    this.name = "ChatControlError";
    this.status = status;
    this.expectedIndex = expectedIndex;
  }
}
export async function chatControlRequest<T>(
  conversationId: string,
  path: string,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(
    `/api/messages/conversations/${conversationId}/${path}`,
    {
      ...init,
      cache: "no-store",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-Chat-Capability": LIFECYCLE_CAPABILITY,
        ...init?.headers,
      },
    }
  );
  if (!response.ok) {
    // A gateway can return HTML or an empty body. Keep the status for access checks.
    const body: unknown = await response.json().catch(() => null);
    const detail = body && typeof body === "object" ? body : {};
    throw new ChatControlError(
      "error" in detail && typeof detail.error === "string"
        ? detail.error
        : "This action couldn't be completed. Try again.",
      response.status,
      "expectedIndex" in detail && typeof detail.expectedIndex === "number"
        ? detail.expectedIndex
        : undefined
    );
  }
  const data: unknown = await response.json();
  return data as T;
}
export function fetchChatLifecycle(
  conversationId: string,
  signal?: AbortSignal,
  before?: string
) {
  return chatControlRequest<ChatLifecycleSnapshot>(
    conversationId,
    `lifecycle${before ? `?before=${encodeURIComponent(before)}` : ""}`,
    {
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
        : AbortSignal.timeout(15_000),
    }
  );
}
export function mutateChatLifecycle(conversationId: string, body: object) {
  return chatControlRequest<ChatLifecycleSnapshot>(
    conversationId,
    "lifecycle",
    { body: JSON.stringify(body), method: "POST" }
  );
}
export function fetchIncognitoPage(
  conversationId: string,
  sessionId: string,
  signal?: AbortSignal,
  before?: number
) {
  return chatControlRequest<{ messages: IncognitoMessage[]; hasMore: boolean }>(
    conversationId,
    `incognito?sessionId=${sessionId}${before === undefined ? "" : `&before=${before}`}`,
    { signal }
  );
}
export interface ChatExportStatus {
  id: string;
  status: string;
  expiresAt: string;
  errorCode: string | null;
}
