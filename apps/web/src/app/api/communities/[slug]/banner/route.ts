import {
  linkCommunityMedia,
  removeCommunityMedia,
} from "@/lib/communities/link-media";

// Links a READY upload as the community banner. Owner/moderator only.
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const result = await linkCommunityMedia(slug, "banner", request);
  if ("error" in result) {
    return Response.json({ error: result.error }, { status: result.status });
  }
  return Response.json({ banner: { key: result.key, url: result.url } });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  return removeCommunityMedia(slug, "banner");
}
