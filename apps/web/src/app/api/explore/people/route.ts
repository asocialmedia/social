import { consumeRateLimit, getClientIpFromRequest } from "@asm/db";
import { createLogger } from "@asm/logger";
import {
  DEFAULT_EXPLORE_PEOPLE_LIMIT,
  explorePeopleSourceFilterSchema,
  MAX_EXPLORE_PEOPLE_LIMIT,
  MAX_PEOPLE_CURSOR_LENGTH,
  MAX_PEOPLE_QUERY_LENGTH,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { readExplorePeople } from "@/lib/users/explore-people";

const logger = createLogger({ serviceName: "api-explore-people" });

const querySchema = z.object({
  cursor: z.string().max(MAX_PEOPLE_CURSOR_LENGTH).optional(),
  federated: z.enum(["0", "1"]).optional().default("0"),
  followingOnly: z.enum(["0", "1"]).optional().default("0"),
  includeNewJoins: z.enum(["0", "1"]).optional().default("0"),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_EXPLORE_PEOPLE_LIMIT)
    .optional()
    .default(DEFAULT_EXPLORE_PEOPLE_LIMIT),
  newOnly: z.enum(["0", "1"]).optional().default("0"),
  q: z.string().trim().max(MAX_PEOPLE_QUERY_LENGTH).optional().default(""),
  source: explorePeopleSourceFilterSchema.optional().default("all"),
});

const RESPONSE_HEADERS = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie, Authorization",
};

export async function GET(request: Request) {
  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();
  const parsed = querySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams)
  );
  if (!parsed.success) {
    return Response.json(
      { error: "invalid_query" },
      { headers: RESPONSE_HEADERS, status: 400 }
    );
  }

  const session = await getSessionFromApi();
  const viewerId = session?.user?.id ?? "";
  const { cursor, followingOnly, includeNewJoins, limit, newOnly, q, source } =
    parsed.data;

  if (followingOnly === "1" && !viewerId) {
    return Response.json(
      { error: "authentication_required" },
      { headers: RESPONSE_HEADERS, status: 401 }
    );
  }

  const ip = getClientIpFromRequest(request);
  const isSearch = q.length > 0;
  const rateLimitId = viewerId ? `user:${viewerId}` : `ip:${ip}`;
  let limitPerMinute = 120;
  if (!viewerId) {
    limitPerMinute = isSearch ? 20 : 45;
  } else if (isSearch) {
    limitPerMinute = 60;
  }

  try {
    const rate = await consumeRateLimit({
      bucket: "explore-people",
      identifier: rateLimitId,
      limit: limitPerMinute,
      windowSeconds: 60,
    });
    if (!rate.allowed) {
      return Response.json(
        { error: "rate_limited" },
        {
          headers: {
            ...RESPONSE_HEADERS,
            "Retry-After": String(rate.retryAfterSeconds),
            "X-RateLimit-Remaining": String(rate.remaining),
          },
          status: 429,
        }
      );
    }
  } catch (error) {
    // Rate-limiter outages should not take down directory reads.
    logger.warn(
      { err: error, requestId },
      "explore people rate limit check failed"
    );
  }

  try {
    const { response, status } = await readExplorePeople({
      cursor: cursor ?? null,
      federated:
        process.env.ASM_MASTODON_READS !== "0" &&
        (source === "mastodon" || parsed.data.federated === "1"),
      followingOnly: followingOnly === "1",
      includeNewJoins: includeNewJoins === "1",
      limit,
      newOnly: newOnly === "1",
      query: q,
      requestId,
      signal: request.signal,
      source,
      viewerId,
    });
    return Response.json(response, {
      headers: { ...RESPONSE_HEADERS, "x-request-id": requestId },
      status,
    });
  } catch (error) {
    logger.error({ err: error, requestId }, "explore people request failed");
    return Response.json(
      { error: "unavailable" },
      { headers: RESPONSE_HEADERS, status: 503 }
    );
  }
}
