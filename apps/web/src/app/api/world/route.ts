import { getClientIpFromRequest, hashViewerId } from "@asm/db";
import { after } from "next/server";

import { legacyPublisher } from "@/lib/world/editions";
import { eligibleWorldStories } from "@/lib/world/eligibility";
import { worldFeed } from "@/lib/world/feed";
import { lookupWorldStory } from "@/lib/world/lookup";
import { readOpens, recordOpen } from "@/lib/world/opens";
import { worldLimit } from "@/lib/world/rate-limit";
import { publicStory } from "@/lib/world/stories";

export async function GET(request: Request) {
  const limited = await worldLimit(
    "world-feed",
    hashViewerId(getClientIpFromRequest(request))
  );
  if (limited) {
    return limited;
  }
  const { stories: inventory, delayed } = await worldFeed(after);
  if (!inventory.length) {
    return Response.json(
      { stories: inventory, delayed },
      {
        status: 503,
        headers: { "Cache-Control": "no-store", "Retry-After": "60" },
      }
    );
  }
  // Bound the legacy single-response feed. Current clients use paged reads.
  const counts = new Map<string, number>();
  const bounded = inventory.filter((story) => {
    const count = counts.get(story.source) ?? 0;
    counts.set(story.source, count + 1);
    return legacyPublisher(story.source) && count < 50;
  });
  const stories = await eligibleWorldStories(bounded);
  return Response.json(
    {
      delayed,
      stories: stories.map(publicStory),
      opens: await readOpens(stories),
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}

export async function POST(request: Request) {
  const viewer = hashViewerId(getClientIpFromRequest(request));
  const limited = await worldLimit("world-open", viewer);
  if (limited) {
    return limited;
  }
  const url = new URL(request.url);
  const key = url.searchParams.get("open");
  if (
    request.headers.get("origin") !== url.origin ||
    !key ||
    !/^[a-f0-9]{64}$/.test(key)
  ) {
    return new Response(null, { status: 400 });
  }
  const story = await lookupWorldStory(key);
  if (story instanceof Response) {
    return story;
  }
  const [visible] = story ? await eligibleWorldStories([story]) : [];
  if (!visible) {
    return new Response(null, { status: 404 });
  }
  try {
    return Response.json({ count: await recordOpen(key, viewer) });
  } catch {
    return new Response(null, { status: 503 });
  }
}
