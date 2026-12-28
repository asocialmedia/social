import { prisma } from "@asm/db";

import { getSessionFromApi } from "@/lib/auth/session";
import { publisherEdition } from "@/lib/world/editions";
import { worldFeed } from "@/lib/world/feed";
import { learnWorldAction } from "@/lib/world/feedback";
import { worldLimit } from "@/lib/world/rate-limit";
import { publicStory } from "@/lib/world/stories";
import type { WorldStory } from "@/lib/world/stories";

export async function GET(request: Request) {
  const session = await getSessionFromApi();
  const user = session?.user;
  if (!user) {
    return new Response(null, { status: 401 });
  }
  const limited = await worldLimit("world-bookmarks", user.id);
  if (limited) {
    return limited;
  }
  const bookmarks = prisma.orm.public.WorldBookmark.where({ userId: user.id });
  if (new URL(request.url).searchParams.get("keys") === "1") {
    const keys = await bookmarks.select("storyKey").all();
    return Response.json(keys.map((row) => row.storyKey));
  }
  const rows = await bookmarks
    .select("snapshot")
    .orderBy((row) => row.createdAt.desc())
    .all();
  return Response.json(
    publisherEdition(
      rows.map((row) => JSON.parse(row.snapshot) as WorldStory),
      new URL(request.url).searchParams.get("edition")
    ).map(publicStory)
  );
}

async function changeBookmark(request: Request) {
  const session = await getSessionFromApi();
  const user = session?.user;
  if (!user) {
    return new Response(null, { status: 401 });
  }
  const limited = await worldLimit("world-save", user.id);
  if (limited) {
    return limited;
  }
  const storyKey = new URL(request.url).searchParams.get("key");
  if (!storyKey || !/^[a-f0-9]{64}$/.test(storyKey)) {
    return new Response(null, { status: 400 });
  }
  const where = { storyKey, userId: user.id };
  if (request.method === "DELETE") {
    await prisma.orm.public.WorldBookmark.where(where).deleteAndCount();
  } else {
    // Only snapshot stories supplied by the server's trusted feeds.
    const feed = await worldFeed();
    const story = feed.stories.find(
      (item) => item.key === storyKey && !item.hnId
    );
    if (!story) {
      return new Response(null, { status: 404 });
    }
    const snapshot = JSON.stringify(story);
    await prisma.orm.public.WorldBookmark.upsert({
      conflictOn: ["userId", "storyKey"],
      create: { ...where, snapshot },
      update: { snapshot },
    });
    await learnWorldAction(
      user.id,
      story,
      new URL(request.url).searchParams.get("revision"),
      "bookmark"
    ).catch(() => false);
  }
  return new Response(null, { status: 204 });
}
export { changeBookmark as POST, changeBookmark as DELETE };
