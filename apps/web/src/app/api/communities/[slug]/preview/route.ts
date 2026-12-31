import { getCommunityPreview } from "@asm/db";

import { readOptionalViewer } from "@/lib/auth/read-viewer";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const viewer = await readOptionalViewer();
  if (viewer instanceof Response) {
    return viewer;
  }
  const preview = await getCommunityPreview(slug, viewer?.id ?? "");
  return Response.json(preview ?? { error: "Community not found" }, {
    headers: { "cache-control": "private, no-store", vary: "Cookie" },
    status: preview ? 200 : 404,
  });
}
