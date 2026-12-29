import {
  mastodonImageSource,
  mastodonAuthorId,
  mastodonMediaHost,
  mastodonAttachmentAllowed,
  mastodonAttachmentSource,
} from "@asm/protocols/discovery";

import { guardedProtocolImage } from "./guarded-protocol-image";

export async function mastodonImage(
  actor: string,
  url: string,
  banner: boolean,
  context?: string
) {
  const schema =
    context === undefined ? mastodonImageSource : mastodonAttachmentSource;
  if (
    !mastodonAuthorId.safeParse(actor).success ||
    !schema.safeParse(url).success
  ) {
    return null;
  }
  const source = new URL(url);
  const origin = new URL(actor).hostname;
  const type = banner ? "headers" : "avatars";
  if (
    context === undefined
      ? source.hostname !== mastodonMediaHost(origin) ||
        !source.pathname.startsWith(`/accounts/${type}/`)
      : !mastodonAttachmentAllowed(origin, url)
  ) {
    return null;
  }
  return await guardedProtocolImage("mastodon", url, banner, context);
}
