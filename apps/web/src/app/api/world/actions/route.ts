import { hasSafetyRestriction, prisma, visibleAccount } from "@asm/db";
import { after } from "next/server";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { eddieKey, eddieScores } from "@/lib/world/eddie-votes";
import { worldFeed } from "@/lib/world/feed";
import { learnWorldAction } from "@/lib/world/feedback";
import { enrich } from "@/lib/world/pages";
import { worldLimit } from "@/lib/world/rate-limit";
import { publicStory } from "@/lib/world/stories";

const headers = { "Cache-Control": "private, no-store" };
const mutation = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("vote"),
    value: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
  }),
  z.object({
    action: z.literal("eddie"),
    content: z.string().trim().min(1).max(1000),
    requestId: z.uuid(),
  }),
  z.object({ action: z.literal("delete"), id: z.uuid() }),
]);

// Enforce the byte budget even when the client streams without a Content-Length.
async function actionBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) {
    return null;
  }
  const bytes = new Uint8Array(8192);
  let size = 0;
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- Stop consuming the stream as soon as it exceeds the limit.
    const { done, value } = await reader.read();
    if (done) {
      return JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)));
    }
    if (size + value.byteLength > bytes.length) {
      void reader.cancel().catch(() => null);
      return null;
    }
    bytes.set(value, size);
    size += value.byteLength;
  }
}

async function handle(request: Request) {
  const session = await getSessionFromApi();
  const userId = session?.user?.id;
  if (!userId) {
    return new Response(null, { status: 401, headers });
  }
  const params = new URL(request.url).searchParams;
  const storyKey = params.get("key");
  if (!storyKey || !/^[a-f0-9]{64}$/.test(storyKey)) {
    return new Response(null, { status: 400, headers });
  }
  const limited = await worldLimit(
    request.method === "GET" ? "world-feed" : "world-action",
    userId
  );
  if (limited) {
    return limited;
  }
  if (request.method === "GET") {
    const offset = Number(params.get("offset") ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10_000) {
      return new Response(null, { status: 400, headers });
    }
    const rows = await prisma.orm.public.WorldEddie.where({ storyKey })
      .where((row) => row.user.some(visibleAccount(userId)))
      .select("id", "content", "userId", "createdAt")
      .include("user", (account) =>
        account.select("username", "displayName", "avatarUrl")
      )
      .orderBy([(row) => row.createdAt.desc(), (row) => row.id.desc()])
      .offset(offset)
      .limit(31)
      .all();
    const scores = await eddieScores(
      rows.map((row) => row.id),
      userId
    );
    return Response.json(
      {
        items: rows.slice(0, 30).map(({ user, ...row }) => ({
          ...row,
          ...user,
          createdAt: row.createdAt.toString(),
          user: { ...user, id: row.userId },
          deleted: false,
          source: "asm",
          aura: 0,
          userVote: 0,
          ...scores.get(eddieKey(row.id)),
        })),
        more: rows.length > 30,
      },
      { headers }
    );
  }
  if (
    !request.headers.get("content-type")?.includes("application/json") ||
    Number(request.headers.get("content-length")) > 8192
  ) {
    return new Response(null, { status: 400, headers });
  }
  const parsed = mutation.safeParse(
    await actionBody(request).catch(() => null)
  );
  if (!parsed.success) {
    return new Response(null, { status: 400, headers });
  }
  const input = parsed.data;
  if (input.action === "delete") {
    const deleted = await prisma.orm.public.WorldEddie.where({
      storyKey,
      userId,
      id: input.id,
    }).deleteAndCount();
    if (deleted) {
      await prisma.orm.public.WorldVote.where({
        storyKey: eddieKey(input.id),
      }).deleteAndCount();
    }
    return new Response(null, { status: 204, headers });
  }
  const feed = await worldFeed(after);
  const story = feed.stories.find((item) => item.key === storyKey);
  if (!story) {
    return new Response(null, { status: 404, headers });
  }
  if (input.action === "vote") {
    const where = { userId, storyKey };
    if (input.value === 0) {
      await prisma.orm.public.WorldVote.where(where).deleteAndCount();
    } else {
      const { value } = input;
      await prisma.orm.public.WorldVote.upsert({
        conflictOn: ["userId", "storyKey"],
        create: { ...where, value },
        update: { value },
      });
    }
  } else {
    const budget = await worldLimit("world-eddie", userId);
    if (budget) {
      return budget;
    }
    if (await hasSafetyRestriction(userId, ["restrictComments"])) {
      return new Response(null, { status: 403, headers });
    }
    const { requestId, content } = input;
    const row = await prisma.orm.public.WorldEddie.upsert({
      conflictOn: ["userId", "requestId"],
      create: { requestId, storyKey, userId, content },
      update: { requestId },
    });
    if (row.storyKey !== storyKey || row.content !== content) {
      return new Response(null, { status: 409, headers });
    }
  }
  await learnWorldAction(
    userId,
    story,
    params.get("revision"),
    input.action === "vote" ? input.value : "comment"
  ).catch(() => false);
  const [state] = await enrich([story], userId);
  return Response.json(publicStory(state), { headers });
}

export { handle as GET, handle as POST };
