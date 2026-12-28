import assert from "node:assert/strict";

const token = process.env.TOKEN;
assert.ok(token);
const start = performance.now();
async function exercise(run: number) {
  const rows = Array.from({ length: 200 }, (_, i) => [1000 * run + i, [], []]);
  const response = await fetch("http://127.0.0.1:19116/v1/prepare", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ config: { pageSize: 20 }, rows }),
    signal: AbortSignal.timeout(1500),
    redirect: "error",
  });
  assert.equal(response.status, 200);
  assert.deepEqual(
    await response.json(),
    rows.map((_, i) => i)
  );
}
const restarting = Bun.argv[2] === "restart";
const offset = restarting ? 8 : 0;
let sequence = Promise.resolve();
for (let run = 1; run <= 8; run += 1) {
  sequence = sequence.then(() => exercise(run + offset));
}
await sequence;
const elapsed = performance.now() - start;
assert.ok(elapsed < 10_000);
console.log(
  `Verified 8 uncached preparations after ${restarting ? "scheduler restart" : "worker removal"} in ${Math.round(elapsed)} ms`
);
