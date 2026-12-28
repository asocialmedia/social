import { externalTargetHidden } from "@asm/db";
import {
  mastodonAuthorId,
  mastodonMediaHost,
  mastodonInstance,
} from "@asm/protocols/discovery";

import { mastodonImage } from "@/lib/protocols/mastodon-image";
import { mastodonMediaCurrent } from "@/lib/protocols/mastodon-media-current";
import { allowMastodonMedia } from "@/lib/protocols/mastodon-media-request";
import { readMastodonResource } from "@/lib/protocols/mastodon-service";
import { feedTiming } from "@/lib/recommendations/feed-timing";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
function unavailable() {
  return new Response(null, { headers, status: 404 });
}
export async function GET(request: Request) {
  const timing = feedTiming(request);
  return timing.finish(await deliver(request), "mastodon-image");
}

async function deliver(request: Request) {
  const timing = feedTiming(request);
  const query = new URL(request.url).searchParams;
  const actor = mastodonAuthorId.safeParse(query.get("actor")).data;
  const kind = query.get("kind");
  if (
    !actor ||
    !(kind === "avatar" || kind === "banner") ||
    process.env.ASM_MASTODON_READS === "0"
  ) {
    return unavailable();
  }
  if (!(await timing.measure("auth", () => allowMastodonMedia(actor)))) {
    return unavailable();
  }
  const profile = await timing.measure("retrieval", () =>
    readMastodonResource(
      { kind: "profile", actor, media: "1" },
      request.signal
    ).catch(() => null)
  );
  const source = profile?.images?.[kind];
  if (
    !source ||
    !source.startsWith(
      `https://${mastodonMediaHost(mastodonInstance.parse(new URL(actor).hostname))}/accounts/${kind === "avatar" ? "avatars" : "headers"}/`
    )
  ) {
    return unavailable();
  }
  const bytes = await timing.measure("safety", () =>
    mastodonImage(actor, source, kind === "banner")
  );
  if (
    !bytes ||
    request.signal.aborted ||
    (await externalTargetHidden(actor)) ||
    !(await mastodonMediaCurrent(actor))
  ) {
    return unavailable();
  }
  return new Response(new Uint8Array(bytes), {
    headers: { ...headers, "Content-Type": "image/jpeg" },
  });
}
