import { externalBlockIds, externalTargetHidden } from "@asm/db";
import {
  blueskyMediaIsExplicit,
  externalUriSchema,
} from "@asm/protocols/discovery";

import { explicitContentEnabled } from "@/lib/posts/explicit-content-enabled";
import { readBlueskyPosts } from "@/lib/protocols/service";

import { blueskyAsset, videoBlobUrl } from "./download-policy";

const unavailable = () => new Response(null, { status: 404 });
export async function downloadBlueskyMedia(request: Request, userId: string) {
  const params = new URL(request.url).searchParams;
  const uri = externalUriSchema.safeParse(params.get("uri"));
  const index = params.get("index");
  if (!uri.success || !index || !/^[0-3]$/.test(index)) {
    return new Response(null, { status: 400 });
  }
  const author = uri.data.split("/").at(2);
  const blocked = await externalBlockIds(userId);
  if (
    !author ||
    blocked.has(author) ||
    (await externalTargetHidden(uri.data))
  ) {
    return unavailable();
  }
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(60_000)]);
  const options = { signal, redirect: "error", cache: "no-store" } as const;
  try {
    const explicit = await explicitContentEnabled(userId);
    const posts = await readBlueskyPosts(
      [uri.data],
      signal,
      undefined,
      false,
      true,
      explicit
    );
    const post = posts.find(
      (item) => item.id === uri.data && item.author.id === author
    );
    const media = post?.media[Number(index)];
    if (!post || !media || (!explicit && blueskyMediaIsExplicit(post))) {
      return unavailable();
    }
    const asset = blueskyAsset(media, author);
    if (!asset) {
      return unavailable();
    }
    let { url } = media;
    if (asset.video) {
      const identity = await fetch(`https://plc.directory/${author}`, options);
      if (!identity.ok) {
        return unavailable();
      }
      const blob = videoBlobUrl(await identity.json(), author, asset.cid);
      if (!blob) {
        return unavailable();
      }
      url = blob.href;
    }
    const response = await fetch(url, options);
    const length = Number(response.headers.get("content-length"));
    const mime = asset.video ? "video/mp4" : "image/jpeg";
    const maxBytes = (asset.video ? 128 : 12) * 1024 * 1024;
    if (
      response.status !== 200 ||
      !response.body ||
      response.headers.get("content-type")?.split(";")[0] !== mime ||
      length > maxBytes
    ) {
      await response.body?.cancel();
      return unavailable();
    }
    let bytes = 0;
    const body = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          bytes += chunk.byteLength;
          if (bytes > maxBytes) {
            throw new Error("Media exceeds download size limit");
          }
          controller.enqueue(chunk);
        },
      })
    );
    return new Response(body, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": `attachment; filename="bluesky-${
          asset.cid
        }${asset.video ? '.mp4"' : '.jpg"'}`,
        "Content-Type": mime,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response(null, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
