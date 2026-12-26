import { accountDeletionProgress } from "@asm/db";
import { z } from "zod";

import { resolveAppOrigin } from "@/lib/auth/auth-internal";
import { parseBoundedJsonBody } from "@/lib/messages/bounded-json";

import { digest, privateResponse } from "../receipt";

const lookup = z.strictObject({ receipt: z.string().regex(/^[0-9a-f]{64}$/u) });

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (
    (origin && origin !== new URL(resolveAppOrigin()).origin) ||
    request.headers.get("sec-fetch-site") === "cross-site"
  ) {
    return privateResponse({ error: "Invalid origin." }, 403);
  }
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim() !==
    "application/json"
  ) {
    return privateResponse({ error: "Expected JSON." }, 415);
  }
  const parsed = lookup.safeParse(
    await parseBoundedJsonBody(request, 256).catch(() => null)
  );
  if (!parsed.success) {
    return privateResponse({ error: "Invalid receipt." }, 400);
  }
  try {
    const status = await accountDeletionProgress(digest(parsed.data.receipt));
    return status
      ? privateResponse(status)
      : privateResponse({ error: "Receipt unknown or expired." }, 404);
  } catch {
    return privateResponse({ error: "Please try again later." }, 503);
  }
}
