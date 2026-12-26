import { expect, test } from "bun:test";

import { withDeliveryBackoff } from "./delivery-backoff";

test("private delivery waits for a short explicit limit once and then stops", async () => {
  const response = new Response(null, {
    status: 429,
    headers: { "retry-after": "1" },
  });
  let calls = 0;
  const start = performance.now();
  const result = await withDeliveryBackoff(() => {
    calls += 1;
    return Promise.resolve(response);
  });
  expect(result).toBe(response);
  expect(calls).toBe(2);
  expect(performance.now() - start).toBeGreaterThanOrEqual(990);
});

test("private delivery never repeats login errors, uncertain failures or unbounded delays", async () => {
  await Promise.all(
    [401, 403, 409, 412, 503, 429].flatMap((status) =>
      ["", "0", "10", "1.5", "-1", "1", "1e1"].map(async (value) => {
        if (status === 429 && value === "1") {
          return;
        }
        const response = new Response(null, {
          status,
          headers: { "retry-after": value },
        });
        let calls = 0;
        const pending = Promise.resolve(response);
        expect(
          await withDeliveryBackoff(() => {
            calls += 1;
            return pending;
          })
        ).toBe(response);
        expect(calls).toBe(1);
      })
    )
  );
  let calls = 0;
  await expect(
    withDeliveryBackoff(() => {
      calls += 1;
      return Promise.reject(new Error("offline"));
    })
  ).rejects.toThrow();
  expect(calls).toBe(1);
});
