import { z } from "zod";

const authority =
  "(?:did:(?:plc|web):[A-Za-z0-9._:%-]+|[a-zA-Z0-9-]+(?:\\.[a-zA-Z0-9-]+)+)";
const rkey = "(?!\\.{1,2}$)[A-Za-z0-9._:~-]{1,512}";
const collection = (type: string) =>
  z
    .string()
    .trim()
    .max(2300)
    .regex(
      new RegExp(`^at://${authority}/${type.replaceAll(".", "\\.")}/${rkey}$`)
    );

export const generatorUri = collection("app.bsky.feed.generator");
export const starterPackUri = collection("app.bsky.graph.starterpack");
export const pinnedGenerators = z
  .array(generatorUri)
  .max(10)
  .transform((values) => [...new Set(values)]);
export const starterPackPreview = z.object({
  name: z.string().max(1024),
  members: z
    .array(z.object({ id: z.string().max(2048), handle: z.string().max(253) }))
    .max(150),
  uri: starterPackUri,
});

export function blueskyCollection(input: string) {
  const value = input.trim();
  const match =
    /^https:\/\/bsky\.app\/(?:starter-pack\/(?<packActor>[^/]+)\/(?<packKey>[^/?#]+)|profile\/(?<feedActor>[^/]+)\/feed\/(?<feedKey>[^/?#]+))\/?(?:[?#].*)?$/u.exec(
      value
    )?.groups;
  let uri = value;
  if (match?.packActor) {
    uri = `at://${match.packActor}/app.bsky.graph.starterpack/${match.packKey}`;
  } else if (match?.feedActor) {
    uri = `at://${match.feedActor}/app.bsky.feed.generator/${match.feedKey}`;
  }
  if (generatorUri.safeParse(uri).success) {
    return { kind: "feed" as const, uri };
  }
  if (starterPackUri.safeParse(uri).success) {
    return { kind: "pack" as const, uri };
  }
  return null;
}

export const collectionEndpoint = "/api/protocols/bluesky/collections";

const importResult = z.object({
  followed: z.number().int().min(0).max(10),
  skipped: z.number().int().min(0).max(10),
  full: z.boolean(),
  retryable: z.array(z.string().max(2048)).max(10).default([]),
});

export async function importStarterPack(
  pack: z.infer<typeof starterPackPreview>,
  request: (path: string, init: RequestInit) => Promise<unknown>,
  onProgress: (message: string) => void,
  signal: AbortSignal
) {
  let followed = 0;
  let skipped = 0;
  const remaining: typeof pack.members = [];
  for (let offset = 0; offset < pack.members.length; offset += 10) {
    signal.throwIfAborted();
    const batch = pack.members.slice(offset, offset + 10);
    let result: z.infer<typeof importResult>;
    try {
      result = importResult.parse(
        // oxlint-disable-next-line no-await-in-loop -- Stop issuing writes as soon as the account hits its limit.
        await request(collectionEndpoint, {
          body: JSON.stringify({
            uri: pack.uri,
            actors: batch.map((member) => member.id),
          }),
          method: "POST",
          signal,
        })
      );
    } catch {
      signal.throwIfAborted();
      // A lost response may have committed some follows. The server rechecks membership on retry.
      remaining.push(...pack.members.slice(offset));
      onProgress(
        "Import paused. Existing follows are saved. Retry the selected accounts."
      );
      break;
    }
    followed += result.followed;
    skipped += result.skipped;
    remaining.push(
      ...batch.filter((member) => result.retryable.includes(member.id))
    );
    const progress = [`Followed ${followed} in ASM`, `${skipped} skipped`];
    if (remaining.length) {
      progress.push(
        `${remaining.length} couldn’t be verified. Retry the selected accounts.`
      );
    }
    if (result.full) {
      progress.push("Follow limit reached");
    }
    onProgress(progress.join(" · "));
    if (result.full) {
      break;
    }
  }
  return remaining.length ? { ...pack, members: remaining } : undefined;
}

export function collectionPath(feed: string, cursor?: string | null) {
  const query = new URLSearchParams({ feed });
  if (cursor) {
    query.set("cursor", cursor);
  }
  return `${collectionEndpoint}?${query}`;
}
export function generatorDetails(uri: string) {
  const [creator = "", , key = ""] = uri.slice(5).split("/");
  const words = key.replaceAll(/[-_]+/gu, " ").trim();
  return {
    title: words ? words[0]?.toUpperCase() + words.slice(1) : key,
    creator: creator.startsWith("did:") ? creator : `@${creator}`,
  };
}

export function togglePackMember(selected: ReadonlySet<string>, id: string) {
  const next = new Set(selected);
  if (!next.delete(id)) {
    next.add(id);
  }
  return next;
}
