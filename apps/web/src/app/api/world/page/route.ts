import { getClientIpFromRequest, hashViewerId } from "@asm/db";
import { worldSorts } from "@asm/ui/lib/world-filters";
import { sources, worldCategories } from "@asm/ui/lib/world-stories";
import type { Outlet } from "@asm/ui/lib/world-stories";
import { after } from "next/server";

import { getSessionFromApi } from "@/lib/auth/session";
import { networkFeedContext } from "@/lib/recommendations/network-context";
import { publisherEdition, legacyPublisher } from "@/lib/world/editions";
import { worldFeed } from "@/lib/world/feed";
import { retryWorldInventory } from "@/lib/world/lookup";
import { worldPage } from "@/lib/world/pages";
import { worldLimit } from "@/lib/world/rate-limit";

const headers = { "Cache-Control": "private, no-store" };

function parseOutletList(raw: string | null): Outlet[] {
  if (!raw) {
    return [];
  }
  const allowed = new Set<string>(sources);
  return [
    ...new Set(
      raw
        .split(",")
        .map((item) => item.trim())
        .filter((item): item is Outlet => allowed.has(item))
    ),
  ].slice(0, sources.length);
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const source = (["all", ...sources] as const).find(
    (value) => value === (params.get("source") ?? "all")
  );
  const category = worldCategories.find(
    (value) => value === (params.get("category") ?? "All")
  );
  const sort = worldSorts.find(
    (value) => value === (params.get("sort") ?? "Mixed")
  );
  const home = params.get("home") === "1";
  const query = (params.get("q") ?? "").trim().toLowerCase();
  const cursor = params.get("cursor");
  const pinned = parseOutletList(params.get("pinned"));
  const muted = parseOutletList(params.get("muted"));
  if (
    !source ||
    (source !== "all" &&
      params.get("edition") !== "2" &&
      !legacyPublisher(source)) ||
    !category ||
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
  const start = performance.now();
  const session = await getSessionFromApi();
  const viewer = session?.user?.id ?? "";
  if (home && !viewer) {
    return new Response(null, { status: 401, headers });
  }
  const rotationScope = viewer || hashViewerId(getClientIpFromRequest(request));
  const limited = await worldLimit("world-feed", rotationScope);
  if (limited) {
    return limited;
  }
  const live = params.get("live") === "1" && !cursor;
  const authorized = performance.now();
  const [feed, context] = await Promise.all([
    worldFeed(after, cursor ? "restore" : false),
    viewer ? networkFeedContext(viewer) : undefined,
  ]);
  if (cursor && feed.restoring) {
    return retryWorldInventory();
  }
  if (!feed.stories.length) {
    return new Response(null, { status: 503, headers });
  }
  if (home && params.get("profile") !== context?.selected.id) {
    return new Response(null, { status: 409, headers });
  }
  const loaded = performance.now();
  const data = await worldPage(
    publisherEdition(feed.stories, params.get("edition")),
    {
      source,
      edition: params.get("edition") === "2" ? "2" : "1",
      category,
      sort,
      home,
      query,
      viewer,
      rotationScope,
      pinned,
      muted,
      context,
      live,
    },
    cursor
  );
  const timing = [
    `world-access;dur=${(authorized - start).toFixed(1)}`,
    `world-inventory-context;dur=${(loaded - authorized).toFixed(1)}`,
    `world-page;dur=${(performance.now() - loaded).toFixed(1)}`,
  ].join(", ");
  return Response.json(data, {
    status: data ? 200 : 410,
    headers: { ...headers, "Server-Timing": timing },
  });
}
