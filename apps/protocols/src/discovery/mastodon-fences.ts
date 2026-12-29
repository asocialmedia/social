import type { ExternalPost } from "@asm/protocols/contracts";
import {
  mastodonInstance,
  mastodonInventoryFor,
} from "@asm/protocols/discovery";

interface Store {
  eval: (
    script: string,
    keys: number,
    ...values: (string | number)[]
  ) => Promise<unknown>;
}

// A federated copy carries the receiving server's numeric IDs. Invalidation
// always belongs to the original URI, even when reading a remote thread.
export function fenceKeys(post: ExternalPost) {
  const origin = mastodonInstance.parse(new URL(post.id).hostname);
  const inventory = mastodonInventoryFor(origin);
  const id = post.id.split("/").at(-1);
  return [
    `${inventory}:withdrawn:${id}`,
    `${inventory}:revision:${id}`,
    `${inventory}:restricted:${post.author.id}`,
  ] as const;
}

// Each triple of keys is in the inventory hash slot. Only timestamps and
// denial flags outlive the snapshot. Edited revisions cover the feed horizon.
export const acceptRevision = `
local function remember(key,uri,at)
 local index=key..':recent'
 redis.call('ZADD',index,at,uri)
 redis.call('ZREMRANGEBYRANK',index,0,-241)
 redis.call('EXPIRE',index,3600)
end
local function accept(offset,revision,ttl)
 if redis.call('EXISTS',KEYS[offset],KEYS[offset+2])>0 then return false end
 local previous = tonumber(redis.call('GET',KEYS[offset+1]) or '0')
 if previous>tonumber(revision) then return false end
 if previous>0 and previous<tonumber(revision) then
  local direct=string.gsub(KEYS[offset+1],':revision:',':direct:')
  redis.call('DEL',direct)
 end
 redis.call('SET',KEYS[offset+1],revision,'EX',ttl)
 return true
end
`;

const inventoryRows = `
local function inventoryRows(key)
 local data=redis.call('GET',key)
 if not data then return {} end
 local rows=cjson.decode(data)
 for _,field in ipairs({'overflow','directory'}) do
  local extra=redis.call('HGET',key..':clips',field)
  if extra then
   for _,entry in ipairs(cjson.decode(extra)) do
    table.insert(rows,{id=entry.id,revision=entry.revision,author={id=entry.actor}})
   end
  end
 end
 return rows
end
`;

export function revisionArgs(post: ExternalPost) {
  const revision = Date.parse(post.revision);
  return [revision, revision > Date.parse(post.createdAt) ? 90 * 86_400 : 180];
}

// Filter a bounded profile or thread in one round trip. A newly observed
// edit also invalidates the previous discovery snapshot and in-flight writer.
export async function currentMastodonPosts(
  store: Store,
  posts: ExternalPost[],
  sources?: ReadonlyMap<string, string>
) {
  if (!posts.length) {
    return [];
  }
  const keys = posts.flatMap((post) => {
    const inventory = mastodonInventoryFor(
      mastodonInstance.parse(new URL(post.id).hostname)
    );
    return [...fenceKeys(post), inventory, `${inventory}:generation`];
  });
  const accepted = await store.eval(
    `${acceptRevision}
${inventoryRows}
local result = {}
local snapshots = {}
local attachments=cjson.decode(ARGV[#ARGV-1])
for i=1,#KEYS,5 do
 local j=(i-1)/5*4+1
 local allowed=accept(i,ARGV[j],ARGV[j+1])
 if allowed then
  local key=KEYS[i+3]
  remember(key,ARGV[j+2],ARGV[#ARGV])
  local media=attachments[ARGV[j+2]]
  if media then
   local direct=key..':direct:'..string.match(ARGV[j+2],'(%d+)$')
   redis.call('DEL',direct)
   redis.call('HSET',direct,unpack(media))
   redis.call('EXPIRE',direct,90)
  end
  if snapshots[key]==nil then
   snapshots[key]={}
   for _,row in ipairs(inventoryRows(key)) do snapshots[key][row.id]=row.revision end
  end
  local old=snapshots[key][ARGV[j+2]]
  if old and old~=ARGV[j+3] then
   redis.call('INCR',KEYS[i+4])
   redis.call('DEL',key,key..':clips')
   snapshots[key]={}
  end
 end
 table.insert(result,allowed and 1 or 0)
end
return result`,
    keys.length,
    ...keys,
    ...posts.flatMap((post) => [...revisionArgs(post), post.id, post.revision]),
    JSON.stringify(
      Object.fromEntries(
        posts.flatMap((post) => {
          const media = post.media.flatMap(({ url }) => {
            const source = sources?.get(url);
            return source ? [url, source] : [];
          });
          return media.length && media.length === post.media.length * 2
            ? [[post.id, media]]
            : [];
        })
      )
    ),
    Date.now()
  );
  if (!Array.isArray(accepted) || accepted.length !== posts.length) {
    throw new Error("Invalid revision check");
  }
  return posts.filter((_, index) => accepted[index] === 1);
}

export async function restrictMastodonTarget(
  store: Store,
  inventory: string,
  target: string,
  actor = false,
  temporary = false
) {
  const id = target.split("/").at(-1);
  await store.eval(
    `
${inventoryRows}
local found=false
for _,row in ipairs(inventoryRows(KEYS[2])) do
 if row.id==ARGV[1] or (row.author and row.author.id==ARGV[1]) then found=true break end
end
local recent=KEYS[2]..':recent'
if string.find(ARGV[1],'/statuses/',1,true) then
 redis.call('DEL',KEYS[2]..':direct:'..string.match(ARGV[1],'(%d+)$'))
end
local known=redis.call('ZSCORE',recent,ARGV[1])
if ARGV[2]=='post' and (found or known or redis.call('EXISTS',KEYS[4])==1) then
 redis.call('ZREM',recent,ARGV[1])
 redis.call('SET',KEYS[3],'1')
 redis.call('DEL',KEYS[4])
else
 redis.call('SET',KEYS[3],'1','NX','EX',180)
end
if found then
 redis.call('INCR',KEYS[1])
 redis.call('DEL',KEYS[2],KEYS[2]..':clips')
end
return 1`,
    4,
    `${inventory}:generation`,
    inventory,
    actor
      ? `${inventory}:restricted:${target}`
      : `${inventory}:withdrawn:${id}`,
    `${inventory}:revision:${id}`,
    target,
    actor || temporary ? "temporary" : "post"
  );
}
