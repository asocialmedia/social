import { createHash } from "node:crypto";

import {
  blueskyMediaIsExplicit,
  externalPostSchema,
  externalPostTopics,
  hasRestrictedDiscoveryLabels,
  isFeedPromotion,
  isExplicitTagOrTopic,
} from "@asm/protocols/discovery";

import { redis } from "../../redis";
import { requestOrder } from "../ranking/scheduler";
import {
  cleanTopics,
  loadSharedTopicGraph,
  recordSharedTopicRelations,
  SHARED_TOPIC_GRAPH_PREFIX as prefix,
} from "./shared-topic-graph";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const audience = (namespace: string, topic: string) =>
  `${namespace}audience:${digest(topic)}`;

// Local only. Each account contributes once per topic regardless of repeat engagements.
export async function observeAudience(
  userId: string,
  tags: readonly string[],
  namespace = prefix
) {
  const batch = redis.pipeline();
  for (const tag of cleanTopics(tags).slice(0, 6)) {
    const key = audience(namespace, tag);
    batch
      .zadd(key, Date.now(), digest(namespace + userId))
      .zremrangebyrank(key, 0, -513)
      .expire(key, 30 * 86_400);
  }
  await batch.exec();
}

const orderKey = (namespace: string, root: string) =>
  `${namespace}order:${digest(root)}`;
export async function topicOrders(
  interests: readonly string[],
  namespace = prefix
) {
  const roots = cleanTopics(interests);
  const result = new Map<string, string[]>();
  if (!roots.length) {
    return result;
  }
  const values = await redis.mget(
    ...roots.map((root) => orderKey(namespace, root))
  );
  for (const [index, root] of roots.entries()) {
    const value = values[index];
    if (value && value.length < 8192) {
      result.set(root, value.split(","));
    }
  }
  return result;
}

export async function prepareTopicOrder(
  root: string,
  namespace = prefix,
  dispatch = requestOrder
) {
  const key = orderKey(namespace, root);
  if (!(await redis.set(`${key}:lease`, "1", "EX", 60, "NX"))) {
    return false;
  }
  const graph = await loadSharedTopicGraph([root], namespace);
  const neighbors = graph.getNeighbors(root, { minWeight: 5, limit: 20 });
  if (neighbors.length < 2) {
    return false;
  }
  const topics = [root, ...neighbors.map((edge) => edge.id)];
  const contexts = topics.map((topic) => graph.getNeighbors(topic));
  const dimensions = [
    ...new Set(contexts.flatMap((edges) => edges.map((edge) => edge.id))),
  ].slice(0, 128);
  const vectors = contexts.map((edges) => {
    const weights = new Map(
      edges.map((edge) => [edge.id, Math.log1p(edge.weight)])
    );
    return dimensions.map((topic) => weights.get(topic) ?? 0);
  });
  const since = Date.now() - 30 * 86_400_000;
  const [first, ...others] = await Promise.all(
    topics.map((topic) =>
      redis.zrangebyscore(
        audience(namespace, topic),
        since,
        "+inf",
        "LIMIT",
        0,
        512
      )
    )
  );
  const readers = new Set(first);
  const evidence = neighbors.map((edge, index) => {
    const shared = others[index].filter((id) => readers.has(id)).length;
    return [edge.weight, shared >= 5 ? shared : 0];
  });
  const payload = JSON.stringify({
    config: { pageSize: neighbors.length },
    rows: neighbors.map((_, index) => [index, [], []]),
    neighborhood: { root: vectors[0], vectors: vectors.slice(1), evidence },
  });
  const order = await dispatch(payload, AbortSignal.timeout(1200), true);
  if (
    !order ||
    order.length !== neighbors.length ||
    new Set(order).size !== neighbors.length ||
    !order.every(
      (i) =>
        typeof i === "number" &&
        Number.isInteger(i) &&
        i >= 0 &&
        i < neighbors.length
    )
  ) {
    return false;
  }
  await redis.set(
    key,
    order.map((i) => neighbors[Number(i)].id).join(","),
    "EX",
    600
  );
  return true;
}

const inventory = "asm:protocols:{inventory:v2}";
export async function learnInventory(scope = inventory, namespace = prefix) {
  const raw: unknown = await redis.eval(
    `
 local pending=redis.call('ZPOPMIN',KEYS[1],64)
 local result={}
 for i=1,#pending,2 do
 local id=pending[i]
 local author=string.match(id,'^at://([^/]+)/') or ''
 local at=tonumber(pending[i+1])
 if at>tonumber(ARGV[1]) and at>math.max(tonumber(redis.call('HGET',KEYS[3],id) or '0'),tonumber(redis.call('HGET',KEYS[3],author) or '0')) then
 local value=redis.call('HGET',KEYS[2],id)
 if value then result[#result+1]=value end
 end
 end
 return result`,
    3,
    `${scope}:learning`,
    `${scope}:posts`,
    `${scope}:invalidated`,
    Date.now() - 600_000
  );
  if (!Array.isArray(raw)) {
    return;
  }
  await Promise.all(
    raw.map(async (value: unknown) => {
      if (typeof value !== "string") {
        return;
      }
      let decoded: unknown;
      try {
        decoded = JSON.parse(value);
      } catch {
        return;
      }
      const parsed = externalPostSchema.safeParse(decoded);
      if (!parsed.success) {
        return;
      }
      const post = parsed.data;
      if (
        blueskyMediaIsExplicit(post) ||
        hasRestrictedDiscoveryLabels(post) ||
        isFeedPromotion(post)
      ) {
        return;
      }
      const tags = externalPostTopics(post)
        .filter((tag) => !isExplicitTagOrTopic(tag))
        .slice(0, 8);
      await recordSharedTopicRelations(
        tags,
        `${post.source}:${post.id}`,
        namespace
      );
    })
  );
}

export function startTopicLearning() {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) {
      return;
    }
    busy = true;
    void learnInventory()
      .catch(() => null)
      .finally(() => {
        busy = false;
      });
  }, 2000);
  timer.unref();
}
