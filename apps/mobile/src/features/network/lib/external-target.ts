import {
  externalObjectIdentity,
  mastodonAuthorId,
} from "@asm/protocols/discovery";

type Source = "bluesky" | "mastodon";

// Match the profile gateway's DID and handle formats.
const blueskyActor =
  /^(?:did:(?:plc|web):[A-Za-z0-9._:%-]+|[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+)$/u;

export function externalProfileTarget(actor: unknown, source?: Source) {
  if (typeof actor !== "string") {
    return null;
  }
  const valid =
    (source !== "bluesky" && mastodonAuthorId.safeParse(actor).success) ||
    (source !== "mastodon" && actor.length <= 256 && blueskyActor.test(actor));
  return valid
    ? ({ pathname: "/external-profile", params: { actor } } as const)
    : null;
}

type PostTarget =
  | { pathname: "/external-post"; params: { uri: string } }
  | { pathname: "/external-media"; params: { index: string; uri: string } };

export function externalPostTarget(
  uri: unknown,
  index?: unknown,
  source?: Source
): PostTarget | null {
  if (typeof uri !== "string") {
    return null;
  }
  const identity = externalObjectIdentity(uri);
  if (!identity || (source && identity.source !== source)) {
    return null;
  }
  if (index === undefined) {
    return { pathname: "/external-post", params: { uri } };
  }

  const slot = identity.source === "mastodon" ? /^[0-3]$/u : /^[0-7]$/u;
  if (typeof index !== "string" || !slot.test(index)) {
    return null;
  }
  return { pathname: "/external-media", params: { index, uri } };
}
