import { fromPrismaDateTime, prisma, toPrismaDateTime } from "@asm/db";
import type {
  LemmyBookmark,
  LemmyBookmarkPage,
} from "@asm/protocols/contracts";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { protocolJsonBody, protocolRoute } from "@/lib/protocols/gateway";
import { lemmySourceForViewer } from "@/lib/protocols/lemmy-viewer";

const pageSize = 6;
const after = z.tuple([z.iso.datetime(), z.uuid()]);
const add = z.strictObject({
  ref: z
    .string()
    .min(1)
    .max(2048)
    .regex(/^[\w-]+$/u),
});
const remove = z.strictObject({ id: z.uuid() });
const invalid = () =>
  Response.json({ error: "Invalid bookmark request" }, { status: 400 });

export function GET(request: Request) {
  return protocolRoute(request, "lemmy", async () => {
    const session = await getSessionFromApi();
    const userId = session?.user.id;
    if (!userId) {
      return new Response(null, { status: 401 });
    }
    const params = new URL(request.url).searchParams;
    let query = prisma.orm.public.LemmyBookmark.where({ userId })
      .orderBy([(row) => row.createdAt.desc(), (row) => row.id.desc()])
      .limit(pageSize + 1);
    if (params.size) {
      const cursor = after.safeParse(params.get("cursor")?.split("|"));
      if (!cursor.success || params.size !== 1) {
        return invalid();
      }
      const [date, id] = cursor.data;
      query = query.cursor({ id, createdAt: toPrismaDateTime(new Date(date)) });
    }
    const rows = await query.all();
    const page = rows.slice(0, pageSize);
    const last = page.at(-1);
    const nextCursor =
      rows.length > pageSize && last
        ? `${fromPrismaDateTime(last.createdAt).toISOString()}|${last.id}`
        : null;
    if (!page.length) {
      return Response.json({ items: [], nextCursor });
    }
    const source = await lemmySourceForViewer(userId);
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(10_000),
    ]);
    const items = await Promise.all(
      page.map(async ({ id, postId, postRef }): Promise<LemmyBookmark> => {
        // Resolve every save through the viewer policy, including cached upstream records.
        const item = await source.lookup(postRef, { signal }).catch(() => null);
        const card = item && source.card(item);
        if (card?.kind !== "post" || card.post.id !== postId) {
          return { id, post: null, matureCommunity: false };
        }
        return {
          id,
          post: { ...card.post, bookmarkId: id },
          matureCommunity: card.community.nsfw,
        };
      })
    );
    return Response.json({ items, nextCursor } satisfies LemmyBookmarkPage);
  });
}

export function POST(request: Request) {
  return protocolRoute(request, "lemmy", async () => {
    const session = await getSessionFromApi();
    const userId = session?.user.id;
    if (!userId) {
      return new Response(null, { status: 401 });
    }
    const input = add.safeParse(await protocolJsonBody(request, 4096));
    if (!input.success) {
      return invalid();
    }
    const source = await lemmySourceForViewer(userId);
    const item = await source.lookup(input.data.ref, {
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]),
    });
    if (item?.kind !== "post") {
      return new Response(null, { status: 404 });
    }
    const { id: postId, ref: postRef } = item.post;
    const bookmark = await prisma.orm.public.LemmyBookmark.upsert({
      conflictOn: ["userId", "postId"],
      create: { userId, postId, postRef },
      update: { postRef },
    });
    return Response.json({ id: bookmark.id });
  });
}

export function DELETE(request: Request) {
  return protocolRoute(request, "lemmy", async () => {
    const session = await getSessionFromApi();
    const userId = session?.user.id;
    if (!userId) {
      return new Response(null, { status: 401 });
    }
    const input = remove.safeParse(await protocolJsonBody(request));
    if (!input.success) {
      return invalid();
    }
    // Removal must still work after withdrawal, a block or a change of signing token.
    await prisma.orm.public.LemmyBookmark.where({
      userId,
      id: input.data.id,
    }).deleteAndCount();
    return new Response(null, { status: 204 });
  });
}
