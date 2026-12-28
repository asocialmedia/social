import { getClientIpFromRequest, hashViewerId } from "@asm/db";

import { lookupWorldStory } from "@/lib/world/lookup";
import { worldLimit } from "@/lib/world/rate-limit";
import { worldThumbnail } from "@/lib/world/thumbnails";

const missing = () =>
  new Response(null, {
    status: 404,
    headers: { "Cache-Control": "no-store" },
  });

export async function GET(request: Request) {
  const key = new URL(request.url).searchParams.get("key");
  if (!key || !/^[a-f0-9]{64}$/u.test(key)) {
    return missing();
  }
  const limited = await worldLimit(
    "world-thumbnail",
    hashViewerId(getClientIpFromRequest(request))
  );
  if (limited) {
    return limited;
  }
  const story = await lookupWorldStory(key);
  if (story instanceof Response) {
    return story;
  }
  const bytes = story && (await worldThumbnail(story));
  if (!bytes) {
    return missing();
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Cache-Control": "public, max-age=600",
      "Content-Type": "image/jpeg",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
