import {
  mastodonImageSource,
  mastodonAuthorId,
  mastodonMediaHost,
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
  const mediaHost = mastodonMediaHost(new URL(actor).hostname);
  const type = banner ? "headers" : "avatars";
  if (
    source.hostname !== mediaHost ||
    (context === undefined && !source.pathname.startsWith(`/accounts/${type}/`))
  ) {
    return null;
  }
  return await guardedProtocolImage("mastodon", url, banner, context);
}
