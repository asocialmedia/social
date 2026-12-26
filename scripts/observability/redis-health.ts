import { execFileSync } from "node:child_process";

const queues = [
  "notifications",
  "external-media-safety",
  "asm-protocols-hydration-v1",
  "asm-feed-refresh-v1",
  "chat-exports",
  "chat-lifecycle",
  "media-process",
  "media-scan",
  "media-analyze",
  "maintenance",
];
const commands = {
  wait: "LLEN",
  active: "LLEN",
  prioritized: "ZCARD",
  delayed: "ZCARD",
  completed: "ZCARD",
};
type Depth = Record<keyof typeof commands, number>;
type Role = "state" | "cache" | "queues";

export function checkRedis(
  role: Role,
  info: Record<string, string>,
  depths: Record<string, Depth>,
  safetyAgeMs = 0
) {
  const alerts: string[] = [];
  const durable = role !== "cache";
  if (info.maxmemory_policy !== (durable ? "noeviction" : "allkeys-lfu"))
    alerts.push("eviction-policy");
  if (
    !(Number(info.maxmemory) > 0) ||
    !Number.isFinite(Number(info.used_memory)) ||
    (durable && Number(info.used_memory) >= Number(info.maxmemory) * 0.8)
  )
    alerts.push("memory");
  if (
    durable &&
    (info.aof_enabled !== "1" ||
      info.aof_last_write_status !== "ok" ||
      info.aof_last_bgrewrite_status !== "ok" ||
      info.rdb_last_bgsave_status !== "ok")
  )
    alerts.push("persistence");
  for (const [name, d] of Object.entries(depths)) {
    if (d.wait + d.prioritized + d.delayed > 1000)
      alerts.push(name + "-backlog");
    if (name.startsWith("chat-") && d.completed > 900)
      alerts.push(name + "-retention");
  }
  if (
    (depths["external-media-safety"]?.wait ?? 0) >= 400 ||
    safetyAgeMs >= 120_000
  ) {
    alerts.push("media-safety-admission");
  }
  return alerts;
}

const lineBreak = /\r?\n/;
const containerId = /^[a-f0-9]{12}$/;
function docker(args: string[], input = "") {
  return execFileSync("/usr/bin/docker", args, {
    encoding: "utf8",
    input,
    timeout: 8000,
    stdio: "pipe",
  }).trim();
}

function sample(role: Role, name: string) {
  const container = docker(["ps", "-q", "--filter", "name=" + name]);
  if (!containerId.test(container))
    throw new Error("Expected one running Redis container");
  const queries = ["INFO"];
  if (role === "queues") {
    for (const queue of queues)
      for (const [key, cmd] of Object.entries(commands))
        queries.push(cmd + " bull:" + queue + ":" + key);
    // Inspect just the oldest pending job without reading any media payloads.
    queries.push(
      "EVAL_RO \"local id=redis.call('LINDEX',KEYS[1],-1); if not id then return 0 end; return redis.call('HGET','bull:external-media-safety:'..id,'timestamp') or -1\" 1 bull:external-media-safety:wait"
    );
  }
  const lines = docker(
    [
      "exec",
      "-i",
      container,
      "sh",
      "-ec",
      'REDISCLI_AUTH="$REDIS_PASSWORD" exec redis-cli --raw',
    ],
    queries.join("\n") + "\n"
  ).split(lineBreak);
  const info: Record<string, string> = {};
  const depths: Record<string, Depth> = {};
  let safetyAgeMs = 0;
  if (role === "queues") {
    const timestamp = Number(lines.pop());
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
      throw new Error("Invalid safety queue timestamp");
    }
    safetyAgeMs = timestamp ? Math.max(0, Date.now() - timestamp) : 0;
    const values = lines.splice(2 - queries.length).map(Number);
    if (
      values.length !== queues.length * Object.keys(commands).length ||
      !values.every(Number.isSafeInteger)
    )
      throw new Error("Invalid queue metrics");
    for (const nameKey of queues) {
      const [wait, active, prioritized, delayed, completed] = values.splice(
        0,
        5
      );
      depths[nameKey] = { wait, active, prioritized, delayed, completed };
    }
  }
  for (const line of lines) {
    const index = line.indexOf(":");
    if (index > 0) info[line.slice(0, index)] = line.slice(index + 1);
  }
  const alerts = checkRedis(role, info, depths, safetyAgeMs);
  const metrics = Object.fromEntries(
    [
      "used_memory",
      "used_memory_rss",
      "maxmemory",
      "evicted_keys",
      "errorstat_OOM",
      "rdb_last_save_time",
    ].map((key) => [key, info[key]])
  );
  console.log(
    JSON.stringify({ role, alerts, depths, safetyAgeMs, ...metrics })
  );
  return alerts.length > 0;
}

if (import.meta.main) {
  const names = {
    state: "asm-redis-state",
    cache: "asm-redis-cache",
    queues: process.env.ASM_QUEUE_CONTAINER,
  };
  for (const role of ["state", "cache", "queues"] as const) {
    try {
      const name = names[role];
      if (!name || sample(role, name)) process.exitCode = 1;
    } catch {
      console.error(JSON.stringify({ role, alerts: ["probe-failed"] }));
      process.exitCode = 1;
    }
  }
}
