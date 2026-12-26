import { expect, test, spyOn } from "bun:test";

import { cacheRedis, getCacheRedisClient } from "../../redis";
import { candidateIds } from "./candidate-cache";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Isolated Redis required");
}
test("retrieval coalesces identical scopes, separates sources and retries failures", async () => {
  const user = crypto.randomUUID();
  let loads = 0;
  const load = () => Promise.resolve([String((loads += 1))]);
  const read = () => candidateIds("topics", [user], load);
  expect(await Promise.all([read(), read()])).toEqual([["1"], ["1"]]);
  expect(await read()).toEqual(["1"]);
  expect(await candidateIds("semantic", [user], load)).toEqual(["2"]);
  expect(await candidateIds("topics", [user, true], load)).toEqual(["3"]);
  await expect(
    candidateIds("collaborative", [user], () =>
      Promise.reject(new Error("offline"))
    )
  ).rejects.toThrow("offline");
  expect(await candidateIds("collaborative", [user], load)).toEqual(["4"]);
  const key = `rec:candidates:v1:topics:${new Bun.CryptoHasher("sha256")
    .update(JSON.stringify([user]))
    .digest("hex")}`;
  expect(await cacheRedis.ttl(key)).toBeGreaterThan(0);
  await cacheRedis.set(key, "[null]", "EX", 30);
  expect(await read()).toEqual(["5"]);
});

test("a stalled cache read falls through without a write and a stalled fill never blocks", async () => {
  const get = spyOn(getCacheRedisClient(), "get")
    .mockImplementationOnce(() => Promise.withResolvers<never>().promise)
    .mockResolvedValueOnce(null);
  const set = spyOn(getCacheRedisClient(), "set").mockImplementation(
    () => Promise.withResolvers<never>().promise
  );
  try {
    const fresh = ["fresh"];
    const load = () => Promise.resolve(fresh);
    expect(await candidateIds("topics", [crypto.randomUUID()], load)).toEqual([
      "fresh",
    ]);
    expect(set).not.toHaveBeenCalled();
    expect(await candidateIds("topics", [crypto.randomUUID()], load)).toEqual([
      "fresh",
    ]);
    expect(set).toHaveBeenCalledTimes(1);
  } finally {
    get.mockRestore();
    set.mockRestore();
  }
}, 1000);
