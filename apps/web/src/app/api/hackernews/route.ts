import { hackerNewsAPI, hackerNewsSource } from "@asm/aggregator/hackernews";
import {
  getClientIpFromHeaders,
  getTrustedIngressIp,
  hashViewerId,
} from "@asm/db";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const page = Math.trunc(Number(searchParams.get("page") || "0"));
    const limit = Math.trunc(Number(searchParams.get("limit") || "30"));
    const search = searchParams.get("search") || undefined;
    const sort = searchParams.get("sort") || "score";
    const type = searchParams.get("type") || "all";

    if (
      !Number.isSafeInteger(page) ||
      page < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      return NextResponse.json(
        { error: "Invalid page or limit" },
        { status: 400 }
      );
    }
    const ip =
      process.env.NODE_ENV === "production"
        ? getTrustedIngressIp(request.headers)
        : getClientIpFromHeaders(request.headers);
    const result = await hackerNewsSource.discover(
      {
        identifier: hashViewerId(ip),
        limit,
        page,
        search,
        sort,
        type,
      },
      { signal: request.signal }
    );

    return NextResponse.json(
      {
        stories: result.items,
        hasMore: result.cursor !== null,
        total: result.total,
      },
      {
        headers: {
          "cache-control": "public, s-maxage=60, stale-while-revalidate=120",
        },
      }
    );
  } catch (error) {
    console.error("Error fetching HN stories:", error);

    if ((error as { statusCode?: number }).statusCode === 429) {
      return NextResponse.json(
        { error: "Rate limit exceeded. Please try again later." },
        { status: 429 }
      );
    }

    return NextResponse.json(
      { error: "Failed to fetch stories" },
      { status: (error as { statusCode?: number }).statusCode || 500 }
    );
  }
}

export async function POST() {
  try {
    await hackerNewsAPI.refreshCache();
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error refreshing HN stories:", error);
    return NextResponse.json(
      { error: "Failed to refresh stories" },
      { status: (error as { statusCode?: number }).statusCode || 500 }
    );
  }
}
