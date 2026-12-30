import { readViewer } from "@/lib/auth/read-viewer";
import { getBookmarkCounts } from "@/lib/posts/bookmark-counts";

export async function GET() {
  const user = await readViewer();
  if (user instanceof Response) {
    return user;
  }
  return Response.json(await getBookmarkCounts(user.id));
}
