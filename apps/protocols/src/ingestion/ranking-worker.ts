import { rankingKeys, runRankTask } from "@asm/protocols/discovery";
import type Redis from "ioredis";

const publish = `
if redis.call('GET',KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET',KEYS[1],ARGV[2],'PX',2000)
return 1
`;

export function createRankingWorker(
  redis: Redis,
  allowed: () => boolean,
  warn: () => void
) {
  const reader = redis.duplicate({
    lazyConnect: false,
    commandTimeout: 3000,
    enableOfflineQueue: false,
  });
  reader.on("error", warn);
  let closed = false;
  let busy = false;
  async function take() {
    if (closed || busy || !allowed() || reader.status !== "ready") {
      return;
    }
    busy = true;
    try {
      const entry = await reader.blpop(rankingKeys.waiting, 1);
      if (!entry || closed || !allowed() || entry[1].length > 66_000) {
        return;
      }
      const task: unknown = JSON.parse(entry[1]);
      if (!Array.isArray(task) || task.length !== 3) {
        return;
      }
      const [id, token, payload] = task;
      if (
        typeof id !== "string" ||
        !/^[a-f0-9]{64}$/.test(id) ||
        typeof token !== "string" ||
        typeof payload !== "string"
      ) {
        return;
      }
      const key = rankingKeys.prefix + id;
      if ((await redis.get(key)) !== token) {
        return;
      }
      const result = runRankTask(JSON.parse(payload));
      if (!closed && allowed()) {
        await redis.eval(publish, 1, key, token, JSON.stringify(result));
      }
    } catch {
      if (!closed) {
        warn();
        await Bun.sleep(1000);
      }
    } finally {
      busy = false;
      if (!closed) {
        queueMicrotask(() => {
          void take();
        });
      }
    }
  }
  return {
    refresh() {
      if (!closed && allowed() && reader.status === "ready") {
        void redis.set(rankingKeys.ready, "1", "EX", 12).catch(warn);
        void take();
      }
    },
    close() {
      closed = true;
      reader.disconnect();
    },
  };
}
