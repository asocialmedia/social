import { externalTargetHidden } from "@asm/db";
import {
  mastodonActorForPost,
  mastodonPostId,
  mastodonMediaHost,
  mastodonInstance,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { mastodonImage } from "@/lib/protocols/mastodon-image";
import { mastodonMediaCurrent } from "@/lib/protocols/mastodon-media-current";
import {
  allowMastodonMedia,
  readMastodonMediaStatus,
} from "@/lib/protocols/mastodon-media-request";
import {
  classifiedMastodonPhoto,
  classifiedMastodonClip,
  clipResponse,
} from "@/lib/protocols/mastodon-video";
import { feedTiming } from "@/lib/recommendations/feed-timing";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const requestSchema = z.strictObject({
  uri: mastodonPostId,
  poster: z.literal("1").optional(),
  revision: z.iso.datetime({ offset: true }),
  index: z.string().regex(/^[0-3]$/u),
});
function unavailable() {
  return new Response(null, { headers, status: 404 });
}
export async function GET(request: Request) {
  const timing = feedTiming(request);
  return timing.finish(await deliver(request), "mastodon-attachment");
}

async function deliver(request: Request) {
  const timing = feedTiming(request);
  const params = requestSchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams)
  ).data;
  if (!params || process.env.ASM_MASTODON_READS === "0") {
    return unavailable();
  }
  const { uri, revision } = params;
  const actor = mastodonActorForPost(uri);
  const index = Number(params.index);
  if (
    !actor ||
    !(await timing.measure("auth", () => allowMastodonMedia(actor, uri)))
  ) {
    return unavailable();
  }
  const detail = await timing.measure("retrieval", () =>
    readMastodonMediaStatus(uri, revision, request.signal).catch(() => null)
  );
  const image = detail?.post?.media[index];
  const url = detail?.attachments?.[index];
  const host = mastodonMediaHost(mastodonInstance.parse(new URL(uri).hostname));
  if (
    !image ||
    !url ||
    !detail?.post ||
    detail.post.revision !== revision ||
    !url.startsWith(`https://${host}/media_attachments/files/`)
  ) {
    return unavailable();
  }
  const { post } = detail;
  if (image.type === "video") {
    const poster = Boolean(params.poster);
    const video = await timing.measure("safety", () =>
      classifiedMastodonClip(post, url, poster).catch(() => null)
    );
    if (
      !video ||
      request.signal.aborted ||
      (await externalTargetHidden(uri)) ||
      !(await mastodonMediaCurrent(actor, detail.post))
    ) {
      return unavailable();
    }
    return poster
      ? new Response(new Uint8Array(video), {
          headers: { ...headers, "Content-Type": "image/jpeg" },
        })
      : clipResponse(video, request.headers.get("range"));
  }
  if (params.poster || url.endsWith(".mp4")) {
    return unavailable();
  }
  const bytes = await timing.measure(
    "safety",
    async () =>
      (await classifiedMastodonPhoto(post, url, index).catch(() => null)) ??
      (await mastodonImage(actor, url, true, `${post.text}\n${image.alt}`))
  );

  if (
    !bytes ||
    request.signal.aborted ||
    (await externalTargetHidden(uri)) ||
    !(await mastodonMediaCurrent(actor, detail.post))
  ) {
    return unavailable();
  }
  return new Response(new Uint8Array(bytes), {
    headers: { ...headers, "Content-Type": "image/jpeg" },
  });
}
