import { expect, test } from "bun:test";

import { nativeLifecycle } from "./lifecycle-client";
import { boundedChatRead, chatPoller } from "./lifecycle-recovery";

test("lifecycle deadline aborts a transport that ignores cancellation", async () => {
  let requestSignal: AbortSignal | null | undefined;
  const baseFetch = Object.assign(
    (_input: RequestInfo | URL, init?: RequestInit) => {
      requestSignal = init?.signal;
      return Promise.withResolvers<Response>().promise;
    },
    { preconnect: fetch.preconnect }
  );
  const request = nativeLifecycle(
    "thread",
    { apiBase: "https://test.invalid", baseFetch },
    undefined,
    undefined,
    10
  );
  const result = await Promise.race([
    request.catch((error: unknown) => error),
    Bun.sleep(150).then(() => "still waiting"),
  ]);
  expect(result).toBeInstanceOf(Error);
  expect(requestSignal?.aborted).toBe(true);
});

test("cancellation stops a stalled cookie read and a later attempt succeeds", async () => {
  const parent = new AbortController();
  const first = boundedChatRead(
    () => Promise.withResolvers<string>().promise,
    parent.signal
  );
  parent.abort();
  await expect(first).rejects.toThrow("cancelled");
  expect(await boundedChatRead(() => "cookie")).toBe("cookie");
});

test("greetings during a read trigger one follow-up and stop cancels queued work", async () => {
  let reads = 0;
  const gates = [
    Promise.withResolvers<undefined>(),
    Promise.withResolvers<undefined>(),
  ];
  const poll = chatPoller(
    () => {
      reads += 1;
      return gates[reads - 1].promise;
    },
    () => 5000
  );
  poll.refresh();
  poll.refresh();
  poll.refresh();
  expect(reads).toBe(1);
  gates[0].resolve(undefined);
  await gates[0].promise;
  expect(reads).toBe(2);
  poll.refresh();
  poll.stop();
  gates[1].resolve(undefined);
  await gates[1].promise;
  expect(reads).toBe(2);
});
