import { createHash } from "node:crypto";

import { redis } from "../../redis";
import { DynamicKnowledgeGraph } from "./knowledge-graph";

export const SHARED_TOPIC_GRAPH_PREFIX = "rec:topic-graph:v2:";
const PREFIX = SHARED_TOPIC_GRAPH_PREFIX;
const TTL_SECONDS = 90 * 24 * 60 * 60;
const UPDATE = `
local fingerprint = ARGV[#KEYS]
if redis.call('ZSCORE', KEYS[2], fingerprint) then return 0 end
redis.call('ZADD', KEYS[2], ARGV[2], fingerprint)
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', tonumber(ARGV[2]) - tonumber(ARGV[1]) * 1000)
redis.call('ZREMRANGEBYRANK', KEYS[2], 0, -20001)
redis.call('EXPIRE', KEYS[2], ARGV[1])
for index = 4, #KEYS do
  local previous = tonumber(redis.call('ZSCORE',KEYS[1],KEYS[index]) or ARGV[2])
  local days = math.floor(tonumber(ARGV[2])/86400000) - math.floor(previous/86400000)
  if days > 0 then
    redis.call('ZUNIONSTORE', KEYS[index], 1, KEYS[index], 'WEIGHTS', math.pow(0.5,days/30))
    redis.call('ZREMRANGEBYSCORE',KEYS[index],'-inf',0.01)
  end
  local documents = tonumber(redis.call('ZSCORE',KEYS[3],KEYS[index]) or '0')
  redis.call('ZADD',KEYS[3],1+documents*math.pow(0.5,math.max(days,0)/30),KEYS[index])
  redis.call('ZADD', KEYS[1], ARGV[2], KEYS[index])
  for other = 4, #KEYS do
    if other ~= index then redis.call('ZINCRBY', KEYS[index], 1, ARGV[other-1]) end
  end
  redis.call('ZREMRANGEBYRANK', KEYS[index], 0, -41)
  redis.call('EXPIRE', KEYS[index], ARGV[1])
end
redis.call('EXPIRE', KEYS[1], ARGV[1])
redis.call('EXPIRE', KEYS[3], ARGV[1])
local stale = redis.call('ZRANGE', KEYS[1], 0, -5001)
for _, key in ipairs(stale) do redis.call('DEL', key); redis.call('ZREM', KEYS[1], key); redis.call('ZREM',KEYS[3],key) end
return 1
`;

function normalizeTopic(tag: string) {
  const topic = tag
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\p{M}_-]+/gu, "-");
  let start = 0;
  let end = topic.length;
  while (topic[start] === "-") {
    start += 1;
  }
  while (end > start && topic[end - 1] === "-") {
    end -= 1;
  }
  return topic.slice(start, end);
}

export function cleanTopics(tags: readonly string[]): string[] {
  return [...new Set(tags.map(normalizeTopic))]
    .filter((topic) => topic.length >= 2 && topic.length <= 64)
    .slice(0, 20);
}

function topicKey(topic: string, namespace = PREFIX): string {
  return `${namespace}neighbors:${encodeURIComponent(topic)}`;
}

export async function recordSharedTopicRelations(
  tags: readonly string[],
  documentId: string,
  namespace = PREFIX
): Promise<void> {
  const topics = cleanTopics(tags).toSorted();
  if (topics.length < 2) {
    return;
  }
  const fingerprint = createHash("sha256").update(documentId).digest("hex");
  await redis.eval(
    UPDATE,
    topics.length + 3,
    `${namespace}nodes`,
    `${namespace}documents`,
    `${namespace}frequency`,
    ...topics.map((topic) => topicKey(topic, namespace)),
    TTL_SECONDS,
    Date.now(),
    ...topics,
    fingerprint
  );
}

// Read only a bounded two-hop neighborhood, avoiding a whole-corpus load per user.
export async function loadSharedTopicGraph(
  tags: readonly string[],
  namespace = PREFIX,
  minimumDocuments = 3
): Promise<DynamicKnowledgeGraph> {
  const graph = new DynamicKnowledgeGraph();
  let frontier = cleanTopics(tags);
  const visited = new Set<string>();
  for (let depth = 0; depth < 2; depth += 1) {
    const current = frontier.filter((tag) => !visited.has(tag)).slice(0, 32);
    if (!current.length) {
      break;
    }
    const keys = current.map((tag) => topicKey(tag, namespace));
    // Read-time decay covers dormant roots that no longer receive updates.
    // oxlint-disable-next-line no-await-in-loop -- each frontier depends on the prior one.
    const [updates, rows] = await Promise.all([
      redis.zmscore(`${namespace}nodes`, ...keys),
      Promise.all(keys.map((key) => redis.zrevrange(key, 0, 19, "WITHSCORES"))),
    ]);
    const today = Math.floor(Date.now() / 86_400_000);
    // Discount terms that occur in many unrelated documents. Use the same decay as each edge.
    const targets = [
      ...new Set(rows.flatMap((row) => row.filter((_, i) => i % 2 === 0))),
    ];
    if (!targets.length) {
      break;
    }
    const targetKeys = targets.map((topic) => topicKey(topic, namespace));
    // oxlint-disable-next-line no-await-in-loop -- each bounded frontier supplies its own targets.
    const [counts, lastSeen] = await Promise.all([
      redis.zmscore(`${namespace}frequency`, ...targetKeys),
      redis.zmscore(`${namespace}nodes`, ...targetKeys),
    ]);
    const frequency = new Map(
      targets.map((target, index) => {
        const days = Math.max(
          0,
          today - Math.floor(Number(lastSeen[index]) / 86_400_000)
        );
        return [target, Number(counts[index]) * 0.5 ** (days / 30)];
      })
    );
    frontier = [];
    for (const [index, neighbors] of rows.entries()) {
      const source = current[index];
      if (!source) {
        continue;
      }
      visited.add(source);
      const days = Math.max(
        0,
        today - Math.floor(Number(updates[index]) / 86_400_000)
      );
      const factor = 0.5 ** (days / 30);
      for (let offset = 0; offset < neighbors.length; offset += 2) {
        const target = neighbors[offset];
        const weight = Number(neighbors[offset + 1]) * factor;
        if (target && Number.isFinite(weight) && weight >= minimumDocuments) {
          const documents = Math.max(weight, frequency.get(target) ?? 0);
          const specificity = Math.min(
            1,
            Math.sqrt((2 * weight + 1) / (documents + 1))
          );
          graph.addEdge(source, target, "related_to", weight * specificity);
          frontier.push(target);
        }
      }
    }
  }
  return graph;
}

// Only direct links supported by distinct public documents may widen a selected interest.
export function directTopicNeighbors(
  graph: DynamicKnowledgeGraph | null,
  interests: readonly string[],
  orders: ReadonlyMap<string, string[]> = new Map()
) {
  if (!graph) {
    return [];
  }
  const roots = cleanTopics(interests);
  return [
    ...new Set(
      roots
        .flatMap((root) => {
          const eligible = graph
            .getNeighbors(root, { limit: 20, minWeight: 5 })
            .map((edge) => edge.id);
          const order = orders.get(root) ?? [];
          return [
            ...new Set([
              ...order.filter((topic) => eligible.includes(topic)),
              ...eligible,
            ]),
          ].slice(0, 8);
        })
        .filter((topic) => !roots.includes(topic))
    ),
  ]
    .slice(0, 24)
    .map((topic) => topic.replaceAll("-", " "));
}
