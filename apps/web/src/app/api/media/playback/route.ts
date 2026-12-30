import { consumeRateLimit } from "@asm/db";
import { readJsonBounded } from "@asm/protocols/discovery";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { getWebLogger } from "@/lib/otel";

const count = z.number().int().nonnegative().max(100_000_000);
const sample = z.strictObject({
  surface: z.enum(["viewer", "inline"]),
  startupMs: count.nullable(),
  stalls: count,
  waitingMs: count,
  aborted: count,
  frames: count,
  dropped: count,
});

export async function POST(request: Request) {
  if (request.headers.get("sec-fetch-site") !== "same-origin") {
    return new Response(null, { status: 403 });
  }
  const data = sample.safeParse(
    await readJsonBounded(request, 512, request.signal).catch(() => null)
  );
  if (!data.success || data.data.dropped > data.data.frames) {
    return new Response(null, { status: 400 });
  }
  const session = await getSessionFromApi();
  if (!session?.user?.id) {
    return new Response(null, { status: 401 });
  }
  const budget = await consumeRateLimit({
    bucket: "media-playback",
    identifier: session.user.id,
    limit: 60,
    windowSeconds: 60,
  }).catch(() => null);
  if (!budget?.allowed) {
    return new Response(null, { status: budget ? 429 : 503 });
  }
  getWebLogger()?.info(
    { event: "media.playback", ...data.data },
    "Video playback sample"
  );
  return new Response(null, { status: 204 });
}
