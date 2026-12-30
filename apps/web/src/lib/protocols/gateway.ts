import {
  getClientIpFromHeaders,
  getTrustedIngressIp,
  hashViewerId,
} from "@asm/db";
import { ProtocolError } from "@asm/protocols/contracts";
import { abortable, readJsonBounded } from "@asm/protocols/discovery";

import { getWebLogger } from "@/lib/otel";
import { admitFeedRead } from "@/lib/recommendations/feed-admission";
import { feedTiming } from "@/lib/recommendations/feed-timing";
import { requestNetworkErrorCodes } from "@/lib/request-error";
import { isTrustedMutationOrigin } from "@/lib/security/request-origin";

import { consumeProtocolBudget, ProtocolBudgetError } from "./budget";
import { protocolGuest } from "./guest";

export { consumeProtocolBudget } from "./budget";

export class ProtocolGatewayError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter: number;
  constructor(status: number, code: string, retryAfter = 2) {
    super(code);
    this.name = "ProtocolGatewayError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

let active = 0;
let activeSearches = 0;

export async function protocolJsonBody(
  request: Request,
  maxBytes = 2048
): Promise<unknown> {
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    throw new ProtocolGatewayError(415, "unsupported_content_type");
  }
  if (!isTrustedMutationOrigin(request)) {
    throw new ProtocolGatewayError(403, "cross_origin");
  }
  try {
    return await readJsonBounded(
      request,
      maxBytes,
      AbortSignal.any([request.signal, AbortSignal.timeout(3000)])
    );
  } catch {
    throw new ProtocolGatewayError(400, "invalid_body");
  }
}

export async function protocolRoute(
  request: Request,
  operation: "discovery" | "feedback" | "search" | "lemmy",
  run: (id: string) => Promise<Response>
): Promise<Response> {
  const supplied = request.headers.get("x-request-id");
  const id =
    supplied && /^[A-Za-z0-9._-]{1,96}$/.test(supplied)
      ? supplied
      : crypto.randomUUID();
  const startedAt = performance.now();
  const timing = feedTiming(request);
  const guest = protocolGuest(request);
  const headers = {
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "x-request-id": id,
  };
  const isSearch = operation === "search";
  const isFeed = operation === "discovery";
  const route = new URL(request.url).pathname;
  const socialSource = route.startsWith("/api/protocols/mastodon/")
    ? "Mastodon"
    : "Bluesky";
  const source = operation === "lemmy" ? "Lemmy" : socialSource;
  if (!isFeed && (isSearch ? activeSearches >= 256 : active >= 128)) {
    getWebLogger()?.warn(
      {
        code: "gateway_capacity",
        event: "protocols.gateway",
        operation,
        requestId: id,
        route,
        status: 503,
      },
      "Protocol gateway capacity exhausted"
    );
    return Response.json(
      { error: `${source} is busy. Try again shortly.` },
      { headers: { ...headers, "retry-after": "2" }, status: 503 }
    );
  }
  if (isSearch) {
    activeSearches += 1;
  } else if (!isFeed) {
    active += 1;
  }
  let response: Response;
  let code = "ok";
  let networkErrorCodes: string[] = [];
  let stage: "admission" | "budget" | "handler" = "admission";
  try {
    const execute = async () => {
      stage = "budget";
      const ip =
        process.env.NODE_ENV === "production"
          ? getTrustedIngressIp(request.headers)
          : getClientIpFromHeaders(request.headers);
      const kind = operation === "feedback" ? "feedback" : "read";
      await timing.measure("budget", () =>
        abortable(
          Promise.all([
            consumeProtocolBudget("service", kind, false, "global"),
            consumeProtocolBudget(guest.identity, kind, false, "guest"),
            consumeProtocolBudget(hashViewerId(ip), kind),
          ]),
          AbortSignal.any([request.signal, AbortSignal.timeout(2500)])
        )
      );
      stage = "handler";
      return await abortable(
        run(id),
        AbortSignal.any([request.signal, AbortSignal.timeout(20_000)])
      );
    };
    response = isFeed ? await admitFeedRead(request, execute) : await execute();
  } catch (error) {
    networkErrorCodes = requestNetworkErrorCodes([error]);
    let failure = new ProtocolGatewayError(503, `${stage}_unavailable`);
    if (request.signal.aborted) {
      failure = new ProtocolGatewayError(499, "client_disconnected");
    } else if (error instanceof ProtocolBudgetError) {
      failure = new ProtocolGatewayError(429, "rate_limited", error.retryAfter);
    } else if (error instanceof ProtocolGatewayError) {
      failure = error;
    } else if (error instanceof ProtocolError) {
      failure = new ProtocolGatewayError(
        503,
        `${stage}_${error.code}`,
        error.retryAfterSeconds
      );
    } else if (error instanceof Error && error.name === "TimeoutError") {
      failure = new ProtocolGatewayError(503, `${stage}_timeout`);
    }
    ({ code } = failure);
    let message = `${source} is temporarily unavailable`;
    if (failure.status === 410) {
      message =
        source === "Mastodon"
          ? "This Mastodon post is unavailable."
          : "Refresh to load a new Bluesky feed";
    } else if (failure.status === 429) {
      message = "Too many requests. Try again shortly.";
    } else if (failure.status < 500) {
      message = "Invalid protocol request";
    }
    response = Response.json({ error: message }, { status: failure.status });
    if (failure.status === 429 || failure.status >= 500) {
      response.headers.set(
        "retry-after",
        String(Math.max(1, failure.retryAfter))
      );
    }
  } finally {
    if (isSearch) {
      activeSearches -= 1;
    } else if (!isFeed) {
      active -= 1;
    }
  }
  for (const [key, value] of Object.entries(headers)) {
    if (
      key === "cache-control" &&
      response.headers.get("content-type")?.startsWith("text/event-stream")
    ) {
      response.headers.set(key, "private, no-store, no-transform");
      continue;
    }
    response.headers.set(key, value);
  }
  if (guest.cookie) {
    response.headers.append("set-cookie", guest.cookie);
  }
  const interactionKind = route.endsWith("/interactions")
    ? new URL(request.url).searchParams.get("kind")
    : null;
  const fields = {
    ...(route.endsWith("/interactions")
      ? {
          interactionKind:
            interactionKind &&
            [
              "post",
              "responses",
              "bookmarks",
              "amplified",
              "comments",
              "reveal",
            ].includes(interactionKind)
              ? interactionKind
              : "detail",
        }
      : {}),
    code: code === "ok" && response.status >= 500 ? "handler_response" : code,
    durationMs: Math.round(performance.now() - startedAt),
    event: "protocols.gateway",
    operation,
    requestId: id,
    route,
    stage,
    status: response.status,
    ...(networkErrorCodes.length ? { networkErrorCodes } : {}),
  };
  if (response.status >= 500) {
    getWebLogger()?.warn(fields, "Protocol gateway dependency failed");
  } else {
    getWebLogger()?.debug(fields, "Protocol gateway request completed");
  }
  return timing.finish(response, operation);
}
