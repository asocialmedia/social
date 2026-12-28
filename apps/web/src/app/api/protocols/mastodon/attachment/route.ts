import { externalBlockIds, externalTargetHidden } from "@asm/db";
import {
  mastodonActorForPost,
  mastodonPostId,
  mastodonMediaHost,
  mastodonInstance,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { mastodonImage } from "@/lib/protocols/mastodon-image";
import { mastodonMediaCurrent } from "@/lib/protocols/mastodon-media-current";
import { readMastodonResource } from "@/lib/protocols/mastodon-service";
import {
  classifiedMastodonPhoto,
  classifiedMastodonClip,
  clipResponse,
} from "@/lib/protocols/mastodon-video";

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
  const params = requestSchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams)
  ).data;
  if (!params || process.env.ASM_MASTODON_READS === "0") {
    return unavailable();
  }
  const { uri, revision } = params;
  const actor = mastodonActorForPost(uri);
  const index = Number(params.index);
  const session = await getSessionFromApi();
  const blocked = await externalBlockIds(session?.user.id);
  if (
    !actor ||
    blocked.has(actor) ||
    (await externalTargetHidden(actor)) ||
    (await externalTargetHidden(uri))
  ) {
    return unavailable();
  }
  const detail = await readMastodonResource(
    { kind: "status", uri, media: "1" },
    request.signal
  ).catch(() => null);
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
  if (image.type === "video") {
    const poster = Boolean(params.poster);
    const video = await classifiedMastodonClip(detail.post, url, poster).catch(
      () => null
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
  const bytes =
    (await classifiedMastodonPhoto(detail.post, url, index).catch(
      () => null
    )) ??
    (await mastodonImage(
      actor,
      url,
      true,
      `${detail.post.text}\n${image.alt}`
    ));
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
