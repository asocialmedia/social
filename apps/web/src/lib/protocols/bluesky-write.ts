import { createHash } from "node:crypto";

import type { BlueskyPart, ExternalPost } from "@asm/protocols/contracts";
import {
  asAtUriString,
  currentDatetimeString,
  isTidString,
  LexError,
} from "@atproto/lex";
import type { Client } from "@atproto/lex";
import { app } from "@bsky/sdk/lexicons";

export type BlueskyWrite =
  | { action: "amplify" | "bookmark"; active: boolean; uri: string }
  | { action: "comment"; content: string; requestId: string; uri: string };

export function assertBlueskyAuthor(client: Client, did: string) {
  if (!did || client.did !== did) {
    throw new Error("The Bluesky account changed");
  }
}

// Stable public record IDs use the linked account DID, target and action only.
// Keep the encoding compatible with records created before a lost response.
export function blueskyInteractionKey(
  did: string,
  uri: string,
  action: string
) {
  let value =
    createHash("sha256")
      .update(JSON.stringify(["asm", did, uri, action]))
      .digest()
      .readBigUInt64BE() %
    2n ** 63n;
  const alphabet = "234567abcdefghijklmnopqrstuvwxyz";
  let key = "";
  for (let index = 0; index < 13; index += 1) {
    key = alphabet[Number(value % 32n)] + key;
    value /= 32n;
  }
  if (!isTidString(key)) {
    throw new Error("Invalid interaction record key");
  }
  return key;
}

export async function writeBlueskyInteraction(
  client: Client,
  did: string,
  input: BlueskyWrite,
  post?: ExternalPost
) {
  assertBlueskyAuthor(client, did);
  const signal = AbortSignal.timeout(12_000);
  const uri = asAtUriString(input.uri);
  if (input.action === "bookmark") {
    const options = {
      service: "did:web:api.bsky.app#bsky_appview" as const,
      signal,
    };
    if (input.active) {
      if (!post) {
        throw new Error("The source post is unavailable");
      }
      await client.call(
        app.bsky.bookmark.createBookmark,
        { cid: post.revision, uri },
        options
      );
    } else {
      await client.call(app.bsky.bookmark.deleteBookmark, { uri }, options);
    }
    return;
  }
  const rkey = blueskyInteractionKey(
    did,
    input.uri,
    input.action === "comment" ? `comment:${input.requestId}` : "repost"
  );
  const find = async () => {
    try {
      return input.action === "comment"
        ? await client.get(app.bsky.feed.post, { rkey, signal })
        : await client.get(app.bsky.feed.repost, { rkey, signal });
    } catch (error) {
      if (error instanceof LexError && error.error === "RecordNotFound") {
        return;
      }
      throw error;
    }
  };
  const existing = await find();
  if (existing) {
    const target =
      existing.value.$type === "app.bsky.feed.repost"
        ? existing.value.subject.uri
        : existing.value.reply?.parent.uri;
    if (target !== input.uri) {
      throw new Error("Interaction record conflict");
    }
    if (input.action === "amplify" && !input.active) {
      await client.delete(app.bsky.feed.repost, {
        rkey,
        signal,
        swapRecord: existing.cid,
      });
    }
    return;
  }
  if (input.action === "amplify" && !input.active) {
    return;
  }
  if (!post) {
    throw new Error("The source post is unavailable");
  }
  const subject = { cid: post.revision, uri };
  let root = subject;
  if (
    input.action === "comment" &&
    post.replyRoot &&
    post.replyRoot !== input.uri
  ) {
    const rootPost = await client.call(
      app.bsky.feed.getPosts,
      { uris: [asAtUriString(post.replyRoot)] },
      { service: "did:web:api.bsky.app#bsky_appview", signal }
    );
    const record = rootPost.posts.find((entry) => entry.uri === post.replyRoot);
    if (!record) {
      throw new Error("The source thread is unavailable");
    }
    root = { cid: record.cid, uri: record.uri };
  }
  try {
    await (input.action === "comment"
      ? client.create(
          app.bsky.feed.post,
          {
            createdAt: currentDatetimeString(),
            reply: { parent: subject, root },
            text: input.content,
          },
          { rkey, signal }
        )
      : client.create(
          app.bsky.feed.repost,
          { createdAt: currentDatetimeString(), subject },
          { rkey, signal }
        ));
  } catch (error) {
    // A simultaneous retry may have committed this exact record first.
    if (!(await find())) {
      throw error;
    }
  }
}

// Each reply needs the preceding CID. Stable keys also recover a committed
// record when the PDS accepts a write but the response is lost.
export async function writeBlueskyThread(
  client: Client,
  did: string,
  postId: string,
  parts: readonly BlueskyPart[],
  signal = AbortSignal.timeout(15_000)
) {
  assertBlueskyAuthor(client, did);
  if (!parts.length) {
    throw new Error("Missing Bluesky author or text");
  }
  interface Reference {
    uri: ReturnType<typeof asAtUriString>;
    cid: string;
  }
  const publish = async (
    index: number,
    root?: Reference,
    parent?: Reference
  ): Promise<void> => {
    const part = parts[index];
    if (!part) {
      return;
    }
    const rkey = blueskyInteractionKey(did, postId, `crosspost:${index}`);
    const reply = parent && root ? { parent, root } : undefined;
    let record: Reference;
    try {
      record = await client.create(
        app.bsky.feed.post,
        {
          createdAt: currentDatetimeString(),
          text: part.text,
          ...(reply ? { reply } : {}),
        },
        { rkey, signal }
      );
    } catch (error) {
      const existing = await client.get(app.bsky.feed.post, { rkey, signal });
      const previous = existing.value.reply;
      if (
        !existing.cid ||
        existing.uri !== `at://${did}/app.bsky.feed.post/${rkey}` ||
        existing.value.text !== part.text ||
        previous?.parent.uri !== parent?.uri ||
        previous?.parent.cid !== parent?.cid ||
        previous?.root.uri !== root?.uri ||
        previous?.root.cid !== root?.cid
      ) {
        throw error;
      }
      record = { cid: existing.cid, uri: existing.uri };
    }
    const current = { cid: record.cid, uri: record.uri };
    return publish(index + 1, root ?? current, current);
  };
  await publish(0);
}
