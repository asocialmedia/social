import {
  canViewCommunity,
  getCachedCommunityStats,
  getCommunityBySlug,
  getMembership,
} from "@asm/db";
import { createLogger } from "@asm/logger";

import { readOptionalViewer } from "@/lib/auth/read-viewer";

const logger = createLogger({ serviceName: "community-detail-api" });

// Community detail: identity + aggregated stats + the viewer's membership.
// Viewing is public; the membership block is empty for guests.
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const viewer = await readOptionalViewer();
  if (viewer instanceof Response) {
    return viewer;
  }
  const userId = viewer?.id ?? "";

  try {
    const community = await getCommunityBySlug(slug);
    if (!community) {
      return Response.json({ error: "Community not found" }, { status: 404 });
    }

    // A PRIVATE community's identity and stats are members-only. 404 rather
    // than 403 so the response does not confirm the slug exists.
    if (!(await canViewCommunity(community, userId))) {
      return Response.json({ error: "Community not found" }, { status: 404 });
    }

    const [stats, membership] = await Promise.all([
      getCachedCommunityStats(community.id),
      userId ? getMembership(community.id, userId) : Promise.resolve(null),
    ]);

    return Response.json({ community, membership, stats });
  } catch (error) {
    logger.error({ error: String(error), slug }, "community detail failed");
    return Response.json(
      { error: "Couldn't load that community" },
      { status: 500 }
    );
  }
}
