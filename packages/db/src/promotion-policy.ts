import { createHash } from "node:crypto";

import {
  abortable,
  assessPromotion,
  promotionCard,
  promotionFeatures,
  promotionModel,
} from "@asm/protocols/discovery";
import type { PromotionModel } from "@asm/protocols/discovery";

import { cacheRedis } from "./redis";

export interface PromotionCandidate {
  id: string;
  userId?: string;
  author?: { id: string };
  content?: string | null;
  text?: string;
  revision?: string;
  externalLink?: {
    url: string;
    title?: string;
    thumbnailUrl?: string | null;
  } | null;
  embeds?: unknown;
  media?: readonly { url: string }[];
  attachments?: readonly { id: string }[];
}

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const prefix = "promotion:v1:";
const decisions = "promotion:v2:post:";
const horizon = 93 * 86_400;
export const PROMOTION_EVIDENCE = [
  "service_offer",
  "custom_solution",
  "merchant_preview",
  "commentary",
  "insufficient",
] as const;
export type PromotionEvidence = (typeof PROMOTION_EVIDENCE)[number];

export { promotionCard } from "@asm/protocols/discovery";

const maxOfferEditorial = 0.07;
export function promotionEvidenceSuppresses(
  evidence: unknown,
  features: ReturnType<typeof promotionFeatures>,
  model: PromotionModel | null
) {
  return (
    (evidence === "service_offer" || evidence === "custom_solution") &&
    Boolean(features.domain) &&
    !features.protected &&
    (!model || model.editorial <= maxOfferEditorial)
  );
}
const week = 604_800;
// Match the native post classification marker without extending campaign history.
export const NATIVE_CLASSIFICATION_SECONDS = 30 * 24 * 60 * 60;
function identity(post: PromotionCandidate) {
  const text = post.text ?? post.content ?? "";
  const preview = promotionCard(post);
  const url = post.externalLink?.url ?? preview?.url ?? "";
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
      preview?.card,
      post.externalLink?.thumbnailUrl,
      post.media?.map((item) => item.url) ??
        post.attachments?.map((item) => item.id).toSorted() ??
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
    hasCard: Boolean(preview),
    revision,
    features,
    campaign,
    domain: features.domain ? digest(features.domain) : "",
  };
}

// World supplies frozen publisher revisions. Reuse only the derived features
// and key material. Live decisions and viewer dismissals still come from Redis.
const worldIdentities = new WeakMap<
  PromotionCandidate,
  ReturnType<typeof identity>
>();
function policyIdentity(post: PromotionCandidate) {
  if (
    !post.id.startsWith("world:") ||
    !Object.isFrozen(post) ||
    !Object.isFrozen(post.externalLink) ||
    post.author ||
    post.embeds ||
    post.media ||
    post.attachments
  ) {
    return identity(post);
  }
  let key = worldIdentities.get(post);
  if (!key) {
    key = identity(post);
    worldIdentities.set(post, key);
  }
  return key;
}

export function promotionDecisionKey(post: PromotionCandidate) {
  const { id, revision } = identity(post);
  return `${decisions}${id}:${revision}`;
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
local model=cjson.decode(ARGV[7])
local modelConfirmed=ARGV[3]=='1'
local evidence=ARGV[9]
local previous=redis.call('get',KEYS[5])
if previous then
 local old=cjson.decode(previous)
 local fill=ARGV[13]=='1'
 local hasModel=old.model and old.model~=cjson.null
 local hasEvidence=old.evidence and old.evidence~=''
 if fill and (model==cjson.null or hasModel) and (evidence=='' or hasEvidence) then return 0 end
 if (model==cjson.null or fill) and hasModel then
  model=old.model
  modelConfirmed=old.modelConfirmed==true
 end
 if evidence=='' or (fill and hasEvidence) then evidence=old.evidence end
end
local offer=evidence=='service_offer' or evidence=='custom_solution'
local confirmed=modelConfirmed or (offer and ARGV[11]=='1' and (model==cjson.null or model.editorial<=tonumber(ARGV[12])))
local n=observe(KEYS[1],ARGV[2],true)
local offers=observe(KEYS[2],ARGV[2],confirmed)
local copies=0
local sellers=0
if ARGV[4]~='' then copies=observe(KEYS[3],ARGV[2],true) end
if ARGV[5]~='' then
 if confirmed then sellers=observe(KEYS[4],ARGV[6],true)
 else sellers=redis.call('zcount',KEYS[4],now-604800,'+inf') end
end
local ttl=tonumber(ARGV[8])
if evidence=='service_offer' or evidence=='custom_solution' or (model and model~=cjson.null) then
 ttl=tonumber(ARGV[10])
end
local record=cjson.encode({historyUntil=now+604800,repeated=copies>=3, commercialAccount=n>=6 and offers/n>=0.75,commercialDomain=sellers>=5, campaign=ARGV[4], model=model,modelConfirmed=modelConfirmed,evidence=evidence})
redis.call('set',KEYS[5],record,'EX',ttl)
if ARGV[4]~='' then redis.call('set',KEYS[6],ARGV[4],'EX',604800) else redis.call('del',KEYS[6]) end
return 1`;

export async function recordPromotionObservations(
  rows: readonly {
    post: PromotionCandidate;
    model: PromotionModel | null;
    evidence?: PromotionEvidence;
    fillMissingOnly?: boolean;
  }[]
) {
  const batch = cacheRedis.pipeline();
  let count = 0;
  for (const { post, model, evidence, fillMissingOnly } of rows.slice(0, 200)) {
    if (!post.author?.id && !post.userId) {
      continue;
    }
    const { author, id, revision, features, campaign, domain } = identity(post);
    const modelConfirmed =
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
      `${decisions}${id}:${revision}`,
      `${prefix}index:${id}`,
      Math.floor(Date.now() / 1000),
      id,
      modelConfirmed ? "1" : "0",
      campaign,
      domain,
      author,
      JSON.stringify(model),
      post.author ? week : horizon,
      evidence ?? "",
      horizon,
      features.domain && !features.protected ? "1" : "0",
      maxOfferEditorial,
      fillMissingOnly ? "1" : "0"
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

// Native CLEF scored text or the first image, never the preview. Bind those
// exact inputs to only one hydrated v2 revision, including the absence of a
// preview. A later card edit must not inherit the fallback. Never renew v1.
const nativeDecision = `
local current=redis.call('get',KEYS[1])
local legacy=redis.call('get',KEYS[2])
if not legacy then return {current,false} end
local ttl=redis.call('pttl',KEYS[2])
if ttl<=0 then return {current,false} end
local bound=redis.call('get',KEYS[3])
if not bound then
 redis.call('set',KEYS[3],ARGV[1],'PX',ttl)
elseif bound~=ARGV[1] then
 return {current,false}
end
return {current,legacy}`;

// During a rolling upgrade the old classifier can still publish v1 scores.
// Native v1 omitted cards and only saw the first attachment. Bluesky binds
// card contents to the record CID. Never carry a score across an ambiguous edit.
function decisionKeys(
  post: PromotionCandidate,
  key: ReturnType<typeof identity>
) {
  const current = `${decisions}${key.id}:${key.revision}`;
  const compatible = post.author
    ? Boolean(post.revision)
    : post.userId &&
      !post.id.startsWith("world:") &&
      (post.attachments?.length ?? 0) <= 1;
  if (!compatible) {
    return [current];
  }
  const revision = digest(
    JSON.stringify([
      key.author,
      post.revision,
      post.text ?? post.content ?? "",
      post.externalLink?.url ?? "",
      post.externalLink?.thumbnailUrl,
      post.media?.map((item) => item.url) ??
        post.attachments?.map((item) => item.id) ??
        [],
    ])
  );
  return [current, `${prefix}post:${key.id}:${revision}`];
}

function decodeDecision(raw: unknown) {
  if (typeof raw !== "string") {
    return;
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value;
    }
  } catch {
    // Ignore corrupt entries without dropping decisions for other posts.
  }
}

async function readDecisions(
  posts: readonly PromotionCandidate[],
  keys: ReturnType<typeof identity>[],
  viewer?: string
) {
  // World revisions have no legacy score. Keep per-post reads for campaigns
  // with dismissal checks and when the Redis endpoint requires same-slot keys.
  let deadline: AbortSignal | undefined;
  if (
    posts.length > 1 &&
    posts.length <= 512 &&
    posts.every(
      (post, index) =>
        worldIdentities.has(post) && !(viewer && keys[index].campaign)
    )
  ) {
    deadline = AbortSignal.timeout(100);
    try {
      const values = await abortable(
        cacheRedis.mget(
          ...keys.map((key) => `${decisions}${key.id}:${key.revision}`)
        ),
        deadline
      );
      return values.map((value) => [null, [value]] as const);
    } catch (error) {
      if (!(error instanceof Error && error.message.includes("CROSSSLOT"))) {
        throw error;
      }
    }
  }
  const read = cacheRedis.pipeline();
  for (const [i, key] of keys.entries()) {
    const versions = decisionKeys(posts[i], key);
    if (!posts[i].author && versions[1]) {
      read.eval(
        nativeDecision,
        3,
        versions[0],
        versions[1],
        `${versions[1]}:bound`,
        key.revision
      );
    } else {
      read.mget(...versions);
    }
    if (viewer && key.campaign) {
      read.zcount(
        `${prefix}dismiss:${digest(viewer)}:${key.campaign}`,
        Date.now() - week * 1000,
        "+inf"
      );
    }
  }
  return abortable(read.exec(), deadline ?? AbortSignal.timeout(100));
}

export async function promotionPolicy(
  posts: readonly PromotionCandidate[],
  viewer?: string
) {
  const suppressed = new Set<string>();
  const demoted = new Set<string>();
  const result = { suppressed, demoted };
  if (!posts.length) {
    return result;
  }
  try {
    const keys = posts.map(policyIdentity);
    const values = await readDecisions(posts, keys, viewer);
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
      if (!Array.isArray(raw)) {
        continue;
      }
      const current = decodeDecision(raw[0]);
      const previous = decodeDecision(raw[1]);
      // A legacy card verdict can supply model scores only, never history
      // for a destination missing from its original identity.
      const entry =
        current ??
        (previous && key.hasCard && !posts[i].author
          ? { model: Reflect.get(previous, "model") }
          : previous);
      if (!entry) {
        continue;
      }
      // A fresh observation may contain only text evidence. Use an older model
      // only until its original Redis expiry, without copying it into v2.
      const model =
        promotionModel(Reflect.get(entry, "model")) ??
        (current && previous
          ? promotionModel(Reflect.get(previous, "model"))
          : null);
      const action = assessPromotion(key.features, model, {
        repeated:
          Number(Reflect.get(entry, "historyUntil")) > Date.now() / 1000 &&
          Reflect.get(entry, "repeated") === true,
        commercialAccount: Reflect.get(entry, "commercialAccount") === true,
        commercialDomain: Reflect.get(entry, "commercialDomain") === true,
        dismissedCampaign: dismissals >= 2,
      });
      const evidence = current && Reflect.get(current, "evidence");
      if (
        action === "suppress" ||
        promotionEvidenceSuppresses(evidence, key.features, model)
      ) {
        suppressed.add(posts[i].id);
      } else if (action === "demote") {
        demoted.add(posts[i].id);
      }
    }
  } catch {
    // An unavailable cache or unrecognized entry is never evidence against a post.
  }
  return result;
}
