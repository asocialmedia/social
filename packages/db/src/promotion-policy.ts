import { createHash } from "node:crypto";

import {
  abortable,
  assessPromotion,
  promotionFeatures,
  promotionModel,
} from "@asm/protocols/discovery";
import type { PromotionModel } from "@asm/protocols/discovery";

import { cacheRedis } from "./redis";

interface Candidate {
  id: string;
  userId?: string;
  author?: { id: string };
  content?: string | null;
  text?: string;
  revision?: string;
  externalLink?: { url: string; thumbnailUrl?: string | null } | null;
  media?: readonly { url: string }[];
  attachments?: readonly { id: string }[];
}

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const prefix = "promotion:v1:";
const week = 604_800;
// Match the native post classification marker without extending campaign history.
export const NATIVE_CLASSIFICATION_SECONDS = 30 * 24 * 60 * 60;
function identity(post: Candidate) {
  const text = post.text ?? post.content ?? "";
  const url = post.externalLink?.url ?? "";
  const author = digest(
    post.author ? `bsky:${post.author.id}` : `asm:${post.userId}`
  );
  const id = digest(post.id);
  const revision = digest(
    JSON.stringify([
      author,
      post.revision,
      text,
      url,
      post.externalLink?.thumbnailUrl,
      post.media?.map((item) => item.url) ??
        post.attachments?.map((item) => item.id) ??
        [],
    ])
  );
  const features = promotionFeatures(
    text,
    url,
    Boolean(
      post.attachments?.length ||
      post.media?.length ||
      post.externalLink?.thumbnailUrl
    )
  );
  const template = text
    .slice(0, 1024)
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll(/https?:\/\/\S+|@[\w.]+|\d+/gu, " ")
    .replaceAll(/[^\p{L}]+/gu, " ")
    .trim();
  const campaign =
    (features.solicitation || features.deal) && template.length >= 18
      ? digest([author, features.domain, template].join("|"))
      : "";
  return {
    author,
    id,
    revision,
    features,
    campaign,
    domain: features.domain ? digest(features.domain) : "",
  };
}

// Only observations from verified inventory or persisted posts reach this script.
// Bound the rolling window, deduplicate retries, and never count impressions as posts.
const observeScript = `
local now=tonumber(ARGV[1])
local function observe(key,member,flag)
 redis.call('zremrangebyscore',key,'-inf',now-604800)
 if flag then
  redis.call('zadd',key,'NX',now,member)
  redis.call('zremrangebyrank',key,0,-129)
  redis.call('expire',key,604800)
 else redis.call('zrem',key,member) end
 return redis.call('zcard',key)
end
local n=observe(KEYS[1],ARGV[2],true)
local offers=observe(KEYS[2],ARGV[2],ARGV[3]=='1')
local copies=0
local sellers=0
if ARGV[4]~='' then copies=observe(KEYS[3],ARGV[2],true) end
if ARGV[5]~='' then
 if ARGV[3]=='1' then sellers=observe(KEYS[4],ARGV[6],true)
 else sellers=redis.call('zcount',KEYS[4],now-604800,'+inf') end
end
local model=cjson.decode(ARGV[7])
if model==cjson.null then
 local old=redis.call('get',KEYS[5])
 if old then model=cjson.decode(old).model end
end
local record=cjson.encode({historyUntil=now+604800,repeated=copies>=3, commercialAccount=n>=6 and offers/n>=0.75,commercialDomain=sellers>=5, campaign=ARGV[4], model=model})
redis.call('set',KEYS[5],record,'EX',ARGV[8])
if ARGV[4]~='' then redis.call('set',KEYS[6],ARGV[4],'EX',604800) else redis.call('del',KEYS[6]) end
return 1`;

export async function recordPromotionObservations(
  rows: readonly { post: Candidate; model: PromotionModel | null }[]
) {
  const batch = cacheRedis.pipeline();
  let count = 0;
  for (const { post, model } of rows.slice(0, 200)) {
    if (!post.author?.id && !post.userId) {
      continue;
    }
    const { author, id, revision, features, campaign, domain } = identity(post);
    const confirmed =
      assessPromotion(features, model) === "suppress" ||
      (!features.protected &&
        features.solicitation &&
        features.deal &&
        (!model || model.editorial < 0.1));
    batch.eval(
      observeScript,
      6,
      `${prefix}posts:${author}`,
      `${prefix}offers:${author}`,
      `${prefix}series:${campaign}`,
      `${prefix}domain:${domain}`,
      `${prefix}post:${id}:${revision}`,
      `${prefix}index:${id}`,
      Math.floor(Date.now() / 1000),
      id,
      confirmed ? "1" : "0",
      campaign,
      domain,
      author,
      JSON.stringify(model),
      post.author ? week : NATIVE_CLASSIFICATION_SECONDS
    );
    count += 1;
  }
  if (count) {
    const results = await batch.exec();
    if (!results || results.some(([error]) => error)) {
      throw new Error("Promotion cache update failed");
    }
  }
}

// A dismissal is a private preference, never a training label about another person.
export async function campaignFeedback(
  viewer: string,
  postId: string,
  undo: boolean
) {
  const id = digest(postId);
  const campaign = await cacheRedis.get(`${prefix}index:${id}`);
  if (!campaign) {
    return;
  }
  const key = `${prefix}dismiss:${digest(viewer)}:${campaign}`;
  if (undo) {
    await cacheRedis.zrem(key, id);
    return;
  }
  await cacheRedis
    .multi()
    .zadd(key, Date.now(), id)
    .zremrangebyrank(key, 0, -33)
    .expire(key, week)
    .exec();
}

export async function promotionPolicy(
  posts: readonly Candidate[],
  viewer?: string
) {
  const suppressed = new Set<string>();
  const demoted = new Set<string>();
  const result = { suppressed, demoted };
  if (!posts.length) {
    return result;
  }
  try {
    const keys = posts.map(identity);
    const read = cacheRedis.pipeline();
    for (const key of keys) {
      read.get(`${prefix}post:${key.id}:${key.revision}`);
      if (viewer && key.campaign) {
        read.zcount(
          `${prefix}dismiss:${digest(viewer)}:${key.campaign}`,
          Date.now() - week * 1000,
          "+inf"
        );
      }
    }
    const values = await abortable(read.exec(), AbortSignal.timeout(100));
    if (!values) {
      return result;
    }
    let index = 0;
    for (const [i, key] of keys.entries()) {
      const raw = values[index]?.[1];
      index += 1;
      const dismissals =
        viewer && key.campaign ? Number(values[index]?.[1]) : 0;
      if (viewer && key.campaign) {
        index += 1;
      }
      if (typeof raw !== "string") {
        continue;
      }
      const entry: unknown = JSON.parse(raw);
      if (!entry || typeof entry !== "object") {
        continue;
      }
      const model = promotionModel(Reflect.get(entry, "model"));
      const action = assessPromotion(key.features, model, {
        repeated:
          Number(Reflect.get(entry, "historyUntil")) > Date.now() / 1000 &&
          Reflect.get(entry, "repeated") === true,
        commercialAccount: Reflect.get(entry, "commercialAccount") === true,
        commercialDomain: Reflect.get(entry, "commercialDomain") === true,
        dismissedCampaign: dismissals >= 2,
      });
      if (action === "suppress") {
        suppressed.add(posts[i].id);
      }
      if (action === "demote") {
        demoted.add(posts[i].id);
      }
    }
  } catch {
    // An unavailable cache or unrecognized entry is never evidence against a post.
  }
  return result;
}
