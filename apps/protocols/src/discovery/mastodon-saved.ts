import {
  mastodonDiscoveryInstances,
  mastodonInstance,
  mastodonPostId,
  mastodonInventoryFor,
  readJsonBounded,
} from "@asm/protocols/discovery";
import type { MastodonInstance } from "@asm/protocols/discovery";
import { z } from "zod";

import { createMastodonResource } from "./mastodon-resource";

const registryPage = z.strictObject({
  refs: z.array(mastodonPostId).max(12),
  more: z.boolean(),
});
type Store = Parameters<typeof createMastodonResource>[0];
type Reader = Parameters<typeof createMastodonResource>[1];

// Rotate through canonical references even when their original discovery watch
// expired. No user identifiers, bodies or profile interests leave the app.
export function savedMastodonSweep(
  redis: Store,
  reader: Reader,
  instance: MastodonInstance,
  config: { asmUrl: string; token: string },
  registry: Reader = fetch
) {
  const inventory = mastodonInventoryFor(mastodonInstance.parse(instance));
  const lease = `${inventory}:saved:lease`;
  const cursor = `${inventory}:saved:after`;
  const resource = createMastodonResource(redis, reader);
  return async (signal: AbortSignal) => {
    if (signal.aborted || process.env.ASM_MASTODON_READS === "0") {
      return;
    }
    const owner = crypto.randomUUID();
    const after = await redis.eval(
      `
 if redis.call("EXISTS",KEYS[3])==1 or not redis.call("SET",KEYS[1],ARGV[1],"EX",55,"NX") then return false end
 return redis.call("GET",KEYS[2]) or ""`,
      3,
      lease,
      cursor,
      `${inventory}:pause`,
      owner
    );
    if (typeof after !== "string") {
      return;
    }
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
    const url = new URL("/api/internal/protocols/follows", config.asmUrl);
    url.searchParams.set("mastodon", instance);
    if (after) {
      url.searchParams.set("after", after);
    }
    const response = await registry(url.href, {
      headers: { authorization: `Bearer ${config.token}` },
      cache: "no-store",
      redirect: "error",
      signal: deadline,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return;
    }
    const { refs, more } = registryPage.parse(
      await readJsonBounded(response, 32 * 1024, deadline)
    );
    if (refs.some((uri) => new URL(uri).hostname !== instance)) {
      return;
    }
    deadline.throwIfAborted();
    // Skip permanent tombstones and reintroduce older references to the same batch checks.
    const due = await redis.eval(
      `
 if redis.call('GET',KEYS[1])~=ARGV[1] then return false end
 local due={}
 for i=3,#ARGV do
 local uri=ARGV[i]
 local id=string.match(uri,"(%d+)$")
 if redis.call('TTL',KEYS[2]..':withdrawn:'..id)~=-1 then
 redis.call('ZADD',KEYS[2]..':recent',ARGV[2],uri)
 table.insert(due,id)
 end
 end
 redis.call('ZREMRANGEBYRANK',KEYS[2]..':recent',0,-241)
 redis.call('EXPIRE',KEYS[2]..':recent',3600)
 return due`,
      2,
      lease,
      inventory,
      owner,
      Date.now(),
      ...refs
    );
    if (!Array.isArray(due)) {
      return;
    }
    if (due.length) {
      const params = new URLSearchParams({
        kind: "batch",
        instance,
        ids: due.join(","),
      });
      const result = await resource(
        new Request(`http://localhost/v1/mastodon?${params}`, {
          signal: deadline,
        })
      );
      if (result instanceof Response) {
        return;
      }
    }
    deadline.throwIfAborted();
    await redis.eval(
      `
 if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end
 if ARGV[2]=="" then redis.call('DEL',KEYS[2]) else redis.call('SET',KEYS[2],ARGV[2]) end
 return 1`,
      2,
      lease,
      cursor,
      owner,
      more ? (refs.at(-1) ?? "") : ""
    );
  };
}

// Keep a bounded background workload as the set of saved origins grows.
export function rotatingSavedMastodonSweep(
  redis: Store,
  reader: Reader,
  config: { asmUrl: string; token: string },
  registry: Reader = fetch
) {
  let after = "";
  return async (signal: AbortSignal) => {
    if (signal.aborted || process.env.ASM_MASTODON_READS === "0") {
      return;
    }
    const url = new URL("/api/internal/protocols/follows", config.asmUrl);
    url.searchParams.set("mastodonOrigin", after);
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
    const response = await registry(url.href, {
      headers: { authorization: `Bearer ${config.token}` },
      cache: "no-store",
      redirect: "error",
      signal: deadline,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return;
    }
    const { instance } = z
      .object({ instance: mastodonInstance.nullable() })
      .parse(await readJsonBounded(response, 1024, deadline));
    after = instance ?? "";
    if (
      instance &&
      !mastodonDiscoveryInstances.some((seed) => seed === instance)
    ) {
      await savedMastodonSweep(
        redis,
        reader,
        instance,
        config,
        registry
      )(signal);
    }
  };
}
