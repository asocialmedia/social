import { createLogger } from "@asm/logger";

import { getSessionCheckFromApi } from "./session";

const logger = createLogger({ serviceName: "web" });

// An unavailable session lookup must never authorize a request or tell a
// signed-in client its credentials were rejected. Only retryable reads use this.
export async function readViewer() {
  const check = await getSessionCheckFromApi();
  if ("status" in check) {
    const headers = new Headers({ "Cache-Control": "private, no-store" });
    if (check.status === 429 && check.retryAfter) {
      headers.set("Retry-After", check.retryAfter);
    }
    logger.warn(
      { event: "auth.session.read.unavailable", status: check.status },
      "Session lookup unavailable for authenticated read"
    );
    return Response.json(
      {
        error:
          check.status === 429 ? "Too many requests" : "Session unavailable",
      },
      { headers, status: check.status }
    );
  }
  if (!check.result?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return check.result.user;
}
