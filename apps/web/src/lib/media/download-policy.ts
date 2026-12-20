import type { ExternalMedia } from "@asm/protocols/contracts";

export function downloadBudgets(viewer: string, target: string) {
  return [
    {
      bucket: "download-minute",
      identifier: viewer,
      limit: 12,
      windowSeconds: 60,
    },
    {
      bucket: "download-burst",
      identifier: viewer,
      limit: 3,
      windowSeconds: 5,
    },
    {
      bucket: "download-repeat",
      identifier: JSON.stringify([viewer, target]),
      limit: 1,
      windowSeconds: 4,
    },
  ];
}

// Accept only canonical media URLs from a resolved Bluesky post. Never
// forward app credentials, request headers, arbitrary origins or redirects.
export function blueskyAsset(media: ExternalMedia, author: string) {
  const video = media.type === "video";
  const match = video
    ? /^https:\/\/video\.bsky\.app\/watch\/(?<actor>[^/]+)\/(?<cid>b[a-z2-7]{20,100})\/playlist\.m3u8$/.exec(
        media.url
      )
    : /^https:\/\/cdn\.bsky\.app\/img\/feed_fullsize\/plain\/(?<actor>[^/]+)\/(?<cid>b[a-z2-7]{20,100})@jpeg$/.exec(
        media.url
      );
  if (
    !match?.groups?.cid ||
    !/^did:plc:[a-z0-9]{24}$/.test(author) ||
    (match.groups.actor !== author &&
      match.groups.actor !== encodeURIComponent(author))
  ) {
    return;
  }
  return { video, cid: match.groups.cid, author };
}
export function videoBlobUrl(identity: unknown, author: string, cid: string) {
  if (
    !identity ||
    typeof identity !== "object" ||
    !("id" in identity) ||
    identity.id !== author ||
    !("service" in identity) ||
    !Array.isArray(identity.service)
  ) {
    return;
  }
  for (const item of identity.service) {
    if (
      item?.type !== "AtprotoPersonalDataServer" ||
      !["#atproto_pds", `${author}#atproto_pds`].includes(item.id)
    ) {
      continue;
    }
    const host: unknown = item.serviceEndpoint;
    if (
      typeof host !== "string" ||
      !/^https:\/\/(?:bsky\.social|[a-z0-9-]+\.(?:us-east|us-west)\.host\.bsky\.network)\/?$/.test(
        host
      )
    ) {
      continue;
    }
    return new URL(
      `/xrpc/com.atproto.sync.getBlob?${new URLSearchParams({
        did: author,
        cid,
      })}`,
      host
    );
  }
}
