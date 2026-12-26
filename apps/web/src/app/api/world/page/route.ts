import { getClientIpFromRequest, hashViewerId } from "@asm/db";
import { worldSorts } from "@asm/ui/lib/world-filters";
import { sources } from "@asm/ui/lib/world-stories";
import { after } from "next/server";

import { getSessionFromApi } from "@/lib/auth/session";
import { networkFeedContext } from "@/lib/recommendations/network-context";
import { worldFeed } from "@/lib/world/feed";
import { worldPage } from "@/lib/world/pages";
import { worldLimit } from "@/lib/world/rate-limit";

const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const source = (["all", ...sources] as const).find(
    (value) => value === (params.get("source") ?? "all")
  );
  const sort = worldSorts.find(
    (value) => value === (params.get("sort") ?? "Mixed")
  );
  const home = params.get("home") === "1";
  const query = (params.get("q") ?? "").trim().toLowerCase();
  const cursor = params.get("cursor");
  if (
    !source ||
    !sort ||
    query.length > 160 ||
    (cursor !== null && !/^[a-f0-9]{64}\.[1-9]\d{0,4}$/.test(cursor)) ||
    (home &&
      (source !== "all" ||
        !["Mixed", "Latest", "Trending"].includes(sort) ||
        query))
  ) {
    return new Response(null, { status: 400, headers });
  }
  const session = await getSessionFromApi();
  const viewer = session?.user?.id ?? "";
  if (home && !viewer) {
    return new Response(null, { status: 401, headers });
  }
  const limited = await worldLimit(
    "world-feed",
    viewer || hashViewerId(getClientIpFromRequest(request))
  );
  if (limited) {
    return limited;
  }
  const live = params.get("live") === "1" && !cursor;
  const [feed, context] = await Promise.all([
    worldFeed(after),
    viewer ? networkFeedContext(viewer) : undefined,
  ]);
  if (!feed.stories.length) {
    return new Response(null, { status: 503, headers });
  }
  if (home && params.get("profile") !== context?.selected.id) {
    return new Response(null, { status: 409, headers });
  }
  const data = await worldPage(
    feed.stories,
    { source, sort, home, query, viewer, context, live },
    cursor
  );
  return Response.json(data, { status: data ? 200 : 410, headers });
}
