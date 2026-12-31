import type { Session, User } from "@asm/auth/core";
import { headers as nextHeaders } from "next/headers";
import { connection } from "next/server";
import { cache } from "react";

import { authSessionHeaders, getAuthBaseUrl } from "@/lib/auth/auth-internal";
import {
  hasBearerToken,
  hasSessionCookie,
} from "@/lib/auth/session-credentials";

export type SessionResponse = { session: Session; user: User } | null;

// Re-exported from the shared predicate module so callers keep one import site.
// Two definitions of "is this a session credential" would eventually disagree
// about what counts, and the proxy asks the same question without a request
// context to read headers from.
export {
  hasBearerToken,
  hasSessionCookie,
} from "@/lib/auth/session-credentials";

type SessionCheck =
  | { result: SessionResponse }
  | { status: 429; retryAfter?: string }
  | { status: 503 };

export async function getSessionFromApi(): Promise<SessionResponse> {
  const check = await getSessionCheckFromApi();
  return "result" in check ? check.result : null;
}

export const getSessionCheckFromApi = cache(async (): Promise<SessionCheck> => {
  const hdrs = await nextHeaders();
  const cookie = hdrs.get("cookie") || "";
  const authHeader = hdrs.get("authorization") || "";

  const hasCookie = Boolean(cookie && hasSessionCookie(cookie));
  const hasBearer = hasBearerToken(authHeader);

  // Fast-path: Skip network request entirely if no session evidence exists.
  if (!hasCookie && !hasBearer) {
    return { result: null };
  }

  // Session revocation must take effect on the very next request. React's
  // cache() still deduplicates calls within this render, without keeping a
  // cross-request server cache that could revive a revoked session.
  await connection();
  return fetchSession({
    authorization: hasBearer ? authHeader : undefined,
    client: hdrs.get("x-asm-client") === "mobile" ? "mobile" : "web",
    cookie: hasCookie ? cookie : undefined,
    ingress: hdrs,
    requestId: hdrs.get("x-request-id") ?? undefined,
  });
});

async function fetchSession(options: {
  client: "mobile" | "web";
  requestId?: string;
  ingress: Pick<Headers, "get">;
  authorization?: string;
  cookie?: string;
}): Promise<SessionCheck> {
  const sessionUrl = `${getAuthBaseUrl()}/api/auth/get-session`;
  const forwardHeaders: Record<string, string> = {
    "x-asm-client": options.client,
  };
  if (options.requestId) {
    forwardHeaders["x-request-id"] = options.requestId;
  }
  if (options.cookie) {
    forwardHeaders.cookie = options.cookie;
  }
  if (options.authorization) {
    forwardHeaders.authorization = options.authorization;
  }

  try {
    const sessionRes = await fetch(sessionUrl, {
      cache: "no-store",
      credentials: "include",
      headers: authSessionHeaders(options.ingress, forwardHeaders),
      method: "GET",
      signal: AbortSignal.timeout(8000),
    });

    if (sessionRes.status === 429) {
      const delay = sessionRes.headers.get("retry-after");
      return delay && /^[1-9][0-9]{0,4}$/u.test(delay)
        ? { status: 429, retryAfter: delay }
        : { status: 429 };
    }
    if (sessionRes.status >= 500) {
      return { status: 503 };
    }
    if (!sessionRes.ok) {
      return { result: null };
    }
    const sessionData = (await sessionRes.json()) as SessionResponse;
    return { result: sessionData || null };
  } catch {
    return { status: 503 };
  }
}
